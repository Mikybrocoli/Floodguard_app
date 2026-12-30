"""Live hydro-meteorological ingestion service (Open-Meteo Weather + GloFAS River Discharge)
with 15-minute TTL cache and automatic offline fallback to verified station baselines.
"""

import asyncio
from collections import OrderedDict
from datetime import date, datetime, timedelta, timezone
from difflib import SequenceMatcher
import json
import math
import re
import time
from typing import Any, Dict, List, Optional
import unicodedata

import httpx

from app.core.config import (
    LIVE_AUTO_REFRESH_S,
    LIVE_METEO_TTL_S,
    SPATIAL_DIR,
    VRAIN_API_BASE_URL,
    VRAIN_API_KEY,
)
from app.services import evn_scada, ops_db, vpmc_router, warm_start

_warm_refresh_task: Optional[asyncio.Task] = None

STATIONS = [
    {"id": "Song_Ba_Ha_Dam", "name": "Đập Thủy điện Sông Ba Hạ", "lat": 13.025, "lon": 108.905},
    {"id": "Cung_Son", "name": "Trạm Thủy văn Củng Sơn", "lat": 13.048, "lon": 109.054},
    {"id": "Hoa_Thinh", "name": "Xã Hòa Thịnh (Điểm nóng Tây CT.01)", "lat": 12.946, "lon": 109.205},
    {"id": "Tuy_Hoa", "name": "TP. Tuy Hòa (Hạ lưu Đà Rằng)", "lat": 13.095, "lon": 109.305},
]

# Paper 2's 8 sub-regional rainfall proxies (4 upstream catchment + 4 downstream floodplain IDW points)
SUBZONES_8 = [
    {"id": "An_Khe", "name": "Thượng nguồn An Khê", "zone_group": "upstream", "lat": 14.00670, "lon": 108.69670},
    {"id": "Ayun_Pa", "name": "Thượng nguồn Ayun Pa", "zone_group": "upstream", "lat": 13.40025, "lon": 108.43503},
    {"id": "Krong_Pa_Phu_Tuc", "name": "Thượng nguồn Krông Pa", "zone_group": "upstream", "lat": 13.19770, "lon": 108.68550},
    {"id": "Song_Hinh_Ea_MDoal", "name": "Thượng nguồn Sông Hinh", "zone_group": "upstream", "lat": 12.78330, "lon": 108.87440},
    {"id": "Cung_Son", "name": "Hạ du Củng Sơn – Sơn Hòa", "zone_group": "downstream", "lat": 13.048, "lon": 109.054},
    {"id": "Tuy_Hoa", "name": "Bắc sông Ba (Phú Hòa – Tuy Hòa)", "zone_group": "downstream", "lat": 13.095, "lon": 109.305},
    {"id": "Hoa_Thinh", "name": "Nam sông Ba (Hòa Thịnh – Đông Hòa)", "zone_group": "downstream", "lat": 12.946, "lon": 109.205},
    {"id": "O_Loan", "name": "Ven biển Ô Loan", "zone_group": "downstream", "lat": 13.28670, "lon": 109.27097},
]
_EXTRA_SUBZONES = [sz for sz in SUBZONES_8 if sz["id"] not in {s["id"] for s in STATIONS}]
_ALL_WEATHER_POINTS = list(STATIONS) + list(_EXTRA_SUBZONES)
_MET_NORWAY_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact"
_MET_NORWAY_HEADERS = {"User-Agent": "BaHaFloodGuard/3.1 (https://mikyfloodguardapp.vercel.app)"}

_CACHE_LOCK = asyncio.Lock()
_CACHE_DATA: Optional[Dict[str, Any]] = None
_CACHE_TS: float = 0.0
_HISTORY_CACHE_LOCK = asyncio.Lock()
_HISTORY_CACHE: "OrderedDict[tuple[str, str], tuple[float, Dict[str, Any]]]" = OrderedDict()

_SAR_DATE_TO_ID: Dict[str, str] = {
    "2020-11-11": "sar_20201111",
    "2021-11-30": "sar_20211130",
    "2025-11-15": "sar_20251115",
    "2025-11-16": "sar_20251116",
    "2025-11-21": "sar_20251121",
    "2025-11-28": "sar_20251128",
}

_PUBLISHED_PEAKS: Dict[str, float] = {
    "2020-11-11": 3615.44,
    "2021-11-18": 2827.25,
    "2021-11-30": 2692.25,
    "2025-11-19": 18133.43,
    "2025-11-20": 18133.43,
    "2025-11-21": 18133.43,
    "2026-11-28": 2525.6,
    "2026-11-29": 2270.8,
    "2026-11-30": 2369.3,
}

_KNOWN_TIDES: Dict[str, float] = {
    "2019-11-10": 1.5,
    "2019-11-11": 1.5,
    "2020-11-10": 1.5,
    "2020-11-11": 1.5,
    "2021-11-30": 1.6,
    "2025-11-16": 1.5,
    "2025-11-19": 1.9,
    "2025-11-20": 1.9,
    "2025-11-21": 1.9,
}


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

    by_id = {r["id"]: r for r in station_rows}
    subzones_8 = [
        {
            "id": sz["id"],
            "name": sz["name"],
            "zone_group": sz["zone_group"],
            "lat": sz["lat"],
            "lon": sz["lon"],
            "rain_last_24h_mm": by_id.get(sz["id"], {}).get("rain_last_24h_mm", 0.0),
            "rain_next_24h_mm": by_id.get(sz["id"], {}).get("rain_next_24h_mm", by_id.get("Cung_Son", {}).get("rain_next_24h_mm", 0.0)),
        }
        for sz in SUBZONES_8
    ]
    sub_map = {s["id"]: float(s["rain_next_24h_mm"]) for s in subzones_8}
    sub_last_map = {s["id"]: float(s["rain_last_24h_mm"]) for s in subzones_8}
    downstream_4 = [sub_map["Cung_Son"], sub_map["Tuy_Hoa"], sub_map["Hoa_Thinh"], sub_map["O_Loan"]]
    downstream_4_last = [sub_last_map["Cung_Son"], sub_last_map["Tuy_Hoa"], sub_last_map["Hoa_Thinh"], sub_last_map["O_Loan"]]

    return {
        "source_mode": "offline_fallback",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "valid_at": None,
        "is_stale": True,
        "source_note": "Dữ liệu lịch sử tham chiếu, không phải điều kiện hiện tại; không tự áp dụng vào kịch bản.",
        "provider": f"Local Research Baseline ({reason})",
        "glofas_cung_son_m3s": round(q_cs, 1),
        # Heuristic +12% Cung Son -> Tuy Hoa downstream catchment scaling (offline fallback proxy only)
        "glofas_tuy_hoa_m3s": round(q_cs * 1.12, 1),
        "effective_discharge_m3s": round(q_cs, 1),
        "discharge_source": "offline_fallback",
        "evn_scada": {
            "available": False,
            "sbh": None,
            "song_hinh": None,
            "total_release_m3s": None,
            "routed_confluence_m3s": None,
            "total_inflow_m3s": None,
            "latest_obs_time": None,
            "sync_info": None,
            "source_url": evn_scada.BASE_URL,
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "error": reason,
        },
        "tide_msl_m": None,
        "tide_source": "offline_fallback_1.4m",
        "stations": station_rows,
        "subzones_8": subzones_8,
        "downstream_rain_4zones_next24h_mm": downstream_4,
        "downstream_rain_4zones_last24h_mm": downstream_4_last,
        "suggested_inputs": None,
    }


def _finite_value(value: Any) -> float:
    if value is None or not math.isfinite(float(value)):
        raise ValueError("Missing or non-finite provider value")
    return float(value)


def _rain_hourly_series(hourly: dict, anchor: datetime) -> List[Dict[str, Any]]:
    end = int(anchor.timestamp())
    times = hourly.get("time", [])
    rain = hourly.get("precipitation", [])
    samples = {int(t): r for t, r in zip(times, rain)}
    tz_ict = timezone(timedelta(hours=7))
    out: List[Dict[str, Any]] = []
    for ts in range(end - 23 * 3600, end + 1, 3600):
        val = samples.get(ts)
        if val is None or not math.isfinite(float(val)):
            val = 0.0
        dt_ict = datetime.fromtimestamp(ts, tz=tz_ict)
        out.append({"time_ict": dt_ict.strftime("%H:%M"), "rain_mm": round(float(val), 1)})
    return out


def _rain_windows(hourly: dict, anchor: datetime) -> tuple[float, float, float]:
    # Open-Meteo precipitation at t covers the hour ending at t.
    end = int(anchor.timestamp())
    times = hourly.get("time", [])
    rain = hourly.get("precipitation", [])
    wind = hourly.get("wind_speed_10m", [])
    if len(times) != len(rain) or len(times) != len(wind):
        raise ValueError("Incomplete hourly weather series")
    samples = {int(t): (r, w) for t, r, w in zip(times, rain, wind)}
    past = [samples[t][0] for t in range(end - 23 * 3600, end + 1, 3600)]
    future = [samples[t][0] for t in range(end + 3600, end + 24 * 3600 + 1, 3600)]
    future_wind = [samples[t][1] for t in range(end + 3600, end + 24 * 3600 + 1, 3600)]
    return sum(map(_finite_value, past)), sum(map(_finite_value, future)), max(map(_finite_value, future_wind))


def _extract_glofas_discharge(item: Optional[Dict[str, Any]], local_day: str) -> Optional[float]:
    if not isinstance(item, dict):
        return None
    daily = item.get("daily") or {}
    times = daily.get("time") or []
    vals = daily.get("river_discharge") or []
    if local_day in times:
        idx = times.index(local_day)
        if idx < len(vals) and vals[idx] is not None:
            try:
                v = float(vals[idx])
                if math.isfinite(v):
                    return v
            except (TypeError, ValueError):
                pass
    for raw in reversed(vals):
        if raw is None:
            continue
        try:
            v = float(raw)
            if math.isfinite(v):
                return v
        except (TypeError, ValueError):
            continue
    return None


def _exc_reason(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError) and exc.response is not None:
        return f"HTTP {exc.response.status_code}"
    return type(exc).__name__


def _parse_met_norway_series(payload: Dict[str, Any], anchor: datetime) -> Dict[str, Any]:
    series = ((payload.get("properties") or {}).get("timeseries")) or []
    if not isinstance(series, list) or not series:
        raise ValueError("Empty MET Norway timeseries")

    tz_ict = timezone(timedelta(hours=7))
    end_dt = anchor + timedelta(hours=24)
    nearest_entry: Optional[Dict[str, Any]] = None
    nearest_dist = 10**12
    rain_next_24 = 0.0
    wind_max_kmh = 0.0
    hourly_24h: List[Dict[str, Any]] = []
    matched_count = 0

    for entry in series:
        raw_time = entry.get("time")
        if not raw_time:
            continue
        try:
            dt = datetime.fromisoformat(str(raw_time).replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        dist = abs((dt - anchor).total_seconds())
        if dist < nearest_dist:
            nearest_dist = dist
            nearest_entry = entry

        if anchor <= dt < end_dt:
            matched_count += 1
            data = entry.get("data") or {}
            inst = (data.get("instant") or {}).get("details") or {}
            w_ms = inst.get("wind_speed")
            if w_ms is not None and math.isfinite(float(w_ms)):
                wind_max_kmh = max(wind_max_kmh, float(w_ms) * 3.6)

            n1 = (data.get("next_1_hours") or {}).get("details") or {}
            n6 = (data.get("next_6_hours") or {}).get("details") or {}
            p_raw = n1.get("precipitation_amount")
            if p_raw is not None and math.isfinite(float(p_raw)):
                p_val = float(p_raw)
            elif n6.get("precipitation_amount") is not None and math.isfinite(float(n6["precipitation_amount"])):
                p_val = float(n6["precipitation_amount"]) / 6.0
            else:
                p_val = 0.0
            rain_next_24 += p_val
            hourly_24h.append({
                "time_ict": dt.astimezone(tz_ict).strftime("%H:%M"),
                "rain_mm": round(p_val, 1),
            })

    if matched_count == 0 or nearest_entry is None:
        raise ValueError("No MET Norway forecast points in next 24h")

    n_data = nearest_entry.get("data") or {}
    n_inst = (n_data.get("instant") or {}).get("details") or {}
    n_n1 = (n_data.get("next_1_hours") or {}).get("details") or {}
    temp_c = n_inst.get("air_temperature")
    hum_pct = n_inst.get("relative_humidity")
    cur_precip = n_n1.get("precipitation_amount")

    return {
        "rain_last_24h_mm": 0.0,
        "rain_next_24h_mm": round(rain_next_24, 1),
        "wind_max_kmh": round(wind_max_kmh, 1),
        "temperature_c": round(float(temp_c), 1) if temp_c is not None and math.isfinite(float(temp_c)) else None,
        "humidity_pct": round(float(hum_pct), 0) if hum_pct is not None and math.isfinite(float(hum_pct)) else None,
        "current_precip_mm": (
            round(float(cur_precip), 1)
            if cur_precip is not None and math.isfinite(float(cur_precip))
            else None
        ),
        "hourly_24h": hourly_24h,
    }


async def _fetch_met_norway_point(
    client: httpx.AsyncClient, lat: float, lon: float, anchor: datetime
) -> Optional[Dict[str, Any]]:
    try:
        resp = await client.get(
            _MET_NORWAY_URL,
            params={"lat": f"{lat:.4f}", "lon": f"{lon:.4f}"},
            headers=_MET_NORWAY_HEADERS,
            timeout=8.0,
        )
        resp.raise_for_status()
        return _parse_met_norway_series(resp.json(), anchor)
    except Exception:
        return None


async def _fetch_from_open_meteo() -> Dict[str, Any]:
    now = datetime.now(timezone.utc)
    anchor = now.replace(minute=0, second=0, microsecond=0)

    def station_weather_url(station: Dict[str, Any]) -> str:
        return (
            "https://api.open-meteo.com/v1/forecast"
            f"?latitude={station['lat']}&longitude={station['lon']}"
            "&hourly=precipitation,wind_speed_10m"
            "&past_days=3&forecast_days=2&timeformat=unixtime&timezone=GMT"
        )
    flood_url = (
        "https://flood-api.open-meteo.com/v1/flood"
        "?latitude=13.048,13.095&longitude=109.054,109.305"
        "&daily=river_discharge,river_discharge_max"
        "&past_days=1&forecast_days=2&timezone=Asia%2FBangkok"
    )
    marine_url = (
        "https://marine-api.open-meteo.com/v1/marine"
        "?latitude=13.095&longitude=109.35"
        "&hourly=sea_level_height_msl"
        "&past_days=1&forecast_days=1&timeformat=unixtime&timezone=GMT"
    )
    batch_weather_url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={','.join(str(s['lat']) for s in _ALL_WEATHER_POINTS)}"
        f"&longitude={','.join(str(s['lon']) for s in _ALL_WEATHER_POINTS)}"
        "&hourly=precipitation,wind_speed_10m"
        "&past_days=3&forecast_days=2&timeformat=unixtime&timezone=GMT"
    )

    async def _safe_get_flood(client: httpx.AsyncClient) -> Optional[Any]:
        try:
            resp = await client.get(flood_url)
            resp.raise_for_status()
            return resp.json()
        except Exception:
            return None

    async def _safe_get_marine(client: httpx.AsyncClient) -> Optional[Dict[str, Any]]:
        try:
            resp = await client.get(marine_url)
            resp.raise_for_status()
            return resp.json()
        except Exception:
            return None

    async with httpx.AsyncClient(timeout=10.0) as client:
        async def fetch_station_weather(station: Dict[str, Any]) -> Dict[str, Any]:
            resp = await client.get(station_weather_url(station))
            resp.raise_for_status()
            return resp.json()

        async def fetch_open_meteo_weather() -> tuple[Optional[List[Dict[str, Any]]], Optional[List[Dict[str, Any]]], Optional[Exception]]:
            try:
                resp = await client.get(batch_weather_url)
                resp.raise_for_status()
                raw = resp.json()
                if isinstance(raw, list) and len(raw) == len(_ALL_WEATHER_POINTS):
                    return raw[: len(STATIONS)], raw[len(STATIONS) :], None
                # Compatibility path for legacy per-station mocks returning only extra subzones.
                station_items = await asyncio.gather(*(fetch_station_weather(st) for st in STATIONS))
                extra_items = raw if isinstance(raw, list) else [raw]
                return list(station_items), extra_items, None
            except Exception as exc:
                return None, None, exc

        (om_stations, extra_subzone_json, om_err), f_json, marine_json, evn_data = await asyncio.gather(
            fetch_open_meteo_weather(),
            _safe_get_flood(client),
            _safe_get_marine(client),
            evn_scada.fetch_latest_evn_scada_safe(client),
        )

        f_list = f_json if isinstance(f_json, list) else ([f_json] if isinstance(f_json, dict) else [])
        local_day = now.astimezone(timezone(timedelta(hours=7))).date().isoformat()
        q_cs_raw = _extract_glofas_discharge(f_list[0], local_day) if len(f_list) >= 1 else None
        q_th_raw = _extract_glofas_discharge(f_list[1], local_day) if len(f_list) >= 2 else None

        station_rows: List[Dict[str, Any]] = []
        extra_by_id: Dict[str, Dict[str, Any]] = {}
        weather_source = "unavailable"

        if om_stations is not None and om_err is None:
            try:
                for st, item in zip(STATIONS, om_stations):
                    hourly = item.get("hourly", {})
                    rain_past_24, rain_next_24, wind_max = _rain_windows(hourly, anchor)
                    station_rows.append({
                        "id": st["id"],
                        "name": st["name"],
                        "lat": st["lat"],
                        "lon": st["lon"],
                        "rain_last_24h_mm": round(rain_past_24, 1),
                        "rain_next_24h_mm": round(rain_next_24, 1),
                        "wind_max_kmh": round(wind_max, 1),
                        "hourly_24h": _rain_hourly_series(hourly, anchor),
                    })
                if isinstance(extra_subzone_json, list) and len(extra_subzone_json) == len(_EXTRA_SUBZONES):
                    for sz, item in zip(_EXTRA_SUBZONES, extra_subzone_json):
                        try:
                            p24, n24, _ = _rain_windows(item.get("hourly", {}), anchor)
                            extra_by_id[sz["id"]] = {
                                "rain_last_24h_mm": round(p24, 1),
                                "rain_next_24h_mm": round(n24, 1),
                                "hourly_24h": _rain_hourly_series(item.get("hourly", {}), anchor),
                            }
                        except Exception:
                            pass
                weather_source = "open_meteo"
            except Exception as parse_exc:
                om_err = parse_exc
                station_rows = []
                extra_by_id = {}

        if not station_rows:
            met_stations = await asyncio.gather(
                *(_fetch_met_norway_point(client, st["lat"], st["lon"], anchor) for st in STATIONS)
            )
            if all(m is not None for m in met_stations):
                for st, m in zip(STATIONS, met_stations):
                    assert m is not None
                    station_rows.append({
                        "id": st["id"],
                        "name": st["name"],
                        "lat": st["lat"],
                        "lon": st["lon"],
                        "rain_last_24h_mm": m["rain_last_24h_mm"],
                        "rain_next_24h_mm": m["rain_next_24h_mm"],
                        "wind_max_kmh": m["wind_max_kmh"],
                        "hourly_24h": m["hourly_24h"],
                    })
                met_extras = await asyncio.gather(
                    *(_fetch_met_norway_point(client, sz["lat"], sz["lon"], anchor) for sz in _EXTRA_SUBZONES)
                )
                for sz, m in zip(_EXTRA_SUBZONES, met_extras):
                    if m is not None:
                        extra_by_id[sz["id"]] = {
                            "rain_last_24h_mm": m["rain_last_24h_mm"],
                            "rain_next_24h_mm": m["rain_next_24h_mm"],
                            "hourly_24h": m["hourly_24h"],
                        }
                weather_source = "met_norway"
            elif not evn_data.get("available") and q_cs_raw is None:
                raise (om_err or ValueError("All live weather and discharge sources unavailable"))
            else:
                for st in STATIONS:
                    station_rows.append({
                        "id": st["id"],
                        "name": st["name"],
                        "lat": st["lat"],
                        "lon": st["lon"],
                        "rain_last_24h_mm": 0.0,
                        "rain_next_24h_mm": 0.0,
                        "wind_max_kmh": 0.0,
                        "hourly_24h": [],
                    })
                weather_source = "unavailable"

    if not evn_data.get("available"):
        try:
            cached_evn = evn_scada.build_evn_scada_from_history(
                ops_db.list_scada_history(hours=24),
                max_age_hours=6.0,
                fallback_error=evn_data.get("error"),
            )
            if cached_evn is not None:
                evn_data = cached_evn
        except Exception:
            pass

    if evn_data.get("available"):
        if not evn_data.get("from_history"):
            try:
                ops_db.record_scada_snapshot(evn_data)
            except Exception:
                pass
        try:
            routed = vpmc_router.route_live_scada_vpmc(ops_db.list_scada_history(hours=24), evn_data)
            evn_data["routing_method"] = routed["routing_method"]
            if routed["routing_method"] == "vpmc_4reach":
                evn_data["routed_confluence_m3s"] = routed["routed_confluence_m3s"]
                evn_data["vpmc_tau_sbh_h"] = routed["tau_sbh_h"]
                evn_data["vpmc_tau_sh_h"] = routed["tau_sh_h"]
        except Exception:
            evn_data.setdefault("routing_method", "fallback_096_factor")
        global _warm_refresh_task
        if (weather_source == "open_meteo" and om_stations and len(om_stations) > 2
                and (_warm_refresh_task is None or _warm_refresh_task.done())):
            hourly = om_stations[2].get("hourly", {})
            _warm_refresh_task = asyncio.create_task(asyncio.to_thread(warm_start.refresh_from_weather, hourly))
        discharge_source = "evn_scada"
        effective_q = float(evn_data["routed_confluence_m3s"])
        q_cs = q_cs_raw if q_cs_raw is not None else effective_q
    elif q_cs_raw is not None:
        discharge_source = "glofas"
        q_cs = q_cs_raw
        effective_q = q_cs_raw
    else:
        discharge_source = "offline_fallback"
        q_cs = 0.0
        effective_q = 0.0
    q_th = q_th_raw if q_th_raw is not None else round(q_cs * 1.12, 1)

    hoa_thinh_rain_next = station_rows[2]["rain_next_24h_mm"]
    hoa_thinh_rain_past = station_rows[2]["rain_last_24h_mm"]

    tide_msl_m: Optional[float] = None
    tide_level = 1.4
    tide_source = "fallback_1.4m"
    if isinstance(marine_json, dict):
        m_hourly = marine_json.get("hourly", {})
        m_times = m_hourly.get("time", [])
        m_levels = m_hourly.get("sea_level_height_msl", [])
        anchor_ts = int(anchor.timestamp())
        best_val: Optional[float] = None
        best_dist = 10**12
        for t_raw, lvl_raw in zip(m_times, m_levels):
            if lvl_raw is None:
                continue
            try:
                lvl = float(lvl_raw)
                t_val = int(t_raw)
            except (TypeError, ValueError):
                continue
            if not math.isfinite(lvl):
                continue
            dist = abs(t_val - anchor_ts)
            if dist < best_dist:
                best_dist = dist
                best_val = lvl
        if best_val is not None and best_dist <= 6 * 3600:
            tide_msl_m = round(best_val, 3)
            tide_level = round(min(2.5, max(0.5, 1.4 + best_val)), 2)
            tide_source = "open_meteo_marine"

    station_by_id = {r["id"]: r for r in station_rows}
    subzones_8: List[Dict[str, Any]] = []
    for sz in SUBZONES_8:
        src = station_by_id.get(sz["id"]) or extra_by_id.get(sz["id"])
        fallback_ref = station_by_id.get("Cung_Son", {"rain_last_24h_mm": 0.0, "rain_next_24h_mm": 0.0, "hourly_24h": []})
        subzones_8.append({
            "id": sz["id"],
            "name": sz["name"],
            "zone_group": sz["zone_group"],
            "lat": sz["lat"],
            "lon": sz["lon"],
            "rain_last_24h_mm": src["rain_last_24h_mm"] if src else fallback_ref["rain_last_24h_mm"],
            "rain_next_24h_mm": src["rain_next_24h_mm"] if src else fallback_ref["rain_next_24h_mm"],
            "hourly_24h": src.get("hourly_24h", []) if src else fallback_ref.get("hourly_24h", []),
        })
    sub_next = {s["id"]: float(s["rain_next_24h_mm"]) for s in subzones_8}
    sub_last = {s["id"]: float(s["rain_last_24h_mm"]) for s in subzones_8}
    downstream_4 = [sub_next["Cung_Son"], sub_next["Tuy_Hoa"], sub_next["Hoa_Thinh"], sub_next["O_Loan"]]
    downstream_4_last = [sub_last["Cung_Son"], sub_last["Tuy_Hoa"], sub_last["Hoa_Thinh"], sub_last["O_Loan"]]

    if weather_source == "met_norway":
        wx_provider = "MET Norway (dự phòng)"
        wx_note = "thời tiết từ MET Norway (dự phòng khi Open-Meteo bị giới hạn IP; mưa 24h qua giữ 0 mm)"
    elif weather_source == "unavailable":
        err_label = _exc_reason(om_err) if om_err is not None else "unavailable"
        wx_provider = "chưa cập nhật mưa"
        wx_note = f"thời tiết tạm gián đoạn ({err_label}; giữ mưa dự phòng 0 mm)"
    else:
        wx_provider = "Open-Meteo Forecast + Marine"
        wx_note = (
            "mực triều cập nhật từ Open-Meteo Marine (Tuy Hòa)."
            if tide_source == "open_meteo_marine"
            else "giữ triều tham chiếu 1,4 m."
        )

    if discharge_source == "evn_scada":
        route_label = (
            "VPMC 4 đoạn"
            if evn_data.get("routing_method") == "vpmc_4reach"
            else "0,96 × [SBH + Sông Hinh]"
        )
        q_note = (
            f"Lưu lượng xả đập thực tế từ EVN SCADA ({route_label} = "
            f"{effective_q:.1f} m³/s; {evn_data.get('sync_info') or 'vừa đồng bộ'})"
        )
        provider = (
            "EVN SCADA + Open-Meteo Forecast + Marine + GloFAS"
            if weather_source == "open_meteo"
            else f"EVN SCADA + {wx_provider}"
        )
    elif discharge_source == "glofas":
        q_note = "EVN SCADA tạm gián đoạn — đang dùng tạm lưu lượng sông mô phỏng ngày GloFAS"
        provider = (
            "Open-Meteo Forecast + Marine + GloFAS Hydrological API"
            if weather_source == "open_meteo"
            else f"{wx_provider} + GloFAS Hydrological API"
        )
    else:
        q_note = "EVN SCADA & GloFAS tạm gián đoạn — chưa có số đo xả đập"
        provider = wx_provider

    return {
        "source_mode": "live_open_meteo",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "valid_at": anchor.isoformat(),
        "is_stale": False,
        "source_note": f"{q_note}; {wx_note}",
        "provider": provider,
        "glofas_cung_son_m3s": round(q_cs, 1),
        "glofas_tuy_hoa_m3s": round(q_th, 1),
        "effective_discharge_m3s": round(effective_q, 1),
        "discharge_source": discharge_source,
        "evn_scada": evn_data,
        "tide_msl_m": tide_msl_m,
        "tide_source": tide_source,
        "stations": station_rows,
        "subzones_8": subzones_8,
        "downstream_rain_4zones_next24h_mm": downstream_4,
        "downstream_rain_4zones_last24h_mm": downstream_4_last,
        "suggested_inputs": {
            "discharge_rate": round(min(20000.0, max(0.0, effective_q)), 1),
            "rainfall_24h": round(min(500.0, max(0.0, hoa_thinh_rain_next)), 1),
            "rainfall_last_24h": round(min(500.0, max(0.0, hoa_thinh_rain_past)), 1),
            "tide_level": tide_level,
        },
    }


async def watch_live_conditions_loop(
    stop_event: asyncio.Event,
    interval_s: int = LIVE_AUTO_REFRESH_S,
) -> None:
    """Periodically refresh live hydro-meteo & EVN SCADA cache in the background."""
    if interval_s <= 0:
        await stop_event.wait()
        return
    wait_s = max(60, int(interval_s))
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=wait_s)
            break
        except asyncio.TimeoutError:
            try:
                await get_live_conditions(force_refresh=True)
            except Exception:
                pass


def invalidate_live_cache() -> None:
    """Clear in-memory live conditions cache so newly ingested SCADA data shows immediately."""
    global _CACHE_DATA, _CACHE_TS
    _CACHE_DATA = None
    _CACHE_TS = 0.0


async def get_live_conditions(force_refresh: bool = False) -> Dict[str, Any]:
    global _CACHE_DATA, _CACHE_TS
    now = time.monotonic()
    ttl = min(LIVE_METEO_TTL_S, 30) if force_refresh else LIVE_METEO_TTL_S
    if _CACHE_DATA is not None and (now - _CACHE_TS) < ttl:
        return _CACHE_DATA

    async with _CACHE_LOCK:
        now = time.monotonic()
        if _CACHE_DATA is not None and (now - _CACHE_TS) < ttl:
            return _CACHE_DATA
        try:
            data = await _fetch_from_open_meteo()
        except Exception as exc:
            data = _build_offline_fallback(_exc_reason(exc))
        _CACHE_DATA = data
        _CACHE_TS = time.monotonic()
        return data


def _load_local_hydro_series() -> tuple[Dict[str, float], Dict[str, float], Dict[str, float]]:
    """Load offline daily rain (Hoa Thinh, Tuy Hoa) and GloFAS discharge series if present."""
    rain_ht: Dict[str, float] = {}
    rain_th: Dict[str, float] = {}
    q_cs: Dict[str, float] = {}
    hm_path = SPATIAL_DIR / "hydro_meteo_2020_2025_2026.json"
    if not hm_path.exists():
        hm_path = SPATIAL_DIR / "research_metrics.json"
        if not hm_path.exists():
            return rain_ht, rain_th, q_cs
        hm = json.loads(hm_path.read_text(encoding="utf-8")).get("hydro_meteo", {})
    else:
        hm = json.loads(hm_path.read_text(encoding="utf-8"))

    for key in ("flood_2020_nov", "flood_2021_nov"):
        block = hm.get(key, {})
        for d_s, r_val, q_val in zip(
            block.get("dates", []),
            block.get("rain_downstream_tuy_hoa_mm", []),
            block.get("glofas_daily_discharge_m3s", []),
        ):
            rain_th[d_s] = float(r_val)
            rain_ht[d_s] = float(r_val)
            q_cs[d_s] = float(q_val)

    for key in ("flood_2025_nov", "flood_2026_nov"):
        block = hm.get(key, {})
        stations = block.get("stations", {})
        ht = stations.get("Hoa_Thinh", {})
        for d_s, r_val in zip(ht.get("dates", []), ht.get("precipitation_sum_mm", [])):
            rain_ht[d_s] = float(r_val)
        th = stations.get("Tuy_Hoa", {})
        for d_s, r_val in zip(th.get("dates", []), th.get("precipitation_sum_mm", [])):
            rain_th[d_s] = float(r_val)
        for d_s, q_val in zip(block.get("dates", []), block.get("glofas_cung_son_m3s", [])):
            q_cs[d_s] = float(q_val)
    return rain_ht, rain_th, q_cs


async def _fetch_daily_history_online(start_d: date, end_d: date, today_d: date) -> Dict[str, Any]:
    archive_cutoff = today_d - timedelta(days=2)
    ht_rain: Dict[str, float] = {}
    th_rain: Dict[str, float] = {}
    cs_q: Dict[str, float] = {}

    async with httpx.AsyncClient(timeout=8.0) as client:
        tasks = []
        task_tags = []

        if start_d <= archive_cutoff:
            arch_end = min(end_d, archive_cutoff).isoformat()
            arch_start = start_d.isoformat()
            for tag, lat, lon in (("ht_arch", 12.946, 109.205), ("th_arch", 13.095, 109.305)):
                url = (
                    "https://archive-api.open-meteo.com/v1/archive"
                    f"?latitude={lat}&longitude={lon}&start_date={arch_start}&end_date={arch_end}"
                    "&daily=precipitation_sum&timezone=Asia%2FBangkok"
                )
                tasks.append(client.get(url))
                task_tags.append(tag)

        if end_d > archive_cutoff:
            for tag, lat, lon in (("ht_recent", 12.946, 109.205), ("th_recent", 13.095, 109.305)):
                url = (
                    "https://api.open-meteo.com/v1/forecast"
                    f"?latitude={lat}&longitude={lon}&daily=precipitation_sum"
                    "&past_days=14&forecast_days=1&timezone=Asia%2FBangkok"
                )
                tasks.append(client.get(url))
                task_tags.append(tag)

        flood_url = (
            "https://flood-api.open-meteo.com/v1/flood"
            f"?latitude=13.048&longitude=109.054&start_date={start_d.isoformat()}&end_date={end_d.isoformat()}"
            "&daily=river_discharge"
        )
        tasks.append(client.get(flood_url))
        task_tags.append("glofas")

        responses = await asyncio.gather(*tasks, return_exceptions=True)

    any_online_ok = False
    for tag, resp in zip(task_tags, responses):
        if isinstance(resp, Exception):
            continue
        try:
            resp.raise_for_status()
            data = resp.json().get("daily", {})
        except Exception:
            continue
        times = data.get("time", [])
        if tag == "glofas":
            vals = data.get("river_discharge", [])
            for d_s, v in zip(times, vals):
                if v is not None and math.isfinite(float(v)):
                    cs_q[d_s] = float(v)
                    any_online_ok = True
        else:
            vals = data.get("precipitation_sum", [])
            target = ht_rain if tag.startswith("ht_") else th_rain
            for d_s, v in zip(times, vals):
                if v is not None and math.isfinite(float(v)):
                    target[d_s] = float(v)
                    any_online_ok = True

    if not any_online_ok:
        raise RuntimeError("No online hydrology/weather series available")

    return {
        "source_mode": "live_open_meteo",
        "provider": "Open-Meteo ERA5 Archive / Forecast + GloFAS River Discharge",
        "ht_rain": ht_rain,
        "th_rain": th_rain,
        "cs_q": cs_q,
    }


async def get_daily_history(
    start_date: str,
    end_date: str,
    recorded_telemetry: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    tz_ict = timezone(timedelta(hours=7))
    today_d = datetime.now(tz_ict).date()
    try:
        start_d = date.fromisoformat(start_date)
        end_d = date.fromisoformat(end_date)
    except ValueError as exc:
        raise ValueError("start_date and end_date must use YYYY-MM-DD format") from exc

    if start_d < date(2017, 1, 1):
        raise ValueError("start_date must be >= 2017-01-01")
    if end_d > today_d:
        end_d = today_d
    if start_d > end_d:
        raise ValueError("start_date must be <= end_date")
    if (end_d - start_d).days > 60:
        raise ValueError("Date range cannot exceed 60 days per query")

    cache_key = (start_d.isoformat(), end_d.isoformat())
    now_mono = time.monotonic()
    raw_series: Optional[Dict[str, Any]] = None

    async with _HISTORY_CACHE_LOCK:
        cached = _HISTORY_CACHE.get(cache_key)
        if cached is not None and (now_mono - cached[0]) < LIVE_METEO_TTL_S:
            _HISTORY_CACHE.move_to_end(cache_key)
            raw_series = cached[1]
        else:
            try:
                raw_series = await _fetch_daily_history_online(start_d, end_d, today_d)
            except Exception as exc:
                loc_ht, loc_th, loc_q = _load_local_hydro_series()
                raw_series = {
                    "source_mode": "offline_fallback",
                    "provider": f"Local Research Baseline ({type(exc).__name__})",
                    "ht_rain": loc_ht,
                    "th_rain": loc_th,
                    "cs_q": loc_q,
                }
            _HISTORY_CACHE[cache_key] = (time.monotonic(), raw_series)
            while len(_HISTORY_CACHE) > 32:
                _HISTORY_CACHE.popitem(last=False)

    # Index operator SQLite telemetry by ICT calendar date (newest first)
    tel_by_date: Dict[str, Dict[str, Any]] = {}
    for rec in recorded_telemetry or []:
        rec_at = str(rec.get("recorded_at") or "")
        if not rec_at:
            continue
        try:
            dt_utc = datetime.fromisoformat(rec_at.replace("Z", "+00:00"))
            d_key = dt_utc.astimezone(tz_ict).date().isoformat()
        except ValueError:
            d_key = rec_at[:10]
        if d_key not in tel_by_date:
            tel_by_date[d_key] = rec

    loc_ht, loc_th, loc_q = _load_local_hydro_series()
    ht_rain = raw_series["ht_rain"]
    th_rain = raw_series["th_rain"]
    cs_q = raw_series["cs_q"]

    days: List[Dict[str, Any]] = []
    cur = end_d
    while cur >= start_d:
        d_s = cur.isoformat()
        r_ht = ht_rain.get(d_s, loc_ht.get(d_s, 0.0))
        r_th = th_rain.get(d_s, loc_th.get(d_s, 0.0))
        q_glofas = cs_q.get(d_s, loc_q.get(d_s, 0.0))
        tel = tel_by_date.get(d_s)

        if tel is not None:
            q_eff = float(tel["discharge_rate"])
            q_src = "Công điện SQLite"
            if tel.get("rainfall_24h") is not None:
                r_24h = float(tel["rainfall_24h"])
            else:
                r_24h = max(r_ht, r_th)
            tide_eff = float(tel["tide_level"]) if tel.get("tide_level") is not None else _KNOWN_TIDES.get(d_s, 1.4)
        elif d_s in _PUBLISHED_PEAKS:
            q_eff = _PUBLISHED_PEAKS[d_s]
            q_src = "Đỉnh công bố SBH"
            r_24h = max(r_ht, r_th)
            tide_eff = _KNOWN_TIDES.get(d_s, 1.4)
        else:
            q_eff = float(q_glofas)
            q_src = "GloFAS Online" if raw_series["source_mode"] == "live_open_meteo" else "Dự phòng cục bộ"
            r_24h = max(r_ht, r_th)
            tide_eff = _KNOWN_TIDES.get(d_s, 1.4)

        days.append({
            "date": d_s,
            "rain_hoa_thinh_mm": round(float(r_ht), 1),
            "rain_tuy_hoa_mm": round(float(r_th), 1),
            "rainfall_24h_mm": round(float(r_24h), 1),
            "glofas_discharge_m3s": round(float(q_glofas), 1),
            "discharge_rate_m3s": round(float(q_eff), 1),
            "discharge_source": q_src,
            "tide_level_m": round(float(tide_eff), 2),
            "infra_state": "S1" if cur < date(2025, 1, 1) else "S2",
            "sar_overlay_id": _SAR_DATE_TO_ID.get(d_s),
        })
        cur -= timedelta(days=1)

    return {
        "start_date": start_d.isoformat(),
        "end_date": end_d.isoformat(),
        "source_mode": raw_series["source_mode"],
        "provider": raw_series["provider"],
        "days": days,
    }


_POINT_WEATHER_LOCK = asyncio.Lock()
_POINT_WEATHER_CACHE: "OrderedDict[tuple[float, float], tuple[float, Dict[str, Any]]]" = OrderedDict()

_VRAIN_LOCK = asyncio.Lock()
_VRAIN_CACHE_TS: float = 0.0
_VRAIN_CACHE_STATIONS: List[Dict[str, Any]] = []


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_km = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r_km * math.asin(min(1.0, math.sqrt(a)))


def _first_finite(raw: Dict[str, Any], keys: tuple[str, ...]) -> Optional[float]:
    for k in keys:
        val = raw.get(k)
        if val is None or isinstance(val, bool):
            continue
        try:
            f = float(val)
            if math.isfinite(f):
                return f
        except (TypeError, ValueError):
            continue
    return None


def _parse_vrain_station(raw: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    name_raw = raw.get("station_name") or raw.get("name") or raw.get("ten_tram") or raw.get("title")
    name = str(name_raw).strip() if name_raw else "Trạm VRain"
    lat = _first_finite(raw, ("lat", "latitude", "vido"))
    lon = _first_finite(raw, ("lon", "lng", "longitude", "kinhdo"))
    if lat is None or lon is None:
        return None

    rain_mm = _first_finite(raw, ("total", "total_rain", "rainfall_24h", "rain_24h", "value", "luong_mua"))
    if rain_mm is None:
        for list_key in ("records", "stats", "data"):
            arr = raw.get(list_key)
            if not isinstance(arr, list) or not arr:
                continue
            total = 0.0
            found = False
            for item in arr:
                if isinstance(item, dict):
                    v = _first_finite(item, ("total", "value", "rain", "rainfall", "luong_mua"))
                else:
                    try:
                        v = float(item) if item is not None and not isinstance(item, bool) else None
                        if v is not None and not math.isfinite(v):
                            v = None
                    except (TypeError, ValueError):
                        v = None
                if v is not None:
                    total += v
                    found = True
            if found:
                rain_mm = total
                break
    if rain_mm is None or rain_mm < 0.0:
        return None
    return {"name": name, "lat": lat, "lon": lon, "rain_mm": rain_mm}


async def _fetch_vrain_measured_24h(lat: float, lon: float, max_km: float = 35.0) -> Optional[Dict[str, Any]]:
    global _VRAIN_CACHE_TS, _VRAIN_CACHE_STATIONS
    if not VRAIN_API_KEY:
        return None

    ttl = min(LIVE_METEO_TTL_S, 600)
    now_mono = time.monotonic()
    stations: List[Dict[str, Any]] = []

    async with _VRAIN_LOCK:
        if _VRAIN_CACHE_STATIONS and (now_mono - _VRAIN_CACHE_TS) < ttl:
            stations = _VRAIN_CACHE_STATIONS
        else:
            tz_ict = timezone(timedelta(hours=7))
            end_ict_dt = datetime.now(tz_ict)
            start_ict_dt = end_ict_dt - timedelta(hours=24)
            try:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    resp = await client.get(
                        f"{VRAIN_API_BASE_URL}/stations/stats",
                        params={
                            "start_time": start_ict_dt.strftime("%Y-%m-%d %H:%M:%S"),
                            "end_time": end_ict_dt.strftime("%Y-%m-%d %H:%M:%S"),
                        },
                        headers={"x-api-key": VRAIN_API_KEY, "Accept": "application/json"},
                    )
                    resp.raise_for_status()
                    body = resp.json()
                raw_list: Any = body
                if isinstance(body, dict):
                    for k in ("data", "stations", "items"):
                        if isinstance(body.get(k), list):
                            raw_list = body[k]
                            break
                if isinstance(raw_list, list):
                    parsed = [p for p in (_parse_vrain_station(item) for item in raw_list) if p is not None]
                    if parsed:
                        _VRAIN_CACHE_STATIONS = parsed
                        _VRAIN_CACHE_TS = time.monotonic()
                        stations = parsed
            except Exception:
                stations = _VRAIN_CACHE_STATIONS

    best_st: Optional[Dict[str, Any]] = None
    best_dist = max_km + 1e-6
    for st in stations:
        dist = _haversine_km(lat, lon, st["lat"], st["lon"])
        if dist <= max_km and dist < best_dist:
            best_dist = dist
            best_st = st

    if best_st is None:
        return None
    return {
        "rain_mm": round(best_st["rain_mm"], 1),
        "station_name": best_st["name"],
        "distance_km": round(best_dist, 1),
    }

_NLP_STOP_TOKENS = {
    "thoi", "tiet", "ngap", "lu", "lut", "nuoc", "mua", "gio", "trieu", "o", "tai",
    "gan", "khu", "vuc", "vung", "xa", "phuong", "thi", "tran", "huyen", "thanh",
    "pho", "tp", "tinh", "xem", "tra", "cuu", "kiem", "du", "bao", "cho", "cua",
    "den", "ve", "hien", "nay", "thuc", "te", "cau", "song", "dap",
}

_LOCAL_PLACES: List[Dict[str, Any]] = [
    {"id": "hoa_thinh", "name": "Xã Hòa Thịnh", "region": "Tây Hòa • Đắk Lắk (Phú Yên cũ)", "lat": 12.978, "lon": 109.245, "zoom": 12.6, "aliases": ["hoa thinh", "hoathinh", "xa hoa thinh", "vung ron ngap hoa thinh"]},
    {"id": "cp07_ql29", "name": "Nút giao QL.29 / Điểm nóng CT01-CP-07", "region": "Hòa Thịnh • Tây Hòa", "lat": 13.0004, "lon": 109.2938, "zoom": 13.4, "aliases": ["ql29", "ql 29", "cp07", "cp 07", "ct01 cp 07", "nut giao ql29"]},
    {"id": "hoa_my_dong", "name": "Xã Hòa Mỹ Đông", "region": "Tây Hòa • Hạ du Sông Ba", "lat": 12.942, "lon": 109.228, "zoom": 12.8, "aliases": ["hoa my dong", "hoamydong"]},
    {"id": "hoa_my_tay", "name": "Xã Hòa Mỹ Tây", "region": "Tây Hòa • Hạ du Sông Ba", "lat": 12.930, "lon": 109.185, "zoom": 12.6, "aliases": ["hoa my tay", "hoamytay"]},
    {"id": "hoa_dong", "name": "Xã Hòa Đồng", "region": "Tây Hòa • Bờ Tây CT.01", "lat": 12.990, "lon": 109.218, "zoom": 12.8, "aliases": ["hoa dong", "hoadong"]},
    {"id": "hoa_phong", "name": "Xã Hòa Phong", "region": "Tây Hòa • Thượng nguồn đồng bằng", "lat": 12.998, "lon": 109.165, "zoom": 12.6, "aliases": ["hoa phong", "hoaphong"]},
    {"id": "hoa_tan_tay", "name": "Xã Hòa Tân Tây", "region": "Tây Hòa • Bờ Nam Sông Ba", "lat": 13.012, "lon": 109.215, "zoom": 12.8, "aliases": ["hoa tan tay", "hoatantay"]},
    {"id": "phu_thu", "name": "Thị trấn Phú Thứ (Tây Hòa)", "region": "Tây Hòa • Trung tâm huyện cũ", "lat": 13.001, "lon": 109.245, "zoom": 13.0, "aliases": ["phu thu", "tay hoa", "trung tam tay hoa"]},
    {"id": "phu_hoa", "name": "Phú Hòa & Cầu Đà Rằng", "region": "Phú Hòa • Bờ Bắc Sông Ba", "lat": 13.058, "lon": 109.266, "zoom": 12.6, "aliases": ["phu hoa", "cau da rang", "da rang", "hoa an", "hoa tri"]},
    {"id": "hoa_tri", "name": "Xã Hòa Trị", "region": "Phú Hòa • Vùng trũng ven sông", "lat": 13.068, "lon": 109.255, "zoom": 12.8, "aliases": ["hoa tri", "hoatri"]},
    {"id": "hoa_thang", "name": "Xã Hòa Thắng", "region": "Phú Hòa • Đông QL.1A", "lat": 13.052, "lon": 109.298, "zoom": 12.8, "aliases": ["hoa thang", "hoathang"]},
    {"id": "tuy_hoa", "name": "TP. Tuy Hòa & Trạm Phú Lâm", "region": "Tuy Hòa • Hạ lưu Sông Ba", "lat": 13.085, "lon": 109.305, "zoom": 12.4, "aliases": ["tuy hoa", "tuyhoa", "phu lam", "phulam", "tp tuy hoa"]},
    {"id": "da_dien", "name": "Cửa biển Đà Diễn", "region": "Tuy Hòa • Cửa thoát lũ chính", "lat": 13.055, "lon": 109.342, "zoom": 12.8, "aliases": ["da dien", "cua da dien", "cua bien da dien"]},
    {"id": "dong_hoa", "name": "Đông Hòa – Sông Bàn Thạch", "region": "Đông Hòa • Vùng rút lũ chậm", "lat": 12.956, "lon": 109.335, "zoom": 12.6, "aliases": ["dong hoa", "ban thach", "song ban thach", "hoa vinh", "hoa xuan"]},
    {"id": "hoa_hiep", "name": "Hòa Hiệp Trung – Hòa Hiệp Nam", "region": "Đông Hòa • Ven biển", "lat": 12.978, "lon": 109.355, "zoom": 12.8, "aliases": ["hoa hiep", "hoa hiep trung", "hoa hiep nam", "cua da nong"]},
    {"id": "tuy_an", "name": "Huyện Tuy An & Thị trấn Chí Thạnh", "region": "Bắc Tuy An • Hành lang CT.01", "lat": 13.185, "lon": 109.225, "zoom": 12.2, "aliases": ["tuy an", "chi thanh", "bac tuy an"]},
    {"id": "o_loan", "name": "Đèo Ô Loan / Km1288", "region": "Tuy An Nam • Khu vực đèo", "lat": 13.210, "lon": 109.268, "zoom": 12.5, "aliases": ["o loan", "deo o loan", "km1288"]},
    {"id": "cung_son", "name": "Trạm Thủy văn Củng Sơn (Sơn Hòa)", "region": "Sơn Hòa • Đầu vào hạ du", "lat": 13.048, "lon": 109.054, "zoom": 12.2, "aliases": ["cung son", "son hoa", "tram cung son"]},
    {"id": "song_ba_ha_dam", "name": "Đập Thủy điện Sông Ba Hạ", "region": "Sơn Hòa / Sông Hinh • Đầu nguồn", "lat": 13.025, "lon": 108.905, "zoom": 12.2, "aliases": ["song ba ha", "dap song ba ha", "thuy dien song ba ha", "sbh"]},
    {"id": "song_hinh", "name": "Huyện Sông Hinh", "region": "Thượng lưu phụ lưu Sông Ba", "lat": 12.942, "lon": 108.940, "zoom": 11.8, "aliases": ["song hinh", "songhinh"]},
    {"id": "song_cau", "name": "Thị xã Sông Cầu", "region": "Bắc Phú Yên cũ • Ven biển", "lat": 13.455, "lon": 109.223, "zoom": 12.0, "aliases": ["song cau", "songcau"]},
]


def _strip_vi_accents(text: str) -> str:
    s = text.replace("đ", "d").replace("Đ", "D")
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(r"[^a-zA-Z0-9\s.]", " ", s.lower())
    return re.sub(r"\s+", " ", s).strip()


def _extract_nlp_place_query(raw_query: str) -> tuple[str, str]:
    norm = _strip_vi_accents(raw_query)
    tokens = [tok for tok in norm.split() if tok not in _NLP_STOP_TOKENS]
    cleaned = " ".join(tokens).strip() or norm
    return norm, cleaned


def _in_baha_domain(lat: float, lon: float) -> bool:
    return 12.75 <= lat <= 13.35 and 108.85 <= lon <= 109.55


async def search_locations_nlp(query: str, limit: int = 6) -> List[Dict[str, Any]]:
    norm_full, cleaned = _extract_nlp_place_query(query)
    if not norm_full:
        return []

    scored_local: List[tuple[float, Dict[str, Any]]] = []
    for place in _LOCAL_PLACES:
        candidates = [_strip_vi_accents(place["name"]), *place["aliases"]]
        best_score = 0.0
        for cand in candidates:
            if cleaned == cand or norm_full == cand:
                best_score = max(best_score, 1.0)
            elif cleaned and cleaned in cand:
                best_score = max(best_score, 0.88 + 0.08 * (len(cleaned) / max(len(cand), 1)))
            elif cand in norm_full:
                best_score = max(best_score, 0.85)
            else:
                q_toks = set(cleaned.split())
                c_toks = set(cand.split())
                if q_toks and c_toks:
                    overlap = len(q_toks & c_toks) / len(q_toks)
                    seq = SequenceMatcher(None, cleaned, cand).ratio()
                    best_score = max(best_score, 0.55 * overlap + 0.45 * seq)
        if best_score >= 0.48:
            scored_local.append((
                best_score,
                {
                    "id": place["id"],
                    "name": place["name"],
                    "region": place["region"],
                    "lat": place["lat"],
                    "lon": place["lon"],
                    "zoom": place["zoom"],
                    "in_baha_domain": _in_baha_domain(place["lat"], place["lon"]),
                    "source": "local_nlp",
                    "score": round(best_score, 3),
                },
            ))

    scored_local.sort(key=lambda item: item[0], reverse=True)
    results: List[Dict[str, Any]] = [item[1] for item in scored_local[:limit]]

    # Also query Open-Meteo Geocoding API so users can search any province/city outside Phu Yen
    online_items: List[Dict[str, Any]] = []
    geo_query = cleaned if len(cleaned) >= 2 else norm_full
    if len(geo_query) >= 2:
        try:
            async with httpx.AsyncClient(timeout=4.5) as client:
                resp = await client.get(
                    "https://geocoding-api.open-meteo.com/v1/search",
                    params={"name": geo_query, "count": 6, "language": "vi", "format": "json"},
                )
                resp.raise_for_status()
                raw_results = resp.json().get("results") or []
                # Sort Vietnam results first while keeping geocoding relevance
                raw_results.sort(key=lambda r: 0 if r.get("country_code") == "VN" else 1)
                for row in raw_results:
                    lat_v = float(row["latitude"])
                    lon_v = float(row["longitude"])
                    admin_parts = [p for p in (row.get("admin1"), row.get("country")) if p]
                    online_items.append({
                        "id": f"geo_{row.get('id', f'{lat_v:.3f}_{lon_v:.3f}')}",
                        "name": str(row.get("name") or geo_query),
                        "region": " • ".join(admin_parts) if admin_parts else "Toàn cầu",
                        "lat": round(lat_v, 4),
                        "lon": round(lon_v, 4),
                        "zoom": 12.2 if _in_baha_domain(lat_v, lon_v) else 11.2,
                        "in_baha_domain": _in_baha_domain(lat_v, lon_v),
                        "source": "open_meteo_geocoding",
                        "score": 0.72 if row.get("country_code") == "VN" else 0.55,
                    })
        except Exception:
            online_items = []

    merged: List[Dict[str, Any]] = list(results)
    for item in online_items:
        duplicate = any(
            abs(ex["lat"] - item["lat"]) < 0.03 and abs(ex["lon"] - item["lon"]) < 0.03
            for ex in merged
        )
        if not duplicate:
            merged.append(item)
        if len(merged) >= limit:
            break

    return merged[:limit]


async def _attach_measured_rain(
    base: Dict[str, Any],
    lat: float,
    lon: float,
    display_name: str,
    operator_rain_24h: Optional[float] = None,
    operator_source: Optional[str] = None,
) -> Dict[str, Any]:
    res = dict(base)
    res["location_name"] = display_name
    vrain_obs = await _fetch_vrain_measured_24h(lat, lon)
    if vrain_obs is not None:
        res["rain_measured_24h_mm"] = vrain_obs["rain_mm"]
        res["rain_measured_source"] = "vrain_api"
        res["rain_measured_station"] = f"{vrain_obs['station_name']} (~{vrain_obs['distance_km']:.1f} km)"
        res["source_note"] = (
            f"Mưa 24h qua đo thật tại trạm VRain {vrain_obs['station_name']} "
            f"(~{vrain_obs['distance_km']:.1f} km); dự báo 24h tới & triều từ Open-Meteo."
        )
    elif (
        res.get("in_baha_domain")
        and operator_rain_24h is not None
        and math.isfinite(float(operator_rain_24h))
    ):
        res["rain_measured_24h_mm"] = round(float(operator_rain_24h), 1)
        res["rain_measured_source"] = "operator_telemetry"
        res["rain_measured_station"] = (operator_source or "Công điện trực ban").strip()
        res["source_note"] = (
            f"Mưa 24h qua theo số đo trực ban ({res['rain_measured_station']}); "
            "dự báo 24h tới & triều từ Open-Meteo."
        )
    else:
        res["rain_measured_24h_mm"] = None
        res["rain_measured_source"] = "unavailable"
        res["rain_measured_station"] = None
        if res.get("source_mode") == "live_open_meteo" and "MET Norway" not in str(res.get("provider") or ""):
            res["source_note"] = (
                f"Chưa kết nối trạm đo mưa thực tế tại {display_name} "
                f"({lat:.4f}°N, {lon:.4f}°E); dự báo 24h tới, nhiệt độ & triều từ mô hình Open-Meteo."
            )
    return res


async def get_live_weather_at(
    lat: float,
    lon: float,
    name: str = "",
    operator_rain_24h: Optional[float] = None,
    operator_source: Optional[str] = None,
) -> Dict[str, Any]:
    key = (round(float(lat), 3), round(float(lon), 3))
    now_mono = time.monotonic()
    ttl = min(LIVE_METEO_TTL_S, 600)

    async with _POINT_WEATHER_LOCK:
        cached = _POINT_WEATHER_CACHE.get(key)
        if cached is not None and (now_mono - cached[0]) < ttl:
            _POINT_WEATHER_CACHE.move_to_end(key)
            base_cached = cached[1]
            display_cached = name.strip() or str(base_cached.get("location_name") or f"{lat:.4f}°N, {lon:.4f}°E")
            return await _attach_measured_rain(
                base_cached, lat, lon, display_cached, operator_rain_24h, operator_source
            )

    now = datetime.now(timezone.utc)
    anchor = now.replace(minute=0, second=0, microsecond=0)
    local_day = now.astimezone(timezone(timedelta(hours=7))).date().isoformat()
    in_domain = _in_baha_domain(lat, lon)
    display_name = name.strip() or f"{lat:.4f}°N, {lon:.4f}°E"

    weather_url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat:.4f}&longitude={lon:.4f}"
        "&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m"
        "&hourly=precipitation,wind_speed_10m"
        "&past_days=2&forecast_days=2&timeformat=unixtime&timezone=GMT"
    )
    marine_url = (
        "https://marine-api.open-meteo.com/v1/marine"
        f"?latitude={lat:.4f}&longitude={lon:.4f}"
        "&hourly=sea_level_height_msl&past_days=1&forecast_days=1&timeformat=unixtime&timezone=GMT"
    )
    flood_url = (
        "https://flood-api.open-meteo.com/v1/flood"
        f"?latitude={lat:.4f}&longitude={lon:.4f}"
        "&daily=river_discharge&past_days=1&forecast_days=2&timezone=Asia%2FBangkok"
    )

    async def _safe_get(client: httpx.AsyncClient, url: str) -> Optional[Dict[str, Any]]:
        try:
            r = await client.get(url)
            r.raise_for_status()
            return r.json()
        except Exception:
            return None

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            async def _safe_get_weather() -> tuple[Optional[Dict[str, Any]], Optional[Exception]]:
                try:
                    r = await client.get(weather_url)
                    r.raise_for_status()
                    return r.json(), None
                except Exception as exc:
                    return None, exc

            (w_data, w_err), m_json, f_json = await asyncio.gather(
                _safe_get_weather(),
                _safe_get(client, marine_url),
                _safe_get(client, flood_url),
            )

            met_data: Optional[Dict[str, Any]] = None
            if w_data is None:
                met_data = await _fetch_met_norway_point(client, lat, lon, anchor)
                if met_data is None:
                    raise (w_err or ValueError("Weather providers unavailable"))

        tide_msl_m: Optional[float] = None
        tide_level_m: Optional[float] = None
        if isinstance(m_json, dict) and not m_json.get("error"):
            m_hourly = m_json.get("hourly", {})
            anchor_ts = int(anchor.timestamp())
            best_val: Optional[float] = None
            best_dist = 10**12
            for t_raw, lvl_raw in zip(m_hourly.get("time", []), m_hourly.get("sea_level_height_msl", [])):
                if lvl_raw is None:
                    continue
                try:
                    lvl = float(lvl_raw)
                    t_val = int(t_raw)
                except (TypeError, ValueError):
                    continue
                if math.isfinite(lvl) and abs(t_val - anchor_ts) < best_dist:
                    best_dist = abs(t_val - anchor_ts)
                    best_val = lvl
            if best_val is not None and best_dist <= 6 * 3600:
                tide_msl_m = round(best_val, 3)
                tide_level_m = round(min(2.5, max(0.5, 1.4 + best_val)), 2)

        q_glofas: Optional[float] = None
        if isinstance(f_json, dict) and not f_json.get("error"):
            daily = f_json.get("daily", {})
            times = daily.get("time", [])
            q_arr = daily.get("river_discharge", [])
            if local_day in times:
                val = q_arr[times.index(local_day)]
                if val is not None and math.isfinite(float(val)):
                    q_glofas = round(float(val), 1)

        if w_data is not None:
            rain_past_24, rain_next_24, wind_max = _rain_windows(w_data.get("hourly", {}), anchor)
            cur = w_data.get("current") or {}
            temp_c = cur.get("temperature_2m")
            hum_pct = cur.get("relative_humidity_2m")
            cur_rain = cur.get("precipitation")
            payload: Dict[str, Any] = {
                "location_name": display_name,
                "lat": round(float(lat), 4),
                "lon": round(float(lon), 4),
                "in_baha_domain": in_domain,
                "source_mode": "live_open_meteo",
                "fetched_at": now.isoformat(),
                "provider": "Open-Meteo Forecast + Marine + GloFAS (Theo tọa độ riêng)",
                "temperature_c": round(float(temp_c), 1) if temp_c is not None else None,
                "humidity_pct": round(float(hum_pct), 0) if hum_pct is not None else None,
                "current_precip_mm": round(float(cur_rain), 1) if cur_rain is not None else None,
                "rain_last_24h_mm": round(rain_past_24, 1),
                "rain_next_24h_mm": round(rain_next_24, 1),
                "wind_max_kmh": round(wind_max, 1),
                "tide_msl_m": tide_msl_m,
                "tide_level_m": tide_level_m,
                "glofas_discharge_m3s": q_glofas,
                "source_note": f"Dữ liệu thời tiết thực tế lấy riêng tại {display_name} ({lat:.4f}°N, {lon:.4f}°E).",
            }
        else:
            assert met_data is not None
            payload = {
                "location_name": display_name,
                "lat": round(float(lat), 4),
                "lon": round(float(lon), 4),
                "in_baha_domain": in_domain,
                "source_mode": "live_open_meteo",
                "fetched_at": now.isoformat(),
                "provider": "MET Norway Forecast (Dự phòng Open-Meteo)",
                "temperature_c": met_data["temperature_c"],
                "humidity_pct": met_data["humidity_pct"],
                "current_precip_mm": met_data["current_precip_mm"],
                "rain_last_24h_mm": 0.0,
                "rain_next_24h_mm": met_data["rain_next_24h_mm"],
                "wind_max_kmh": met_data["wind_max_kmh"],
                "tide_msl_m": tide_msl_m,
                "tide_level_m": tide_level_m,
                "glofas_discharge_m3s": q_glofas,
                "source_note": (
                    f"Open-Meteo tạm giới hạn ({_exc_reason(w_err) if w_err else 'N/A'}); "
                    f"đang dùng dự báo MET Norway tại {display_name} ({lat:.4f}°N, {lon:.4f}°E); mưa 24h qua giữ 0 mm."
                ),
            }
    except Exception as exc:
        reason = _exc_reason(exc)
        payload = {
            "location_name": display_name,
            "lat": round(float(lat), 4),
            "lon": round(float(lon), 4),
            "in_baha_domain": in_domain,
            "source_mode": "offline_fallback",
            "fetched_at": now.isoformat(),
            "provider": f"Local Fallback ({reason})",
            "temperature_c": None,
            "humidity_pct": None,
            "current_precip_mm": None,
            "rain_last_24h_mm": 0.0,
            "rain_next_24h_mm": 0.0,
            "wind_max_kmh": 0.0,
            "tide_msl_m": None,
            "tide_level_m": None,
            "glofas_discharge_m3s": None,
            "source_note": f"Không thể kết nối Open-Meteo/MET Norway tại {display_name} ({reason}); giữ giá trị dự phòng 0 mm.",
        }

    async with _POINT_WEATHER_LOCK:
        _POINT_WEATHER_CACHE[key] = (time.monotonic(), payload)
        while len(_POINT_WEATHER_CACHE) > 64:
            _POINT_WEATHER_CACHE.popitem(last=False)

    return await _attach_measured_rain(
        payload, lat, lon, display_name, operator_rain_24h, operator_source
    )
