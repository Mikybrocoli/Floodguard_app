"""Offline tests for resilient live weather fallback (Open-Meteo batch, MET Norway, EVN SCADA & Bot formatter)."""

import asyncio
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import secrets
import sys
import tempfile
from unittest.mock import AsyncMock, patch

import httpx

_TMP_DB = Path(tempfile.gettempdir()) / f"baha_wx_test_{secrets.token_hex(8)}.db"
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

from app.bot import flood_formatter
from app.services import evn_scada, live_weather, ops_db


def _open_meteo_payload(anchor: datetime, rain_past: float = 1.0, rain_future: float = 2.0, wind: float = 15.0):
    start_ts = int(anchor.timestamp()) - 48 * 3600
    times = [start_ts + i * 3600 for i in range(97)]
    rain = [rain_past if i <= 48 else rain_future for i in range(97)]
    winds = [wind] * 97
    return {
        "current": {"temperature_2m": 25.4, "relative_humidity_2m": 82.0, "precipitation": rain_future},
        "hourly": {"time": times, "precipitation": rain, "wind_speed_10m": winds},
    }


def _met_norway_payload(anchor: datetime, rain_1h: float = 1.5, wind_ms: float = 5.0):
    ts = []
    for i in range(26):
        dt = anchor + timedelta(hours=i)
        ts.append({
            "time": dt.isoformat().replace("+00:00", "Z"),
            "data": {
                "instant": {
                    "details": {
                        "air_temperature": 23.5,
                        "relative_humidity": 91.2,
                        "wind_speed": wind_ms,
                    }
                },
                "next_1_hours": {"details": {"precipitation_amount": rain_1h}},
                "next_6_hours": {"details": {"precipitation_amount": rain_1h * 6.0}},
            },
        })
    return {"properties": {"timeseries": ts}}


def _fake_evn_payload(now: datetime):
    return {
        "available": True,
        "sbh": {
            "reservoir_id": "27",
            "reservoir_name": "Sông Ba Hạ",
            "sum_qx_m3s": 0.0,
            "qve_m3s": 26.0,
            "obs_time_raw": "26/12 14:00",
        },
        "song_hinh": {
            "reservoir_id": "71",
            "reservoir_name": "Sông Hinh",
            "sum_qx_m3s": 0.0,
            "qve_m3s": 55.03,
            "obs_time_raw": "26/12 13:00",
        },
        "total_release_m3s": 0.0,
        "routed_confluence_m3s": 0.0,
        "total_inflow_m3s": 81.03,
        "latest_obs_time": now.isoformat(),
        "sync_info": "Đồng bộ lúc: 15:05 26/12",
        "fetched_at": now.isoformat(),
        "error": None,
    }


def _make_client_factory(transport: httpx.MockTransport):
    real_async_client = httpx.AsyncClient

    def _factory(*args, **kwargs):
        kwargs["transport"] = transport
        return real_async_client(*args, **kwargs)

    return _factory


def test_single_9point_open_meteo_batch():
    now = datetime.now(timezone.utc)
    anchor = now.replace(minute=0, second=0, microsecond=0)
    local_day = now.astimezone(evn_scada.TZ_ICT).date().isoformat()
    om_calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "api.open-meteo.com/v1/forecast" in url:
            om_calls.append(url)
            return httpx.Response(200, json=[_open_meteo_payload(anchor) for _ in live_weather._ALL_WEATHER_POINTS])
        if "flood-api.open-meteo.com" in url:
            return httpx.Response(200, json=[
                {"daily": {"time": [local_day], "river_discharge": [210.0]}},
                {"daily": {"time": [local_day], "river_discharge": [240.0]}},
            ])
        if "marine-api.open-meteo.com" in url:
            return httpx.Response(200, json={"hourly": {"time": [int(anchor.timestamp())], "sea_level_height_msl": [0.12]}})
        return httpx.Response(404)

    async def _run():
        with (
            patch.object(live_weather.httpx, "AsyncClient", _make_client_factory(httpx.MockTransport(handler))),
            patch.object(evn_scada, "fetch_latest_evn_scada_safe", new=AsyncMock(return_value=_fake_evn_payload(now))),
            patch.object(ops_db, "record_scada_snapshot"),
            patch.object(ops_db, "list_scada_history", return_value=[]),
        ):
            return await live_weather._fetch_from_open_meteo()

    res = asyncio.run(_run())
    assert len(om_calls) == 1, f"Expected 1 Open-Meteo batch call, got {len(om_calls)}"
    assert res["source_mode"] == "live_open_meteo"
    assert res["is_stale"] is False
    assert len(res["stations"]) == 4
    assert len(res["subzones_8"]) == 8
    assert res["discharge_source"] == "evn_scada"
    assert res["evn_scada"]["available"] is True
    assert res["stations"][0]["rain_last_24h_mm"] == 24.0
    assert res["stations"][0]["rain_next_24h_mm"] == 48.0


def test_open_meteo_429_falls_back_to_met_norway_and_keeps_evn_scada():
    now = datetime.now(timezone.utc)
    anchor = now.replace(minute=0, second=0, microsecond=0)

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "api.open-meteo.com/v1/forecast" in url:
            return httpx.Response(429, json={"error": True, "reason": "rate limit"})
        if "api.met.no" in url:
            assert "BaHaFloodGuard" in request.headers.get("user-agent", "")
            return httpx.Response(200, json=_met_norway_payload(anchor, rain_1h=1.5, wind_ms=5.0))
        if "flood-api.open-meteo.com" in url or "marine-api.open-meteo.com" in url:
            return httpx.Response(429)
        return httpx.Response(404)

    async def _run():
        with (
            patch.object(live_weather.httpx, "AsyncClient", _make_client_factory(httpx.MockTransport(handler))),
            patch.object(evn_scada, "fetch_latest_evn_scada_safe", new=AsyncMock(return_value=_fake_evn_payload(now))),
            patch.object(ops_db, "record_scada_snapshot"),
            patch.object(ops_db, "list_scada_history", return_value=[]),
        ):
            return await live_weather._fetch_from_open_meteo()

    res = asyncio.run(_run())
    assert res["source_mode"] == "live_open_meteo"
    assert res["is_stale"] is False
    assert res["discharge_source"] == "evn_scada"
    assert res["evn_scada"]["available"] is True
    assert "MET Norway" in res["provider"]
    assert res["stations"][0]["rain_next_24h_mm"] == 36.0
    assert res["stations"][0]["wind_max_kmh"] == 18.0  # 5.0 m/s * 3.6
    assert res["stations"][0]["rain_last_24h_mm"] == 0.0


def test_both_weather_fail_still_preserves_evn_scada():
    now = datetime.now(timezone.utc)

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "api.met.no" in url:
            return httpx.Response(503)
        return httpx.Response(429)

    async def _run():
        with (
            patch.object(live_weather.httpx, "AsyncClient", _make_client_factory(httpx.MockTransport(handler))),
            patch.object(evn_scada, "fetch_latest_evn_scada_safe", new=AsyncMock(return_value=_fake_evn_payload(now))),
            patch.object(ops_db, "record_scada_snapshot"),
            patch.object(ops_db, "list_scada_history", return_value=[]),
        ):
            return await live_weather._fetch_from_open_meteo()

    res = asyncio.run(_run())
    assert res["source_mode"] == "live_open_meteo"
    assert res["is_stale"] is False
    assert res["discharge_source"] == "evn_scada"
    assert res["evn_scada"]["available"] is True
    assert res["effective_discharge_m3s"] == 0.0
    assert "chưa cập nhật mưa" in res["provider"]
    assert "HTTP 429" in res["source_note"]


def test_point_weather_429_falls_back_to_met_norway():
    now = datetime.now(timezone.utc)
    anchor = now.replace(minute=0, second=0, microsecond=0)
    live_weather._POINT_WEATHER_CACHE.clear()

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "api.open-meteo.com/v1/forecast" in url:
            return httpx.Response(429)
        if "api.met.no" in url:
            return httpx.Response(200, json=_met_norway_payload(anchor, rain_1h=2.0, wind_ms=4.0))
        return httpx.Response(429)

    async def _run():
        with patch.object(live_weather.httpx, "AsyncClient", _make_client_factory(httpx.MockTransport(handler))):
            return await live_weather.get_live_weather_at(13.085, 109.305, name="TP. Tuy Hòa")

    res = asyncio.run(_run())
    assert res["source_mode"] == "live_open_meteo"
    assert "MET Norway" in res["provider"]
    assert res["rain_next_24h_mm"] == 48.0
    assert res["wind_max_kmh"] == 14.4
    assert res["temperature_c"] == 23.5
    assert res["humidity_pct"] == 91.0
    assert "HTTP 429" in res["source_note"]


def test_bot_formatter_shows_evn_scada_in_background_watch():
    ops_db.init_db()
    now = datetime.now(timezone.utc)
    fake_live = {
        "source_mode": "live_open_meteo",
        "is_stale": False,
        "provider": "EVN SCADA + MET Norway (dự phòng)",
        "glofas_cung_son_m3s": 0.0,
        "glofas_tuy_hoa_m3s": 0.0,
        "effective_discharge_m3s": 0.0,
        "discharge_source": "evn_scada",
        "evn_scada": _fake_evn_payload(now),
        "tide_msl_m": None,
        "tide_source": "fallback_1.4m",
        "stations": [
            {"id": "Tuy_Hoa", "name": "TP. Tuy Hòa", "rain_last_24h_mm": 0.0, "rain_next_24h_mm": 12.0, "wind_max_kmh": 14.0}
        ],
        "suggested_inputs": {"discharge_rate": 0.0, "rainfall_24h": 12.0, "rainfall_last_24h": 0.0, "tide_level": 1.4},
    }
    fake_pt = {
        "rain_last_24h_mm": 0.0,
        "rain_next_24h_mm": 12.0,
        "wind_max_kmh": 14.0,
        "tide_level_m": 1.4,
        "glofas_discharge_m3s": None,
    }

    async def _run():
        with (
            patch.object(live_weather, "get_live_conditions", new=AsyncMock(return_value=fake_live)),
            patch.object(live_weather, "get_live_weather_at", new=AsyncMock(return_value=fake_pt)),
            patch.object(ops_db, "get_active_dam_telemetry", return_value=None),
        ):
            loc = await flood_formatter.inspect_location_two_tier(13.085, 109.305, "TP. Tuy Hòa & Trạm Phú Lâm")
            ov = await flood_formatter.build_basin_overview_reply()
            return loc, ov

    loc, ov = asyncio.run(_run())
    assert loc["mode"] == "BACKGROUND_WATCH"
    assert "chưa có Công điện xả đập chính thức" not in loc["text"]
    assert "EVN SCADA trực tuyến" in loc["text"]
    assert "SBH xả <b>0,0</b>" in loc["text"]
    assert "26,0" in loc["text"] and "55,0" in loc["text"]
    assert "Đồng bộ lúc: 15:05 26/12" in loc["text"]
    assert "GloFAS" not in loc["text"]
    assert "Đồng bộ lúc: 15:05 26/12" in ov["text"]


def test_bot_formatter_shows_latest_scada_history_when_live_evn_missing():
    ops_db.init_db()
    hist_iso = (datetime.now(timezone.utc) - timedelta(hours=12)).astimezone(evn_scada.TZ_ICT).isoformat()
    hist_rows = [
        {
            "reservoir_id": "27",
            "reservoir_name": "Sông Ba Hạ",
            "obs_datetime_iso": hist_iso,
            "htl_m": 104.9,
            "hdbt_m": 105.0,
            "hc_m": 101.0,
            "qve_m3s": 40.0,
            "sum_qx_m3s": 100.0,
            "qxt_m3s": 100.0,
            "qxm_m3s": 0.0,
            "ncxs": 1,
            "ncxm": 0,
            "qc_flag": "OK",
        },
        {
            "reservoir_id": "71",
            "reservoir_name": "Sông Hinh",
            "obs_datetime_iso": hist_iso,
            "htl_m": 208.9,
            "hdbt_m": 209.0,
            "hc_m": 196.0,
            "qve_m3s": 50.0,
            "sum_qx_m3s": 25.0,
            "qxt_m3s": 0.0,
            "qxm_m3s": 25.0,
            "ncxs": 0,
            "ncxm": 1,
            "qc_flag": "OK",
        },
    ]
    fake_live = {
        "source_mode": "live_open_meteo",
        "is_stale": False,
        "provider": "Open-Meteo",
        "glofas_cung_son_m3s": 133.0,
        "glofas_tuy_hoa_m3s": 149.0,
        "effective_discharge_m3s": 133.0,
        "discharge_source": "glofas",
        "evn_scada": evn_scada._empty_result("ConnectTimeout"),
        "tide_msl_m": None,
        "tide_source": "fallback_1.4m",
        "stations": [
            {"id": "Tuy_Hoa", "name": "TP. Tuy Hòa", "rain_last_24h_mm": 0.0, "rain_next_24h_mm": 0.0, "wind_max_kmh": 14.0}
        ],
        "suggested_inputs": {"discharge_rate": 133.0, "rainfall_24h": 0.0, "rainfall_last_24h": 0.0, "tide_level": 1.4},
    }
    fake_pt = {
        "rain_last_24h_mm": 0.0,
        "rain_next_24h_mm": 0.0,
        "wind_max_kmh": 14.0,
        "tide_level_m": 1.4,
        "glofas_discharge_m3s": 133.0,
    }

    async def _run():
        with (
            patch.object(live_weather, "get_live_conditions", new=AsyncMock(return_value=fake_live)),
            patch.object(live_weather, "get_live_weather_at", new=AsyncMock(return_value=fake_pt)),
            patch.object(ops_db, "get_active_dam_telemetry", return_value=None),
            patch.object(ops_db, "list_scada_history", return_value=hist_rows),
        ):
            loc = await flood_formatter.inspect_location_two_tier(13.085, 109.305, "TP. Tuy Hòa & Trạm Phú Lâm")
            ov = await flood_formatter.build_basin_overview_reply()
            return loc, ov

    loc, ov = asyncio.run(_run())
    assert loc["mode"] == "BACKGROUND_WATCH"
    assert "chưa có Công điện xả đập chính thức" not in loc["text"]
    assert "Xả đập gần nhất (EVN SCADA" in loc["text"]
    assert "SBH xả <b>100,0</b>" in loc["text"]
    assert "Sông Hinh xả <b>25,0 m³/s</b>" in loc["text"]
    assert "Hợp lưu ước tính <b>120,0 m³/s</b>" in loc["text"]
    assert "GloFAS" not in loc["text"]
    assert "Xả đập gần nhất (EVN SCADA" in ov["text"]
    assert "GloFAS" not in ov["text"]


def test_postgres_dsn_normalization():
    raw_special = '  "postgres://postgres.cepowcvtwepotejxikdc:p@ss#1?2/3@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require"  '
    norm = ops_db._normalize_postgres_dsn(raw_special)
    assert norm == "postgresql://postgres.cepowcvtwepotejxikdc:p%40ss%231%3F2%2F3@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require"
    already_encoded = "postgresql://postgres.abc:p%40ss%23word@aws-0-eu-west-1.pooler.supabase.com:5432/postgres"
    assert ops_db._normalize_postgres_dsn(already_encoded) == already_encoded


def test_evn_scada_history_fallback_when_direct_times_out():
    now_utc = datetime.now(timezone.utc)
    fresh_iso = (now_utc - timedelta(hours=1)).astimezone(evn_scada.TZ_ICT).isoformat()
    stale_iso = (now_utc - timedelta(hours=10)).astimezone(evn_scada.TZ_ICT).isoformat()
    fresh_rows = [
        {
            "reservoir_id": "27",
            "reservoir_name": "Sông Ba Hạ",
            "obs_datetime_iso": fresh_iso,
            "htl_m": 104.9,
            "hdbt_m": 105.0,
            "hc_m": 101.0,
            "qve_m3s": 40.0,
            "sum_qx_m3s": 100.0,
            "qxt_m3s": 100.0,
            "qxm_m3s": 0.0,
            "ncxs": 1,
            "ncxm": 0,
            "qc_flag": "OK",
        },
        {
            "reservoir_id": "71",
            "reservoir_name": "Sông Hinh",
            "obs_datetime_iso": fresh_iso,
            "htl_m": 208.9,
            "hdbt_m": 209.0,
            "hc_m": 196.0,
            "qve_m3s": 50.0,
            "sum_qx_m3s": 25.0,
            "qxt_m3s": 0.0,
            "qxm_m3s": 25.0,
            "ncxs": 0,
            "ncxm": 1,
            "qc_flag": "OK",
        },
    ]
    stale_rows = [{**fresh_rows[0], "obs_datetime_iso": stale_iso}]
    assert evn_scada.build_evn_scada_from_history(stale_rows, max_age_hours=6.0, now_utc=now_utc) is None

    def handler(request: httpx.Request) -> httpx.Response:
        if "api.met.no" in str(request.url):
            return httpx.Response(200, json=_met_norway_payload(now_utc.replace(minute=0, second=0, microsecond=0)))
        return httpx.Response(429)

    async def _run():
        with (
            patch.object(live_weather.httpx, "AsyncClient", _make_client_factory(httpx.MockTransport(handler))),
            patch.object(
                evn_scada,
                "fetch_latest_evn_scada_safe",
                new=AsyncMock(return_value=evn_scada._empty_result("ConnectTimeout")),
            ),
            patch.object(ops_db, "list_scada_history", return_value=fresh_rows),
        ):
            return await live_weather._fetch_from_open_meteo()

    res = asyncio.run(_run())
    assert res["discharge_source"] == "evn_scada"
    assert res["evn_scada"]["available"] is True
    assert res["evn_scada"]["from_history"] is True
    assert res["evn_scada"]["error"] == "ConnectTimeout"
    assert res["evn_scada"]["total_release_m3s"] == 125.0
    assert "Khôi phục từ Supabase" in res["evn_scada"]["sync_info"]


def test_scada_ingest_endpoint_auth_and_persistence():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api import routes
    from app.core import config

    ops_db.init_db()
    test_app = FastAPI()
    test_app.include_router(routes.router)
    obs_ict = datetime.now(evn_scada.TZ_ICT).strftime("%d/%m %H:%M")
    sample_html = f"""
    <table class="tblgridtd">
      <tr>
        <td>Sông Ba Hạ<br/>Đồng bộ lúc: {obs_ict}</td><td>{obs_ict}</td>
        <td>104.95</td><td>105</td><td>101</td>
        <td>32.5</td><td>10.0</td><td>0</td><td>10.0</td><td>0</td><td>1</td>
      </tr>
    </table>
    """
    with TestClient(test_app) as client:
        assert client.post("/api/ops/scada/ingest", json={"html": sample_html}).status_code == 401
        r_bad = client.post(
            "/api/ops/scada/ingest",
            json={"html": "<html>empty</html>"},
            headers={"X-API-Key": config.OPERATOR_API_KEY},
        )
        assert r_bad.status_code == 422

        live_weather._CACHE_DATA = {"stale": True}
        live_weather._CACHE_TS = 123456.0
        r_ok = client.post(
            "/api/ops/scada/ingest",
            json={"html": sample_html},
            headers={"X-API-Key": config.OPERATOR_API_KEY},
        )
        assert r_ok.status_code == 200
        body = r_ok.json()
        assert body["ok"] is True
        assert body["inserted"] >= 1
        assert body["total_release_m3s"] == 10.0
        assert live_weather._CACHE_DATA is None
        hist = ops_db.list_scada_history(hours=6)
        assert any(r["reservoir_id"] == "27" and r["sum_qx_m3s"] == 10.0 for r in hist)


def test_record_scada_snapshot_updates_recorded_at_on_conflict():
    ops_db.init_db()
    fixed_obs_iso = (datetime.now(evn_scada.TZ_ICT) - timedelta(hours=8)).replace(minute=0, second=0, microsecond=0).isoformat()
    payload = {
        "available": True,
        "sbh": {
            "reservoir_id": "27",
            "reservoir_name": "Sông Ba Hạ",
            "obs_datetime_iso": fixed_obs_iso,
            "htl_m": 104.9,
            "hdbt_m": 105.0,
            "hc_m": 101.0,
            "qve_m3s": 35.0,
            "sum_qx_m3s": 12.0,
            "qxt_m3s": 0.0,
            "qxm_m3s": 12.0,
            "ncxs": 0,
            "ncxm": 1,
        },
        "song_hinh": None,
    }
    t1 = (datetime.now(timezone.utc) - timedelta(hours=5)).isoformat()
    t2 = datetime.now(timezone.utc).isoformat()
    with patch.object(ops_db, "_utc_now", return_value=t1):
        ops_db.record_scada_snapshot(payload)
    payload_updated = {
        **payload,
        "sbh": {**payload["sbh"], "sum_qx_m3s": 15.0, "qxm_m3s": 15.0},
    }
    with patch.object(ops_db, "_utc_now", return_value=t2):
        ops_db.record_scada_snapshot(payload_updated)

    hist = ops_db.list_scada_history(hours=24, reservoir_id="27")
    matched = [r for r in hist if r["obs_datetime_iso"] == fixed_obs_iso]
    assert len(matched) == 1
    assert matched[0]["recorded_at"] == t2
    assert matched[0]["sum_qx_m3s"] == 15.0


def test_history_fallback_respects_recorded_at_with_old_obs():
    now_utc = datetime.now(timezone.utc)
    obs_8h = (now_utc - timedelta(hours=8)).astimezone(evn_scada.TZ_ICT).isoformat()
    rec_10m = (now_utc - timedelta(minutes=10)).isoformat()
    rec_8h = (now_utc - timedelta(hours=8)).isoformat()
    base_row = {
        "reservoir_id": "71",
        "reservoir_name": "Sông Hinh",
        "obs_datetime_iso": obs_8h,
        "htl_m": 209.0,
        "hdbt_m": 209.0,
        "hc_m": 196.0,
        "qve_m3s": 76.32,
        "sum_qx_m3s": 76.32,
        "qxt_m3s": 20.0,
        "qxm_m3s": 56.32,
        "ncxs": 0,
        "ncxm": 0,
        "qc_flag": "OK",
    }
    fresh_rec = evn_scada.build_evn_scada_from_history(
        [{**base_row, "recorded_at": rec_10m}],
        max_age_hours=6.0,
        now_utc=now_utc,
    )
    assert fresh_rec is not None and fresh_rec["available"] is True
    assert fresh_rec["song_hinh"]["sum_qx_m3s"] == 76.32

    stale_rec = evn_scada.build_evn_scada_from_history(
        [{**base_row, "recorded_at": rec_8h}],
        max_age_hours=6.0,
        now_utc=now_utc,
    )
    assert stale_rec is None


def test_evn_direct_fetch_disabled_returns_immediately():
    from app.core import config

    async def _run():
        with (
            patch.object(config, "EVN_SCADA_DIRECT_FETCH", False),
            patch.object(config, "EVN_SCADA_PROXY_URL", ""),
        ):
            return await evn_scada.fetch_latest_evn_scada_safe()

    res = asyncio.run(_run())
    assert res["available"] is False
    assert res["error"] == "direct_fetch_disabled"


if __name__ == "__main__":
    try:
        test_single_9point_open_meteo_batch()
        print("1. Single 9-point Open-Meteo batch OK")
        test_open_meteo_429_falls_back_to_met_norway_and_keeps_evn_scada()
        print("2. Open-Meteo 429 -> MET Norway + keeps EVN SCADA OK")
        test_both_weather_fail_still_preserves_evn_scada()
        print("3. Both weather fail -> still preserves EVN SCADA OK")
        test_point_weather_429_falls_back_to_met_norway()
        print("4. Point weather 429 -> MET Norway OK")
        test_bot_formatter_shows_evn_scada_in_background_watch()
        print("5. Bot formatter shows EVN SCADA in BACKGROUND_WATCH OK")
        test_bot_formatter_shows_latest_scada_history_when_live_evn_missing()
        print("5b. Bot formatter shows latest SCADA history when live EVN missing OK")
        test_postgres_dsn_normalization()
        print("6. PostgreSQL DSN normalization OK")
        test_evn_scada_history_fallback_when_direct_times_out()
        print("7. EVN SCADA history fallback on ConnectTimeout OK")
        test_scada_ingest_endpoint_auth_and_persistence()
        print("8. POST /api/ops/scada/ingest auth & persistence OK")
        test_record_scada_snapshot_updates_recorded_at_on_conflict()
        print("9. record_scada_snapshot refreshes recorded_at on conflict OK")
        test_history_fallback_respects_recorded_at_with_old_obs()
        print("10. History fallback accepts 8h obs with fresh recorded_at OK")
        test_evn_direct_fetch_disabled_returns_immediately()
        print("11. EVN direct_fetch_disabled returns immediately OK")
        print("ALL_LIVE_WEATHER_FALLBACK_TESTS_PASSED")
    finally:
        for suffix in ("", "-wal", "-shm"):
            p = Path(f"{_TMP_DB}{suffix}")
            if p.exists():
                try:
                    p.unlink()
                except OSError:
                    pass
