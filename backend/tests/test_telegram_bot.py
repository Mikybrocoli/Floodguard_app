"""Offline unit & integration test suite for the BaHa-FloodGuard Telegram Bot."""

import asyncio
from datetime import datetime, timedelta, timezone
import io
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

_TMP_DB = Path(tempfile.gettempdir()) / f"baha_tg_test_{secrets.token_hex(8)}.db"
os.environ["BAHA_OPS_DB_PATH"] = str(_TMP_DB)
os.environ["BAHA_OPERATOR_API_KEY"] = secrets.token_urlsafe(32)
os.environ["BAHA_EXPERT_ACCESS_PASSWORD"] = secrets.token_urlsafe(16)
os.environ["BAHA_ENABLE_AUTO_SYNC"] = "false"
os.environ["BAHA_ENV"] = "production"
os.environ["BAHA_TELEGRAM_BOT_TOKEN"] = ""

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.bot import flood_formatter, gemini_fallback
from app.bot.map_render import (
    _stitch_xyz_basemap,
    render_local_smooth_overlay_png,
    render_point_flood_map_png,
)
from app.bot.telegram_service import TelegramBlockedError, TelegramBotService
from app.core import config
from app.core.config import OPERATOR_API_KEY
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


def _mock_point_weather(
    lat: float,
    lon: float,
    name: str = "",
    rain_next: float = 125.0,
    rain_last: float = 0.0,
    glofas_q: float = 1450.0,
):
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


def _assert_all_callback_data_valid(reply_markup: dict) -> None:
    for row in (reply_markup or {}).get("inline_keyboard", []):
        for btn in row:
            if "callback_data" in btn:
                raw = btn["callback_data"].encode("utf-8")
                assert len(raw) <= 64, f"callback_data exceeds 64 bytes: {btn['callback_data']!r}"


def test_telegram_subscription_crud_and_status_no_pii():
    with patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB), TestClient(app) as client:
        ops_db.init_db()
        sub = ops_db.upsert_telegram_subscription(
            chat_id=123456789,
            location_name="Xã Hòa Thịnh",
            latitude_deg=12.978,
            longitude_deg=109.245,
            in_baha_domain=True,
            username="secret_citizen",
            display_name="Nguyen Van A",
        )
        assert sub["is_active"] is True
        assert sub["in_baha_domain"] is True
        assert ops_db.get_telegram_subscription(123456789)["location_name"] == "Xã Hòa Thịnh"

        r = client.get("/api/ops/telegram/status")
        assert r.status_code == 200
        body = r.json()
        assert body["active_subscribers"] == 1
        assert body["in_domain_subscribers"] == 1
        assert body["top_areas"][0]["location_name"] == "Xã Hòa Thịnh"
        raw_json = r.text
        assert "123456789" not in raw_json
        assert "secret_citizen" not in raw_json
        assert "Nguyen Van A" not in raw_json

        assert ops_db.deactivate_telegram_subscription(123456789) is True
        assert ops_db.deactivate_telegram_subscription(123456789) is False
        assert ops_db.get_telegram_subscription(123456789)["is_active"] is False
        r2 = client.get("/api/ops/telegram/status")
        assert r2.json()["active_subscribers"] == 0


def test_two_tier_safety_background_watch_dry_and_live_official():
    async def _run():
        with (
            patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
            patch("app.services.live_weather.get_live_conditions", new=AsyncMock(return_value=_mock_live_conditions(glofas_q=120.0, rain_next=12.0))),
            patch("app.services.live_weather.get_live_weather_at", new=AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name, rain_next=12.0, rain_last=0.0, glofas_q=120.0))),
        ):
            ops_db.init_db()
            ops_db.clear_active_dam_telemetry()

            # BACKGROUND_WATCH even when dry -> shows current status (not flooded), NO scenario buttons
            bg_dry = await flood_formatter.inspect_location_two_tier(12.978, 109.245, "Xã Hòa Thịnh")
            assert bg_dry["mode"] == "BACKGROUND_WATCH"
            assert "chưa có Công điện xả đập chính thức" not in bg_dry["text"]
            assert "xả đập gần nhất" in bg_dry["text"].lower()
            assert "EVN SCADA" in bg_dry["text"]
            assert "Tình trạng ngập hiện tại" in bg_dry["text"]
            assert "Hiện không ngập" in bg_dry["text"]
            assert "0,00 m" in bg_dry["text"]
            assert "GloFAS" not in bg_dry["text"]
            _assert_all_callback_data_valid(bg_dry["reply_markup"])
            cbs = [b.get("callback_data", "") for row in bg_dry["reply_markup"]["inline_keyboard"] for b in row]
            assert not any(c.startswith("sim:") for c in cbs)
            assert any(c.startswith("mapz:0|") for c in cbs)
            assert any(c.startswith("rep:") for c in cbs)

            # Verify no web_app zoom button is shown even when PUBLIC_BASE_URL is configured
            with patch.object(config, "PUBLIC_BASE_URL", "https://baha.example.com"):
                bg_https = await flood_formatter.inspect_location_two_tier(12.978, 109.245, "Xã Hòa Thịnh")
                web_btns = [b for row in bg_https["reply_markup"]["inline_keyboard"] for b in row if "web_app" in b]
                assert web_btns == []

            # LIVE_OFFICIAL after recording dam telemetry
            ops_db.record_dam_telemetry(
                {
                    "discharge_rate": 16100.0,
                    "rainfall_24h": 260.0,
                    "tide_level": 1.9,
                    "source_ref": "Công điện EVN/SBH TEST",
                    "ttl_hours": 6.0,
                },
                actor="pytest",
            )
            live_res = await flood_formatter.inspect_location_two_tier(12.978, 109.245, "Xã Hòa Thịnh")
            assert live_res["mode"] == "LIVE_OFFICIAL"
            assert "CẢNH BÁO NGẬP CHÍNH THỨC" in live_res["text"]
            assert "16.100 m³/s" in live_res["text"]
            assert "CT.01" in live_res["text"]
            assert "α=0,06" in live_res["text"] and "α=0,02" in live_res["text"]
            assert flood_formatter.SAFETY_DISCLAIMER_VI in live_res["text"]
            _assert_all_callback_data_valid(live_res["reply_markup"])
            cbs_live = [b.get("callback_data", "") for row in live_res["reply_markup"]["inline_keyboard"] for b in row]
            assert any(c.startswith("mapz:0|") for c in cbs_live)
            assert any(c.startswith("rep:") for c in cbs_live)

    asyncio.run(_run())


def test_out_of_domain_safety_guard():
    async def _run():
        with (
            patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
            patch("app.services.live_weather.get_live_conditions", new=AsyncMock(return_value=_mock_live_conditions())),
            patch("app.services.live_weather.get_live_weather_at", new=AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name, rain_next=18.0))),
        ):
            ops_db.init_db()
            ops_db.record_dam_telemetry(
                {"discharge_rate": 12000.0, "source_ref": "Test", "ttl_hours": 6.0},
                actor="pytest",
            )
            res = await flood_formatter.inspect_location_two_tier(21.0285, 105.8542, "Hà Nội")
            assert res["in_baha_domain"] is False
            assert res["risk_tier"] == "OUT_OF_DOMAIN"
            assert "NGOÀI VÙNG MÔ PHỎNG" in res["text"]
            assert "không có dữ liệu độ sâu ngập để đánh giá an toàn" in res["text"]
            assert "🟢 AN TOÀN" not in res["text"].upper()
            assert "Độ sâu ngập" not in res["text"]
            assert "0,00 m" not in res["text"]
            assert re.search(r"(?<![\d.,])0(?:[.,]0+)?\s*m(?![³m])", res["text"]) is None

    asyncio.run(_run())


def test_nlp_location_gps_and_bounded_zoom_map():
    sent_messages = []
    sent_photos = []
    edited_media = []

    async def fake_api(method: str, payload: dict):
        if method == "sendMessage":
            sent_messages.append(payload)
        return {"ok": True}

    async def fake_photo(chat_id: int, png_bytes: bytes, filename: str, caption: str, reply_markup=None):
        sent_photos.append((chat_id, png_bytes, filename, caption, reply_markup))
        return {"ok": True}

    async def fake_edit_media(chat_id: int, message_id: int, png_bytes: bytes, filename: str, caption: str, reply_markup=None):
        edited_media.append((chat_id, message_id, png_bytes, filename, caption, reply_markup))
        return {"ok": True}

    async def _run():
        with (
            patch("app.bot.map_render._topographic_map", return_value=None),
            patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
            patch("app.services.live_weather.get_live_conditions", new=AsyncMock(return_value=_mock_live_conditions(glofas_q=150.0, rain_next=10.0))),
            patch("app.services.live_weather.get_live_weather_at", new=AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name, rain_next=10.0, rain_last=0.0, glofas_q=150.0))),
            patch("app.bot.telegram_service.ask_gemini_fallback", new=AsyncMock(return_value="UNUSED")) as mock_gem,
        ):
            ops_db.init_db()
            ops_db.clear_active_dam_telemetry()
            bot = TelegramBotService(api_caller=fake_api, photo_caller=fake_photo, media_editor=fake_edit_media)

            # 1) Vietnamese NLP free-text question should NOT call Gemini
            await bot.handle_update({
                "update_id": 1,
                "message": {"chat": {"id": 111}, "from": {"username": "u1"}, "text": "Hòa Thịnh có ngập không?"},
            })
            assert mock_gem.await_count == 0
            assert len(sent_messages) == 1
            assert "Hòa Thịnh" in sent_messages[0]["text"]
            assert "Hiện không ngập" in sent_messages[0]["text"]

            # 2) Legacy scenario button returns clean removal notice
            await bot.handle_update({
                "update_id": 2,
                "callback_query": {
                    "id": "old-sim",
                    "data": "sim:q5000|Hòa Thịnh:12.9780:109.2450",
                    "message": {"chat": {"id": 111}},
                },
            })
            assert "đã được gỡ bỏ" in sent_messages[-1]["text"]

            # 3) GPS location message
            await bot.handle_update({
                "update_id": 3,
                "message": {"chat": {"id": 111}, "from": {"username": "u1"}, "location": {"latitude": 12.978, "longitude": 109.245}},
            })
            assert "Vị trí GPS" in sent_messages[-1]["text"]
            gps_map_cb = next(
                btn["callback_data"]
                for row in sent_messages[-1]["reply_markup"]["inline_keyboard"]
                for btn in row
                if btn.get("callback_data", "").startswith("mapz:0|")
            )

            # 4) Single optimal 6 km map render with NO zoom or web_app buttons
            await bot.handle_update({
                "update_id": 4,
                "callback_query": {
                    "id": "cq-map0",
                    "from": {"username": "u1"},
                    "data": gps_map_cb,
                    "message": {"chat": {"id": 111}, "message_id": 500},
                },
            })
            assert len(sent_photos) == 1
            assert len(edited_media) == 0
            chat_id, png_bytes, fname, caption, kb0 = sent_photos[0]
            assert chat_id == 111 and fname.endswith(".png") and png_bytes.startswith(b"\x89PNG")
            img0 = Image.open(io.BytesIO(png_bytes))
            assert img0.width >= 400 and img0.height >= 240
            assert "Khung 6 km" in caption and "Vị trí GPS bạn gửi" in caption
            _assert_all_callback_data_valid(kb0)
            all_btns = [b for row in kb0["inline_keyboard"] for b in row]
            assert not any("Phóng to" in b.get("text", "") or "Thu nhỏ" in b.get("text", "") for b in all_btns)
            assert not any("web_app" in b for b in all_btns)
            cbs0 = [b["callback_data"] for b in all_btns if "callback_data" in b]
            assert any(c.startswith("rep:") for c in cbs0)
            assert any(c.startswith("sub:") for c in cbs0)

            # 5) Legacy zoom callback still returns the single 6 km map without calling editMessageMedia
            await bot.handle_update({
                "update_id": 5,
                "callback_query": {
                    "id": "cq-map1",
                    "data": "mapz:2|gps:12.9780:109.2450",
                    "message": {"chat": {"id": 111}, "message_id": 500, "photo": [{"file_id": "p1"}]},
                },
            })
            assert len(sent_photos) == 2 and len(edited_media) == 0
            assert "Khung 6 km" in sent_photos[-1][3]

            # 6) Mobile GPS keyboard is persistent + Desktop text GPS fallbacks (raw coords & Google Maps URL)
            assert flood_formatter.build_gps_reply_keyboard()["is_persistent"] is True
            assert TelegramBotService._parse_gps_from_text("nước ngập 1.2 m") is None
            assert TelegramBotService._parse_gps_from_text("nước ngập 1.25 m lúc 10.50") is None

            await bot.handle_update({
                "update_id": 6,
                "message": {"chat": {"id": 222}, "from": {"username": "pc1"}, "text": "12.9780, 109.2450"},
            })
            assert "Vị trí GPS của bạn" in sent_messages[-1]["text"]

            await bot.handle_update({
                "update_id": 7,
                "message": {
                    "chat": {"id": 223},
                    "from": {"username": "pc2"},
                    "text": "https://www.google.com/maps?q=12.9780,109.2450",
                },
            })
            assert "Vị trí GPS của bạn" in sent_messages[-1]["text"]
            assert mock_gem.await_count == 0

            # 7) Flood report awaiting location accepts a Google Maps URL on Desktop/Web
            await bot.handle_update({
                "update_id": 8,
                "message": {"chat": {"id": 224}, "from": {"username": "pc3"}, "text": "/baocao nước ngập 0,8m"},
            })
            assert "link Google Maps" in sent_messages[-1]["text"]
            await bot.handle_update({
                "update_id": 9,
                "message": {
                    "chat": {"id": 224},
                    "from": {"username": "pc3"},
                    "text": "https://www.google.com/maps/@12.9780,109.2450,15z",
                },
            })
            assert "XEM TRƯỚC BÁO CÁO NGẬP LỤT" in sent_messages[-1]["text"]
            assert "12.9780, 109.2450" in sent_messages[-1]["text"]
            assert "Vị trí GPS của bạn" in sent_messages[-1]["text"]

    asyncio.run(_run())


def test_map_centres_and_scale_at_mesh_edge():
    rows, cols = np.indices((100, 120))
    engine = SimpleNamespace(
        H=100, W=120, dx=150., mesh_xmin=0., mesh_ymax=15000.,
        dem_S0=rows, active_fp=cols >= 0, ql1a_mask=cols == 35, exp_mask=rows == 40,
        _wgs_to_utm=SimpleNamespace(transform=lambda lon, lat: (lon, lat)),
    )
    depth = np.where(cols < 35, 0.20, 1.50)
    depth[40:, :35] = 0.

    def map_at(col, row):
        base = Image.new("RGB", (1280, 960), "white")
        base.paste((50, 100, 50), (664, 478, 696, 483))
        with patch("app.bot.map_render._topographic_map", return_value=base) as fetch:
            png = render_point_flood_map_png(engine, depth, 15000 - row * 150, col * 150, "GPS", "Test")
        x, y = col * 150, 15000 - row * 150
        fetch.assert_called_once_with((x - 3000, y - 2250, x + 3000, y + 2250))
        return Image.open(io.BytesIO(png)).convert("RGB")

    west = map_at(30.5, 35.5)
    east = map_at(90.5, 75.5)
    edge = map_at(1.5, 1.5)
    cx, cy = 640, 104 + 480
    for view in (west, east, edge):
        assert view.getpixel((cx, cy)) == (239, 68, 68)
    shallow = west.getpixel((cx + 72, cy))
    deep = east.getpixel((cx + 72, cy))
    assert shallow[2] > shallow[0] and deep[0] > deep[2]
    assert west.getpixel((cx + 40, cy)) != shallow  # Street under the flood tint remains visible.
    # Five native cells span 160 pixels across the 6 km view (1280 px wide).
    assert west.getpixel((cx + 160, cy)) == deep
    assert west.getpixel((cx, cy + 160)) == (255, 255, 255)
    assert edge.getpixel((cx - 80, cy)) != shallow and edge.getpixel((cx, cy - 80)) != shallow
    assert edge.getpixel((cx + 72, cy)) == shallow

    # Smooth local overlay generator for /tg-map
    ov = render_local_smooth_overlay_png(engine, depth, 15000 - 35.5 * 150, 30.5 * 150, width_m=6000, size_px=256)
    assert ov["overlay_data_url"].startswith("data:image/png;base64,")
    assert len(ov["overlay_corners_lonlat"]) == 4
    assert ov["is_flooded_in_box"] is True and ov["max_depth_in_box_m"] >= 1.4

    # Dry grid still renders cleanly and reports is_flooded_in_box=False
    dry_grid = np.zeros((100, 120), dtype=np.float32)
    with patch("app.bot.map_render._topographic_map", return_value=None):
        dry_png = render_point_flood_map_png(engine, dry_grid, 15000 - 35.5 * 150, 30.5 * 150, "GPS", "Dry", width_m=3000)
        assert dry_png.startswith(b"\x89PNG")
    ov_dry = render_local_smooth_overlay_png(engine, dry_grid, 15000 - 35.5 * 150, 30.5 * 150, width_m=6000, size_px=128)
    assert ov_dry["is_flooded_in_box"] is False and ov_dry["max_depth_in_box_m"] == 0.0

    # Parallel XYZ tile stitching produces a crisp (1280, 960) basemap image
    tile_buf = io.BytesIO()
    Image.new("RGB", (256, 256), (220, 232, 240)).save(tile_buf, format="PNG")
    tile_bytes = tile_buf.getvalue()
    req = httpx.Request("GET", "https://example.invalid/tile")
    with patch("httpx.Client.get", return_value=httpx.Response(200, request=req, content=tile_bytes)):
        stitched = _stitch_xyz_basemap((313000.0, 1445000.0, 316000.0, 1447250.0))
        assert stitched is not None and stitched.size == (1280, 960) and stitched.mode == "RGB"


def test_tg_map_endpoints_and_headers():
    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.live_weather.get_live_conditions", new=AsyncMock(return_value=_mock_live_conditions(glofas_q=150.0, rain_next=10.0))),
        patch("app.services.live_weather.get_live_weather_at", new=AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name, rain_next=10.0, rain_last=0.0, glofas_q=150.0))),
        TestClient(app) as client,
    ):
        ops_db.init_db()
        ops_db.clear_active_dam_telemetry()

        r_html = client.get("/tg-map?lat=12.978&lon=109.245&label=Hoa+Thinh")
        assert r_html.status_code == 200
        assert "maxBounds" in r_html.text
        assert "raster-resampling" in r_html.text
        assert "Content-Security-Policy" in r_html.headers
        assert "X-Frame-Options" not in r_html.headers

        r_in = client.get("/api/bot/current-map?lat=12.978&lon=109.245&label=Hoa+Thinh")
        assert r_in.status_code == 200
        d_in = r_in.json()
        assert d_in["in_baha_domain"] is True
        assert d_in["overlay_data_url"].startswith("data:image/png;base64,")
        assert len(d_in["overlay_corners_lonlat"]) == 4
        assert len(d_in["bounds_sw"]) == 2 and len(d_in["bounds_ne"]) == 2

        r_out = client.get("/api/bot/current-map?lat=21.0285&lon=105.8542&label=Ha+Noi")
        assert r_out.status_code == 200
        d_out = r_out.json()
        assert d_out["in_baha_domain"] is False
        assert d_out["risk_tier"] == "OUT_OF_DOMAIN"
        assert d_out["overlay_data_url"] is None


def test_gemini_fallback_and_report_extractor():
    sent_messages = []

    async def fake_api(method: str, payload: dict):
        if method == "sendMessage":
            sent_messages.append(payload)
        return {"ok": True}

    async def _run():
        with (
            patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
            patch("app.services.live_weather.get_live_conditions", new=AsyncMock(return_value=_mock_live_conditions())),
            patch("app.services.live_weather.search_locations_nlp", new=AsyncMock(return_value=[])),
            patch.object(config, "GEMINI_API_KEY", ""),
        ):
            assert await gemini_fallback.ask_gemini_fallback("test", "ctx") is None
            assert await gemini_fallback.extract_flood_report_with_gemini("test") is None

            ops_db.init_db()
            bot = TelegramBotService(api_caller=fake_api)
            await bot.handle_update({
                "update_id": 10,
                "message": {"chat": {"id": 222}, "from": {}, "text": "Vì sao bờ Tây cao tốc hay ngập lâu?"},
            })
            assert len(sent_messages) == 1
            assert "hỏi đáp AI tạm thời" in sent_messages[0]["text"]

        with (
            patch("app.services.ops_db.get_active_dam_telemetry", return_value=None),
            patch("app.services.live_weather.get_live_conditions", new=AsyncMock(return_value=_mock_live_conditions())),
            patch("app.services.live_weather.search_locations_nlp", new=AsyncMock()) as find_place,
            patch.object(config, "GEMINI_API_KEY", "test-key"),
            patch("httpx.AsyncClient.post", new=AsyncMock()) as post,
        ):
            request = httpx.Request("POST", "https://example.invalid/")
            post.return_value = httpx.Response(200, request=request, json={
                "candidates": [{"content": {"parts": [
                    {"thought": True, "text": "INTERNAL"},
                    {"text": "Ví dụ: cống ngang & dòng chảy."},
                ]}}],
            })
            bot = TelegramBotService(api_caller=fake_api)
            await bot.handle_update({
                "update_id": 11,
                "message": {"chat": {"id": 222}, "from": {}, "text": "Tại sao Hòa Thịnh hay ngập lâu?"},
            })
            find_place.assert_not_awaited()
            assert post.await_args.args[0].endswith(f"/models/{config.GEMINI_MODEL}:generateContent")
            assert "cống ngang &amp; dòng chảy" in sent_messages[-1]["text"]

            # Test HTTP 404 automatic model fallback
            post.side_effect = [
                httpx.Response(404, request=request),
                httpx.Response(200, request=request, json={
                    "candidates": [{"content": {"parts": [{"text": "Trả lời từ model dự phòng."}]}}],
                }),
            ]
            with patch.object(config, "GEMINI_MODEL", "nonexistent-model-xyz"):
                fb_ans = await gemini_fallback.ask_gemini_fallback("Nước lên nhanh không?", "ctx")
            assert fb_ans == "Trả lời từ model dự phòng."
            post.side_effect = None

            # Test multimodal JSON flood report extraction
            post.return_value = httpx.Response(200, request=request, json={
                "candidates": [{"content": {"parts": [{
                    "text": json.dumps({
                        "is_flood_report": True,
                        "location_name": "Xã Hòa Thịnh (QL29)",
                        "location_search_query": "Hòa Thịnh",
                        "category": "CULVERT_CLOGGING",
                        "severity": "CRITICAL",
                        "measured_depth_m": 0.55,
                        "summary_vi": "Nước ngập khoảng 0,55 m và tắc cống gần QL29.",
                        "confidence": "HIGH",
                        "reject_reason_vi": "",
                    })
                }]}}],
            })
            extracted = await gemini_fallback.extract_flood_report_with_gemini(
                "Hòa Thịnh ngập nửa mét, cống kẹt rác",
                image_bytes=b"\xff\xd8\xff\xe0fakejpeg",
            )
            assert extracted is not None
            assert extracted["is_flood_report"] is True
            assert extracted["category"] == "CULVERT_CLOGGING"
            assert extracted["severity"] == "CRITICAL"
            assert extracted["measured_depth_m"] == 0.55
            req_parts = post.call_args.kwargs["json"]["contents"][0]["parts"]
            assert any("inline_data" in p for p in req_parts)

            # Test WebGIS spam triage classifier
            post.return_value = httpx.Response(200, request=request, json={
                "candidates": [{"content": {"parts": [{
                    "text": json.dumps({"verdict": "SPAM", "reason_vi": "Tin nhắn thử nghiệm vô nghĩa."})
                }]}}],
            })
            triage = await gemini_fallback.classify_incident_spam_with_gemini({
                "location_name": "Tuy Hòa",
                "category": "FLOOD_DEPTH",
                "severity": "INFO",
                "measured_depth_m": None,
                "reporter_name": "User",
                "description": "test alo 123",
            })
            assert triage == {"verdict": "SPAM", "reason_vi": "Tin nhắn thử nghiệm vô nghĩa."}

    asyncio.run(_run())


def test_citizen_flood_report_unblocked_and_webgis_ai_filter():
    sent_messages = []
    created_photo_paths = []

    async def fake_api(method: str, payload: dict):
        if method == "sendMessage":
            sent_messages.append(payload)
        return {"ok": True}

    async def fake_downloader(file_id: str):
        return b"\xff\xd8\xff\xe0" + b"J" * 128

    async def _run():
        with (
            patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
            patch.object(config, "GEMINI_API_KEY", ""),
            TestClient(app) as client,
        ):
            ops_db.init_db()
            assert ops_db.list_incidents() == []

            bot = TelegramBotService(api_caller=fake_api, file_downloader=fake_downloader)

            # 1) Text-only /baocao works EVEN WITHOUT GEMINI_API_KEY; asks whether to add photo
            await bot.handle_update({
                "update_id": 100,
                "message": {
                    "chat": {"id": 987654321},
                    "from": {"first_name": "Anh", "last_name": "Bình", "username": "anhbinh"},
                    "text": "/baocao Hòa Thịnh nước ngập ngang đầu gối 0,5m",
                },
            })
            preview1 = sent_messages[-1]
            assert "XEM TRƯỚC BÁO CÁO NGẬP LỤT" in preview1["text"]
            assert "Gửi thêm ảnh" in json.dumps(preview1["reply_markup"], ensure_ascii=False)
            assert ops_db.list_incidents() == []
            _assert_all_callback_data_valid(preview1["reply_markup"])
            add_photo_cb = next(
                b["callback_data"]
                for row in preview1["reply_markup"]["inline_keyboard"]
                for b in row
                if b["callback_data"].startswith("rep_add_photo:")
            )

            # User taps "Gửi thêm ảnh hiện trường" -> sends photo -> updated preview -> confirms
            await bot.handle_update({
                "update_id": 101,
                "callback_query": {"id": "cq-addp", "data": add_photo_cb, "message": {"chat": {"id": 987654321}}},
            })
            assert "ảnh chụp hiện trường" in sent_messages[-1]["text"]
            await bot.handle_update({
                "update_id": 102,
                "message": {
                    "chat": {"id": 987654321},
                    "from": {"first_name": "Anh", "last_name": "Bình"},
                    "photo": [{"file_id": "p_ht", "file_size": 256}],
                },
            })
            preview1b = sent_messages[-1]
            assert "Đã đính kèm 1 ảnh" in preview1b["text"]
            ok_cb1 = next(
                b["callback_data"]
                for row in preview1b["reply_markup"]["inline_keyboard"]
                for b in row
                if b["callback_data"].startswith("rep_ok:")
            )
            await bot.handle_update({
                "update_id": 103,
                "callback_query": {"id": "cq-ok1", "data": ok_cb1, "message": {"chat": {"id": 987654321}}},
            })
            assert "ĐÃ GỬI BÁO CÁO" in sent_messages[-1]["text"]
            items1 = client.get("/api/ops/incidents", headers={"X-API-Key": OPERATOR_API_KEY}).json()["items"]
            assert len(items1) == 1
            inc1 = items1[0]
            assert inc1["status"] == "OPEN"
            assert inc1["ai_triage_status"] == "UNCHECKED"
            assert inc1["measured_depth_m"] == 0.5
            assert inc1["photo_url"].startswith("/api/ops/incidents/photos/")
            assert "987654321" not in json.dumps(inc1, ensure_ascii=False)
            photo_fname = inc1["photo_url"].rsplit("/", 1)[-1]
            created_photo_paths.append(config.INCIDENT_PHOTOS_DIR / photo_fname)
            r_img = client.get(inc1["photo_url"], headers={"X-API-Key": OPERATOR_API_KEY})
            assert r_img.status_code == 200 and r_img.content.startswith(b"\xff\xd8\xff\xe0")

            # 2) Photo-only report asks whether to add description -> user adds "nước ngập hơn 1 mét" -> depth 1.0
            await bot.handle_update({
                "update_id": 104,
                "message": {"chat": {"id": 555666}, "from": {"first_name": "Chị Lan"}, "location": {"latitude": 13.0850, "longitude": 109.3050}},
            })
            await bot.handle_update({
                "update_id": 105,
                "message": {
                    "chat": {"id": 555666},
                    "from": {"first_name": "Chị Lan"},
                    "photo": [{"file_id": "p_th", "file_size": 256}],
                },
            })
            preview2 = sent_messages[-1]
            assert "Nhập thêm mô tả" in json.dumps(preview2["reply_markup"], ensure_ascii=False)
            add_text_cb = next(
                b["callback_data"]
                for row in preview2["reply_markup"]["inline_keyboard"]
                for b in row
                if b["callback_data"].startswith("rep_add_text:")
            )
            await bot.handle_update({
                "update_id": 106,
                "callback_query": {"id": "cq-addt", "data": add_text_cb, "message": {"chat": {"id": 555666}}},
            })
            await bot.handle_update({
                "update_id": 107,
                "message": {"chat": {"id": 555666}, "from": {"first_name": "Chị Lan"}, "text": "nước ngập hơn 1 mét"},
            })
            preview2b = sent_messages[-1]
            assert "1,00 m" in preview2b["text"]
            ok_cb2 = next(
                b["callback_data"]
                for row in preview2b["reply_markup"]["inline_keyboard"]
                for b in row
                if b["callback_data"].startswith("rep_ok:")
            )
            await bot.handle_update({
                "update_id": 108,
                "callback_query": {"id": "cq-ok2", "data": ok_cb2, "message": {"chat": {"id": 555666}}},
            })
            items2 = client.get("/api/ops/incidents", headers={"X-API-Key": OPERATOR_API_KEY}).json()["items"]
            assert len(items2) == 2
            created_photo_paths.append(config.INCIDENT_PHOTOS_DIR / items2[0]["photo_url"].rsplit("/", 1)[-1])
            assert items2[0]["measured_depth_m"] == 1.0 and items2[0]["severity"] == "CRITICAL"

            # 3) Exact Screenshot 2 scenario: rep:13.0850:109.3050 -> photo + "nước ngập hơn 1 mét" without Gemini
            bot_fresh = TelegramBotService(api_caller=fake_api, file_downloader=fake_downloader)
            await bot_fresh.handle_update({
                "update_id": 109,
                "callback_query": {
                    "id": "cq-rep-th",
                    "data": "rep:13.0850:109.3050",
                    "message": {"chat": {"id": 777888}},
                },
            })
            assert "TP. Tuy Hòa &amp; Trạm Phú Lâm" in sent_messages[-1]["text"]
            await bot_fresh.handle_update({
                "update_id": 110,
                "message": {
                    "chat": {"id": 777888},
                    "from": {"first_name": "Anh Tuấn"},
                    "photo": [{"file_id": "p_s2", "file_size": 256}],
                    "caption": "nước ngập hơn 1 mét",
                },
            })
            preview3 = sent_messages[-1]
            assert "XEM TRƯỚC BÁO CÁO NGẬP LỤT" in preview3["text"]
            assert "1,00 m" in preview3["text"]
            no_cb = next(
                b["callback_data"]
                for row in preview3["reply_markup"]["inline_keyboard"]
                for b in row
                if b["callback_data"].startswith("rep_no:")
            )
            await bot_fresh.handle_update({
                "update_id": 111,
                "callback_query": {"id": "cq-no", "data": no_cb, "message": {"chat": {"id": 777888}}},
            })
            assert "Đã hủy bản nháp" in sent_messages[-1]["text"]
            assert len(ops_db.list_incidents()) == 2

            # 4) Path traversal guard on incident photos
            assert client.get("/api/ops/incidents/photos/..%2Fsecret.jpg", headers={"X-API-Key": OPERATOR_API_KEY}).status_code == 404
            assert client.get("/api/ops/incidents/photos/nothex.jpg", headers={"X-API-Key": OPERATOR_API_KEY}).status_code == 404

            # 5) Create a spam-like incident too, then test WebGIS AI spam filter endpoint
            r_spam = client.post(
                "/api/ops/incidents",
                json={
                    "location_name": "Tuy Hòa",
                    "latitude_deg": 13.085,
                    "longitude_deg": 109.305,
                    "category": "FLOOD_DEPTH",
                    "severity": "INFO",
                    "measured_depth_m": None,
                    "reporter_name": "Spammer",
                    "description": "alo test 123456 spam",
                },
            )
            assert r_spam.status_code == 201
            assert client.post("/api/ops/incidents/ai-filter", json={"only_unchecked": True}).status_code == 401
            assert client.post(
                "/api/ops/incidents/ai-filter",
                headers={"X-API-Key": OPERATOR_API_KEY},
                json={"only_unchecked": True},
            ).status_code == 503

            async def _fake_triage(inc, image_bytes=None, image_mime="image/jpeg"):
                if "alo test" in str(inc.get("description", "")):
                    return {"verdict": "SPAM", "reason_vi": "Tin nhắn thử nghiệm vô nghĩa."}
                return {"verdict": "VALID", "reason_vi": "Có mô tả/ảnh ngập hợp lệ."}

            with (
                patch.object(config, "GEMINI_API_KEY", "test-key"),
                patch("app.api.routes.classify_incident_spam_with_gemini", side_effect=_fake_triage),
            ):
                r_flt = client.post(
                    "/api/ops/incidents/ai-filter",
                    headers={"X-API-Key": OPERATOR_API_KEY},
                    json={"only_unchecked": True, "auto_resolve_spam": False},
                )
            assert r_flt.status_code == 200
            flt = r_flt.json()
            assert flt["scanned"] == 3 and flt["valid_count"] == 2 and flt["spam_count"] == 1
            after_items = client.get("/api/ops/incidents", headers={"X-API-Key": OPERATOR_API_KEY}).json()["items"]
            spam_row = next(i for i in after_items if "alo test" in i["description"])
            assert spam_row["ai_triage_status"] == "SPAM"
            assert "thử nghiệm" in spam_row["ai_triage_reason"]
            valid_row = next(i for i in after_items if i["id"] == inc1["id"])
            assert valid_row["ai_triage_status"] == "VALID"

    try:
        asyncio.run(_run())
    finally:
        for p in created_photo_paths:
            if p.exists():
                try:
                    p.unlink()
                except OSError:
                    pass


def test_push_alerts_antispam_escalation_and_webgis_hooks():
    sent_log = []

    async def fake_api(method: str, payload: dict):
        if method == "sendMessage":
            if int(payload["chat_id"]) == 999:
                raise TelegramBlockedError("blocked")
            sent_log.append(payload)
        return {"ok": True}

    async def _run_antispam():
        with (
            patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
            patch("app.services.live_weather.get_live_weather_at", new=AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name, rain_next=140.0))),
        ):
            ops_db.init_db()
            ops_db.clear_active_dam_telemetry()
            ops_db.upsert_telegram_subscription(501, "Xã Hòa Thịnh", 12.978, 109.245, True)
            ops_db.upsert_telegram_subscription(999, "Blocked User", 13.085, 109.305, True)
            bot = TelegramBotService(api_caller=fake_api)

            t0 = datetime(2026, 12, 21, 10, 0, tzinfo=timezone.utc)
            res1 = await bot.check_and_notify_early_rain(now_utc=t0)
            assert res1["sent"] == 1 and res1["failed"] == 1
            assert ops_db.get_telegram_subscription(999)["is_active"] is False

            res2 = await bot.check_and_notify_early_rain(now_utc=t0 + timedelta(hours=2))
            assert res2["sent"] == 0

            res3 = await bot.check_and_notify_early_rain(now_utc=t0 + timedelta(hours=7))
            assert res3["sent"] == 1

            sub = ops_db.get_telegram_subscription(501)
            assert bot.should_send_alert(sub, "EARLY_RAIN", "LEVEL_3_WARNING", "rain:esc", now_utc=t0 + timedelta(hours=7, minutes=30)) is True
            assert bot.should_send_alert(sub, "OFFICIAL_TELEMETRY", "HIGH", "tel:42", now_utc=t0 + timedelta(hours=7, minutes=10)) is True

    asyncio.run(_run_antispam())

    route_sent = []
    scheduled_tel = []
    scheduled_bul = []

    async def route_fake_api(method: str, payload: dict):
        if method == "sendMessage":
            route_sent.append(payload)
        return {"ok": True}

    hook_bot = TelegramBotService(api_caller=route_fake_api)
    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.live_weather.get_live_conditions", new=AsyncMock(return_value=_mock_live_conditions())),
        patch("app.services.live_weather.get_live_weather_at", new=AsyncMock(side_effect=lambda lat, lon, name="": _mock_point_weather(lat, lon, name))),
        patch.object(hook_bot, "schedule_telemetry_alert", side_effect=scheduled_tel.append),
        patch.object(hook_bot, "schedule_bulletin_alert", side_effect=scheduled_bul.append),
        patch("app.api.routes.telegram_bot", hook_bot),
        TestClient(app) as client,
    ):
        headers = {"X-API-Key": OPERATOR_API_KEY}
        rt = client.post(
            "/api/ops/telemetry",
            headers=headers,
            json={"discharge_rate": 9500.0, "rainfall_24h": 200.0, "tide_level": 1.7, "source_ref": "Hook Test SBH"},
        )
        assert rt.status_code == 201
        rb = client.post(
            "/api/ops/bulletins",
            headers=headers,
            json={
                "author": "Trực ban Test",
                "alert_level": "LEVEL_3_WARNING",
                "title": "Bản tin lũ lớn thử nghiệm",
                "message": "Theo dõi mực nước sông Ba.",
                "discharge_rate": 9500.0,
                "rainfall_24h": 200.0,
                "tide_level": 1.7,
                "infra_state": "S2",
                "culvert_alpha": 0.06,
                "inundated_area_km2": 72.5,
                "west_p95_delta_h_m": 0.14,
                "road_impassable_pct": 12.3,
            },
        )
        assert rb.status_code == 201
        assert len(scheduled_tel) == 1
        assert len(scheduled_bul) == 1

        async def _run_broadcasts():
            res_t = await hook_bot.broadcast_telemetry_alert(scheduled_tel[0])
            res_b = await hook_bot.broadcast_bulletin_alert(scheduled_bul[0])
            assert res_t["sent"] == 1 and res_b["sent"] == 1
            assert len(route_sent) == 2

        asyncio.run(_run_broadcasts())

        rs = client.get("/api/ops/telegram/status")
        assert rs.status_code == 200
        assert rs.json()["total_broadcasts"] >= 3
        assert rs.json()["last_broadcast"] is not None


def test_telegram_startup_retries_after_connect_error():
    calls = []

    async def fake_api(method, payload):
        calls.append(method)
        if method == "getMe":
            if calls.count("getMe") == 1:
                raise httpx.ConnectError("")
            return {"username": "baha_retry_bot"}
        if method == "setMyCommands":
            return True
        if method == "getUpdates":
            await asyncio.sleep(0.05)
            return []
        return {}

    async def _run():
        bot = TelegramBotService(api_caller=fake_api)
        with patch.object(config, "TELEGRAM_ENABLED", True), patch.object(config, "TELEGRAM_BOT_TOKEN", "dummy-token"):
            try:
                await bot.start()
                assert not bot.is_running
                assert bot.last_error == "ConnectError"
                assert bot._init_retry_task is not None
                bot._init_retry_task.cancel()
                try:
                    await bot._init_retry_task
                except asyncio.CancelledError:
                    pass
                await bot._init_retry_loop(initial_delay_s=0.01)
                assert bot.is_running
                assert bot.bot_username == "baha_retry_bot"
                assert bot.last_error is None
            finally:
                await bot.stop()
            assert not bot.is_running
            assert bot._init_retry_task is None

    asyncio.run(_run())


if __name__ == "__main__":
    try:
        test_telegram_subscription_crud_and_status_no_pii()
        print("1. Subscription CRUD & no-PII status OK")
        test_two_tier_safety_background_watch_dry_and_live_official()
        print("2. Two-tier safety (dry current status & LIVE_OFFICIAL) OK")
        test_out_of_domain_safety_guard()
        print("3. OUT_OF_DOMAIN safety guard OK")
        test_nlp_location_gps_and_bounded_zoom_map()
        test_map_centres_and_scale_at_mesh_edge()
        print("4. Vietnamese NLP, GPS & bounded smooth zoom maps OK")
        test_tg_map_endpoints_and_headers()
        print("5. Interactive /tg-map & /api/bot/current-map OK")
        test_gemini_fallback_and_report_extractor()
        print("6. Gemini fallback & multimodal report extractor OK")
        test_citizen_flood_report_unblocked_and_webgis_ai_filter()
        print("7. Unblocked citizen report + photo/desc prompt + WebGIS AI spam filter OK")
        test_push_alerts_antispam_escalation_and_webgis_hooks()
        print("8. Anti-spam 6h, escalation, blocked auto-deactivation & WebGIS hooks OK")
        test_telegram_startup_retries_after_connect_error()
        print("9. Startup retry after ConnectError OK")
        print("ALL_TELEGRAM_BOT_TESTS_PASSED")
    finally:
        for suffix in ("", "-wal", "-shm"):
            p = Path(f"{_TMP_DB}{suffix}")
            if p.exists():
                try:
                    p.unlink()
                except OSError:
                    pass
