"""Offline unit & integration test suite for the BaHa-FloodGuard Zalo Bot (full Telegram parity)."""

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import secrets
import sys
import tempfile
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

_TMP_DB = Path(tempfile.gettempdir()) / f"baha_zalo_test_{secrets.token_hex(8)}.db"
_TMP_PHOTOS = Path(tempfile.gettempdir()) / f"baha_zalo_photos_{secrets.token_hex(6)}"
os.environ["BAHA_OPS_DB_PATH"] = str(_TMP_DB)
os.environ["BAHA_OPERATOR_API_KEY"] = secrets.token_urlsafe(32)
os.environ["BAHA_EXPERT_ACCESS_PASSWORD"] = secrets.token_urlsafe(16)
os.environ["BAHA_ENABLE_AUTO_SYNC"] = "false"
os.environ["BAHA_ENV"] = "production"
os.environ["BAHA_TELEGRAM_BOT_TOKEN"] = ""
os.environ["BAHA_ZALO_BOT_TOKEN"] = ""

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.bot import zalo_bot
from app.bot.zalo_service import ZaloApiError, ZaloBotService, _html_to_plain, _split_chunks
from app.core import config
from app.main import app
from app.services import ops_db


def _mock_live_conditions(glofas_q: float = 1450.0, rain_next: float = 125.0):
    return {
        "source_mode": "live_open_meteo",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "valid_at": datetime.now(timezone.utc).isoformat(),
        "is_stale": False,
        "source_note": "Mock Open-Meteo",
        "provider": "Mock",
        "glofas_cung_son_m3s": glofas_q,
        "glofas_tuy_hoa_m3s": glofas_q * 1.1,
        "tide_msl_m": 0.15,
        "tide_source": "open_meteo_marine",
        "stations": [
            {"id": "Hoa_Thinh", "name": "Xã Hòa Thịnh", "lat": 12.946, "lon": 109.205, "rain_last_24h_mm": 0.0, "rain_next_24h_mm": rain_next, "wind_max_kmh": 28.0},
            {"id": "Tuy_Hoa", "name": "TP. Tuy Hòa", "lat": 13.095, "lon": 109.305, "rain_last_24h_mm": 0.0, "rain_next_24h_mm": 80.0, "wind_max_kmh": 22.0},
        ],
        "suggested_inputs": {"discharge_rate": glofas_q, "rainfall_24h": rain_next, "tide_level": 1.55},
    }


def _mock_point_weather(lat: float, lon: float, name: str = "", rain_next: float = 125.0, rain_last: float = 0.0, glofas_q: float = 1450.0):
    return {
        "location_name": name or f"{lat:.4f}, {lon:.4f}",
        "lat": round(float(lat), 4),
        "lon": round(float(lon), 4),
        "in_baha_domain": 12.75 <= lat <= 13.35 and 108.85 <= lon <= 109.55,
        "source_mode": "live_open_meteo",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "provider": "Mock",
        "temperature_c": 26.0,
        "humidity_pct": 88.0,
        "current_precip_mm": 0.0,
        "rain_last_24h_mm": rain_last,
        "rain_next_24h_mm": rain_next,
        "wind_max_kmh": 26.0,
        "tide_msl_m": 0.15,
        "tide_level_m": 1.55,
        "glofas_discharge_m3s": glofas_q,
        "source_note": "Mock point weather",
    }


def _zalo_msg_update(chat_id: str, text: str, display_name: str = "Nguyen Van A", msg_id: str = ""):
    return {
        "event_name": "message.text.received",
        "message": {
            "message_id": msg_id or f"msg_{secrets.token_hex(6)}",
            "date": int(datetime.now(timezone.utc).timestamp() * 1000),
            "message_type": "CHAT_TEXT",
            "text": text,
        },
        "chat": {"id": chat_id},
        "sender": {"id": chat_id, "display_name": display_name},
    }


def _zalo_photo_update(chat_id: str, photo_url: str, caption: str = "", display_name: str = "Tran Thi B"):
    return {
        "event_name": "message.image.received",
        "message": {
            "message_id": f"img_{secrets.token_hex(6)}",
            "date": int(datetime.now(timezone.utc).timestamp() * 1000),
            "message_type": "CHAT_PHOTO",
            "photo_url": photo_url,
            "caption": caption,
        },
        "chat": {"id": chat_id},
        "sender": {"id": chat_id, "display_name": display_name},
    }


def _make_recorded_bot(file_downloader=None):
    calls = []
    photos = []

    async def api_caller(method, payload):
        calls.append((method, payload))
        if method == "getMe":
            return {"id": "2369734129639606368", "account_name": "bot.BXAGqZpq", "display_name": "Bot Flood anticipation"}
        return {"ok": True}

    async def photo_caller(chat_id, png_bytes, filename, caption):
        photos.append((chat_id, len(png_bytes), filename, caption))
        return {"ok": True}

    bot = ZaloBotService(api_caller=api_caller, photo_caller=photo_caller, file_downloader=file_downloader)
    return bot, calls, photos


def test_html_to_plain_and_split_chunks():
    raw = "<b>Tiêu đề</b><br/>Nội dung &lt; 0,15 m &amp; <code>12.978</code>"
    assert _html_to_plain(raw) == "Tiêu đề\nNội dung < 0,15 m & 12.978"
    long_text = "\n".join([f"Dòng thứ {i} cảnh báo ngập lụt tại Hòa Thịnh" for i in range(120)])
    chunks = _split_chunks(long_text, limit=1900)
    assert len(chunks) >= 2
    assert all(len(c) <= 1900 for c in chunks)


def test_zalo_welcome_numbered_choice_and_contextual_shortcuts():
    ops_db.init_db()
    bot, calls, photos = _make_recorded_bot()

    async def _run():
        with (
            patch("app.bot.flood_formatter.live_weather.get_live_conditions", AsyncMock(return_value=_mock_live_conditions())),
            patch("app.bot.flood_formatter.live_weather.get_live_weather_at", AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name))),
        ):
            await bot.handle_update(_zalo_msg_update("zalo_u1.abc", "/start"))
            await bot.handle_update(_zalo_msg_update("zalo_u1.abc", "1"))
            await bot.handle_update(_zalo_msg_update("zalo_u1.abc", "bando"))
            await bot.handle_update(_zalo_msg_update("zalo_u1.abc", "dangky"))

    asyncio.run(_run())
    msgs = [p for m, p in calls if m == "sendMessage"]
    assert any("1. " in m["text"] and "Hòa Thịnh" in m["text"] for m in msgs)
    assert any("Hòa Thịnh" in m["text"] and "bando" in m["text"] for m in msgs)
    assert len(photos) == 1
    assert photos[0][0] == "zalo_u1.abc"
    sub = ops_db.get_zalo_subscription("zalo_u1.abc")
    assert sub is not None and sub["is_active"] is True


def test_zalo_dedup_message_id():
    ops_db.init_db()
    bot, calls, _ = _make_recorded_bot()
    upd = _zalo_msg_update("zalo_dedup", "/start", msg_id="dup_001")

    async def _run():
        await bot.handle_update(upd)
        await bot.handle_update(upd)

    asyncio.run(_run())
    msgs = [p for m, p in calls if m == "sendMessage"]
    assert len(msgs) == 2  # 1 welcome + 1 quick places list (not 4)


def test_zalo_overview_and_place_query_with_photo():
    ops_db.init_db()
    bot, calls, photos = _make_recorded_bot()

    async def _run():
        with (
            patch("app.bot.flood_formatter.live_weather.get_live_conditions", AsyncMock(return_value=_mock_live_conditions())),
            patch("app.bot.flood_formatter.live_weather.get_live_weather_at", AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name))),
        ):
            await bot.handle_update(_zalo_msg_update("zalo_u2", "/tongquan"))
            await bot.handle_update(_zalo_msg_update("zalo_u2", "/ngap Hòa Thịnh"))

    asyncio.run(_run())
    msgs = [p for m, p in calls if m == "sendMessage"]
    assert len(msgs) >= 3
    assert all("<b>" not in m["text"] and "<i>" not in m["text"] and len(m["text"]) <= 2000 for m in msgs)
    assert "TỔNG QUAN" in msgs[0]["text"]
    assert any("Hòa Thịnh" in m["text"] for m in msgs)
    assert len(photos) == 1
    assert photos[0][0] == "zalo_u2"
    assert photos[0][1] > 100


def test_zalo_subscribe_home_and_unsubscribe_persistence():
    ops_db.init_db()
    bot, calls, photos = _make_recorded_bot()

    async def _run():
        with (
            patch("app.bot.flood_formatter.live_weather.get_live_conditions", AsyncMock(return_value=_mock_live_conditions())),
            patch("app.bot.flood_formatter.live_weather.get_live_weather_at", AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name))),
        ):
            await bot.handle_update(_zalo_msg_update("zalo_sub_1.xyz", "/dangky Hòa Thịnh"))
            sub = ops_db.get_zalo_subscription("zalo_sub_1.xyz")
            assert sub is not None and sub["is_active"] is True
            assert "Hòa Thịnh" in sub["location_name"]

            await bot.handle_update(_zalo_msg_update("zalo_sub_1.xyz", "/nha"))
            assert len(photos) == 1

            await bot.handle_update(_zalo_msg_update("zalo_sub_1.xyz", "/huy"))
            sub_after = ops_db.get_zalo_subscription("zalo_sub_1.xyz")
            assert sub_after is not None and sub_after["is_active"] is False

    asyncio.run(_run())
    texts = [p["text"] for m, p in calls if m == "sendMessage"]
    assert any("Đã đăng ký" in t for t in texts)
    assert any("Đã hủy đăng ký" in t for t in texts)


def test_zalo_natural_report_draft_add_text_and_confirm():
    ops_db.init_db()
    bot, calls, _ = _make_recorded_bot()

    async def _run():
        await bot.handle_update(_zalo_msg_update("zalo_nat_1", "Hòa Thịnh đang ngập ngang đầu gối", display_name="Le Van C"))
        # Must NOT save before confirmation!
        assert not any("Le Van C (Zalo)" == i.get("reporter_name") for i in ops_db.list_incidents(status="OPEN"))

        await bot.handle_update(_zalo_msg_update("zalo_nat_1", "them mo ta"))
        await bot.handle_update(_zalo_msg_update("zalo_nat_1", "tắc cống gần trường học", display_name="Le Van C"))
        await bot.handle_update(_zalo_msg_update("zalo_nat_1", "duyet", display_name="Le Van C"))

    asyncio.run(_run())
    zalo_incs = [i for i in ops_db.list_incidents(status="OPEN") if i.get("reporter_name") == "Le Van C (Zalo)"]
    assert len(zalo_incs) == 1
    assert zalo_incs[0]["category"] == "CULVERT_CLOGGING"
    assert zalo_incs[0]["measured_depth_m"] == 0.5
    msgs = [p["text"] for m, p in calls if m == "sendMessage"]
    assert any("XEM TRƯỚC BÁO CÁO" in t for t in msgs)
    assert any("ĐÃ GỬI BÁO CÁO" in t for t in msgs)


def test_zalo_missing_location_then_google_maps_and_cancel():
    ops_db.init_db()
    bot, calls, _ = _make_recorded_bot()

    async def _run():
        await bot.handle_update(_zalo_msg_update("zalo_miss_1", "Đang ngập nửa bánh xe", display_name="Pham D"))
        await bot.handle_update(
            _zalo_msg_update("zalo_miss_1", "https://www.google.com/maps?q=13.085,109.305", display_name="Pham D")
        )
        await bot.handle_update(_zalo_msg_update("zalo_miss_1", "duyet", display_name="Pham D"))

        # Cancel flow must not create an incident
        await bot.handle_update(_zalo_msg_update("zalo_cancel_1", "/baocao Hòa Thịnh ngập 30cm", display_name="Cancel User"))
        await bot.handle_update(_zalo_msg_update("zalo_cancel_1", "huy", display_name="Cancel User"))

    asyncio.run(_run())
    incs = ops_db.list_incidents(status="OPEN")
    matched = [i for i in incs if i.get("reporter_name") == "Pham D (Zalo)"]
    assert len(matched) == 1
    assert abs(float(matched[0]["latitude_deg"]) - 13.085) < 0.001
    assert abs(float(matched[0]["longitude_deg"]) - 109.305) < 0.001
    assert not any(i.get("reporter_name") == "Cancel User (Zalo)" for i in incs)
    msgs = [p["text"] for m, p in calls if m == "sendMessage"]
    assert any("chưa rõ vị trí" in t for t in msgs)
    assert any("Đã hủy bản nháp" in t for t in msgs)


def test_zalo_photo_report_saves_image_file():
    ops_db.init_db()
    fake_jpg = b"\xff\xd8\xff\xe0" + b"0" * 128

    async def fake_downloader(_url):
        return fake_jpg

    bot, calls, _ = _make_recorded_bot(file_downloader=fake_downloader)

    async def _run():
        with patch.object(config, "INCIDENT_PHOTOS_DIR", _TMP_PHOTOS):
            await bot.handle_update(
                _zalo_photo_update(
                    "zalo_img_1",
                    "https://cdn.example.com/flood.jpg",
                    caption="Hòa Thịnh ngập 70cm",
                    display_name="Photo Citizen",
                )
            )
            await bot.handle_update(_zalo_msg_update("zalo_img_1", "duyet", display_name="Photo Citizen"))

    asyncio.run(_run())
    matched = [i for i in ops_db.list_incidents(status="OPEN") if i.get("reporter_name") == "Photo Citizen (Zalo)"]
    assert len(matched) == 1
    assert str(matched[0].get("photo_url", "")).startswith("/api/ops/incidents/photos/")
    assert matched[0]["measured_depth_m"] == 0.7
    fname = matched[0]["photo_url"].split("/")[-1]
    assert (_TMP_PHOTOS / fname).is_file()
    msgs = [p["text"] for m, p in calls if m == "sendMessage"]
    assert any("Đã đính kèm 1 ảnh" in t for t in msgs)


def test_zalo_why_question_routes_to_gemini():
    ops_db.init_db()
    bot, calls, _ = _make_recorded_bot()

    async def _run():
        with (
            patch("app.bot.zalo_service.live_weather.get_live_conditions", AsyncMock(return_value=_mock_live_conditions())),
            patch("app.bot.zalo_service.ask_gemini_fallback", AsyncMock(return_value="Địa hình vùng trũng phía Tây thoát nước chậm.")) as mock_gem,
        ):
            await bot.handle_update(_zalo_msg_update("zalo_gem_1", "Vì sao Hòa Thịnh hay ngập?"))
            mock_gem.assert_awaited_once()

    asyncio.run(_run())
    msgs = [p["text"] for m, p in calls if m == "sendMessage"]
    assert any(t.startswith("🤖 ") for t in msgs)


def test_zalo_broadcast_telemetry_and_bulletin_and_log():
    ops_db.init_db()
    bot, calls, _ = _make_recorded_bot()
    ops_db.upsert_zalo_subscription(
        chat_id="zalo_bc_1",
        location_name="Xã Hòa Thịnh",
        latitude_deg=12.978,
        longitude_deg=109.245,
        in_baha_domain=True,
        display_name="Ho Dan 1",
    )

    async def _run():
        with (
            patch("app.bot.flood_formatter.live_weather.get_live_conditions", AsyncMock(return_value=_mock_live_conditions())),
            patch("app.bot.flood_formatter.live_weather.get_live_weather_at", AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name))),
        ):
            r_tel = await bot.broadcast_telemetry_alert({"id": 99, "discharge_rate": 5500.0})
            assert r_tel["sent"] == 1
            r_bul = await bot.broadcast_bulletin_alert({
                "id": 42,
                "alert_level": "LEVEL_3_WARNING",
                "title": "Xả điều tiết khẩn",
                "message": "Kiểm tra vùng trũng bờ Tây CT.01.",
                "discharge_rate": 5500.0,
                "rainfall_24h": 140.0,
                "inundated_area_km2": 58.2,
            })
            assert r_bul["sent"] == 1

    asyncio.run(_run())
    stats = ops_db.get_zalo_ops_stats()
    assert stats["total_alerts_sent"] >= 2
    assert stats["total_broadcasts"] >= 2
    assert stats["last_broadcast"] is not None
    assert len([p for m, p in calls if m == "sendMessage"]) == 2


def test_zalo_poll_408_is_ignored_without_error():
    bot, _, _ = _make_recorded_bot()
    called = 0

    async def timeout_then_stop(method, payload):
        nonlocal called
        called += 1
        if called >= 2:
            bot._stop_event.set()
        raise ZaloApiError(408, "Request timeout")

    bot._custom_api_caller = timeout_then_stop

    async def _run():
        bot._stop_event = asyncio.Event()
        await bot._poll_loop()

    asyncio.run(_run())
    assert called == 2
    assert bot.last_error is None


def test_zalo_api_routes_webhook_secret_and_map_image():
    ops_db.init_db()
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert "zalo_bot_running" in health.json()

        status = client.get("/api/ops/zalo/status")
        assert status.status_code == 200
        data = status.json()
        assert "running" in data and "active_subscribers" in data

        # Ephemeral map image endpoint
        fake_png = b"\x89PNG\r\n\x1a\n" + b"1" * 32
        tok = zalo_bot.store_ephemeral_map_png(fake_png)
        r_img = client.get(f"/api/bot/zalo/map-image/{tok}.png")
        assert r_img.status_code == 200
        assert r_img.headers["content-type"] == "image/png"
        assert r_img.content == fake_png

        r_bad = client.get("/api/bot/zalo/map-image/invalid!.png")
        assert r_bad.status_code == 404
        r_miss = client.get("/api/bot/zalo/map-image/0000000000000000.png")
        assert r_miss.status_code == 404

        with (
            patch.object(config, "ZALO_WEBHOOK_SECRET", "super-secret-zalo-token"),
            patch.object(zalo_bot, "handle_update", AsyncMock()) as mock_handle,
        ):
            r_unauth = client.post("/api/bot/zalo/webhook", json=_zalo_msg_update("zalo_wh", "/start"))
            assert r_unauth.status_code == 401
            mock_handle.assert_not_awaited()

            r_ok = client.post(
                "/api/bot/zalo/webhook",
                json=_zalo_msg_update("zalo_wh", "/start"),
                headers={"X-Bot-Api-Secret-Token": "super-secret-zalo-token"},
            )
            assert r_ok.status_code == 200
            assert r_ok.json() == {"ok": True}
            mock_handle.assert_awaited_once()
