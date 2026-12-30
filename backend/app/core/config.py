"""Production configuration, verified presets, 6 SAR overlays, key locations, and operational alert rules."""

import os
from pathlib import Path
from typing import Dict, List, Tuple

BASE_DIR = Path(__file__).resolve().parents[2]
APP_ROOT_DIR = BASE_DIR.parent


def _load_dotenv_if_present() -> None:
    for env_path in (APP_ROOT_DIR / ".env", BASE_DIR / ".env"):
        if not env_path.exists():
            continue
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val


_load_dotenv_if_present()

DATA_DIR = BASE_DIR / "data"
SPATIAL_DIR = DATA_DIR / "spatial"
SAR_CATALOG_PATH = SPATIAL_DIR / "sar_catalog.json"
TILES_DIR = DATA_DIR / "tiles"
FIGURES_DIR = DATA_DIR / "figures"
WEIGHTS_DIR = DATA_DIR / "weights"
OPS_DIR = DATA_DIR / "operational"
OPS_DIR.mkdir(parents=True, exist_ok=True)
INCIDENT_PHOTOS_DIR = OPS_DIR / "incident_photos"
INCIDENT_PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
def _clean_env_value(val: str) -> str:
    return val.strip().strip('"').strip("'").strip()


OPS_DB_PATH = Path(os.getenv("BAHA_OPS_DB_PATH", str(OPS_DIR / "floodguard_ops.db")))
DATABASE_URL = _clean_env_value(os.getenv("BAHA_DATABASE_URL", os.getenv("DATABASE_URL", "")))
SUPABASE_URL = _clean_env_value(os.getenv("BAHA_SUPABASE_URL", os.getenv("SUPABASE_URL", ""))).rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = (
    _clean_env_value(os.getenv("BAHA_SUPABASE_SERVICE_ROLE_KEY", ""))
    or _clean_env_value(os.getenv("SUPABASE_SERVICE_ROLE_KEY", ""))
    or _clean_env_value(os.getenv("SUPABASE_SECRET_KEY", ""))
)
SUPABASE_PHOTO_BUCKET = _clean_env_value(os.getenv("BAHA_SUPABASE_PHOTO_BUCKET", "incident-photos")) or "incident-photos"
FRONTEND_DIST_DIR = Path(os.getenv("BAHA_FRONTEND_DIST", str(APP_ROOT_DIR / "frontend" / "dist")))

APP_TITLE = "BaHa-FloodGuard Production WebGIS & DSS"
APP_VERSION = "3.1.0"
ENV_MODE = os.getenv("BAHA_ENV", "production").lower()
OPERATOR_API_KEY = _clean_env_value(os.getenv("BAHA_OPERATOR_API_KEY", ""))
EXPERT_ACCESS_PASSWORD = _clean_env_value(os.getenv("BAHA_EXPERT_ACCESS_PASSWORD", ""))
LIVE_METEO_TTL_S = int(os.getenv("BAHA_LIVE_METEO_TTL_SECONDS", "600"))
LIVE_AUTO_REFRESH_S = int(os.getenv("BAHA_LIVE_AUTO_REFRESH_SECONDS", str(LIVE_METEO_TTL_S)))
EVN_SCADA_ENABLED = os.getenv("BAHA_EVN_SCADA_ENABLED", "true").lower() in ("1", "true", "yes")
EVN_SCADA_PROXY_URL = _clean_env_value(os.getenv("BAHA_EVN_SCADA_PROXY_URL", ""))
EVN_SCADA_DIRECT_FETCH = os.getenv("BAHA_EVN_SCADA_DIRECT_FETCH", "true").lower() in ("1", "true", "yes")
EVN_SCADA_TIMEOUT_S = max(2.0, min(30.0, float(os.getenv("BAHA_EVN_SCADA_TIMEOUT_SECONDS", "12.0"))))
ENABLE_AUTO_SYNC = os.getenv("BAHA_ENABLE_AUTO_SYNC", "false").lower() in ("1", "true", "yes")
ENABLE_LIGHT_AUTO_SYNC = os.getenv("BAHA_ENABLE_LIGHT_AUTO_SYNC", "true").lower() in ("1", "true", "yes")
TELEMETRY_FEED_URL = os.getenv("BAHA_TELEMETRY_FEED_URL", "").strip()
VRAIN_API_KEY = os.getenv("BAHA_VRAIN_API_KEY", os.getenv("VRAIN_API_KEY", "")).strip()
VRAIN_API_BASE_URL = os.getenv("BAHA_VRAIN_API_BASE_URL", "https://openapi.vrain.vn/v1").strip().rstrip("/")
TELEGRAM_BOT_TOKEN = os.getenv("BAHA_TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_ENABLED = os.getenv("BAHA_TELEGRAM_ENABLED", "true").lower() in ("1", "true", "yes")
TELEGRAM_POLL_TIMEOUT_S = int(os.getenv("BAHA_TELEGRAM_POLL_TIMEOUT_SECONDS", "25"))
TELEGRAM_EARLY_RAIN_MM = float(os.getenv("BAHA_TELEGRAM_EARLY_RAIN_THRESHOLD_MM", "100.0"))
TELEGRAM_ALERT_COOLDOWN_H = float(os.getenv("BAHA_TELEGRAM_ALERT_COOLDOWN_HOURS", "6.0"))
TELEGRAM_RAIN_WATCH_INTERVAL_S = int(os.getenv("BAHA_TELEGRAM_RAIN_WATCH_INTERVAL_SECONDS", "900"))
ZALO_BOT_TOKEN = os.getenv("BAHA_ZALO_BOT_TOKEN", "").strip()
ZALO_ENABLED = os.getenv("BAHA_ZALO_ENABLED", "true").lower() in ("1", "true", "yes")
ZALO_API_BASE_URL = os.getenv("BAHA_ZALO_API_BASE_URL", "https://bot-api.zapps.me").strip().rstrip("/")
ZALO_POLL_TIMEOUT_S = int(os.getenv("BAHA_ZALO_POLL_TIMEOUT_SECONDS", "25"))
ZALO_WEBHOOK_SECRET = os.getenv("BAHA_ZALO_WEBHOOK_SECRET", "").strip()
ZALO_EARLY_RAIN_MM = float(os.getenv("BAHA_ZALO_EARLY_RAIN_THRESHOLD_MM", str(TELEGRAM_EARLY_RAIN_MM)))
ZALO_ALERT_COOLDOWN_H = float(os.getenv("BAHA_ZALO_ALERT_COOLDOWN_HOURS", str(TELEGRAM_ALERT_COOLDOWN_H)))
ZALO_RAIN_WATCH_INTERVAL_S = int(os.getenv("BAHA_ZALO_RAIN_WATCH_INTERVAL_SECONDS", str(TELEGRAM_RAIN_WATCH_INTERVAL_S)))
GEMINI_API_KEY = os.getenv("BAHA_GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("BAHA_GEMINI_MODEL", "").strip() or "gemini-2.5-flash"
PUBLIC_BASE_URL = (
    os.getenv("BAHA_PUBLIC_BASE_URL", "").strip()
    or os.getenv("RENDER_EXTERNAL_URL", "").strip()
).rstrip("/")


def validate_operator_config() -> None:
    if ENV_MODE == "production":
        key = OPERATOR_API_KEY.strip()
        if (
            len(key) < 32
            or key in ("baha-ops-2026", "CHANGE_ME", "01101101011010010110101101111001")
        ):
            raise RuntimeError("Production requires a private BAHA_OPERATOR_API_KEY of at least 32 characters")


PHYSICS_MEAN_MS = 40003.32

_default_origins = (
    "http://localhost:5173,http://127.0.0.1:5173,"
    "http://localhost:8000,http://127.0.0.1:8000,"
    "http://localhost:3000,http://127.0.0.1:3000"
)
CORS_ORIGINS: List[str] = [
    o.strip() for o in os.getenv("BAHA_CORS_ORIGINS", _default_origins).split(",") if o.strip()
]

PRESET_SCENARIOS = [
    {
        "id": "nov2025_superflood",
        "name": "Siêu lũ lịch sử 19/11/2025 (18.133 m³/s)",
        "subtitle": "Tổng nước xả từ hồ Sông Ba Hạ (16.100 m³/s) và Sông Hinh (2.756 m³/s) sau khi hợp lưu về hạ du, kèm tuyến cao tốc CT.01",
        "discharge_rate": 18133.43,
        "rainfall_24h": 260.0,
        "tide_level": 1.9,
        "infra_state": "S2",
        "compare_baseline": "S1",
        "badge": "KỶ LỤC 2025",
    },
    {
        "id": "nov2026_double_pulse",
        "name": "Lũ kép sau thông xe CT.01 (28–30/11/2026 · 2.526 m³/s)",
        "subtitle": "2 đợt xả nối tiếp nhau (2.526 m³/s tối 28/11 và 2.369 m³/s trưa 30/11) kèm mưa lớn hạ du 224–319 mm",
        "discharge_rate": 2525.6,
        "rainfall_24h": 155.0,
        "tide_level": 1.5,
        "infra_state": "S2",
        "compare_baseline": "S1",
        "badge": "2026",
    },
    {
        "id": "nov2025_recession",
        "name": "Nước rút chậm 28/11/2025 (1.190 m³/s)",
        "subtitle": "9 ngày sau đỉnh lũ — so sánh ảnh vệ tinh vùng nước còn đọng tại Bàn Thạch / Đông Hòa",
        "discharge_rate": 1190.0,
        "rainfall_24h": 10.0,
        "tide_level": 1.4,
        "infra_state": "S2",
        "compare_baseline": "S1",
        "badge": "2025",
    },
    {
        "id": "nov2025_onset",
        "name": "Bắt đầu mưa lũ 16/11/2025 (1.037 m³/s)",
        "subtitle": "3 ngày trước đỉnh lũ — nước xả 2 hồ kết hợp mưa lớn tại Hòa Thịnh khi có cao tốc CT.01",
        "discharge_rate": 1036.74,
        "rainfall_24h": 72.0,
        "tide_level": 1.5,
        "infra_state": "S2",
        "compare_baseline": "S1",
        "badge": "2025",
    },
    {
        "id": "nov2026_moderate",
        "name": "Mưa lũ & sạt lở Ô Loan 12/11/2026 (1.840 m³/s)",
        "subtitle": "Xả điều tiết mức vừa kèm sạt lở taluy Km1287–Km1288 và xói Cầu Suối Máng",
        "discharge_rate": 1840.0,
        "rainfall_24h": 74.0,
        "tide_level": 1.4,
        "infra_state": "S2",
        "compare_baseline": "S1",
        "badge": "2026",
    },
    {
        "id": "nov2021_historic",
        "name": "Lũ lớn 30/11/2021 — Trước cao tốc (2.692 m³/s)",
        "subtitle": "Thời điểm chưa có CT.01 (chỉ có QL.1A) — đối chiếu số liệu xả 2 hồ và ảnh vệ tinh",
        "discharge_rate": 2692.25,
        "rainfall_24h": 180.0,
        "tide_level": 1.6,
        "infra_state": "S1",
        "compare_baseline": "S0",
        "badge": "2021",
    },
    {
        "id": "nov2021_early",
        "name": "Mưa lũ đợt 1 ngày 18/11/2021 — Trước cao tốc (2.827 m³/s)",
        "subtitle": "Thời điểm chưa có CT.01 (chỉ có QL.1A) — vùng ngập vệ tinh ghi nhận 29,85 km²",
        "discharge_rate": 2827.25,
        "rainfall_24h": 55.0,
        "tide_level": 1.4,
        "infra_state": "S1",
        "compare_baseline": "S0",
        "badge": "2021",
    },
    {
        "id": "nov2020_storm12",
        "name": "Lũ bão số 12 ngày 11/11/2020 — Trước cao tốc (3.615 m³/s)",
        "subtitle": "Thời điểm chưa có CT.01 (chỉ có QL.1A) — vùng ngập vệ tinh ghi nhận 39,96 km²",
        "discharge_rate": 3615.44,
        "rainfall_24h": 167.0,
        "tide_level": 1.5,
        "infra_state": "S1",
        "compare_baseline": "S0",
        "badge": "2020",
    },
    {
        "id": "nov2020_late",
        "name": "Mưa lũ cuối tháng 29/11/2020 — Trước cao tốc (894 m³/s)",
        "subtitle": "Thời điểm chưa có CT.01 (chỉ có QL.1A) — vùng ngập vệ tinh ghi nhận 27,54 km²",
        "discharge_rate": 893.7,
        "rainfall_24h": 58.0,
        "tide_level": 1.4,
        "infra_state": "S1",
        "compare_baseline": "S0",
        "badge": "2020",
    },
    {
        "id": "nov2019_nakri",
        "name": "Lũ bão số 6 Nakri 11/11/2019 — Trước cao tốc (1.878 m³/s)",
        "subtitle": "Thời điểm chưa có CT.01 (chỉ có QL.1A) — vùng ngập vệ tinh ghi nhận 55,69 km²",
        "discharge_rate": 1878.0,
        "rainfall_24h": 156.0,
        "tide_level": 1.5,
        "infra_state": "S1",
        "compare_baseline": "S0",
        "badge": "2019",
    },
    {
        "id": "design_compound_q5000",
        "name": "Kịch bản giả định mưa lớn & triều cường (5.000 m³/s)",
        "subtitle": "Mưa đồng bằng 300 mm/24h kết hợp triều cường cao và tuyến cao tốc CT.01",
        "discharge_rate": 5000.0,
        "rainfall_24h": 300.0,
        "tide_level": 1.8,
        "infra_state": "S2",
        "compare_baseline": "S0",
        "badge": "GIẢ ĐỊNH",
    },
]

SAR_OVERLAY_META = [
    {
        "id": "sar_20251121",
        "label": "Sentinel-1A RTC 21/11/2025 (64,43 km² — Sau đỉnh CT.01)",
        "url": "/static/tiles/sar_20251121.png",
        "date_ict": "2025-11-21 05:36 ICT (~34,6–36,6h sau đỉnh xả SBH 16.100 m³/s; ~34,85h sau đỉnh hợp lưu VPMC)",
        "area_km2": 64.43,
    },
    {
        "id": "sar_20251128",
        "label": "Sentinel-1A RTC 28/11/2025 (45,22 km² — Ngâm lũ 9 ngày sau đỉnh)",
        "url": "/static/tiles/sar_20251128.png",
        "date_ict": "2025-11-28 17:56 ICT (9 ngày sau đỉnh — Lũ rút chậm)",
        "area_km2": 45.22,
    },
    {
        "id": "sar_20251116",
        "label": "Sentinel-1A RTC 16/11/2025 (22,23 km² — Khởi phát mưa lũ)",
        "url": "/static/tiles/sar_20251116.png",
        "date_ict": "2025-11-16 17:56 ICT (3 ngày trước đỉnh)",
        "area_km2": 22.23,
    },
    {
        "id": "sar_20251115",
        "label": "Sentinel-1C RTC 15/11/2025 (12,58 km² — Nền trước đỉnh lũ)",
        "url": "/static/tiles/sar_20251115.png",
        "date_ict": "2025-11-15 05:36 ICT (4 ngày trước đỉnh)",
        "area_km2": 12.58,
    },
    {
        "id": "sar_20211130",
        "label": "Sentinel-1A RTC 30/11/2021 (46,27 km² — Trước CT.01)",
        "url": "/static/tiles/sar_20211130.png",
        "date_ict": "2021-11-30 05:36 ICT",
        "area_km2": 46.27,
    },
    {
        "id": "sar_20201111",
        "label": "Sentinel-1A RTC 11/11/2020 (36,71 km² — Trước CT.01)",
        "url": "/static/tiles/sar_20201111.png",
        "date_ict": "2020-11-11 05:36 ICT",
        "area_km2": 36.71,
    },
]

MONITORING_STATIONS: Dict[str, List[Dict[str, object]]] = {
    "reservoirs": [
        {
            "id": "sbh_dam",
            "reservoir_id": "27",
            "name": "Hồ Thủy điện Sông Ba Hạ",
            "lat": 13.025,
            "lon": 108.905,
            "mnc_m": 101.0,
            "mndbt_m": 105.0,
            "datum": "Thiết kế hồ EVN",
        },
        {
            "id": "song_hinh_dam",
            "reservoir_id": "71",
            "name": "Hồ Thủy điện Sông Hinh",
            "lat": 12.9268,
            "lon": 108.9461,
            "mnc_m": 196.0,
            "mndbt_m": 209.0,
            "datum": "Thiết kế hồ EVN",
        },
    ],
    "river_gauges": [
        {
            "id": "cung_son_gauge",
            "code": "71558",
            "name": "Trạm Thủy văn Củng Sơn (71558)",
            "lat": 13.048,
            "lon": 109.054,
            "bd1_m": 29.50,
            "bd2_m": 32.00,
            "bd3_m": 34.50,
            "peak_1993_m": 39.90,
            "peak_2025_m": 40.90,
            "datum": "Hòn Dấu",
        },
        {
            "id": "phu_lam_gauge",
            "code": "71559",
            "name": "Trạm Thủy văn Phú Lâm (71559)",
            "lat": 13.080,
            "lon": 109.285,
            "bd1_m": 1.70,
            "bd2_m": 2.70,
            "bd3_m": 3.70,
            "peak_1993_m": 5.21,
            "peak_2025_m": 5.50,
            "datum": "Hòn Dấu",
        },
    ],
}

HOTSPOT_30M_META = {
    "id": "nested_30m_hotspot",
    "label": "Tham chiếu 30m Dải Tây Nam / CT01-CP-07 — Q_routed=18.133,43, R_24h=260, triều=1,9; S2−S1, α=6% (cận số học)",
    "url": "/static/tiles/nested_30m_hotspot.png",
    "p95_delta_h_m": 0.36,
    "p99_delta_h_m": 0.651,
    "max_delta_h_m": 1.655,
    "center_checkpoint": "CT01-CP-07",
}

KEY_LOCATIONS: List[Dict[str, object]] = [
    {"id": "basin_overview", "name": "Toàn lưu vực Hạ du Sông Ba Hạ", "lat": 13.025, "lon": 109.23, "zoom": 10.6, "category": "overview"},
    {"id": "hoa_thinh_hotspot", "name": "Điểm nóng CT01-CP-07 (Dải Tây Nam / QL.29)", "lat": 13.0004, "lon": 109.2938, "zoom": 13.2, "category": "hotspot"},
    {"id": "hoa_thinh_center", "name": "Trung tâm Xã Hòa Thịnh (Bờ Tây CT.01)", "lat": 12.978, "lon": 109.245, "zoom": 12.4, "category": "commune"},
    {"id": "phu_hoa_da_rang", "name": "Cầu Đà Rằng & Vùng Phú Hòa", "lat": 13.058, "lon": 109.266, "zoom": 12.5, "category": "bridge"},
    {"id": "tuy_hoa_urban", "name": "TP. Tuy Hòa & Trạm Phú Lâm", "lat": 13.085, "lon": 109.305, "zoom": 12.2, "category": "urban"},
    {"id": "da_dien_estuary", "name": "Cửa biển Đà Diễn (Thoát lũ chính)", "lat": 13.055, "lon": 109.342, "zoom": 12.6, "category": "estuary"},
    {"id": "dong_hoa_ban_thach", "name": "Đông Hòa – Sông Bàn Thạch (CP-09/10/11)", "lat": 12.956, "lon": 109.335, "zoom": 12.6, "category": "commune"},
    {"id": "o_loan_slope", "name": "Đèo Ô Loan / Km1288 (Sạt lở 11/2026)", "lat": 13.210, "lon": 109.268, "zoom": 12.3, "category": "hazard"},
    {"id": "cung_son_gauge", "name": "Trạm Thủy văn Củng Sơn (Đầu vào)", "lat": 13.048, "lon": 109.054, "zoom": 12.0, "category": "gauge"},
]


def evaluate_operational_alert(
    discharge_rate: float,
    inundated_area_km2: float,
    backwater_p95_m: float,
    road_impassable_pct: float,
    lateral_thrust_p95_kn_m: float,
    infra_state: str,
) -> Tuple[str, str, List[str]]:
    """Classify 4 operational warning levels and produce actionable dispatch guidance."""
    if discharge_rate >= 11000.0 or road_impassable_pct >= 20.0 or inundated_area_km2 >= 110.0:
        level = "LEVEL_4_EMERGENCY"
        label = "CẤP 4 — BÁO ĐỘNG ĐẶC BIỆT (KHẨN CẤP)"
        actions = [
            "Kích hoạt sơ tán khẩn cấp vùng trũng bờ Tây CT.01 (đặc biệt Hòa Thịnh, Tây Hòa, Phú Hòa) trước khi đỉnh lũ tràn qua QL.29.",
            "CSGT & Cục Đường bộ phân luồng cấm tuyệt đối phương tiện qua các đoạn ngập ≥0,30m trên QL.1A và đường gom dân sinh CT.01.",
            "Cử tổ kỹ thuật kiểm tra ngay hiện tượng thấm bão hòa, áp lực thủy tĩnh ngang và nứt nền ta-luy trên tuyến CT.01.",
            "Thủy điện Sông Ba Hạ phát thông báo xả tràn khẩn cấp liên tục mỗi 30 phút tới UBND các xã hạ du.",
        ]
    elif discharge_rate >= 5500.0 or road_impassable_pct >= 10.0 or backwater_p95_m >= 0.06:
        level = "LEVEL_3_WARNING"
        label = "CẤP 3 — BÁO ĐỘNG LŨ LỚN"
        actions = [
            "Tổ chức trực ban 24/24 tại 12 điểm cống xung yếu dọc CT.01 (ưu tiên CT01-CP-07, CP-09, CP-10); khơi thông rác/bèo chống tắc nghẽn.",
            "Cảnh báo hạn chế lưu thông xe gầm thấp tại các hầm chui dân sinh và đoạn QL.1A ngập ≥0,15m.",
            "Chuẩn bị ca nô, xuồng máy và điểm tập kết sơ tán tại các khu dân cư vùng dềnh Tây cao tốc.",
        ]
    elif discharge_rate >= 2200.0 or inundated_area_km2 >= 35.0:
        level = "LEVEL_2_WATCH"
        label = "CẤP 2 — CẢNH BÁO THEO DÕI"
        actions = [
            "Giám sát liên tục mực nước tại Củng Sơn, Phú Lâm và triều cường cửa Đà Diễn.",
            "Kiểm tra độ mở cống hộp, xói tứ nón cầu (như Cầu Suối Máng) và ổn định mái ta-luy dương.",
        ]
    else:
        level = "LEVEL_1_NORMAL"
        label = "CẤP 1 — VẬN HÀNH BÌNH THƯỜNG"
        actions = [
            "Duy trì quan trắc khí tượng – thủy văn định kỳ và bảo dưỡng thông thủy các cửa cống thoát lũ.",
        ]

    if infra_state == "S2" and lateral_thrust_p95_kn_m >= 3.0:
        actions.append(
            f"Cảnh báo địa kỹ thuật CT.01: Áp lực thủy tĩnh ngang p95 đạt {lateral_thrust_p95_kn_m:.2f} kN/m — kiểm tra ngay thoát nước ngang."
        )
    return level, label, actions
