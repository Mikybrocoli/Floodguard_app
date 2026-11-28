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
TILES_DIR = DATA_DIR / "tiles"
WEIGHTS_DIR = DATA_DIR / "weights"
OPS_DIR = DATA_DIR / "operational"
OPS_DIR.mkdir(parents=True, exist_ok=True)
OPS_DB_PATH = Path(os.getenv("BAHA_OPS_DB_PATH", str(OPS_DIR / "floodguard_ops.db")))
FRONTEND_DIST_DIR = Path(os.getenv("BAHA_FRONTEND_DIST", str(APP_ROOT_DIR / "frontend" / "dist")))

APP_TITLE = "BaHa-FloodGuard Production WebGIS & DSS"
APP_VERSION = "3.0.0"
ENV_MODE = os.getenv("BAHA_ENV", "production").lower()
OPERATOR_API_KEY = os.getenv("BAHA_OPERATOR_API_KEY", "baha-ops-2026")
LIVE_METEO_TTL_S = int(os.getenv("BAHA_LIVE_METEO_TTL_SECONDS", "900"))
ENABLE_AUTO_SYNC = os.getenv("BAHA_ENABLE_AUTO_SYNC", "true").lower() in ("1", "true", "yes")
PHYSICS_MEAN_MS = 33310.8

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
        "name": "Đại hồng thủy 19/11/2025 (16.100 m³/s)",
        "subtitle": "Kỷ lục vượt lũ 1993 — Sông Ba Hạ mở 12 cửa xả tràn + Cao tốc CT.01",
        "discharge_rate": 16100.0,
        "rainfall_24h": 260.0,
        "tide_level": 1.9,
        "infra_state": "S2",
        "compare_baseline": "S1",
        "badge": "KỶ LỤC 2025",
    },
    {
        "id": "nov2021_historic",
        "name": "Lũ lớn 30/11/2021 — Trước Cao tốc CT.01 (9.200 m³/s)",
        "subtitle": "Hiện trạng tiền cao tốc (chỉ QL.1A) — Đối chứng vệ tinh Sentinel-1A",
        "discharge_rate": 9200.0,
        "rainfall_24h": 180.0,
        "tide_level": 1.6,
        "infra_state": "S1",
        "compare_baseline": "S0",
        "badge": "TIỀN CT.01",
    },
    {
        "id": "design_compound_q5000",
        "name": "Lũ thiết kế mưa nội đồng cực đại (5.000 m³/s)",
        "subtitle": "Mưa đồng bằng 300 mm/24h + triều cường + CT.01",
        "discharge_rate": 5000.0,
        "rainfall_24h": 300.0,
        "tide_level": 1.8,
        "infra_state": "S2",
        "compare_baseline": "S0",
        "badge": "MƯA CỰC ĐẠI",
    },
    {
        "id": "nov2026_moderate",
        "name": "Đợt mưa lũ & sạt lở Ô Loan 12/11/2026 (1.840 m³/s)",
        "subtitle": "Xả điều tiết vừa + sạt lở ta-luy Km1287–Km1288 & xói Cầu Suối Máng",
        "discharge_rate": 1840.0,
        "rainfall_24h": 74.0,
        "tide_level": 1.4,
        "infra_state": "S2",
        "compare_baseline": "S1",
        "badge": "2026",
    },
]

SAR_OVERLAY_META = [
    {
        "id": "sar_20251121",
        "label": "Sentinel-1A SAR 21/11/2025 (68,42 km² — Đỉnh lũ Sau CT.01)",
        "url": "/static/tiles/sar_20251121.png",
        "date_ict": "2025-11-21 05:36 ICT (~36,5h sau đỉnh 16.100 m³/s)",
        "area_km2": 68.42,
    },
    {
        "id": "sar_20251128",
        "label": "Sentinel-1A SAR 28/11/2025 (46,89 km² — Ngâm lũ 9 ngày sau đỉnh)",
        "url": "/static/tiles/sar_20251128.png",
        "date_ict": "2025-11-28 17:56 ICT (9 ngày sau đỉnh — Lũ rút chậm)",
        "area_km2": 46.89,
    },
    {
        "id": "sar_20251116",
        "label": "Sentinel-1A SAR 16/11/2025 (18,63 km² — Khởi phát mưa lũ)",
        "url": "/static/tiles/sar_20251116.png",
        "date_ict": "2025-11-16 17:56 ICT (3 ngày trước đỉnh)",
        "area_km2": 18.63,
    },
    {
        "id": "sar_20251115",
        "label": "Sentinel-1C SAR 15/11/2025 (22,94 km² — Nền trước đỉnh lũ)",
        "url": "/static/tiles/sar_20251115.png",
        "date_ict": "2025-11-15 05:36 ICT (4 ngày trước đỉnh)",
        "area_km2": 22.94,
    },
    {
        "id": "sar_20211130",
        "label": "Sentinel-1A SAR 30/11/2021 (48,30 km² — Trước CT.01)",
        "url": "/static/tiles/sar_20211130.png",
        "date_ict": "2021-11-30 05:36 ICT",
        "area_km2": 48.30,
    },
    {
        "id": "sar_20201111",
        "label": "Sentinel-1A SAR 11/11/2020 (39,96 km² — Trước CT.01)",
        "url": "/static/tiles/sar_20201111.png",
        "date_ict": "2020-11-11 05:36 ICT",
        "area_km2": 39.96,
    },
]

HOTSPOT_30M_META = {
    "id": "nested_30m_hotspot",
    "label": "Điểm nóng Lưới lồng 30m Hòa Thịnh (+0,873m max)",
    "url": "/static/tiles/nested_30m_hotspot.png",
    "p95_delta_h_m": 0.28,
    "p99_delta_h_m": 0.515,
    "max_delta_h_m": 0.873,
    "center_checkpoint": "CT01-CP-07",
}

KEY_LOCATIONS: List[Dict[str, object]] = [
    {"id": "basin_overview", "name": "Toàn lưu vực Hạ du Sông Ba Hạ", "lat": 13.025, "lon": 109.23, "zoom": 10.6, "category": "overview"},
    {"id": "hoa_thinh_hotspot", "name": "Điểm nóng CT01-CP-07 (Hòa Thịnh / QL.29)", "lat": 13.0004, "lon": 109.2938, "zoom": 13.2, "category": "hotspot"},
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
