"""Persistent incident photo storage backed by Supabase Storage with local disk cache."""

import logging
from pathlib import Path
import re
import secrets
from typing import Dict, Optional, Tuple

import httpx

from app.core import config

logger = logging.getLogger(__name__)

PHOTO_NAME_RE = re.compile(r"^[a-f0-9]{16,32}\.(?:jpg|jpeg|png|webp)$")
PHOTO_URL_PREFIX = "/api/ops/incidents/photos/"
_MEDIA_TYPES: Dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
_VALID_EXTS = ("jpg", "jpeg", "png", "webp")
_STORAGE_TIMEOUT_S = 15.0


def is_supabase_storage_configured() -> bool:
    return bool(
        config.SUPABASE_URL
        and config.SUPABASE_SERVICE_ROLE_KEY
        and config.SUPABASE_PHOTO_BUCKET
    )


def media_type_for_filename(filename: str) -> str:
    return _MEDIA_TYPES.get(Path(filename).suffix.lower(), "application/octet-stream")


def extract_photo_filename(photo_url: str) -> Optional[str]:
    text = str(photo_url or "")
    if not text.startswith(PHOTO_URL_PREFIX):
        return None
    fname = text[len(PHOTO_URL_PREFIX) :]
    return fname if PHOTO_NAME_RE.fullmatch(fname) else None


def _storage_headers(content_type: Optional[str] = None, upsert: bool = False) -> Dict[str, str]:
    key = config.SUPABASE_SERVICE_ROLE_KEY
    headers: Dict[str, str] = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
    }
    if content_type:
        headers["Content-Type"] = content_type
    if upsert:
        headers["x-upsert"] = "true"
    return headers


def _object_url(filename: str, authenticated: bool = False) -> str:
    base = config.SUPABASE_URL.rstrip("/")
    bucket = config.SUPABASE_PHOTO_BUCKET
    prefix = "authenticated/" if authenticated else ""
    return f"{base}/storage/v1/object/{prefix}{bucket}/{filename}"


async def save_incident_photo(img_bytes: bytes, ext: str = "jpg") -> str:
    """Save an incident photo locally and best-effort upload to Supabase Storage."""
    norm_ext = (ext or "jpg").strip().lower().lstrip(".")
    if norm_ext not in _VALID_EXTS:
        norm_ext = "jpg"
    fname = f"{secrets.token_hex(12)}.{norm_ext}"
    raw = bytes(img_bytes)

    config.INCIDENT_PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
    (config.INCIDENT_PHOTOS_DIR / fname).write_bytes(raw)

    if is_supabase_storage_configured():
        url = _object_url(fname, authenticated=False)
        headers = _storage_headers(content_type=media_type_for_filename(fname), upsert=True)
        try:
            async with httpx.AsyncClient(timeout=_STORAGE_TIMEOUT_S) as client:
                resp = await client.post(url, content=raw, headers=headers)
            if resp.status_code >= 400:
                logger.warning(
                    "Supabase Storage upload failed for %s: HTTP %s %s",
                    fname,
                    resp.status_code,
                    resp.text[:200],
                )
        except Exception as exc:
            logger.warning("Supabase Storage upload error for %s: %s", fname, exc)

    return f"{PHOTO_URL_PREFIX}{fname}"


async def read_incident_photo(filename: str) -> Optional[Tuple[bytes, str]]:
    """Read an incident photo from local cache, falling back to Supabase Storage."""
    if not PHOTO_NAME_RE.fullmatch(filename):
        return None

    media_type = media_type_for_filename(filename)
    root = config.INCIDENT_PHOTOS_DIR.resolve()
    candidate = (root / filename).resolve()
    if root in candidate.parents and candidate.is_file():
        return candidate.read_bytes(), media_type

    if not is_supabase_storage_configured():
        return None

    url = _object_url(filename, authenticated=True)
    headers = _storage_headers()
    try:
        async with httpx.AsyncClient(timeout=_STORAGE_TIMEOUT_S) as client:
            resp = await client.get(url, headers=headers)
    except Exception as exc:
        logger.warning("Supabase Storage download error for %s: %s", filename, exc)
        return None

    if resp.status_code == 200 and resp.content:
        try:
            config.INCIDENT_PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
            (config.INCIDENT_PHOTOS_DIR / filename).write_bytes(resp.content)
        except OSError as exc:
            logger.warning("Failed to cache downloaded photo %s locally: %s", filename, exc)
        return resp.content, media_type

    if resp.status_code != 404:
        logger.warning(
            "Supabase Storage download failed for %s: HTTP %s %s",
            filename,
            resp.status_code,
            resp.text[:200],
        )
    return None
