"""Offline unit & integration tests for Supabase Storage incident photo persistence."""

import asyncio
import os
from pathlib import Path
import secrets
import shutil
import sys
import tempfile
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx

_TMP_DB = Path(tempfile.gettempdir()) / f"baha_photo_test_{secrets.token_hex(8)}.db"
_TMP_PHOTOS = Path(tempfile.gettempdir()) / f"baha_photo_cache_{secrets.token_hex(6)}"
os.environ["BAHA_OPS_DB_PATH"] = str(_TMP_DB)
os.environ["BAHA_OPERATOR_API_KEY"] = secrets.token_urlsafe(32)
os.environ["BAHA_EXPERT_ACCESS_PASSWORD"] = secrets.token_urlsafe(16)
os.environ["BAHA_ENABLE_AUTO_SYNC"] = "false"
os.environ["BAHA_ENV"] = "production"
os.environ["BAHA_TELEGRAM_BOT_TOKEN"] = ""
os.environ["BAHA_ZALO_BOT_TOKEN"] = ""
os.environ["SUPABASE_URL"] = ""
os.environ["BAHA_SUPABASE_URL"] = ""
os.environ["SUPABASE_SERVICE_ROLE_KEY"] = ""
os.environ["BAHA_SUPABASE_SERVICE_ROLE_KEY"] = ""
os.environ["SUPABASE_SECRET_KEY"] = ""

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core import config
from app.main import app
from app.services import photo_storage

_JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF" + b"\x00" * 64 + b"\xff\xd9"


def _make_client_factory(transport: httpx.MockTransport):
    real_async_client = httpx.AsyncClient

    def _factory(*args, **kwargs):
        kwargs["transport"] = transport
        return real_async_client(*args, **kwargs)

    return _factory


def test_local_fallback_and_traversal_guard():
    async def _run():
        with (
            patch.object(config, "INCIDENT_PHOTOS_DIR", _TMP_PHOTOS),
            patch.object(config, "SUPABASE_URL", ""),
            patch.object(config, "SUPABASE_SERVICE_ROLE_KEY", ""),
        ):
            assert not photo_storage.is_supabase_storage_configured()
            photo_url = await photo_storage.save_incident_photo(_JPEG_BYTES, ext="jpg")
            assert photo_url.startswith(photo_storage.PHOTO_URL_PREFIX)
            fname = photo_storage.extract_photo_filename(photo_url)
            assert fname is not None
            assert (_TMP_PHOTOS / fname).is_file()

            read_back = await photo_storage.read_incident_photo(fname)
            assert read_back == (_JPEG_BYTES, "image/jpeg")

            assert photo_storage.extract_photo_filename("/api/ops/incidents/photos/../secret.jpg") is None
            assert photo_storage.extract_photo_filename("/api/ops/incidents/photos/nothex.jpg") is None
            assert await photo_storage.read_incident_photo("../secret.jpg") is None
            assert await photo_storage.read_incident_photo("nothex.jpg") is None

            with TestClient(app) as client:
                assert client.get(photo_url).status_code == 401
                r_ok = client.get(photo_url, headers={"X-API-Key": config.OPERATOR_API_KEY})
                assert r_ok.status_code == 200
                assert r_ok.content == _JPEG_BYTES
                assert client.get("/api/ops/incidents/photos/..%2Fsecret.jpg", headers={"X-API-Key": config.OPERATOR_API_KEY}).status_code == 404
                assert client.get("/api/ops/incidents/photos/nothex.jpg", headers={"X-API-Key": config.OPERATOR_API_KEY}).status_code == 404

    asyncio.run(_run())


def test_supabase_upload_and_restart_recovery():
    objects = {}
    calls = []
    secret_key = "sb_secret_test_key_123456"

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(
            {
                "method": request.method,
                "url": str(request.url),
                "apikey": request.headers.get("apikey"),
                "authorization": request.headers.get("authorization"),
                "content_type": request.headers.get("content-type"),
                "x_upsert": request.headers.get("x-upsert"),
                "body": request.content,
            }
        )
        if request.method == "POST" and "/storage/v1/object/incident-photos/" in request.url.path:
            fname = request.url.path.rsplit("/", 1)[-1]
            objects[fname] = request.content
            return httpx.Response(200, json={"Key": f"incident-photos/{fname}"})
        if request.method == "GET" and "/storage/v1/object/authenticated/incident-photos/" in request.url.path:
            fname = request.url.path.rsplit("/", 1)[-1]
            if fname in objects:
                return httpx.Response(200, content=objects[fname], headers={"Content-Type": "image/jpeg"})
            return httpx.Response(404, json={"message": "Object not found"})
        return httpx.Response(400, json={"message": "Unexpected request"})

    transport = httpx.MockTransport(handler)

    async def _run():
        with (
            patch.object(config, "INCIDENT_PHOTOS_DIR", _TMP_PHOTOS),
            patch.object(config, "SUPABASE_URL", "https://demo.supabase.co"),
            patch.object(config, "SUPABASE_SERVICE_ROLE_KEY", secret_key),
            patch.object(config, "SUPABASE_PHOTO_BUCKET", "incident-photos"),
            patch.object(photo_storage.httpx, "AsyncClient", _make_client_factory(transport)),
        ):
            assert photo_storage.is_supabase_storage_configured()
            photo_url = await photo_storage.save_incident_photo(_JPEG_BYTES, ext="jpg")
            fname = photo_storage.extract_photo_filename(photo_url)
            assert fname is not None

            assert len(calls) == 1
            post_call = calls[0]
            assert post_call["method"] == "POST"
            assert post_call["url"] == f"https://demo.supabase.co/storage/v1/object/incident-photos/{fname}"
            assert post_call["body"] == _JPEG_BYTES
            assert post_call["apikey"] == secret_key
            assert post_call["authorization"] == f"Bearer {secret_key}"
            assert post_call["x_upsert"] == "true"
            assert post_call["content_type"] == "image/jpeg"

            # Simulate Render container restart wiping local ephemeral disk cache
            local_file = _TMP_PHOTOS / fname
            assert local_file.is_file()
            local_file.unlink()
            assert not local_file.exists()

            with TestClient(app) as client:
                r_img = client.get(photo_url, headers={"X-API-Key": config.OPERATOR_API_KEY})
                assert r_img.status_code == 200
                assert r_img.headers["content-type"] == "image/jpeg"
                assert r_img.content == _JPEG_BYTES

            assert len(calls) == 2
            get_call = calls[1]
            assert get_call["method"] == "GET"
            assert get_call["url"] == f"https://demo.supabase.co/storage/v1/object/authenticated/incident-photos/{fname}"
            assert get_call["apikey"] == secret_key
            assert get_call["authorization"] == f"Bearer {secret_key}"

            # Confirm photo was re-cached locally after recovery
            assert local_file.is_file()
            assert local_file.read_bytes() == _JPEG_BYTES

            # Confirm missing object returns 404
            missing_url = f"{photo_storage.PHOTO_URL_PREFIX}{'0' * 24}.jpg"
            with TestClient(app) as client:
                assert client.get(missing_url, headers={"X-API-Key": config.OPERATOR_API_KEY}).status_code == 404

    asyncio.run(_run())


def test_upload_failure_resilience():
    def handler_500(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "storage down"})

    def handler_conn_err(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    async def _run():
        for name, handler in (("http_500", handler_500), ("connect_error", handler_conn_err)):
            transport = httpx.MockTransport(handler)
            with (
                patch.object(config, "INCIDENT_PHOTOS_DIR", _TMP_PHOTOS),
                patch.object(config, "SUPABASE_URL", "https://demo.supabase.co"),
                patch.object(config, "SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test_fail"),
                patch.object(config, "SUPABASE_PHOTO_BUCKET", "incident-photos"),
                patch.object(photo_storage.httpx, "AsyncClient", _make_client_factory(transport)),
            ):
                photo_url = await photo_storage.save_incident_photo(_JPEG_BYTES, ext="jpg")
                assert photo_url.startswith(photo_storage.PHOTO_URL_PREFIX), name
                fname = photo_storage.extract_photo_filename(photo_url)
                assert fname is not None and (_TMP_PHOTOS / fname).is_file(), name

    asyncio.run(_run())


if __name__ == "__main__":
    try:
        test_local_fallback_and_traversal_guard()
        print("1. Local fallback & traversal guard OK")
        test_supabase_upload_and_restart_recovery()
        print("2. Supabase upload & restart recovery OK")
        test_upload_failure_resilience()
        print("3. Upload failure resilience (500 & ConnectError) OK")
        print("ALL_PHOTO_STORAGE_TESTS_PASSED")
    finally:
        for suffix in ("", "-wal", "-shm"):
            p = Path(f"{_TMP_DB}{suffix}")
            if p.exists():
                try:
                    p.unlink()
                except OSError:
                    pass
        if _TMP_PHOTOS.exists():
            shutil.rmtree(_TMP_PHOTOS, ignore_errors=True)
