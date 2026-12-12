"""Telethon MTProto storage service for TeleDrive."""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv
from telethon import TelegramClient
from telethon.errors import FloodWaitError, RPCError

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
load_dotenv(PROJECT_ROOT / ".env")
load_dotenv()

logger = logging.getLogger("teledrive.telegram")


class TelegramServiceError(Exception):
    """Base exception for Telegram storage errors."""


class TelegramNotReadyError(TelegramServiceError):
    """Raised when Telethon is not configured or not yet authorized."""


class TelegramRateLimitError(TelegramServiceError):
    """Raised when Telegram returns a FloodWaitError exceeding auto-wait threshold."""

    def __init__(self, retry_after: int) -> None:
        self.retry_after = retry_after
        super().__init__(f"Telegram rate limit hit. Retry after {retry_after} seconds.")


class TelegramMediaNotFoundError(TelegramServiceError):
    """Raised when the target Telegram message or media no longer exists."""


@dataclass(frozen=True)
class TelegramUploadResult:
    """Metadata returned after uploading a photo to Telegram."""

    message_id: int
    file_id: str | None
    channel_id: str


def parse_channel_target(raw_target: str | None) -> int | str:
    """Convert numeric channel IDs to int while preserving 'me' and @usernames."""
    cleaned = (raw_target or "me").strip()
    if not cleaned:
        return "me"
    if cleaned.lstrip("-").isdigit():
        return int(cleaned)
    return cleaned


class TelegramStorageService:
    """Manages MTProto connection and photo CRUD against a Telegram channel or Saved Messages."""

    def __init__(
        self,
        api_id: int | None = None,
        api_hash: str | None = None,
        channel_id: str | None = None,
        session_path: Path | None = None,
    ) -> None:
        raw_api_id = api_id if api_id is not None else os.getenv("TELEGRAM_API_ID", "").strip()
        self.api_id: int | None = int(raw_api_id) if str(raw_api_id).isdigit() else None
        self.api_hash: str = (api_hash if api_hash is not None else os.getenv("TELEGRAM_API_HASH", "")).strip()
        self.channel_target_raw: str = (
            channel_id if channel_id is not None else os.getenv("TELEGRAM_CHANNEL_ID", "me")
        ).strip() or "me"

        default_session = BACKEND_DIR / os.getenv("TELEGRAM_SESSION_NAME", "teledrive_session")
        self.session_path: Path = session_path or default_session

        self.client: TelegramClient | None = None
        self.authorized: bool = False
        self._entity_cache: dict[str, object] = {}
        self._connect_lock = asyncio.Lock()

    @property
    def is_configured(self) -> bool:
        return bool(self.api_id and self.api_hash)

    @property
    def is_ready(self) -> bool:
        return bool(self.client and self.client.is_connected() and self.authorized)

    async def connect(self) -> bool:
        """Connect to Telegram using the persisted session file."""
        async with self._connect_lock:
            if not self.is_configured:
                logger.warning(
                    "TELEGRAM_API_ID or TELEGRAM_API_HASH is missing. "
                    "Telegram uploads/downloads are disabled until configured."
                )
                return False

            if self.client is None:
                self.client = TelegramClient(str(self.session_path), self.api_id, self.api_hash)

            if not self.client.is_connected():
                await self.client.connect()

            self.authorized = await self.client.is_user_authorized()
            if not self.authorized:
                logger.warning(
                    "Telegram session is not authorized yet. "
                    "Run `python backend/telegram_service.py` to sign in."
                )
                return False

            try:
                await self._get_entity(self.channel_target_raw)
            except Exception as exc:
                logger.warning("Could not pre-resolve target '%s': %s", self.channel_target_raw, exc)

            logger.info("Telethon connected and authorized (target=%s).", self.channel_target_raw)
            return True

    async def disconnect(self) -> None:
        """Disconnect the Telethon client cleanly."""
        if self.client and self.client.is_connected():
            await self.client.disconnect()
            logger.info("Telethon disconnected.")

    def _ensure_ready(self) -> TelegramClient:
        if not self.is_configured:
            raise TelegramNotReadyError(
                "Telegram API credentials are not configured in .env (TELEGRAM_API_ID / TELEGRAM_API_HASH)."
            )
        if not self.is_ready or self.client is None:
            raise TelegramNotReadyError(
                "Telegram session is not authorized. Run `python backend/telegram_service.py` to authenticate first."
            )
        return self.client

    async def _get_entity(self, raw_target: str | None = None):
        client = self._ensure_ready()
        key = (raw_target or self.channel_target_raw).strip() or "me"
        if key not in self._entity_cache:
            parsed = parse_channel_target(key)
            self._entity_cache[key] = await client.get_input_entity(parsed)
        return self._entity_cache[key]

    async def _run_with_flood_guard(self, coro_factory):
        """Execute a Telethon call with brief automatic backoff for short FloodWaitError."""
        try:
            return await coro_factory()
        except FloodWaitError as exc:
            if exc.seconds <= 10:
                logger.warning("FloodWaitError (%ss); waiting before retrying.", exc.seconds)
                await asyncio.sleep(exc.seconds + 0.5)
                try:
                    return await coro_factory()
                except FloodWaitError as retry_exc:
                    raise TelegramRateLimitError(retry_exc.seconds) from retry_exc
            raise TelegramRateLimitError(exc.seconds) from exc
        except RPCError as exc:
            raise TelegramServiceError(f"Telegram RPC error: {exc}") from exc

    async def upload_photo(
        self,
        file_path: Path,
        filename: str,
        caption: str | None = None,
    ) -> TelegramUploadResult:
        """Upload an image as an uncompressed document to preserve original quality."""
        client = self._ensure_ready()
        entity = await self._get_entity(self.channel_target_raw)

        async def _do_upload():
            return await client.send_file(
                entity,
                file=str(file_path),
                caption=caption or filename,
                force_document=True,
                file_name=filename,
            )

        message = await self._run_with_flood_guard(_do_upload)
        file_id = str(message.file.id) if getattr(message, "file", None) and message.file.id else None
        return TelegramUploadResult(
            message_id=message.id,
            file_id=file_id,
            channel_id=self.channel_target_raw,
        )

    async def fetch_message_media(self, message_id: int, channel_id: str | None = None):
        """Fetch the Telegram message and verify media exists before streaming."""
        client = self._ensure_ready()
        entity = await self._get_entity(channel_id or self.channel_target_raw)

        async def _get_msg():
            return await client.get_messages(entity, ids=message_id)

        message = await self._run_with_flood_guard(_get_msg)
        if not message or not message.media:
            raise TelegramMediaNotFoundError(
                f"Message {message_id} was not found or contains no media in Telegram."
            )
        return client, message

    async def stream_photo(
        self,
        message_id: int,
        channel_id: str | None = None,
        chunk_size: int = 512 * 1024,
    ) -> tuple[AsyncGenerator[bytes, None], object]:
        """Return an async byte generator streaming the original media from Telegram."""
        client, message = await self.fetch_message_media(message_id, channel_id)

        async def _chunk_generator() -> AsyncGenerator[bytes, None]:
            async for chunk in client.iter_download(message.media, chunk_size=chunk_size):
                yield chunk

        return _chunk_generator(), message

    async def download_photo_bytes(self, message_id: int, channel_id: str | None = None) -> bytes:
        """Download full media bytes into memory (used for thumbnail cache miss recovery)."""
        client, message = await self.fetch_message_media(message_id, channel_id)

        async def _download():
            return await client.download_media(message.media, file=bytes)

        data = await self._run_with_flood_guard(_download)
        if not data:
            raise TelegramMediaNotFoundError(f"Failed to download bytes for message {message_id}.")
        return data

    async def delete_photo(self, message_id: int, channel_id: str | None = None) -> bool:
        """Delete a photo message from Telegram."""
        client = self._ensure_ready()
        entity = await self._get_entity(channel_id or self.channel_target_raw)

        async def _do_delete():
            return await client.delete_messages(entity, [message_id], revoke=True)

        await self._run_with_flood_guard(_do_delete)
        return True


async def interactive_authenticate() -> None:
    """Interactive CLI helper to authorize a Telethon session for first-time setup."""
    load_dotenv(PROJECT_ROOT / ".env")
    load_dotenv()
    raw_api_id = os.getenv("TELEGRAM_API_ID", "").strip()
    api_hash = os.getenv("TELEGRAM_API_HASH", "").strip()
    phone = os.getenv("TELEGRAM_PHONE", "").strip()
    channel_id = os.getenv("TELEGRAM_CHANNEL_ID", "me").strip() or "me"
    session_name = os.getenv("TELEGRAM_SESSION_NAME", "teledrive_session").strip() or "teledrive_session"

    if not raw_api_id.isdigit() or not api_hash:
        raise SystemExit(
            "Error: Set valid TELEGRAM_API_ID and TELEGRAM_API_HASH in your .env file before authenticating."
        )

    session_path = BACKEND_DIR / session_name
    client = TelegramClient(str(session_path), int(raw_api_id), api_hash)

    print(f"Starting Telethon authentication for session: {session_path}.session")
    await client.start(phone=phone or None)
    me = await client.get_me()
    print(f"Authenticated successfully as: {me.first_name} (@{me.username or 'no-username'}, id={me.id})")

    target = parse_channel_target(channel_id)
    try:
        entity = await client.get_entity(target)
        title = getattr(entity, "title", None) or getattr(entity, "username", None) or "Saved Messages"
        print(f"Verified storage target '{channel_id}': {title}")
    except Exception as exc:
        print(f"Warning: Authenticated, but could not resolve TELEGRAM_CHANNEL_ID='{channel_id}': {exc}")
        print("Ensure your account is a member/admin of that channel, or use 'me' for Saved Messages.")
    finally:
        await client.disconnect()


if __name__ == "__main__":
    asyncio.run(interactive_authenticate())
