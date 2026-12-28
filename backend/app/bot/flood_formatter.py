"""Two-tier safety formatting, bounded zoomable maps, and Option B report cards for the Telegram Bot."""

import asyncio
from datetime import datetime, timezone
import html
import math
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

from app.bot.map_render import (
    ZOOM_WIDTHS_M,
    render_local_smooth_overlay_png,
    render_point_flood_map_png,
)
from app.core import config
from app.models.surrogate_engine import get_engine
from app.services import evn_scada, live_weather, ops_db

SAFETY_DISCLAIMER_VI = (
    "Lưu ý an toàn: Mô phỏng lưới 150 m chỉ mang tính tham khảo sàng lọc — "
    "người dân tuyệt đối tuân thủ lệnh sơ tán của Ban Chỉ huy PCTT địa phương."
)

QUICK_PLACE_IDS = ("hoa_thinh", "cp07_ql29", "phu_thu", "phu_hoa", "tuy_hoa", "dong_hoa")
REPORT_BUTTON_TEXT = "📣 Báo cáo ngập"

RISK_ORDER = {"SAFE": 0, "CAUTION": 1, "HIGH": 2, "EXTREME": 3}
ALERT_ORDER = {
    "LEVEL_1_NORMAL": 0,
    "EARLY_RAIN": 1,
    "LEVEL_2_WATCH": 2,
    "LEVEL_3_WARNING": 3,
    "LEVEL_4_EMERGENCY": 4,
}

_TIER_BADGES = {
    "SAFE": "🟢 AN TOÀN (&lt; 0,15 m)",
    "CAUTION": "🟡 CẢNH BÁO NGẬP NÔNG (0,15–0,30 m)",
    "HIGH": "🟠 NGẬP SÂU / CHIA CẮT (≥ 0,30 m)",
    "EXTREME": "🔴 NGUY HIỂM ĐẶC BIỆT (≥ 1,20 m)",
    "PERMANENT_WATER": "🌊 MẶT SÔNG / HỒ / BIỂN THƯỜNG XUYÊN (KHÔNG TÍNH NGẬP)",
    "NO_DATA": "⚪ KHÔNG ĐỦ DỮ LIỆU THỦY LỰC",
    "OUT_OF_DOMAIN": "⚪ NGOÀI VÙNG MÔ PHỎNG HẠ DU",
}

_SIDE_LABELS = {
    "WEST_UPSTREAM": "Bờ Tây (thượng lưu CT.01 — vùng dễ dềnh lũ)",
    "EAST_DOWNSTREAM": "Bờ Đông (hạ lưu CT.01)",
    "CORRIDOR": "Hành lang cao tốc CT.01",
}

CATEGORY_LABELS_VI = {
    "FLOOD_DEPTH": "Ngập sâu",
    "CULVERT_CLOGGING": "Tắc cống",
    "ROAD_CUTOFF": "Cắt đường / Chia cắt",
    "SLOPE_EMBANKMENT_DAMAGE": "Sạt lở / Nứt nền",
}

SEVERITY_LABELS_VI = {
    "INFO": "🟢 Theo dõi",
    "WARNING": "🟡 Cảnh báo",
    "CRITICAL": "🔴 Khẩn cấp",
}

_BEST_MAP_WIDTH_M = 6000
_BEST_MAP_LABEL = "6 km"


def fmt_vi(val: float, decimals: int = 2) -> str:
    s = f"{val:,.{decimals}f}"
    return s.replace(",", "_").replace(".", ",").replace("_", ".")


def get_quick_place_by_id(place_id: str) -> Optional[Dict[str, Any]]:
    for p in live_weather._LOCAL_PLACES:
        if p["id"] == place_id:
            return p
    return None


def build_quick_places_keyboard() -> Dict[str, Any]:
    rows: List[List[Dict[str, str]]] = []
    short_labels = {
        "hoa_thinh": "📍 Hòa Thịnh",
        "cp07_ql29": "📍 QL.29 / CP-07",
        "phu_thu": "📍 Phú Thứ",
        "phu_hoa": "📍 Cầu Đà Rằng",
        "tuy_hoa": "📍 TP. Tuy Hòa",
        "dong_hoa": "📍 Đông Hòa",
    }
    pair: List[Dict[str, str]] = []
    for pid in QUICK_PLACE_IDS:
        pair.append({"text": short_labels[pid], "callback_data": f"loc:{pid}"})
        if len(pair) == 2:
            rows.append(pair)
            pair = []
    if pair:
        rows.append(pair)
    rows.append([{"text": "📊 Tổng quan toàn lưu vực", "callback_data": "overview"}])
    return {"inline_keyboard": rows}


def build_gps_reply_keyboard() -> Dict[str, Any]:
    return {
        "keyboard": [
            [{"text": "📍 Gửi vị trí GPS của tôi", "request_location": True}],
            [{"text": REPORT_BUTTON_TEXT}, {"text": "/tongquan"}, {"text": "/nha"}, {"text": "/trogiup"}],
        ],
        "resize_keyboard": True,
        "is_persistent": True,
    }


def _coord_token(lat: float, lon: float) -> str:
    return f"{lat:.4f}:{lon:.4f}"


def _map_callback(action: str, mode: str, coords: str, name: str) -> str:
    # Preserve the message's own label within Telegram's 64-byte callback_data limit.
    prefix = f"{action}:{mode}|"
    suffix = f":{coords}"
    budget = max(0, 64 - len((prefix + suffix).encode("utf-8")))
    clean_name = name.replace(":", " ").replace("|", " ").strip()
    label = "gps" if clean_name == "Vị trí GPS của bạn" else clean_name
    label = label.encode("utf-8")[:budget].decode("utf-8", errors="ignore").rstrip()
    return prefix + label + suffix


def _map_mode_and_name(token: str, fallback_name: str) -> Tuple[str, str]:
    mode, _, label = token.partition("|")
    if label == "gps":
        return mode, "Vị trí GPS của bạn"
    return mode, label or fallback_name


def _build_location_actions_rows(lat: float, lon: float, location_name: str) -> List[List[Dict[str, Any]]]:
    tok = _coord_token(lat, lon)
    return [
        [{"text": "🗺️ Xem bản đồ ngập hiện tại", "callback_data": _map_callback("mapz", "0", tok, location_name)}],
        [
            {"text": "📣 Báo cáo ngập tại đây", "callback_data": f"rep:{tok}"},
            {"text": "🔔 Đăng ký cảnh báo", "callback_data": f"sub:{tok}"},
        ],
    ]


def build_map_actions_keyboard(lat: float, lon: float) -> Dict[str, Any]:
    tok = _coord_token(lat, lon)
    return {
        "inline_keyboard": [
            [
                {"text": "📣 Báo cáo ngập tại đây", "callback_data": f"rep:{tok}"},
                {"text": "🔔 Đăng ký cảnh báo", "callback_data": f"sub:{tok}"},
            ]
        ]
    }


def _resolve_current_params(
    live: Dict[str, Any],
    pt_wx: Optional[Dict[str, Any]],
    active_tel: Optional[Dict[str, Any]],
) -> Tuple[float, float, float, str, Optional[str]]:
    suggested = live.get("suggested_inputs") or {}
    if active_tel is not None:
        q = float(active_tel["discharge_rate"])
        r = (
            float(active_tel["rainfall_24h"])
            if active_tel.get("rainfall_24h") is not None
            else float(suggested.get("rainfall_24h", (pt_wx or {}).get("rain_next_24h_mm", 0.0)))
        )
        tide = (
            float(active_tel["tide_level"])
            if active_tel.get("tide_level") is not None
            else float(suggested.get("tide_level", 1.4))
        )
        retrofit = "FIELD_VERIFIED" if active_tel.get("use_field_verified_culverts") else None
        return q, r, tide, f"Xả đập chính thức Q={fmt_vi(q, 0)} m³/s • Mưa {fmt_vi(r, 0)} mm", retrofit

    evn = live.get("evn_scada") or {}
    has_evn = bool(evn.get("available")) and live.get("effective_discharge_m3s") is not None
    if has_evn:
        q = min(20000.0, max(0.0, float(live["effective_discharge_m3s"])))
    else:
        q_raw = (pt_wx or {}).get("glofas_discharge_m3s")
        if q_raw is None:
            q_raw = live.get("glofas_cung_son_m3s")
        if q_raw is None or (live.get("is_stale") and (pt_wx or {}).get("source_mode") == "offline_fallback"):
            q = 0.0
        else:
            q = min(20000.0, max(0.0, float(q_raw)))

    r_raw = (pt_wx or {}).get("rain_last_24h_mm")
    if r_raw is None or (pt_wx or {}).get("source_mode") == "offline_fallback":
        r = 0.0
    else:
        r = min(600.0, max(0.0, float(r_raw)))

    tide_raw = (pt_wx or {}).get("tide_level_m")
    if tide_raw is None:
        tide_raw = suggested.get("tide_level")
    tide = min(3.0, max(0.0, float(tide_raw))) if tide_raw is not None else 1.4
    if has_evn:
        return q, r, tide, f"Hiện tại (EVN SCADA) • Q={fmt_vi(q, 0)} m³/s • Mưa 24h {fmt_vi(r, 0)} mm", None
    return q, r, tide, f"Hiện tại (chưa có công điện) • GloFAS Q={fmt_vi(q, 0)} m³/s • Mưa 24h {fmt_vi(r, 0)} mm", None


def _run_point_pair(
    lat: float,
    lon: float,
    q: float,
    r: float,
    tide: float,
    retrofit_nom: Optional[str],
):
    eng = get_engine()
    engine_mode = "lsg_hybrid" if eng.lsg_available else "fast_lgbm"
    p_nom = eng.inspect_point(
        lat, lon, q, r, tide, "S2", "S1", engine_mode, 0.06, retrofit_nom
    )
    p_worst = eng.inspect_point(
        lat, lon, q, r, tide, "S2", "S1", engine_mode, 0.02, None
    )
    return p_nom, p_worst


def _worst_tier(t1: str, t2: str) -> str:
    if t1 in ("OUT_OF_DOMAIN", "NO_DATA"):
        return t1
    if t2 in ("OUT_OF_DOMAIN", "NO_DATA"):
        return t2
    return t1 if RISK_ORDER.get(t1, 0) >= RISK_ORDER.get(t2, 0) else t2


def _format_outside_domain_block(
    location_name: str,
    lat: float,
    lon: float,
    pt_wx: Dict[str, Any],
    active_tel: Optional[Dict[str, Any]],
) -> str:
    esc_name = html.escape(location_name)
    lines = [
        f"⚪ <b>NGOÀI VÙNG MÔ PHỎNG THỦY LỰC — {esc_name}</b>",
        f"Tọa độ: <code>{lat:.4f}, {lon:.4f}</code>",
        "",
        "Vị trí này không thuộc lưới tính toán ngập Hạ du Sông Ba Hạ (150 m), nên <b>không có dữ liệu độ sâu ngập để đánh giá an toàn</b>.",
        "",
        f"🌧️ Dự báo mưa 24h tới (Open-Meteo): <b>{fmt_vi(pt_wx['rain_next_24h_mm'], 1)} mm</b>",
        f"🌧️ Mưa 24h qua: <b>{fmt_vi(pt_wx['rain_last_24h_mm'], 1)} mm</b> • Gió tối đa: <b>{fmt_vi(pt_wx['wind_max_kmh'], 1)} km/h</b>",
    ]
    if active_tel is not None:
        lines.append(
            f"\n🚨 <i>Lưu ý: Đang có công điện xả đập Sông Ba Hạ Q={fmt_vi(active_tel['discharge_rate'], 0)} m³/s "
            f"({html.escape(str(active_tel['source_ref']))}).</i>"
        )
    lines.append(f"\n<i>{SAFETY_DISCLAIMER_VI}</i>")
    return "\n".join(lines)


def _format_ict_short(iso_ts: Optional[str]) -> str:
    raw = str(iso_ts or "").strip()
    if not raw:
        return ""
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(evn_scada.TZ_ICT).strftime("%H:%M %d/%m")
    except ValueError:
        return ""


def _format_latest_discharge_line(
    live: Dict[str, Any],
    evn: Dict[str, Any],
    has_evn: bool,
    glofas_q: Any,
) -> str:
    if has_evn:
        sbh = evn.get("sbh") or {}
        sh = evn.get("song_hinh") or {}
        eff_q = float(live["effective_discharge_m3s"])
        sbh_qx = float(sbh.get("sum_qx_m3s") or 0.0)
        sh_qx = float(sh.get("sum_qx_m3s") or 0.0)
        sbh_qve = sbh.get("qve_m3s")
        sh_qve = sh.get("qve_m3s")
        route_lbl = "VPMC 4 đoạn" if evn.get("routing_method") == "vpmc_4reach" else "0,96×"
        sync_note = f" ({html.escape(str(evn['sync_info']))})" if evn.get("sync_info") else ""
        scada_line = (
            f"📡 <b>EVN SCADA trực tuyến:</b> Hợp lưu <b>{fmt_vi(eff_q, 1)} m³/s</b> ({route_lbl}) "
            f"• SBH xả <b>{fmt_vi(sbh_qx, 1)}</b>, Sông Hinh xả <b>{fmt_vi(sh_qx, 1)} m³/s</b>{sync_note}"
        )
        if sbh_qve is not None or sh_qve is not None:
            scada_line += (
                f" • Lưu lượng về hồ: SBH {fmt_vi(float(sbh_qve or 0.0), 1)}, "
                f"SH {fmt_vi(float(sh_qve or 0.0), 1)} m³/s"
            )
        return scada_line

    hist_evn: Optional[Dict[str, Any]] = None
    try:
        rows = ops_db.list_scada_history(hours=336)
        hist_evn = evn_scada.build_evn_scada_from_history(rows, max_age_hours=336.0)
    except Exception:
        hist_evn = None
    if hist_evn is not None:
        sbh = hist_evn.get("sbh") or {}
        sh = hist_evn.get("song_hinh") or {}
        sbh_qx = float(sbh.get("sum_qx_m3s") or 0.0)
        sh_qx = float(sh.get("sum_qx_m3s") or 0.0)
        sbh_qve = sbh.get("qve_m3s")
        sh_qve = sh.get("qve_m3s")
        routed_q = float(hist_evn.get("routed_confluence_m3s") or 0.0)
        ts_str = _format_ict_short(hist_evn.get("latest_obs_time"))
        time_note = f", lúc {ts_str}" if ts_str else ""
        line = (
            f"💧 <b>Xả đập gần nhất (EVN SCADA{time_note}):</b> "
            f"SBH xả <b>{fmt_vi(sbh_qx, 1)}</b>, Sông Hinh xả <b>{fmt_vi(sh_qx, 1)} m³/s</b> "
            f"• Hợp lưu ước tính <b>{fmt_vi(routed_q, 1)} m³/s</b>"
        )
        if sbh_qve is not None or sh_qve is not None:
            line += (
                f" • Lưu lượng về hồ: SBH {fmt_vi(float(sbh_qve or 0.0), 1)}, "
                f"SH {fmt_vi(float(sh_qve or 0.0), 1)} m³/s"
            )
        return line

    latest_tels: List[Dict[str, Any]] = []
    try:
        latest_tels = ops_db.list_dam_telemetry(limit=1)
    except Exception:
        latest_tels = []
    if latest_tels:
        tel = latest_tels[0]
        ts_str = _format_ict_short(tel.get("recorded_at"))
        time_note = f" lúc {ts_str}" if ts_str else ""
        src_raw = str(tel.get("source_ref") or "").strip()
        src_note = f" ({html.escape(src_raw)})" if src_raw else ""
        return (
            f"💧 <b>Xả đập gần nhất (công điện{time_note}):</b> "
            f"Sông Ba Hạ <b>{fmt_vi(float(tel.get('discharge_rate') or 0.0), 0)} m³/s</b>{src_note}"
        )

    if glofas_q is not None:
        return (
            f"💧 <b>Xả đập gần nhất:</b> Chưa có số đo SCADA/công điện — "
            f"tạm tham chiếu lưu lượng sông GloFAS <b>{fmt_vi(float(glofas_q), 0)} m³/s</b>."
        )
    return "<i>Chưa có số liệu xả đập gần nhất từ EVN SCADA hoặc công điện.</i>"


async def inspect_location_two_tier(
    lat: float,
    lon: float,
    location_name: str,
) -> Dict[str, Any]:
    """Build current flood & weather status for (lat, lon), including dry / non-flooded state."""
    live, pt_wx = await asyncio.gather(
        live_weather.get_live_conditions(),
        live_weather.get_live_weather_at(lat, lon, name=location_name),
    )
    active_tel = ops_db.get_active_dam_telemetry()
    in_domain = live_weather._in_baha_domain(lat, lon)
    tok = _coord_token(lat, lon)
    esc_name = html.escape(location_name)
    is_live = active_tel is not None
    q, r, tide, _, retrofit_nom = _resolve_current_params(live, pt_wx, active_tel)

    if not in_domain:
        text = _format_outside_domain_block(location_name, lat, lon, pt_wx, active_tel if is_live else None)
        return {
            "text": text,
            "reply_markup": {
                "inline_keyboard": [
                    [{"text": "📣 Báo cáo ngập tại đây", "callback_data": f"rep:{tok}"}],
                    [{"text": "🔔 Đăng ký cảnh báo mưa lớn tại đây", "callback_data": f"sub:{tok}"}],
                ]
            },
            "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
            "risk_tier": "OUT_OF_DOMAIN",
            "in_baha_domain": False,
        }

    p_nom, p_worst = await asyncio.to_thread(_run_point_pair, lat, lon, q, r, tide, retrofit_nom)
    if p_nom.risk_tier == "PERMANENT_WATER":
        badge = _TIER_BADGES["PERMANENT_WATER"]
        lines = [
            f"🌊 <b>{esc_name}</b>",
            f"<code>{lat:.4f}, {lon:.4f}</code>",
            "",
            f"<b>{badge}</b>",
            html.escape(p_nom.advisory_vi),
            "",
            f"🌧️ Dự báo mưa 24h tới: <b>{fmt_vi(pt_wx['rain_next_24h_mm'], 1)} mm</b>",
            f"\n<i>{SAFETY_DISCLAIMER_VI}</i>",
        ]
        return {
            "text": "\n".join(lines),
            "reply_markup": {"inline_keyboard": _build_location_actions_rows(lat, lon, location_name)},
            "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
            "risk_tier": "PERMANENT_WATER",
            "in_baha_domain": True,
        }
    if p_nom.risk_tier == "NO_DATA" and p_nom.surface_type in ("MIXED_WATER_BANK", "UPLAND_HIGH"):
        label_hdr = "VEN SÔNG / HỒ HỖN HỢP" if p_nom.surface_type == "MIXED_WATER_BANK" else "ĐỊA HÌNH ĐỒI NÚI CAO"
        lines = [
            f"⚪ <b>{label_hdr} — {esc_name}</b>",
            f"Tọa độ: <code>{lat:.4f}, {lon:.4f}</code>",
            "",
            html.escape(p_nom.advisory_vi),
            "",
            f"🌧️ Dự báo mưa 24h tới: <b>{fmt_vi(pt_wx['rain_next_24h_mm'], 1)} mm</b>",
            f"\n<i>{SAFETY_DISCLAIMER_VI}</i>",
        ]
        return {
            "text": "\n".join(lines),
            "reply_markup": {"inline_keyboard": _build_location_actions_rows(lat, lon, location_name)},
            "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
            "risk_tier": "NO_DATA",
            "in_baha_domain": True,
        }
    if p_nom.risk_tier in ("OUT_OF_DOMAIN", "NO_DATA"):
        text = _format_outside_domain_block(location_name, lat, lon, pt_wx, active_tel if is_live else None)
        return {
            "text": text,
            "reply_markup": {
                "inline_keyboard": [
                    [{"text": "📣 Báo cáo ngập tại đây", "callback_data": f"rep:{tok}"}],
                    [{"text": "🔔 Đăng ký cảnh báo mưa lớn tại đây", "callback_data": f"sub:{tok}"}],
                ]
            },
            "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
            "risk_tier": p_nom.risk_tier,
            "in_baha_domain": False,
        }

    worst_tier = _worst_tier(p_nom.risk_tier, p_worst.risk_tier)
    badge = _TIER_BADGES.get(worst_tier, worst_tier)
    side_text = _SIDE_LABELS.get(p_nom.side_of_ct01, p_nom.side_of_ct01)
    adv_text = p_worst.advisory_vi if RISK_ORDER.get(p_worst.risk_tier, 0) > RISK_ORDER.get(p_nom.risk_tier, 0) else p_nom.advisory_vi
    kb_rows = _build_location_actions_rows(lat, lon, location_name)

    if not is_live:
        evn = live.get("evn_scada") or {}
        has_evn = bool(evn.get("available")) and live.get("effective_discharge_m3s") is not None
        rain_next = float(pt_wx["rain_next_24h_mm"])
        rain_warn = (
            f"\n⚠️ <b>Cảnh báo mưa lớn:</b> Dự báo vượt ngưỡng {fmt_vi(config.TELEGRAM_EARLY_RAIN_MM, 0)} mm/24h!"
            if rain_next >= config.TELEGRAM_EARLY_RAIN_MM
            else ""
        )
        glofas_q = pt_wx.get("glofas_discharge_m3s") or live.get("glofas_cung_son_m3s")
        is_dry_now = worst_tier == "SAFE" and p_worst.flood_depth_m < 0.15
        flood_status_line = (
            f"Tình trạng ngập hiện tại: <b>{badge}</b> — Hiện không ngập (<b>{fmt_vi(p_nom.flood_depth_m, 2)} m</b>)"
            if is_dry_now
            else f"Tình trạng ngập hiện tại: <b>{badge}</b>"
        )
        lines = [
            f"⏳ <b>THEO DÕI NỀN — {esc_name}</b>",
            _format_latest_discharge_line(live, evn, has_evn, glofas_q),
        ]
        lines.extend([
            "",
            flood_status_line,
            f"Vị trí: {html.escape(side_text)}",
        ])
        if not is_dry_now:
            lines.extend([
                f"🌊 Độ sâu ngập ước tính hiện tại: <b>{fmt_vi(p_nom.flood_depth_m, 2)} m → {fmt_vi(p_worst.flood_depth_m, 2)} m</b>",
                "   <i>(cống thông thường α=0,06 → xấu nhất khi tắc cống α=0,02)</i>",
                f"⏱️ Thời gian ngập ước tính: <b>{fmt_vi(p_nom.duration_hours, 1)} – {fmt_vi(p_worst.duration_hours, 1)} giờ</b>",
            ])
        lines.extend([
            "",
            f"🌧️ Dự báo mưa 24h tới: <b>{fmt_vi(rain_next, 1)} mm</b>{rain_warn}",
            f"🌧️ Mưa 24h qua: <b>{fmt_vi(pt_wx['rain_last_24h_mm'], 1)} mm</b> • Gió tối đa: <b>{fmt_vi(pt_wx['wind_max_kmh'], 1)} km/h</b>",
        ])
        if not has_evn and glofas_q is not None:
            lines.append(
                f"🌊 Lưu lượng sông mô phỏng GloFAS: <b>{fmt_vi(float(glofas_q), 0)} m³/s</b> "
                "<i>(mô phỏng ngày, chưa phải số đo xả đập)</i>"
            )
        lines.append(f"\n<i>{SAFETY_DISCLAIMER_VI}</i>")
        return {
            "text": "\n".join(lines),
            "reply_markup": {"inline_keyboard": kb_rows},
            "mode": "BACKGROUND_WATCH",
            "risk_tier": "EARLY_RAIN" if (is_dry_now and rain_next >= config.TELEGRAM_EARLY_RAIN_MM) else worst_tier,
            "in_baha_domain": True,
        }

    # LIVE_OFFICIAL
    lines = [
        f"🚨 <b>CẢNH BÁO NGẬP CHÍNH THỨC — {esc_name}</b>",
        f"Mức nguy cơ: <b>{badge}</b>",
        f"Vị trí: {html.escape(side_text)}",
        "",
        f"💧 Xả đập Sông Ba Hạ: <b>{fmt_vi(q, 0)} m³/s</b> (còn hiệu lực {active_tel['remaining_minutes']} phút)",
        f"📄 Nguồn: {html.escape(str(active_tel['source_ref']))}",
        f"🌊 Độ sâu ngập dự kiến: <b>{fmt_vi(p_nom.flood_depth_m, 2)} m → {fmt_vi(p_worst.flood_depth_m, 2)} m</b>",
        "   <i>(cống thông thường α=0,06 → xấu nhất khi tắc cống α=0,02)</i>",
        f"⏱️ Thời gian ngập ước tính: <b>{fmt_vi(p_nom.duration_hours, 1)} – {fmt_vi(p_worst.duration_hours, 1)} giờ</b>",
        f"🌧️ Dự báo mưa 24h tại đây: <b>{fmt_vi(pt_wx['rain_next_24h_mm'], 1)} mm</b>",
        "",
        f"🧭 <b>Khuyến nghị:</b> {html.escape(adv_text)}",
    ]

    summary = ops_db.get_ops_summary()
    bulletin = summary.get("active_bulletin")
    if bulletin:
        b_title = html.escape(str(bulletin.get("title", "")))
        b_msg = html.escape(str(bulletin.get("message", ""))[:240])
        lines.append(f"\n📢 <b>Bản tin chỉ huy:</b> {b_title}\n{b_msg}")

    lines.append(f"\n<i>{SAFETY_DISCLAIMER_VI}</i>")
    return {
        "text": "\n".join(lines),
        "reply_markup": {"inline_keyboard": kb_rows},
        "mode": "LIVE_OFFICIAL",
        "risk_tier": worst_tier,
        "in_baha_domain": True,
    }


def _resolve_pin_label(lat: float, lon: float, location_name: str) -> Tuple[str, str, str]:
    if location_name == "Vị trí GPS của bạn":
        return location_name, "Vị trí GPS bạn gửi", ""
    if not location_name or location_name.startswith("Vị trí ("):
        place = next(
            (p for p in live_weather._LOCAL_PLACES if _coord_token(p["lat"], p["lon"]) == _coord_token(lat, lon)),
            None,
        )
        if place:
            return place["name"], f"Khu vực {place['name']}", ""
        fallback = location_name or f"Vị trí ({lat:.4f}, {lon:.4f})"
        return fallback, fallback, ""
    return location_name, f"Điểm tham chiếu • {location_name}", "\nGửi vị trí GPS để xem bản đồ quanh chỗ bạn."


async def render_map_for_mode(
    lat: float,
    lon: float,
    location_name: str,
    mode_token: str = "current",
) -> Tuple[bytes, str, Dict[str, Any]]:
    """Compute current flood depth grid and render a single smooth PNG map at the optimal 6 km frame."""
    _, resolved_name = _map_mode_and_name(mode_token, location_name)
    resolved_name, pin_label, hint = _resolve_pin_label(lat, lon, resolved_name)

    live, pt_wx = await asyncio.gather(
        live_weather.get_live_conditions(),
        live_weather.get_live_weather_at(lat, lon, name=resolved_name),
    )
    active_tel = ops_db.get_active_dam_telemetry()
    q, r, tide, scenario_label, retrofit_nom = _resolve_current_params(live, pt_wx, active_tel)

    def _compute_png() -> Tuple[bytes, float]:
        eng = get_engine()
        engine_mode = "lsg_hybrid" if eng.lsg_available else "fast_lgbm"
        h_act, *_ = eng.predict_grids(q, r, tide, "S2", "S1", engine_mode, 0.06, retrofit_nom, None, None, None)
        p_pt = eng.inspect_point(lat, lon, q, r, tide, "S2", "S1", engine_mode, 0.06, retrofit_nom)
        png = render_point_flood_map_png(eng, h_act, lat, lon, pin_label, scenario_label, width_m=_BEST_MAP_WIDTH_M)
        return png, float(p_pt.flood_depth_m)

    png_bytes, depth_m = await asyncio.to_thread(_compute_png)
    status_line = (
        f"Tình trạng tại điểm ghim: Không ngập ({fmt_vi(depth_m, 2)} m)"
        if depth_m < 0.15
        else f"Độ sâu tại điểm ghim: ~{fmt_vi(depth_m, 2)} m"
    )
    caption = (
        f"🗺️ Bản đồ ngập hiện tại • Khung {_BEST_MAP_LABEL} (tự làm mịn)\n"
        f"{scenario_label}\n"
        f"{status_line}\n"
        f"📍 {pin_label}{hint}\n"
        f"Mở vị trí ghim: https://www.google.com/maps/search/?api=1&query={lat:.5f},{lon:.5f}"
    )
    kb = build_map_actions_keyboard(lat, lon)
    return png_bytes, caption, kb


async def get_current_map_payload(lat: float, lon: float, location_name: str = "") -> Dict[str, Any]:
    """Return high-res smooth local flood overlay & bounded local metadata for /tg-map."""
    resolved_name, _, _ = _resolve_pin_label(lat, lon, location_name.strip())
    live, pt_wx = await asyncio.gather(
        live_weather.get_live_conditions(),
        live_weather.get_live_weather_at(lat, lon, name=resolved_name),
    )
    active_tel = ops_db.get_active_dam_telemetry()
    in_domain = live_weather._in_baha_domain(lat, lon)
    is_live = active_tel is not None
    q, r, tide, scenario_label, retrofit_nom = _resolve_current_params(live, pt_wx, active_tel)

    if not in_domain:
        dlat = 0.0275
        dlon = 0.0275 / max(0.3, math.cos(math.radians(lat)))
        return {
            "location_name": resolved_name,
            "lat": round(float(lat), 5),
            "lon": round(float(lon), 5),
            "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
            "in_baha_domain": False,
            "risk_tier": "OUT_OF_DOMAIN",
            "status_label_vi": "⚪ Ngoài vùng mô phỏng thủy lực 150 m",
            "summary_vi": (
                f"Mưa 24h qua: {fmt_vi(pt_wx['rain_last_24h_mm'], 1)} mm • "
                f"Dự báo 24h tới: {fmt_vi(pt_wx['rain_next_24h_mm'], 1)} mm • Khung giới hạn 6 km"
            ),
            "depth_m": None,
            "depth_worst_m": None,
            "rain_last_24h_mm": float(pt_wx["rain_last_24h_mm"]),
            "rain_next_24h_mm": float(pt_wx["rain_next_24h_mm"]),
            "discharge_m3s": q,
            "scenario_label": scenario_label,
            "overlay_data_url": None,
            "overlay_corners_lonlat": [],
            "bounds_sw": [round(lon - dlon, 6), round(lat - dlat, 6)],
            "bounds_ne": [round(lon + dlon, 6), round(lat + dlat, 6)],
        }

    def _compute_local():
        eng = get_engine()
        engine_mode = "lsg_hybrid" if eng.lsg_available else "fast_lgbm"
        h_act, *_ = eng.predict_grids(q, r, tide, "S2", "S1", engine_mode, 0.06, retrofit_nom, None, None, None)
        p_nom = eng.inspect_point(lat, lon, q, r, tide, "S2", "S1", engine_mode, 0.06, retrofit_nom)
        p_worst = eng.inspect_point(lat, lon, q, r, tide, "S2", "S1", engine_mode, 0.02, None)
        overlay = render_local_smooth_overlay_png(eng, h_act, lat, lon, width_m=6000, size_px=1024)
        return p_nom, p_worst, overlay

    p_nom, p_worst, overlay = await asyncio.to_thread(_compute_local)
    if p_nom.risk_tier == "PERMANENT_WATER" or (
        p_nom.risk_tier == "NO_DATA" and p_nom.surface_type in ("MIXED_WATER_BANK", "UPLAND_HIGH")
    ):
        status_label = (
            "🌊 Mặt sông / hồ / biển thường xuyên (không tính ngập)"
            if p_nom.risk_tier == "PERMANENT_WATER"
            else ("⚪ Ven sông / hồ hỗn hợp (tách khỏi lưới 150 m)" if p_nom.surface_type == "MIXED_WATER_BANK" else "⚪ Đồi núi cao (ngoài vùng ngập đồng bằng)")
        )
        return {
            "location_name": resolved_name,
            "lat": round(float(lat), 5),
            "lon": round(float(lon), 5),
            "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
            "in_baha_domain": True,
            "risk_tier": p_nom.risk_tier,
            "surface_type": p_nom.surface_type,
            "status_label_vi": status_label,
            "summary_vi": f"{p_nom.advisory_vi} • Khung khóa 6 km",
            "depth_m": None,
            "depth_worst_m": None,
            "rain_last_24h_mm": float(pt_wx["rain_last_24h_mm"]),
            "rain_next_24h_mm": float(pt_wx["rain_next_24h_mm"]),
            "discharge_m3s": q,
            "scenario_label": scenario_label,
            **overlay,
        }
    if p_nom.risk_tier in ("OUT_OF_DOMAIN", "NO_DATA"):
        dlat = 0.0275
        dlon = 0.0275 / max(0.3, math.cos(math.radians(lat)))
        return {
            "location_name": resolved_name,
            "lat": round(float(lat), 5),
            "lon": round(float(lon), 5),
            "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
            "in_baha_domain": False,
            "risk_tier": p_nom.risk_tier,
            "status_label_vi": "⚪ Không đủ dữ liệu thủy lực tại điểm này",
            "summary_vi": (
                f"Mưa 24h qua: {fmt_vi(pt_wx['rain_last_24h_mm'], 1)} mm • "
                f"Dự báo 24h tới: {fmt_vi(pt_wx['rain_next_24h_mm'], 1)} mm • Khung giới hạn 6 km"
            ),
            "depth_m": None,
            "depth_worst_m": None,
            "rain_last_24h_mm": float(pt_wx["rain_last_24h_mm"]),
            "rain_next_24h_mm": float(pt_wx["rain_next_24h_mm"]),
            "discharge_m3s": q,
            "scenario_label": scenario_label,
            "overlay_data_url": None,
            "overlay_corners_lonlat": [],
            "bounds_sw": [round(lon - dlon, 6), round(lat - dlat, 6)],
            "bounds_ne": [round(lon + dlon, 6), round(lat + dlat, 6)],
        }

    worst_tier = _worst_tier(p_nom.risk_tier, p_worst.risk_tier)
    if worst_tier == "SAFE":
        status_label = f"🟢 Không ngập (< 0,15 m) • {fmt_vi(p_nom.flood_depth_m, 2)} m"
    elif worst_tier == "CAUTION":
        status_label = f"🟡 Ngập nông • {fmt_vi(p_nom.flood_depth_m, 2)}–{fmt_vi(p_worst.flood_depth_m, 2)} m"
    elif worst_tier == "HIGH":
        status_label = f"🟠 Ngập sâu / Chia cắt • {fmt_vi(p_nom.flood_depth_m, 2)}–{fmt_vi(p_worst.flood_depth_m, 2)} m"
    else:
        status_label = f"🔴 Nguy hiểm đặc biệt • {fmt_vi(p_nom.flood_depth_m, 2)}–{fmt_vi(p_worst.flood_depth_m, 2)} m"

    return {
        "location_name": resolved_name,
        "lat": round(float(lat), 5),
        "lon": round(float(lon), 5),
        "mode": "LIVE_OFFICIAL" if is_live else "BACKGROUND_WATCH",
        "in_baha_domain": True,
        "risk_tier": worst_tier,
        "status_label_vi": status_label,
        "summary_vi": (
            f"{scenario_label} • Dự báo mưa 24h tới: {fmt_vi(pt_wx['rain_next_24h_mm'], 1)} mm • "
            "Khung khóa 6 km quanh vị trí của bạn"
        ),
        "depth_m": float(p_nom.flood_depth_m),
        "depth_worst_m": float(p_worst.flood_depth_m),
        "rain_last_24h_mm": float(pt_wx["rain_last_24h_mm"]),
        "rain_next_24h_mm": float(pt_wx["rain_next_24h_mm"]),
        "discharge_m3s": q,
        "scenario_label": scenario_label,
        **overlay,
    }


async def build_basin_overview_reply() -> Dict[str, Any]:
    live = await live_weather.get_live_conditions()
    active_tel = ops_db.get_active_dam_telemetry()
    summary = ops_db.get_ops_summary()
    bulletin = summary.get("active_bulletin")

    if active_tel is not None:
        mode_line = (
            f"🚨 <b>LIVE CHÍNH THỨC</b> — Xả đập: <b>{fmt_vi(active_tel['discharge_rate'], 0)} m³/s</b> "
            f"(còn hiệu lực {active_tel['remaining_minutes']} phút)"
        )
    elif (live.get("evn_scada") or {}).get("available") and live.get("effective_discharge_m3s") is not None:
        evn = live.get("evn_scada") or {}
        route_lbl = (
            "VPMC 4 đoạn"
            if evn.get("routing_method") == "vpmc_4reach"
            else "0,96 × [SBH + Sông Hinh]"
        )
        sync_note = f" ({html.escape(str(evn['sync_info']))})" if evn.get("sync_info") else ""
        mode_line = (
            f"📡 <b>LIVE TỰ ĐỘNG (EVN SCADA)</b> — Hợp lưu định tuyến: "
            f"<b>{fmt_vi(float(live['effective_discharge_m3s']), 1)} m³/s</b> "
            f"({route_lbl}){sync_note}"
        )
    else:
        mode_line = (
            f"⏳ <b>THEO DÕI NỀN</b> — Chưa có công điện xả đập chính thức "
            f"(GloFAS Củng Sơn: <b>{fmt_vi(live.get('glofas_cung_son_m3s', 0), 0)} m³/s</b>, chỉ mô phỏng ngày)"
        )

    lines = [
        "📊 <b>TỔNG QUAN HẠ DU SÔNG BA HẠ</b>",
        mode_line,
        "",
        "<b>Dự báo mưa 24h tới tại các trạm:</b>",
    ]
    for st in live.get("stations", []):
        lines.append(f"• {html.escape(st['name'])}: <b>{fmt_vi(st['rain_next_24h_mm'], 1)} mm</b>")
    if live.get("tide_msl_m") is not None:
        lines.append(f"\n🌊 Triều biển Tuy Hòa (MSL): <b>{fmt_vi(live['tide_msl_m'], 2)} m</b>")
    if bulletin:
        lines.append(
            f"\n📢 <b>Bản tin mới nhất:</b> {html.escape(str(bulletin.get('title', '')))}\n"
            f"{html.escape(str(bulletin.get('message', ''))[:260])}"
        )
    lines.append(f"\n<i>{SAFETY_DISCLAIMER_VI}</i>")
    return {"text": "\n".join(lines), "reply_markup": build_quick_places_keyboard()}


def format_early_rain_alert(location_name: str, lat: float, lon: float, rain_next_24h: float, wind_max: float) -> Tuple[str, Dict[str, Any]]:
    tok = _coord_token(lat, lon)
    text = "\n".join([
        f"🌧️ <b>CẢNH BÁO SỚM MƯA LỚN — {html.escape(location_name)}</b>",
        f"Dự báo mưa 24h tới đạt <b>{fmt_vi(rain_next_24h, 1)} mm</b> "
        f"(vượt ngưỡng cảnh báo sớm {fmt_vi(config.TELEGRAM_EARLY_RAIN_MM, 0)} mm/24h).",
        f"Gió tối đa dự kiến: <b>{fmt_vi(wind_max, 1)} km/h</b>.",
        "",
        "<i>Hiện chưa có công điện xả đập mới từ Sông Ba Hạ — hãy theo dõi sát thông báo PCTT địa phương và kê cao đồ đạc ở vùng trũng.</i>",
    ])
    kb = {
        "inline_keyboard": [
            [{"text": "🗺️ Xem bản đồ ngập hiện tại", "callback_data": _map_callback("mapz", "0", tok, location_name)}],
            [{"text": "📣 Báo cáo ngập tại đây", "callback_data": f"rep:{tok}"}, {"text": "🔕 Hủy nhận cảnh báo", "callback_data": "unsub"}],
        ]
    }
    return text, kb


def format_bulletin_alert(bulletin: Dict[str, Any], home_note: str = "") -> Tuple[str, Dict[str, Any]]:
    lines = [
        f"📢 <b>BẢN TIN ĐIỀU HÀNH MỚI — {html.escape(str(bulletin.get('alert_level', '')))}</b>",
        f"<b>{html.escape(str(bulletin.get('title', '')))}</b>",
        html.escape(str(bulletin.get("message", ""))[:800]),
        "",
        f"💧 Q xả: <b>{fmt_vi(float(bulletin.get('discharge_rate', 0)), 0)} m³/s</b> • "
        f"Mưa 24h: <b>{fmt_vi(float(bulletin.get('rainfall_24h', 0)), 0)} mm</b> • "
        f"Diện tích ngập: <b>{fmt_vi(float(bulletin.get('inundated_area_km2', 0)), 1)} km²</b>",
    ]
    if home_note:
        lines.extend(["", home_note])
    lines.append(f"\n<i>{SAFETY_DISCLAIMER_VI}</i>")
    kb = {"inline_keyboard": [[{"text": "📊 Tổng quan lưu vực", "callback_data": "overview"}, {"text": "🔕 Hủy đăng ký", "callback_data": "unsub"}]]}
    return "\n".join(lines), kb


def format_report_draft_preview(draft: Dict[str, Any], draft_id: str) -> Tuple[str, Dict[str, Any]]:
    """Format citizen report preview asking for optional photo/description before WebGIS dispatch."""
    payload = draft["payload"]
    cat_label = CATEGORY_LABELS_VI.get(payload["category"], payload["category"])
    sev_label = SEVERITY_LABELS_VI.get(payload["severity"], payload["severity"])
    depth_val = payload.get("measured_depth_m")
    depth_str = f"<b>{fmt_vi(float(depth_val), 2)} m</b>" if depth_val is not None else "<i>Chưa nêu cụ thể</i>"
    desc_text = str(draft.get("description_text") or "").strip()
    has_text = bool(desc_text)
    has_image = bool(draft.get("has_image"))

    lines = [
        "📝 <b>XEM TRƯỚC BÁO CÁO NGẬP LỤT</b>",
        f"📍 Địa điểm: <b>{html.escape(payload['location_name'])}</b>",
        f"🧭 Tọa độ: <code>{payload['latitude_deg']:.4f}, {payload['longitude_deg']:.4f}</code>",
        f"📝 Mô tả: {f'<b>{html.escape(desc_text[:280])}</b>' if has_text else '<i>Chưa có mô tả chữ</i>'}",
        f"📷 Ảnh hiện trường: {'<b>Đã đính kèm 1 ảnh</b>' if has_image else '<i>Chưa đính kèm ảnh</i>'}",
        f"🏷️ Phân loại sơ bộ: <b>{html.escape(cat_label)}</b> • Mức độ: <b>{html.escape(sev_label)}</b>",
        f"📏 Độ sâu ghi nhận: {depth_str}",
        "",
    ]

    if has_text and not has_image:
        lines.append("<i>Bạn có muốn gửi thêm <b>📷 ảnh chụp hiện trường</b> trước khi duyệt gửi báo cáo không?</i>")
        rows = [
            [{"text": "📷 Gửi thêm ảnh hiện trường", "callback_data": f"rep_add_photo:{draft_id}"}],
            [{"text": "✅ Duyệt & gửi lên WebGIS", "callback_data": f"rep_ok:{draft_id}"}],
            [{"text": "❌ Hủy báo cáo", "callback_data": f"rep_no:{draft_id}"}],
        ]
    elif has_image and not has_text:
        lines.append("<i>Đã nhận ảnh! Bạn có muốn nhập thêm <b>📝 mô tả tình trạng ngập</b> (độ sâu, tên đường...) trước khi duyệt gửi không?</i>")
        rows = [
            [{"text": "📝 Nhập thêm mô tả", "callback_data": f"rep_add_text:{draft_id}"}],
            [{"text": "✅ Duyệt & gửi lên WebGIS", "callback_data": f"rep_ok:{draft_id}"}],
            [{"text": "❌ Hủy báo cáo", "callback_data": f"rep_no:{draft_id}"}],
        ]
    else:
        lines.append("<i>Kiểm tra thông tin rồi bấm duyệt để gửi thẳng lên WebGIS chuyên gia:</i>")
        rows = [
            [{"text": "✅ Duyệt & gửi lên WebGIS", "callback_data": f"rep_ok:{draft_id}"}],
            [
                {"text": "📝 Bổ sung mô tả", "callback_data": f"rep_add_text:{draft_id}"},
                {"text": "📷 Đổi ảnh", "callback_data": f"rep_add_photo:{draft_id}"},
            ],
            [{"text": "❌ Hủy báo cáo", "callback_data": f"rep_no:{draft_id}"}],
        ]

    return "\n".join(lines), {"inline_keyboard": rows}


def format_report_submitted_reply(incident: Dict[str, Any]) -> str:
    cat_label = CATEGORY_LABELS_VI.get(str(incident.get("category")), str(incident.get("category")))
    sev_label = SEVERITY_LABELS_VI.get(str(incident.get("severity")), str(incident.get("severity")))
    depth_val = incident.get("measured_depth_m")
    depth_str = f"{fmt_vi(float(depth_val), 2)} m" if depth_val is not None else "Chưa rõ"
    lines = [
        f"✅ <b>ĐÃ GỬI BÁO CÁO #{incident['id']} LÊN WEBGIS CHUYÊN GIA</b>",
        f"📍 {html.escape(str(incident['location_name']))} "
        f"(<code>{float(incident['latitude_deg']):.4f}, {float(incident['longitude_deg']):.4f}</code>)",
        f"🏷️ {html.escape(cat_label)} • {html.escape(sev_label)} • Độ sâu: <b>{depth_str}</b>",
    ]
    if incident.get("photo_url"):
        lines.append("📷 Ảnh hiện trường: <b>Đã gửi kèm</b>")
    lines.extend([
        "⏳ Trạng thái: <b>OPEN — Đã chuyển thẳng tới Trung tâm Điều hành WebGIS</b>.",
        "",
        "<i>Cảm ơn bạn đã cung cấp thông tin hiện trường!</i>",
    ])
    return "\n".join(lines)
