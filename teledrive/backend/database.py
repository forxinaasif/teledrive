"""Database configuration and async SQLAlchemy session management for TeleDrive."""

from __future__ import annotations

import os
from collections.abc import AsyncGenerator
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")
load_dotenv()

DEFAULT_DATABASE_URL = "postgresql+asyncpg://postgres:postgres@localhost:5432/teledrive"


def normalize_database_url(url: str) -> str:
    """Ensure PostgreSQL URLs use the asyncpg driver when no async driver is specified."""
    cleaned = url.strip()
    if cleaned.startswith("postgres://"):
        return "postgresql+asyncpg://" + cleaned[len("postgres://") :]
    if cleaned.startswith("postgresql://") and "+asyncpg" not in cleaned:
        return "postgresql+asyncpg://" + cleaned[len("postgresql://") :]
    return cleaned


DATABASE_URL: str = normalize_database_url(os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL))


class Base(DeclarativeBase):
    """Declarative base class for all ORM models."""


def create_engine_and_sessionmaker(
    database_url: str = DATABASE_URL,
) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    """Create an async SQLAlchemy engine and session factory."""
    normalized = normalize_database_url(database_url)
    engine_kwargs: dict = {
        "echo": os.getenv("SQL_ECHO", "false").lower() == "true",
        "pool_pre_ping": True,
    }
    if normalized.startswith("sqlite"):
        engine_kwargs.pop("pool_pre_ping", None)
    else:
        engine_kwargs["pool_size"] = 10
        engine_kwargs["max_overflow"] = 20

    async_engine = create_async_engine(normalized, **engine_kwargs)
    session_factory = async_sessionmaker(
        bind=async_engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
    )
    return async_engine, session_factory


engine, AsyncSessionLocal = create_engine_and_sessionmaker(DATABASE_URL)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an async database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def init_db(target_engine: AsyncEngine | None = None) -> None:
    """Create database tables if they do not exist."""
    import models  # noqa: F401

    active_engine = target_engine or engine
    async with active_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
