"""Live hydro-meteorological ingestion service (Open-Meteo Weather + GloFAS River Discharge)
with 15-minute TTL cache and automatic offline fallback to verified station baselines.
"""

import asyncio
from datetime import datetime, timezone
import json
import time
from typing import Any, Dict, List, Optional

import httpx

from app.core.config import LIVE_METEO_TTL_S, SPATIAL_DIR

STATIONS = [
    {"id": "Song_Ba_Ha_Dam", "name": "Đập Thủy điện Sông Ba Hạ", "lat": 13.025, "lon": 108.905},
    {"id": "Cung_Son", "name": "Trạm Thủy văn Củng Sơn", "lat": 13.048, "lon": 109.054},
    {"id": "Hoa_Thinh", "name": "Xã Hòa Thịnh (Điểm nóng Tây CT.01)", "lat": 12.946, "lon": 109.205},
    {"id": "Tuy_Hoa", "name": "TP. Tuy Hòa (Hạ lưu Đà Rằng)", "lat": 13.095, "lon": 109.305},
]

_CACHE_LOCK = asyncio.Lock()
_CACHE_DATA: Optional[Dict[str, Any]] = None
_CACHE_TS: float = 0.0


def _build_offline_fallback(reason: str) -> Dict[str, Any]:
    metrics_path = SPATIAL_DIR / "research_metrics.json"
    hm = {}
    if metrics_path.exists():
        hm = json.loads(metrics_path.read_text(encoding="utf-8")).get("hydro_meteo", {})

    nov26 = hm.get("flood_2026_nov", {})
    stations_raw = nov26.get("stations", {})
    station_rows: List[Dict[str, Any]] = []
    for st in STATIONS:
        sdata = stations_raw.get(st["id"], {})
        precip_arr = sdata.get("precipitation_sum_mm", [0.0])
        wind_arr = sdata.get("wind_speed_10m_max_kmh", [12.0])
        station_rows.append({
            "id": st["id"],
            "name": st["name"],
            "lat": st["lat"],
            "lon": st["lon"],
            "rain_last_24h_mm": round(float(precip_arr[-1]) if precip_arr else 0.0, 1),
            "rain_next_24h_mm": round(float(sdata.get("max_daily_precip_mm", 35.0)), 1),
            "wind_max_kmh": round(float(wind_arr[-1]) if wind_arr else 12.0, 1),
        })

    glofas_cs = nov26.get("glofas_cung_son_m3s", [1372.0])
    q_cs = float(glofas_cs[-1]) if glofas_cs else 1372.0
    suggested_q = round(min(17000.0, max(1000.0, q_cs * 1.15)), -1)
    max_r = max((s["rain_next_24h_mm"] for s in station_rows), default=74.0)

    return {
        "source_mode": "offline_fallback",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "provider": f"Local Research Baseline ({reason})",
        "glofas_cung_son_m3s": round(q_cs, 1),
        "glofas_tuy_hoa_m3s": round(q_cs * 1.12, 1),
        "stations": station_rows,
        "suggested_inputs": {
            "discharge_rate": max(1000.0, suggested_q),
            "rainfall_24h": round(min(500.0, max(0.0, max_r)), 0),
            "tide_level": 1.4,
        },
    }


async def _fetch_from_open_meteo() -> Dict[str, Any]:
    lats = ",".join(str(s["lat"]) for s in STATIONS)
    lons = ",".join(str(s["lon"]) for s in STATIONS)

    weather_url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={lats}&longitude={lons}"
        "&hourly=precipitation,wind_speed_10m"
        "&past_days=1&forecast_days=1&timezone=Asia%2FBangkok"
    )
    flood_url = (
        "https://flood-api.open-meteo.com/v1/flood"
        "?latitude=13.048,13.095&longitude=109.054,109.305"
        "&daily=river_discharge,river_discharge_max"
        "&past_days=1&forecast_days=2"
    )

    async with httpx.AsyncClient(timeout=4.5) as client:
        w_resp, f_resp = await asyncio.gather(
            client.get(weather_url),
            client.get(flood_url),
        )
        w_resp.raise_for_status()
        f_resp.raise_for_status()
        w_json = w_resp.json()
        f_json = f_resp.json()

    w_list = w_json if isinstance(w_json, list) else [w_json]
    station_rows: List[Dict[str, Any]] = []
    for idx, st in enumerate(STATIONS):
        item = w_list[idx] if idx < len(w_list) else {}
        hourly = item.get("hourly", {})
        precip = [float(x or 0.0) for x in hourly.get("precipitation", [])]
        wind = [float(x or 0.0) for x in hourly.get("wind_speed_10m", [])]
        rain_past_24 = sum(precip[:24]) if len(precip) >= 24 else sum(precip)
        rain_next_24 = sum(precip[24:48]) if len(precip) >= 48 else sum(precip[24:])
        wind_max = max(wind) if wind else 0.0
        station_rows.append({
            "id": st["id"],
            "name": st["name"],
            "lat": st["lat"],
            "lon": st["lon"],
            "rain_last_24h_mm": round(rain_past_24, 1),
            "rain_next_24h_mm": round(rain_next_24, 1),
            "wind_max_kmh": round(wind_max, 1),
        })

    f_list = f_json if isinstance(f_json, list) else [f_json]
    cs_vals = [float(x or 0.0) for x in f_list[0].get("daily", {}).get("river_discharge", [])] if len(f_list) > 0 else [1000.0]
    th_vals = [float(x or 0.0) for x in f_list[1].get("daily", {}).get("river_discharge", [])] if len(f_list) > 1 else cs_vals
    q_cs = cs_vals[1] if len(cs_vals) > 1 else (cs_vals[0] if cs_vals else 1000.0)
    q_th = th_vals[1] if len(th_vals) > 1 else (th_vals[0] if th_vals else q_cs)

    hoa_thinh_rain = max(
        station_rows[2]["rain_last_24h_mm"] if len(station_rows) > 2 else 0.0,
        station_rows[2]["rain_next_24h_mm"] if len(station_rows) > 2 else 0.0,
    )
    return {
        "source_mode": "live_open_meteo",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "provider": "Open-Meteo Forecast + GloFAS Hydrological API",
        "glofas_cung_son_m3s": round(q_cs, 1),
        "glofas_tuy_hoa_m3s": round(q_th, 1),
        "stations": station_rows,
        "suggested_inputs": {
            "discharge_rate": round(min(17000.0, max(1000.0, q_cs)), -1),
            "rainfall_24h": round(min(500.0, max(0.0, hoa_thinh_rain)), 0),
            "tide_level": 1.4,
        },
    }


async def get_live_conditions(force_refresh: bool = False) -> Dict[str, Any]:
    global _CACHE_DATA, _CACHE_TS
    now = time.monotonic()
    if not force_refresh and _CACHE_DATA is not None and (now - _CACHE_TS) < LIVE_METEO_TTL_S:
        return _CACHE_DATA

    async with _CACHE_LOCK:
        now = time.monotonic()
        if not force_refresh and _CACHE_DATA is not None and (now - _CACHE_TS) < LIVE_METEO_TTL_S:
            return _CACHE_DATA
        try:
            data = await _fetch_from_open_meteo()
        except Exception as exc:
            data = _build_offline_fallback(f"{type(exc).__name__}")
        _CACHE_DATA = data
        _CACHE_TS = time.monotonic()
        return data
