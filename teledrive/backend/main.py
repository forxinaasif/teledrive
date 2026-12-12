"""FastAPI backend application for TeleDrive."""

from __future__ import annotations

import asyncio
import io
import logging
import os
import re
import sys
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import aiofiles
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from database import engine, get_db, init_db
from models import (
    Folder,
    FolderCreate,
    FolderOut,
    FolderUpdate,
    Photo,
    PhotoOut,
    PhotoUpdate,
    StorageBreakdownItem,
    StorageStatsOut,
    UploadFailure,
    UploadResponse,
)
from telegram_service import (
    TelegramMediaNotFoundError,
    TelegramNotReadyError,
    TelegramRateLimitError,
    TelegramServiceError,
    TelegramStorageService,
)

load_dotenv(PROJECT_ROOT / ".env")
load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("teledrive.api")

FRONTEND_DIR = PROJECT_ROOT / "frontend"


def _resolve_project_path(env_key: str, default_path: Path) -> Path:
    raw = os.getenv(env_key, "").strip()
    if not raw:
        return default_path.resolve()
    candidate = Path(raw)
    return candidate.resolve() if candidate.is_absolute() else (PROJECT_ROOT / candidate).resolve()


TEMP_UPLOAD_DIR = _resolve_project_path("TEMP_UPLOAD_DIR", BACKEND_DIR / "temp_uploads")
THUMBNAIL_CACHE_DIR = _resolve_project_path("THUMBNAIL_CACHE_DIR", BACKEND_DIR / "cache" / "thumbnails")
MAX_UPLOAD_SIZE_MB = int(os.getenv("MAX_UPLOAD_SIZE_MB", "50"))
MAX_UPLOAD_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024
THUMBNAIL_MAX_SIZE = (480, 480)

ALLOWED_EXTENSIONS: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}

PILLOW_FORMAT_TO_MIME: dict[str, tuple[str, str]] = {
    "JPEG": ("image/jpeg", ".jpg"),
    "PNG": ("image/png", ".png"),
    "WEBP": ("image/webp", ".webp"),
}

_thumb_locks: dict[uuid.UUID, asyncio.Lock] = {}


def get_thumb_lock(photo_id: uuid.UUID) -> asyncio.Lock:
    """Return a per-photo asyncio lock to deduplicate cache-miss thumbnail generation."""
    lock = _thumb_locks.get(photo_id)
    if lock is None:
        lock = asyncio.Lock()
        _thumb_locks[photo_id] = lock
    return lock


def sanitize_filename(name: str) -> str:
    """Sanitize a user-supplied filename while keeping readable characters."""
    base = Path(name).name.strip()
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", base)
    return cleaned[:255] or "photo"


def build_content_disposition(disposition: str, filename: str) -> str:
    """Build RFC 5987 UTF-8 Content-Disposition header safely."""
    ascii_fallback = re.sub(r"[^\x20-\x7e]", "_", filename).replace('"', "'")
    encoded = quote(filename, safe="")
    return f"{disposition}; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded}"


def thumbnail_path_for(photo_id: uuid.UUID) -> Path:
    return THUMBNAIL_CACHE_DIR / f"{photo_id}.webp"


def delete_thumbnail_file(photo_id: uuid.UUID) -> None:
    path = thumbnail_path_for(photo_id)
    if path.exists():
        try:
            path.unlink()
        except OSError as exc:
            logger.warning("Failed to delete thumbnail %s: %s", path, exc)


def _generate_webp_thumbnail(image: Image.Image, dest_path: Path) -> None:
    """Create an EXIF-oriented, lightweight WebP thumbnail on disk."""
    oriented = ImageOps.exif_transpose(image)
    if oriented.mode not in ("RGB", "RGBA"):
        has_alpha = "transparency" in oriented.info or oriented.mode in ("LA", "PA")
        oriented = oriented.convert("RGBA" if has_alpha else "RGB")
    oriented.thumbnail(THUMBNAIL_MAX_SIZE, Image.Resampling.LANCZOS)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    oriented.save(dest_path, format="WEBP", quality=82, method=4)


def inspect_and_create_thumbnail(source_path: Path, thumb_dest: Path) -> tuple[int, int, str, str]:
    """Validate image integrity via Pillow, extract metadata, and write cached thumbnail."""
    try:
        with Image.open(source_path) as probe:
            probe.verify()
        with Image.open(source_path) as img:
            fmt = (img.format or "").upper()
            if fmt not in PILLOW_FORMAT_TO_MIME:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Unsupported image format. Only JPG, PNG, and WEBP are allowed.",
                )
            mime_type, canonical_ext = PILLOW_FORMAT_TO_MIME[fmt]
            oriented = ImageOps.exif_transpose(img)
            width, height = oriented.size
            _generate_webp_thumbnail(oriented, thumb_dest)
            return width, height, mime_type, canonical_ext
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted image file.",
        ) from exc


def create_thumbnail_from_bytes(raw_bytes: bytes, thumb_dest: Path) -> None:
    """Generate a cached WebP thumbnail from raw image bytes (cache-miss recovery)."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        _generate_webp_thumbnail(img, thumb_dest)


def photo_to_out(photo: Photo, folder_name: str | None = None) -> PhotoOut:
    """Serialize a Photo ORM instance into a PhotoOut schema with media URLs."""
    return PhotoOut(
        id=photo.id,
        filename=photo.filename,
        original_filename=photo.original_filename,
        file_size=photo.file_size,
        mime_type=photo.mime_type,
        width=photo.width,
        height=photo.height,
        telegram_message_id=photo.telegram_message_id,
        telegram_file_id=photo.telegram_file_id,
        telegram_channel_id=photo.telegram_channel_id,
        folder_id=photo.folder_id,
        folder_name=folder_name,
        is_trashed=photo.is_trashed,
        trashed_at=photo.trashed_at,
        created_at=photo.created_at,
        updated_at=photo.updated_at,
        thumbnail_url=f"/api/photos/{photo.id}/thumbnail",
        preview_url=f"/api/photos/{photo.id}/preview",
        download_url=f"/api/photos/{photo.id}/download",
    )


def map_telegram_exception(exc: TelegramServiceError) -> HTTPException:
    """Convert TelegramServiceError subclasses into appropriate HTTPException responses."""
    if isinstance(exc, TelegramNotReadyError):
        return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    if isinstance(exc, TelegramRateLimitError):
        return HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after)},
        )
    if isinstance(exc, TelegramMediaNotFoundError):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))


telegram_service = TelegramStorageService()


def get_telegram_service() -> TelegramStorageService:
    """FastAPI dependency returning the active TelegramStorageService."""
    return telegram_service


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize directories, database schema, and Telethon connection."""
    TEMP_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    THUMBNAIL_CACHE_DIR.mkdir(parents=True, exist_ok=True)

    await init_db()
    await telegram_service.connect()
    try:
        yield
    finally:
        await telegram_service.disconnect()
        await engine.dispose()


app = FastAPI(
    title="TeleDrive API",
    description="Cloud photo storage powered by Telegram MTProto and PostgreSQL.",
    version="1.0.0",
    lifespan=lifespan,
)

cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "*").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health_check(
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Check API, PostgreSQL database, and Telethon MTProto status."""
    db_ok = False
    try:
        await db.execute(select(1))
        db_ok = True
    except Exception as exc:
        logger.error("Database health check failed: %s", exc)

    return {
        "status": "ok" if db_ok else "degraded",
        "database": "connected" if db_ok else "error",
        "telegram_configured": tg.is_configured,
        "telegram_connected": tg.is_ready,
        "telegram_target": tg.channel_target_raw,
    }


@app.get("/api/storage", response_model=StorageStatsOut)
async def get_storage_stats(
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Return photo counts, storage breakdown by MIME type, and Telegram connection info."""
    active_stmt = select(func.count(Photo.id), func.coalesce(func.sum(Photo.file_size), 0)).where(
        Photo.is_trashed.is_(False)
    )
    trashed_stmt = select(func.count(Photo.id), func.coalesce(func.sum(Photo.file_size), 0)).where(
        Photo.is_trashed.is_(True)
    )
    folder_stmt = select(func.count(Folder.id))
    breakdown_stmt = (
        select(
            Photo.mime_type,
            func.count(Photo.id),
            func.coalesce(func.sum(Photo.file_size), 0),
        )
        .where(Photo.is_trashed.is_(False))
        .group_by(Photo.mime_type)
        .order_by(func.sum(Photo.file_size).desc())
    )

    active_count, active_bytes = (await db.execute(active_stmt)).one()
    trashed_count, trashed_bytes = (await db.execute(trashed_stmt)).one()
    folder_count = (await db.execute(folder_stmt)).scalar_one()
    breakdown_rows = (await db.execute(breakdown_stmt)).all()

    return StorageStatsOut(
        total_photos=int(active_count) + int(trashed_count),
        active_photos=int(active_count),
        trashed_photos=int(trashed_count),
        total_folders=int(folder_count),
        total_bytes=int(active_bytes) + int(trashed_bytes),
        trashed_bytes=int(trashed_bytes),
        telegram_connected=tg.is_ready,
        telegram_target=tg.channel_target_raw,
        breakdown=[
            StorageBreakdownItem(mime_type=row[0], count=int(row[1]), total_bytes=int(row[2]))
            for row in breakdown_rows
        ],
    )


@app.get("/api/folders", response_model=list[FolderOut])
async def list_folders(db: AsyncSession = Depends(get_db)):
    """List all folders with active photo counts."""
    counts_subq = (
        select(Photo.folder_id, func.count(Photo.id).label("photo_count"))
        .where(Photo.is_trashed.is_(False), Photo.folder_id.is_not(None))
        .group_by(Photo.folder_id)
        .subquery()
    )
    stmt = (
        select(Folder, func.coalesce(counts_subq.c.photo_count, 0))
        .outerjoin(counts_subq, Folder.id == counts_subq.c.folder_id)
        .order_by(Folder.name.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [
        FolderOut(
            id=folder.id,
            name=folder.name,
            parent_id=folder.parent_id,
            photo_count=int(count),
            created_at=folder.created_at,
            updated_at=folder.updated_at,
        )
        for folder, count in rows
    ]


@app.post("/api/folders", response_model=FolderOut, status_code=status.HTTP_201_CREATED)
async def create_folder(payload: FolderCreate, db: AsyncSession = Depends(get_db)):
    """Create a new folder, optionally nested under a parent folder."""
    clean_name = sanitize_filename(payload.name)
    if not clean_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder name cannot be empty.")

    if payload.parent_id is not None:
        parent = await db.get(Folder, payload.parent_id)
        if parent is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent folder not found.")

    dup_stmt = select(Folder).where(
        Folder.parent_id == payload.parent_id,
        func.lower(Folder.name) == clean_name.lower(),
    )
    if (await db.execute(dup_stmt)).scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A folder named '{clean_name}' already exists in this location.",
        )

    folder = Folder(name=clean_name, parent_id=payload.parent_id)
    db.add(folder)
    await db.commit()
    await db.refresh(folder)
    return FolderOut(
        id=folder.id,
        name=folder.name,
        parent_id=folder.parent_id,
        photo_count=0,
        created_at=folder.created_at,
        updated_at=folder.updated_at,
    )


@app.patch("/api/folders/{folder_id}", response_model=FolderOut)
async def update_folder(
    folder_id: uuid.UUID,
    payload: FolderUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Rename or move a folder."""
    folder = await db.get(Folder, folder_id)
    if folder is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")

    if payload.name is not None:
        clean_name = sanitize_filename(payload.name)
        if not clean_name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder name cannot be empty.")
        folder.name = clean_name

    if payload.move_to_root:
        folder.parent_id = None
    elif payload.parent_id is not None:
        if payload.parent_id == folder.id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder cannot be its own parent.")
        cursor = await db.get(Folder, payload.parent_id)
        if cursor is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target parent folder not found.")
        while cursor is not None:
            if cursor.id == folder.id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot move a folder into one of its descendants.",
                )
            cursor = await db.get(Folder, cursor.parent_id) if cursor.parent_id else None
        folder.parent_id = payload.parent_id

    await db.commit()
    await db.refresh(folder)

    count_stmt = select(func.count(Photo.id)).where(
        Photo.folder_id == folder.id,
        Photo.is_trashed.is_(False),
    )
    photo_count = (await db.execute(count_stmt)).scalar_one()
    return FolderOut(
        id=folder.id,
        name=folder.name,
        parent_id=folder.parent_id,
        photo_count=int(photo_count),
        created_at=folder.created_at,
        updated_at=folder.updated_at,
    )


@app.delete("/api/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_folder(folder_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """Delete a folder while keeping any contained photos safely in root (unfiled)."""
    folder = await db.get(Folder, folder_id)
    if folder is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")

    await db.delete(folder)
    await db.commit()


@app.get("/api/photos", response_model=list[PhotoOut])
async def list_photos(
    q: str | None = Query(default=None, description="Case-insensitive filename search"),
    folder_id: str | None = Query(default=None, description="Filter by folder UUID or 'root'"),
    trashed: bool = Query(default=False, description="List trashed photos instead of active ones"),
    sort: str = Query(default="newest", pattern="^(newest|oldest|name_asc|name_desc|size_desc)$"),
    db: AsyncSession = Depends(get_db),
):
    """List photos with optional search query, folder filter, trash filter, and sort order."""
    stmt = (
        select(Photo, Folder.name)
        .outerjoin(Folder, Photo.folder_id == Folder.id)
        .where(Photo.is_trashed.is_(trashed))
    )

    if q and q.strip():
        stmt = stmt.where(Photo.filename.ilike(f"%{q.strip()}%"))

    if not trashed and folder_id is not None:
        if folder_id == "root":
            stmt = stmt.where(Photo.folder_id.is_(None))
        else:
            try:
                parsed_folder_id = uuid.UUID(folder_id)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid folder_id.") from exc
            stmt = stmt.where(Photo.folder_id == parsed_folder_id)

    order_map = {
        "newest": Photo.created_at.desc(),
        "oldest": Photo.created_at.asc(),
        "name_asc": func.lower(Photo.filename).asc(),
        "name_desc": func.lower(Photo.filename).desc(),
        "size_desc": Photo.file_size.desc(),
    }
    stmt = stmt.order_by(order_map[sort])

    rows = (await db.execute(stmt)).all()
    return [photo_to_out(photo, folder_name) for photo, folder_name in rows]


async def _process_single_upload(
    upload: UploadFile,
    folder_uuid: uuid.UUID | None,
    folder_name: str | None,
    db: AsyncSession,
    tg: TelegramStorageService,
) -> PhotoOut:
    """Validate, thumbnail, upload to Telegram, remove temp file, and persist metadata."""
    raw_name = sanitize_filename(upload.filename or "photo.jpg")
    ext = Path(raw_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file extension '{ext or 'none'}'. Allowed: .jpg, .jpeg, .png, .webp.",
        )

    photo_id = uuid.uuid4()
    temp_path = TEMP_UPLOAD_DIR / f"{photo_id}{ext}"
    thumb_path = thumbnail_path_for(photo_id)
    telegram_result = None

    try:
        TEMP_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        total_bytes = 0

        async with aiofiles.open(temp_path, "wb") as out_file:
            while True:
                chunk = await upload.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File exceeds maximum size of {MAX_UPLOAD_SIZE_MB} MB.",
                    )
                await out_file.write(chunk)

        if total_bytes == 0:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

        width, height, mime_type, canonical_ext = await asyncio.to_thread(
            inspect_and_create_thumbnail, temp_path, thumb_path
        )

        if not Path(raw_name).suffix:
            raw_name = f"{raw_name}{canonical_ext}"

        telegram_result = await tg.upload_photo(temp_path, raw_name)

        photo = Photo(
            id=photo_id,
            filename=raw_name,
            original_filename=raw_name,
            file_size=total_bytes,
            mime_type=mime_type,
            width=width,
            height=height,
            telegram_message_id=telegram_result.message_id,
            telegram_file_id=telegram_result.file_id,
            telegram_channel_id=telegram_result.channel_id,
            folder_id=folder_uuid,
            is_trashed=False,
        )
        db.add(photo)
        await db.commit()
        await db.refresh(photo)
        return photo_to_out(photo, folder_name)

    except TelegramServiceError as exc:
        delete_thumbnail_file(photo_id)
        raise map_telegram_exception(exc) from exc
    except Exception:
        await db.rollback()
        delete_thumbnail_file(photo_id)
        if telegram_result is not None:
            try:
                await tg.delete_photo(telegram_result.message_id, telegram_result.channel_id)
            except Exception as cleanup_exc:
                logger.warning("Failed to rollback Telegram message %s: %s", telegram_result.message_id, cleanup_exc)
        raise
    finally:
        await upload.close()
        if temp_path.exists():
            try:
                temp_path.unlink()
            except OSError as exc:
                logger.warning("Could not remove temp file %s: %s", temp_path, exc)


@app.post("/api/photos/upload", response_model=UploadResponse, status_code=status.HTTP_201_CREATED)
async def upload_photos(
    files: list[UploadFile] = File(...),
    folder_id: str | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Upload one or multiple photos to Telegram and record metadata in PostgreSQL."""
    if not files:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No files provided.")

    folder_uuid: uuid.UUID | None = None
    folder_name: str | None = None
    if folder_id and folder_id not in ("", "root"):
        try:
            folder_uuid = uuid.UUID(folder_id)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid folder_id.") from exc
        folder = await db.get(Folder, folder_uuid)
        if folder is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target folder not found.")
        folder_name = folder.name

    uploaded: list[PhotoOut] = []
    failed: list[UploadFailure] = []
    last_error_status = status.HTTP_400_BAD_REQUEST

    for upload in files:
        display_name = upload.filename or "unknown"
        try:
            photo_out = await _process_single_upload(upload, folder_uuid, folder_name, db, tg)
            uploaded.append(photo_out)
        except HTTPException as exc:
            last_error_status = exc.status_code
            failed.append(UploadFailure(filename=display_name, error=str(exc.detail)))
        except Exception as exc:
            logger.exception("Unexpected upload failure for %s", display_name)
            last_error_status = status.HTTP_500_INTERNAL_SERVER_ERROR
            failed.append(UploadFailure(filename=display_name, error=str(exc)))

    if not uploaded and failed:
        return JSONResponse(
            status_code=last_error_status,
            content=UploadResponse(uploaded=[], failed=failed).model_dump(mode="json"),
        )

    return UploadResponse(uploaded=uploaded, failed=failed)


@app.get("/api/photos/{photo_id}", response_model=PhotoOut)
async def get_photo_metadata(photo_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """Fetch metadata for a single photo."""
    stmt = (
        select(Photo, Folder.name)
        .outerjoin(Folder, Photo.folder_id == Folder.id)
        .where(Photo.id == photo_id)
    )
    row = (await db.execute(stmt)).one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found.")
    photo, folder_name = row
    return photo_to_out(photo, folder_name)


@app.get("/api/photos/{photo_id}/thumbnail")
async def get_photo_thumbnail(
    photo_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Serve locally cached WebP thumbnail; regenerates from Telegram only on cache miss."""
    photo = await db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found.")

    thumb_path = thumbnail_path_for(photo_id)
    if thumb_path.exists():
        return FileResponse(
            path=thumb_path,
            media_type="image/webp",
            headers={"Cache-Control": "public, max-age=86400"},
        )

    lock = get_thumb_lock(photo_id)
    async with lock:
        if thumb_path.exists():
            return FileResponse(
                path=thumb_path,
                media_type="image/webp",
                headers={"Cache-Control": "public, max-age=86400"},
            )
        try:
            raw_bytes = await tg.download_photo_bytes(photo.telegram_message_id, photo.telegram_channel_id)
        except TelegramServiceError as exc:
            raise map_telegram_exception(exc) from exc

        await asyncio.to_thread(create_thumbnail_from_bytes, raw_bytes, thumb_path)

    return FileResponse(
        path=thumb_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=86400"},
    )


async def _stream_photo_response(
    photo_id: uuid.UUID,
    disposition: str,
    db: AsyncSession,
    tg: TelegramStorageService,
) -> StreamingResponse:
    photo = await db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found.")

    try:
        byte_stream, _ = await tg.stream_photo(photo.telegram_message_id, photo.telegram_channel_id)
    except TelegramServiceError as exc:
        raise map_telegram_exception(exc) from exc

    headers = {
        "Content-Disposition": build_content_disposition(disposition, photo.filename),
        "Content-Length": str(photo.file_size),
        "Cache-Control": "private, max-age=3600" if disposition == "inline" else "no-store",
    }
    return StreamingResponse(byte_stream, media_type=photo.mime_type, headers=headers)


@app.get("/api/photos/{photo_id}/preview")
async def preview_photo(
    photo_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Stream full-resolution photo inline from Telegram for lightbox preview."""
    return await _stream_photo_response(photo_id, "inline", db, tg)


@app.get("/api/photos/{photo_id}/download")
async def download_photo(
    photo_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Stream original high-quality photo as a file download from Telegram."""
    return await _stream_photo_response(photo_id, "attachment", db, tg)


@app.patch("/api/photos/{photo_id}", response_model=PhotoOut)
async def update_photo(
    photo_id: uuid.UUID,
    payload: PhotoUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Rename a photo or move it between folders in PostgreSQL without re-uploading."""
    photo = await db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found.")

    if payload.filename is not None:
        clean_name = sanitize_filename(payload.filename)
        if not clean_name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Filename cannot be empty.")
        if not Path(clean_name).suffix and Path(photo.filename).suffix:
            clean_name = f"{clean_name}{Path(photo.filename).suffix}"
        photo.filename = clean_name

    if payload.move_to_root:
        photo.folder_id = None
    elif payload.folder_id is not None:
        folder = await db.get(Folder, payload.folder_id)
        if folder is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target folder not found.")
        photo.folder_id = payload.folder_id

    await db.commit()
    await db.refresh(photo)

    folder_name = None
    if photo.folder_id is not None:
        folder = await db.get(Folder, photo.folder_id)
        folder_name = folder.name if folder else None

    return photo_to_out(photo, folder_name)


@app.post("/api/photos/{photo_id}/trash", response_model=PhotoOut)
async def trash_photo(photo_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """Move a photo to Trash (soft delete in PostgreSQL)."""
    photo = await db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found.")
    photo.is_trashed = True
    photo.trashed_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(photo)
    return photo_to_out(photo)


@app.post("/api/photos/{photo_id}/restore", response_model=PhotoOut)
async def restore_photo(photo_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """Restore a trashed photo back to the active library."""
    photo = await db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found.")
    photo.is_trashed = False
    photo.trashed_at = None
    await db.commit()
    await db.refresh(photo)

    folder_name = None
    if photo.folder_id is not None:
        folder = await db.get(Folder, photo.folder_id)
        folder_name = folder.name if folder else None
    return photo_to_out(photo, folder_name)


@app.delete("/api/photos/{photo_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_photo_permanently(
    photo_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Permanently delete a photo from Telegram via Telethon, PostgreSQL, and thumbnail cache."""
    photo = await db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found.")

    try:
        await tg.delete_photo(photo.telegram_message_id, photo.telegram_channel_id)
    except TelegramServiceError as exc:
        raise map_telegram_exception(exc) from exc

    await db.delete(photo)
    await db.commit()
    delete_thumbnail_file(photo_id)
    _thumb_locks.pop(photo_id, None)


@app.delete("/api/trash")
async def empty_trash(
    db: AsyncSession = Depends(get_db),
    tg: TelegramStorageService = Depends(get_telegram_service),
):
    """Permanently delete all photos currently in Trash from Telegram and PostgreSQL."""
    stmt = select(Photo).where(Photo.is_trashed.is_(True))
    trashed_photos = (await db.execute(stmt)).scalars().all()
    if not trashed_photos:
        return {"deleted_count": 0}

    deleted_count = 0
    for photo in trashed_photos:
        try:
            await tg.delete_photo(photo.telegram_message_id, photo.telegram_channel_id)
        except TelegramServiceError as exc:
            raise map_telegram_exception(exc) from exc
        await db.delete(photo)
        delete_thumbnail_file(photo.id)
        _thumb_locks.pop(photo.id, None)
        deleted_count += 1

    await db.commit()
    return {"deleted_count": deleted_count}


if FRONTEND_DIR.exists():
    @app.get("/", include_in_schema=False)
    async def serve_index():
        return FileResponse(FRONTEND_DIR / "index.html")

    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
