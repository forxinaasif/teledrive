"""SQLAlchemy ORM models and Pydantic response/request schemas for TeleDrive."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from database import Base


def utc_now() -> datetime:
    """Return a timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class Folder(Base):
    """Represents a user-created folder supporting nested hierarchy."""

    __tablename__ = "folders"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("folders.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        onupdate=utc_now,
        nullable=False,
    )

    parent: Mapped[Folder | None] = relationship(
        "Folder",
        remote_side=[id],
        back_populates="children",
    )
    children: Mapped[list[Folder]] = relationship(
        "Folder",
        back_populates="parent",
        cascade="all, delete-orphan",
    )
    photos: Mapped[list[Photo]] = relationship(
        "Photo",
        back_populates="folder",
    )


class Photo(Base):
    """Stores photo metadata and Telegram MTProto message/file references."""

    __tablename__ = "photos"
    __table_args__ = (
        Index("ix_photos_filename_active", "filename", "is_trashed"),
        Index("ix_photos_created_at", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    filename: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)

    telegram_message_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    telegram_file_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    telegram_channel_id: Mapped[str] = mapped_column(String(128), nullable=False)

    folder_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("folders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    is_trashed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    trashed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        onupdate=utc_now,
        nullable=False,
    )

    folder: Mapped[Folder | None] = relationship("Folder", back_populates="photos")


class FolderCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    parent_id: uuid.UUID | None = None


class FolderUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    parent_id: uuid.UUID | None = None
    move_to_root: bool = False


class FolderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    parent_id: uuid.UUID | None
    photo_count: int = 0
    created_at: datetime
    updated_at: datetime


class PhotoUpdate(BaseModel):
    filename: str | None = Field(default=None, min_length=1, max_length=255)
    folder_id: uuid.UUID | None = None
    move_to_root: bool = False


class PhotoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    filename: str
    original_filename: str
    file_size: int
    mime_type: str
    width: int | None
    height: int | None
    telegram_message_id: int
    telegram_file_id: str | None
    telegram_channel_id: str
    folder_id: uuid.UUID | None
    folder_name: str | None = None
    is_trashed: bool
    trashed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    thumbnail_url: str
    preview_url: str
    download_url: str


class UploadFailure(BaseModel):
    filename: str
    error: str


class UploadResponse(BaseModel):
    uploaded: list[PhotoOut]
    failed: list[UploadFailure] = Field(default_factory=list)


class StorageBreakdownItem(BaseModel):
    mime_type: str
    count: int
    total_bytes: int


class StorageStatsOut(BaseModel):
    total_photos: int
    active_photos: int
    trashed_photos: int
    total_folders: int
    total_bytes: int
    trashed_bytes: int
    telegram_connected: bool
    telegram_target: str
    breakdown: list[StorageBreakdownItem]
