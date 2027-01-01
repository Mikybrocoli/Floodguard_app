"""Production REST API routes for BaHa-FloodGuard WebGIS & Operational DSS."""

import asyncio
import csv
import io
import json
import hashlib
import re
import secrets
from typing import List, Literal, Optional
import urllib.parse
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, PlainTextResponse, Response
import httpx

from app.core import config as core_config
from app.core.model_limits import DELTA_H_NOTE_EN, DELTA_H_NOTE_VI
from app.core.config import (
    ENV_MODE,
    EXPERT_ACCESS_PASSWORD,
    HOTSPOT_30M_META,
    KEY_LOCATIONS,
    MONITORING_STATIONS,
    OPERATOR_API_KEY,
    PRESET_SCENARIOS,
    TELEMETRY_FEED_URL,
)
from app.models.auto_sync import sync_manager
from app.bot import flood_formatter, telegram_bot, zalo_bot
from app.bot.gemini_fallback import ask_webgis_tutorial_assistant, classify_incident_spam_with_gemini
from app.core.request_limits import limits
from app.models.surrogate_engine import get_engine
from app.schemas.flood import (
    AssistantChatRequest,
    AssistantChatResponse,
    BulletinCreate,
    CrossSectionResponse,
    CustomBarrierSpec,
    DamTelemetryCreate,
    ExpertAuthRequest,
    FieldSurveyUpdate,
    FieldSurveyVerification,
    IncidentAiFilterRequest,
    IncidentCreate,
    IncidentStatusPatch,
    PointInspectResponse,
    PredictFloodRequest,
    PredictFloodResponse,
    PublicLiveStatusResponse,
    PublicUncertaintySummary,
    StacIngestRequest,
)
from app.services import warm_start, evn_scada, excel_export, live_weather, ops_db, photo_storage, sar_stac_ingest
from app.services.research_audit import load_delta_h_audit

router = APIRouter(prefix="/api", tags=["flood"])


@router.get("/research/delta-h-audit")
def delta_h_audit():
    try:
        return load_delta_h_audit(core_config.BASE_DIR)
    except (OSError, ValueError, KeyError, TypeError):
        raise HTTPException(503, "Delta-h screening unavailable; no uncertainty range is assigned.")


def _require_operator_key(x_api_key: Optional[str]) -> None:
    if not OPERATOR_API_KEY or not x_api_key or not secrets.compare_digest(x_api_key, OPERATOR_API_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key for operator action", headers={"Cache-Control": "no-store"})


def _prediction_slot(request: Request):
    limits.check(f"predict:{request.client.host if request.client else 'unknown'}", 120, 60)
    with limits.slot("prediction", maximum=2, wait_s=25.0, retry_after_s=4):
        yield


def _operator_ref() -> str:
    return "operator-key:" + hashlib.sha256(OPERATOR_API_KEY.encode()).hexdigest()[:12]


@router.get("/health")
def health_check():
    eng = get_engine()
    return {
        "status": "ok",
        "env": ENV_MODE,
        "mesh_shape": [eng.H, eng.W],
        "active_cells": int(eng.active_fp.sum()),
        "models_loaded": True,
        "c4_available": eng.c4_available,
        "lsg_available": eng.lsg_available,
        "lsg_version": eng.lsg_version,
        "data_version": sync_manager.data_version,
        "telegram_bot_running": telegram_bot.is_running,
        "zalo_bot_running": zalo_bot.is_running,
    }


@router.get("/ready")
def readiness_check():
    eng = get_engine()
    summary = ops_db.get_ops_summary()
    return {
        "ready": True,
        "lsg_available": eng.lsg_available,
        "patch30_available": eng.patch30 is not None,
        "ops_db_connected": True,
        "verified_field_checkpoints": summary["verified_field_checkpoints"],
    }


@router.get("/sync-status")
def get_sync_status():
    return sync_manager.get_status()


@router.post("/reload-research-data")
def reload_research_data(
    force_full: bool = Query(False),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    with limits.slot("reload"):
        limits.check("reload", 1, 60)
        return sync_manager.check_and_sync(force_sync=True, force_full=force_full)


@router.get("/metadata")
def get_metadata():
    eng = get_engine()
    m = eng.research_metrics
    fg = m["five_gaps_physics_surrogate"]
    n25 = m["nov2025_sar_did_shap"]
    gap_c = fg.get("gap_C_nested_30m_hotspot", {})
    hotspot_meta = dict(HOTSPOT_30M_META)
    if isinstance(gap_c, dict):
        if isinstance(gap_c.get("p95_delta_H_CT01_30m_m"), (int, float)):
            hotspot_meta["p95_delta_h_m"] = float(gap_c["p95_delta_H_CT01_30m_m"])
        if isinstance(gap_c.get("p99_delta_H_CT01_30m_m"), (int, float)):
            hotspot_meta["p99_delta_h_m"] = float(gap_c["p99_delta_H_CT01_30m_m"])
        if isinstance(gap_c.get("max_delta_H_CT01_30m_m"), (int, float)):
            hotspot_meta["max_delta_h_m"] = float(gap_c["max_delta_H_CT01_30m_m"])
    return {
        "presets": PRESET_SCENARIOS,
        "warm_start_available": eng.c4_lsg_available,
        "c4_available": eng.c4_available,
        "paper2_defense_cba": m.get("paper2_defense_cba", {}),
        "sar_overlays": sar_stac_ingest.load_sar_catalog(),
        "hotspot_30m_meta": hotspot_meta,
        "permanent_water_meta": {
            "url": "/static/tiles/permanent_water_30m.png",
            "corners_lonlat": eng.mesh_corners_lonlat,
            "inland_water_km2": eng.permanent_water_inland_km2,
            "wc80_inland_km2": eng.permanent_water_wc80_inland_km2,
            "osm_river_km2": eng.permanent_water_osm_river_km2,
            "upland_water_km2": eng.permanent_water_upland_km2,
            "ocean_km2": eng.ocean_area_km2,
            "mixed_bank_excluded_land_km2": eng.mixed_bank_excluded_land_km2,
        },
        "key_locations": KEY_LOCATIONS,
        "mesh_corners_lonlat": eng.mesh_corners_lonlat,
        "sar_corners_lonlat": eng.sar_corners_lonlat,
        "patch30_corners_lonlat": eng.patch30_corners_lonlat,
        "did_stratification": n25["did_stratification_pre_2020_2021_vs_post_2025"],
        "subbasin_areas": n25["subbasin_flood_area_comparison"],
        "nov2025_multitemporal_sar": n25.get("nov2025_multitemporal_evolution", {}).get("timeline", []),
        "ct01_radar_construction": n25["ct01_dry_season_radar_construction_signal"],
        "gap_a_culvert_sensitivity": fg["gap_A_culvert_sensitivity_Q16100"],
        "gap_c_nested_30m": fg["gap_C_nested_30m_hotspot"],
        "gap_d_ood_superflood": fg.get("gap_D_ood_superflood_Q_gt_9500", {}),
        "gap_e_pareto_front": fg["gap_E_pareto_retrofitting_Q16100"],
        "surrogate_benchmark": fg["surrogate_benchmark_unseen_36_scenarios"],
        "duration_benchmark": fg["gap_B_duration_surrogate_benchmark"],
        "nov2025_era5": m["hydro_meteo"]["flood_2025_nov"],
        "verified_milestones": m["hydro_meteo"].get("verified_operational_milestones", {}),
        "lsg_available": eng.lsg_available,
        "lsg_version": eng.lsg_version,
        "field_calibration": ops_db.compute_field_calibration_profile(),
        "telemetry_feed_configured": bool(TELEMETRY_FEED_URL),
        "monitoring_stations": MONITORING_STATIONS,
        "corrected_rtc_audit": m.get("corrected_rtc_audit", {}),
        "ct01_separation_audit": m.get("ct01_separation_audit", {}),
        "worldcover_vpmc_audit": m.get("worldcover_vpmc_audit", {}),
        "culvert_12h_warmstart": m.get("culvert_12h_warmstart", {}),
        "lsg_v3_benchmark": m.get("lsg_v3_benchmark", {}),
    }


@router.get("/shap-explain")
def get_shap_explain():
    eng = get_engine()
    m = eng.research_metrics
    return {
        "era_2021_pre_ct01": {
            "ranking": m["branch1_2021_baseline"]["treeshap_global_ranking"],
            "grouped_pct": m["branch1_2021_baseline"]["grouped_attribution_pct"],
            "corridor_shift": m["branch1_2021_baseline"]["corridor_shap_logodds_shift"],
            "cv_xgb": m["branch1_2021_baseline"]["spatial_block_5fold_cv"]["XGBoost"],
        },
        "era_2025_post_ct01": {
            "ranking": m["nov2025_sar_did_shap"]["treeshap_global_ranking_2025"],
            "grouped_pct": m["nov2025_sar_did_shap"]["grouped_attribution_pct_2025"],
            "corridor_shift": m["nov2025_sar_did_shap"]["corridor_shap_logodds_shift_2025"],
            "cv_xgb": m["nov2025_sar_did_shap"]["spatial_block_5fold_cv_2025"]["XGBoost"],
            "cross_era_transfer": m["nov2025_sar_did_shap"]["cross_era_transfer"],
        },
    }


@router.post("/predict-flood", response_model=PredictFloodResponse, dependencies=[Depends(_prediction_slot)])
def predict_flood(req: PredictFloodRequest):
    version = sync_manager.data_version
    eng = get_engine()
    result = eng.predict_scenario(req)
    if version != sync_manager.data_version:
        raise HTTPException(409, "Research data changed; run the scenario again")
    result.data_version = version
    return result


def _parse_optional_spatial_overrides(
    downstream_rain_4zones_json: Optional[str],
    custom_barriers_json: Optional[str],
) -> tuple[Optional[List[float]], Optional[List[CustomBarrierSpec]]]:
    rain_raw = None
    barriers_raw = None
    try:
        if downstream_rain_4zones_json is not None:
            s = downstream_rain_4zones_json.strip()
            if s and s != "null":
                parsed_r = json.loads(s)
                if not isinstance(parsed_r, list):
                    raise ValueError("downstream_rain_4zones_json must be a JSON list")
                rain_raw = parsed_r
        if custom_barriers_json is not None:
            s = custom_barriers_json.strip()
            if s and s != "null":
                parsed_b = json.loads(s)
                if not isinstance(parsed_b, list):
                    raise ValueError("custom_barriers_json must be a JSON list")
                barriers_raw = parsed_b if len(parsed_b) > 0 else None
        if rain_raw is None and barriers_raw is None:
            return None, None
        # Keep cross_section_lat at default (13.0004) so /point-inspect's wider lat range never triggers a 422.
        validated = PredictFloodRequest(
            downstream_rain_4zones_mm=rain_raw,
            custom_barriers=barriers_raw,
        )
        return validated.downstream_rain_4zones_mm, validated.custom_barriers
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f"Invalid spatial query override: {exc}") from exc


def _parse_optional_seg_alphas(seg_alphas_json: Optional[str]) -> Optional[List[float]]:
    if seg_alphas_json is None:
        return None
    s = seg_alphas_json.strip()
    if not s or s == "null":
        return None
    try:
        parsed = json.loads(s)
        if not isinstance(parsed, list):
            raise ValueError("seg_alphas_json must be a JSON list")
        validated = PredictFloodRequest(seg_alphas=parsed)
        return validated.seg_alphas
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f"Invalid seg_alphas_json override: {exc}") from exc


@router.get("/cross-section", response_model=CrossSectionResponse, dependencies=[Depends(_prediction_slot)])
def get_cross_section(
    lat: float = Query(13.0004, ge=12.89, le=13.17),
    discharge_rate: float = Query(18133.43, ge=0.0, le=20000.0),
    rainfall_24h: float = Query(260.0, ge=0.0, le=600.0),
    tide_level: float = Query(1.9, ge=0.0, le=3.0),
    infra_state: Literal["S0", "S1", "S2"] = Query("S2"),
    compare_baseline: Literal["S0", "S1", "S2"] = Query("S1"),
    engine_mode: Literal["fast_lgbm", "lsg_hybrid"] = Query("fast_lgbm"),
    culvert_alpha: float = Query(0.06, ge=0.01, le=0.40),
    retrofit_design_id: Optional[str] = Query(None),
    seg_alphas_json: Optional[str] = Query(None, max_length=128),
    downstream_rain_4zones_json: Optional[str] = Query(None, max_length=256),
    custom_barriers_json: Optional[str] = Query(None, max_length=4096),
    channel_profile: Literal["paper1_base", "c4_d35_n025"] = Query("c4_d35_n025"),
    l1_tier: Optional[Literal["L1_low", "L1_med", "L1_high"]] = Query(None),
    rail_alpha: float = Query(0.06, ge=0.01, le=0.40),
    ql1a_alpha: float = Query(0.06, ge=0.01, le=0.40),
    l3_floodway: bool = Query(False),
    init_state_mode: Literal["cold", "warm_live"] = Query("cold"),
    warm_start_version: Optional[str] = Query(None, max_length=80),
):
    seg_alphas = _parse_optional_seg_alphas(seg_alphas_json)
    rain4, barriers = _parse_optional_spatial_overrides(downstream_rain_4zones_json, custom_barriers_json)
    eng = get_engine()
    h_act, h_base, _, _, _, _, _, _ = eng.predict_grids(
        discharge_rate, rainfall_24h, tide_level, infra_state, compare_baseline, engine_mode, culvert_alpha, retrofit_design_id, seg_alphas, rain4, barriers,
        channel_profile=channel_profile, l1_tier=l1_tier, rail_alpha=rail_alpha,
        init_state_mode=init_state_mode, warm_start_version=warm_start_version,
        ql1a_alpha=ql1a_alpha, l3_floodway=l3_floodway,
    )
    return eng.extract_cross_section_from_grids(
        h_act, h_base, lat, infra_state, compare_baseline, l3_floodway=l3_floodway
    )


@router.get("/point-inspect", response_model=PointInspectResponse, dependencies=[Depends(_prediction_slot)])
def point_inspect(
    lat: float = Query(..., ge=12.75, le=13.35),
    lon: float = Query(..., ge=108.85, le=109.55),
    discharge_rate: float = Query(18133.43, ge=0.0, le=20000.0),
    rainfall_24h: float = Query(260.0, ge=0.0, le=600.0),
    tide_level: float = Query(1.9, ge=0.0, le=3.0),
    infra_state: Literal["S0", "S1", "S2"] = Query("S2"),
    compare_baseline: Literal["S0", "S1", "S2"] = Query("S1"),
    engine_mode: Literal["fast_lgbm", "lsg_hybrid"] = Query("fast_lgbm"),
    culvert_alpha: float = Query(0.06, ge=0.01, le=0.40),
    retrofit_design_id: Optional[str] = Query(None),
    seg_alphas_json: Optional[str] = Query(None, max_length=128),
    downstream_rain_4zones_json: Optional[str] = Query(None, max_length=256),
    custom_barriers_json: Optional[str] = Query(None, max_length=4096),
    channel_profile: Literal["paper1_base", "c4_d35_n025"] = Query("c4_d35_n025"),
    l1_tier: Optional[Literal["L1_low", "L1_med", "L1_high"]] = Query(None),
    rail_alpha: float = Query(0.06, ge=0.01, le=0.40),
    ql1a_alpha: float = Query(0.06, ge=0.01, le=0.40),
    l3_floodway: bool = Query(False),
    init_state_mode: Literal["cold", "warm_live"] = Query("cold"),
    warm_start_version: Optional[str] = Query(None, max_length=80),
):
    seg_alphas = _parse_optional_seg_alphas(seg_alphas_json)
    rain4, barriers = _parse_optional_spatial_overrides(downstream_rain_4zones_json, custom_barriers_json)
    eng = get_engine()
    return eng.inspect_point(
        lat, lon, discharge_rate, rainfall_24h, tide_level, infra_state, compare_baseline, engine_mode, culvert_alpha, retrofit_design_id, rain4, barriers,
        channel_profile=channel_profile, l1_tier=l1_tier, rail_alpha=rail_alpha,
        init_state_mode=init_state_mode, warm_start_version=warm_start_version,
        ql1a_alpha=ql1a_alpha, l3_floodway=l3_floodway, seg_alphas=seg_alphas,
    )


@router.get("/warm-start/status")
def warm_start_status():
    return warm_start.manager.get(get_engine().warm_mesh_id).summary()


@router.post("/warm-start/reset")
def reset_warm_start(x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")):
    _require_operator_key(x_api_key)
    return warm_start.manager.reset().summary()


@router.get("/live-conditions")
async def get_live_conditions(force_refresh: bool = Query(False)):
    return await live_weather.get_live_conditions(force_refresh=force_refresh)


@router.get("/live-weather-at")
async def get_live_weather_at(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    name: str = Query("", max_length=120),
):
    active_tel = ops_db.get_active_dam_telemetry()
    op_rain = active_tel.get("rainfall_24h") if active_tel else None
    op_source = active_tel.get("source_ref") if active_tel else None
    return await live_weather.get_live_weather_at(
        lat=lat,
        lon=lon,
        name=name,
        operator_rain_24h=op_rain,
        operator_source=op_source,
    )


@router.get("/locations/search")
async def search_locations(
    q: str = Query(..., min_length=1, max_length=120),
    limit: int = Query(6, ge=1, le=10),
):
    items = await live_weather.search_locations_nlp(query=q, limit=limit)
    return {"query": q, "items": items}


@router.post("/auth/verify-expert")
def verify_expert_password(payload: ExpertAuthRequest, request: Request):
    limits.check(f"expert_auth:{request.client.host if request.client else 'unknown'}", 20, 300)
    if not EXPERT_ACCESS_PASSWORD or not secrets.compare_digest(payload.password.strip(), EXPERT_ACCESS_PASSWORD):
        raise HTTPException(status_code=401, detail="Mật khẩu Chuyên gia không đúng")
    return {"authorized": True}


@router.get("/daily-history")
async def get_daily_history(
    start_date: Optional[str] = Query(None, description="Start date YYYY-MM-DD"),
    end_date: Optional[str] = Query(None, description="End date YYYY-MM-DD"),
):
    from datetime import datetime, timedelta, timezone
    tz_ict = timezone(timedelta(hours=7))
    today_ict = datetime.now(tz_ict).date()
    end_s = end_date or today_ict.isoformat()
    start_s = start_date or (today_ict - timedelta(days=13)).isoformat()
    try:
        recorded = ops_db.list_dam_telemetry(limit=100)
        return await live_weather.get_daily_history(start_s, end_s, recorded_telemetry=recorded)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/public/live-status", response_model=PublicLiveStatusResponse, dependencies=[Depends(_prediction_slot)])
async def get_public_live_status(force_refresh: bool = Query(False)):
    live = await live_weather.get_live_conditions(force_refresh=force_refresh)
    active_tel = ops_db.get_active_dam_telemetry()
    recent_tel = ops_db.list_dam_telemetry(limit=1)
    latest_tel = recent_tel[0] if recent_tel else None
    summary = ops_db.get_ops_summary()

    cadence_vi = (
        "Kiến trúc 3 tầng (Multi-Cadence): Tầng 1 mưa & triều tự động mỗi 15 phút (Open-Meteo Forecast + Marine); "
        "Tầng 2 xả đập Sông Ba Hạ chính thức (TTL 6 giờ) kích hoạt bản đồ vùng nguy cơ & dải bất định; "
        "Tầng 3 vệ tinh Sentinel-1 (chu kỳ 6–12 ngày) chỉ dùng hậu kiểm lịch sử trong chế độ /dss, không dùng chạy live."
    )
    rm = get_engine().research_metrics
    wc_agg = rm.get("worldcover_vpmc_audit", {}).get("worldcover_aggregated_breakdown", {})
    all_rtc = wc_agg.get("All_Valid_RTC", {})
    open_sar = wc_agg.get("Open_SAR_30_40_60", {})
    if isinstance(all_rtc.get("csi"), (int, float)) and isinstance(all_rtc.get("pod"), (int, float)):
        open_note = (
            f"; Open-SAR CSI = {open_sar['csi']:.4f}"
            if isinstance(open_sar.get("csi"), (int, float))
            else ""
        )
        sar_note = (
            f"CSI toàn miền RTC = {all_rtc['csi']:.4f}; POD = {all_rtc['pod']:.4f}{open_note}".replace(".", ",")
        )
    else:
        val_sar = (
            rm.get("five_gaps_physics_surrogate", {})
            .get("nov_2025_superflood_Q16100_physics", {})
            .get("validation_vs_nov2025_sar", {})
        )
        csi_val = val_sar.get("csi")
        pod_val = val_sar.get("hit_rate_pod")
        if isinstance(csi_val, (int, float)) and isinstance(pod_val, (int, float)):
            sar_note = (
                f"CSI đối chiếu SAR = {csi_val:.4f}; POD = {pod_val:.4f}".replace(".", ",")
            )
        else:
            sar_note = "chưa có chỉ số hiệu chuẩn SAR"
    disclaimer_vi = (
        f"Lưu ý an toàn: Mô phỏng lưới 150 m chưa có bản vẽ hoàn công cống & vết lũ thực địa xác minh ({sar_note}). "
        "Kết quả chỉ mang tính tham khảo sàng lọc — người dân tuyệt đối tuân thủ lệnh sơ tán của Ban Chỉ huy PCTT địa phương."
    )

    if active_tel is None:
        return PublicLiveStatusResponse(
            mode="BACKGROUND_WATCH",
            cadence_summary_vi=cadence_vi,
            disclaimer_vi=disclaimer_vi,
            live_conditions=live,
            active_telemetry=None,
            latest_telemetry=latest_tel,
            active_bulletin=summary.get("active_bulletin"),
            open_incidents_count=int(summary.get("open_incidents_count", 0)),
            uncertainty_summary=None,
            baseline_prediction=None,
            worst_case_prediction=None,
        )

    suggested = live.get("suggested_inputs") or {}
    q = float(active_tel["discharge_rate"])
    r = float(active_tel["rainfall_24h"]) if active_tel.get("rainfall_24h") is not None else float(suggested.get("rainfall_24h", 0.0))
    tide = float(active_tel["tide_level"]) if active_tel.get("tide_level") is not None else float(suggested.get("tide_level", 1.4))

    def _run_uncertainty_pair():
        version = sync_manager.data_version
        eng = get_engine()
        mode_to_use = "lsg_hybrid" if eng.lsg_available else "fast_lgbm"
        req_base = PredictFloodRequest(
            discharge_rate=q,
            rainfall_24h=r,
            tide_level=tide,
            infra_state="S2",
            compare_baseline="S1",
            engine_mode=mode_to_use,  # type: ignore[arg-type]
            culvert_alpha=0.06,
            retrofit_design_id="FIELD_VERIFIED" if active_tel.get("use_field_verified_culverts") else None,
        )
        req_worst = PredictFloodRequest(
            discharge_rate=q,
            rainfall_24h=r,
            tide_level=tide,
            infra_state="S2",
            compare_baseline="S1",
            engine_mode=mode_to_use,  # type: ignore[arg-type]
            culvert_alpha=0.02,
        )
        base_p = eng.predict_scenario(req_base)
        worst_p = eng.predict_scenario(req_worst)
        if version != sync_manager.data_version:
            raise HTTPException(409, "Research data changed; retry")
        base_p.data_version = version
        worst_p.data_version = version
        return base_p, worst_p

    base_pred, worst_pred = await asyncio.to_thread(_run_uncertainty_pair)
    unc_summary = PublicUncertaintySummary(
        nominal_alpha=base_pred.effective_culvert_alpha,
        worst_case_alpha=worst_pred.effective_culvert_alpha,
        nominal_area_km2=base_pred.inundated_area_km2,
        worst_case_area_km2=worst_pred.inundated_area_km2,
        nominal_max_depth_m=base_pred.max_flood_depth_m,
        worst_case_max_depth_m=worst_pred.max_flood_depth_m,
        nominal_road_impassable_pct=base_pred.road_impassable_pct,
        worst_case_road_impassable_pct=worst_pred.road_impassable_pct,
        nominal_alert_level=base_pred.alert_level,
        worst_case_alert_level=worst_pred.alert_level,
    )

    return PublicLiveStatusResponse(
        mode="LIVE_OFFICIAL",
        cadence_summary_vi=cadence_vi,
        disclaimer_vi=disclaimer_vi,
        live_conditions=live,
        active_telemetry=active_tel,
        latest_telemetry=latest_tel,
        active_bulletin=summary.get("active_bulletin"),
        open_incidents_count=int(summary.get("open_incidents_count", 0)),
        uncertainty_summary=unc_summary,
        baseline_prediction=base_pred,
        worst_case_prediction=worst_pred,
    )


@router.get("/monitoring/stations")
async def get_monitoring_stations(hours: int = Query(72, ge=1, le=336)):
    live = await live_weather.get_live_conditions(force_refresh=False)
    history = ops_db.list_scada_history(hours=hours)
    active_tel = ops_db.get_active_dam_telemetry()
    evn = live.get("evn_scada") or {}

    hist_by_res: dict[str, list[dict]] = {"27": [], "71": []}
    for row in history:
        rid = str(row.get("reservoir_id", ""))
        if rid in hist_by_res:
            hist_by_res[rid].append(row)

    active_alerts: list[dict] = []
    reservoirs = []
    for meta in MONITORING_STATIONS["reservoirs"]:
        rid = str(meta["reservoir_id"])
        latest = evn.get("sbh") if rid == "27" else evn.get("song_hinh")
        res_hist = hist_by_res.get(rid, [])
        ok_hist = [h for h in res_hist if h.get("qc_flag", "OK") == "OK"]
        latest_ok_htl = latest.get("htl_m") if (latest and latest.get("htl_m") is not None) else (ok_hist[-1]["htl_m"] if ok_hist else None)
        status = "OFFLINE"
        qc_flag = "OK"
        if latest:
            status = "ONLINE"
            mndbt = float(meta["mndbt_m"])  # type: ignore[arg-type]
            mnc = float(meta["mnc_m"])  # type: ignore[arg-type]
            if ok_hist and ok_hist[-1].get("obs_datetime_iso") == latest.get("obs_datetime_iso"):
                qc_flag = "OK"
            elif res_hist and res_hist[-1].get("obs_datetime_iso") == latest.get("obs_datetime_iso"):
                qc_flag = str(res_hist[-1].get("qc_flag", "OK"))
            if qc_flag == "OK" and latest_ok_htl is not None:
                if float(latest_ok_htl) >= mndbt:
                    status = "ALERT"
                    active_alerts.append({
                        "station_id": meta["id"],
                        "name": meta["name"],
                        "severity": "WARNING",
                        "message": f"Mực nước {float(latest_ok_htl):.2f} m chạm/vượt MNDBT ({mndbt:.2f} m)",
                    })
                elif float(latest_ok_htl) <= mnc + 0.3:
                    status = "WATCH"
        reservoirs.append({
            **meta,
            "station_type": "reservoir",
            "status": status,
            "qc_flag": qc_flag,
            "latest": latest,
            "routing_method": evn.get("routing_method", "fallback_096_factor"),
            "routed_confluence_m3s": evn.get("routed_confluence_m3s"),
            "vpmc_tau_h": evn.get("vpmc_tau_sbh_h") if rid == "27" else evn.get("vpmc_tau_sh_h"),
            "history": res_hist,
        })

    river_gauges = []
    eff_q = live.get("effective_discharge_m3s") or live.get("glofas_cung_son_m3s")
    for meta in MONITORING_STATIONS["river_gauges"]:
        stage_m = None
        stage_source = None
        status = "MODEL_PROXY"
        if meta["id"] == "cung_son_gauge" and active_tel and active_tel.get("cung_son_level_m") is not None:
            stage_m = float(active_tel["cung_son_level_m"])
            stage_source = active_tel["source_ref"]
            if stage_m >= float(meta["bd3_m"]):  # type: ignore[arg-type]
                status = "BD3"
                active_alerts.append({"station_id": meta["id"], "name": meta["name"], "severity": "CRITICAL", "message": f"Mực nước {stage_m:.2f} m vượt BĐ3 ({meta['bd3_m']} m)"})
            elif stage_m >= float(meta["bd2_m"]):  # type: ignore[arg-type]
                status = "BD2"
                active_alerts.append({"station_id": meta["id"], "name": meta["name"], "severity": "WARNING", "message": f"Mực nước {stage_m:.2f} m vượt BĐ2 ({meta['bd2_m']} m)"})
            elif stage_m >= float(meta["bd1_m"]):  # type: ignore[arg-type]
                status = "BD1"
                active_alerts.append({"station_id": meta["id"], "name": meta["name"], "severity": "INFO", "message": f"Mực nước {stage_m:.2f} m vượt BĐ1 ({meta['bd1_m']} m)"})
            else:
                status = "ONLINE"
        river_gauges.append({
            **meta,
            "station_type": "river_gauge",
            "status": status,
            "current_stage_m": stage_m,
            "stage_source": stage_source,
            "routed_discharge_m3s": eff_q,
            "datum_note": "Cao độ trạm theo hệ chuẩn quốc gia Hòn Dấu; không trừ trực tiếp vào Copernicus DEM (EGM2008).",
        })

    rain_subzones = sorted(
        [
            {
                **sz,
                "station_type": "rain_station",
                "status": "ALERT" if float(sz.get("rain_last_24h_mm", 0.0)) >= 100.0 else ("ONLINE" if live.get("source_mode") == "live_open_meteo" else "OFFLINE"),
            }
            for sz in (live.get("subzones_8") or [])
        ],
        key=lambda x: float(x.get("rain_last_24h_mm", 0.0)),
        reverse=True,
    )
    for sz in rain_subzones:
        if float(sz.get("rain_last_24h_mm", 0.0)) >= 100.0:
            active_alerts.append({
                "station_id": sz["id"],
                "name": sz["name"],
                "severity": "WARNING",
                "message": f"Mưa 24h qua đạt {float(sz['rain_last_24h_mm']):.1f} mm",
            })

    return {
        "fetched_at": live.get("fetched_at"),
        "source_mode": live.get("source_mode"),
        "hours": hours,
        "reservoirs": reservoirs,
        "river_gauges": river_gauges,
        "rain_subzones": rain_subzones,
        "active_station_alerts": active_alerts,
    }


@router.get("/export/report.xlsx", dependencies=[Depends(_prediction_slot)])
async def export_report_xlsx(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    discharge_rate: float = Query(18133.43, ge=0.0, le=20000.0),
    rainfall_24h: float = Query(260.0, ge=0.0, le=600.0),
    tide_level: float = Query(1.9, ge=0.0, le=3.0),
    infra_state: Literal["S0", "S1", "S2"] = Query("S2"),
    compare_baseline: Literal["S0", "S1", "S2"] = Query("S1"),
    engine_mode: Literal["fast_lgbm", "lsg_hybrid"] = Query("fast_lgbm"),
    culvert_alpha: float = Query(0.06, ge=0.01, le=0.40),
    retrofit_design_id: Optional[str] = Query(None),
    seg_alphas_json: Optional[str] = Query(None, max_length=128),
    data_version: Optional[int] = Query(None, ge=1),
    downstream_rain_4zones_json: Optional[str] = Query(None, max_length=256),
    custom_barriers_json: Optional[str] = Query(None, max_length=4096),
    channel_profile: Literal["paper1_base", "c4_d35_n025"] = Query("c4_d35_n025"),
    l1_tier: Optional[Literal["L1_low", "L1_med", "L1_high"]] = Query(None),
    rail_alpha: float = Query(0.06, ge=0.01, le=0.40),
    ql1a_alpha: float = Query(0.06, ge=0.01, le=0.40),
    l3_floodway: bool = Query(False),
    init_state_mode: Literal["cold", "warm_live"] = Query("cold"),
    warm_start_version: Optional[str] = Query(None, max_length=80),
):
    if x_api_key is not None:
        _require_operator_key(x_api_key)
    version = sync_manager.data_version
    if data_version is not None and data_version != version:
        raise HTTPException(409, "Research data changed; run the scenario again before exporting")
    seg_alphas = _parse_optional_seg_alphas(seg_alphas_json)
    rain4, barriers = _parse_optional_spatial_overrides(downstream_rain_4zones_json, custom_barriers_json)
    eng = get_engine()
    req = PredictFloodRequest(
        discharge_rate=discharge_rate,
        rainfall_24h=rainfall_24h,
        tide_level=tide_level,
        infra_state=infra_state,  # type: ignore[arg-type]
        compare_baseline=compare_baseline,  # type: ignore[arg-type]
        engine_mode=engine_mode,  # type: ignore[arg-type]
        culvert_alpha=culvert_alpha,
        retrofit_design_id=retrofit_design_id,
        seg_alphas=seg_alphas,
        downstream_rain_4zones_mm=rain4,
        custom_barriers=barriers,
        channel_profile=channel_profile, l1_tier=l1_tier, rail_alpha=rail_alpha,
        init_state_mode=init_state_mode, warm_start_version=warm_start_version,
        ql1a_alpha=ql1a_alpha, l3_floodway=l3_floodway,
    )
    pred = await asyncio.to_thread(eng.predict_scenario, req)
    pred.data_version = version
    live = await live_weather.get_live_conditions(force_refresh=False)
    surveys = ops_db.list_field_surveys() if x_api_key else []
    scada_hist = ops_db.list_scada_history(hours=72)
    xlsx_bytes = excel_export.build_operational_report_xlsx(pred, req.model_dump(), live, surveys, scada_hist)
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="baha_floodguard_report.xlsx"', "Cache-Control": "private, no-store"},
    )


@router.get("/export/scenario.geojson", dependencies=[Depends(_prediction_slot)])
def export_scenario_geojson(
    discharge_rate: float = Query(18133.43, ge=0.0, le=20000.0),
    rainfall_24h: float = Query(260.0, ge=0.0, le=600.0),
    tide_level: float = Query(1.9, ge=0.0, le=3.0),
    infra_state: Literal["S0", "S1", "S2"] = Query("S2"),
    compare_baseline: Literal["S0", "S1", "S2"] = Query("S1"),
    engine_mode: Literal["fast_lgbm", "lsg_hybrid"] = Query("fast_lgbm"),
    culvert_alpha: float = Query(0.06, ge=0.01, le=0.40),
    retrofit_design_id: Optional[str] = Query(None),
    seg_alphas_json: Optional[str] = Query(None, max_length=128),
    data_version: Optional[int] = Query(None, ge=1),
    downstream_rain_4zones_json: Optional[str] = Query(None, max_length=256),
    custom_barriers_json: Optional[str] = Query(None, max_length=4096),
    channel_profile: Literal["paper1_base", "c4_d35_n025"] = Query("c4_d35_n025"),
    l1_tier: Optional[Literal["L1_low", "L1_med", "L1_high"]] = Query(None),
    rail_alpha: float = Query(0.06, ge=0.01, le=0.40),
    ql1a_alpha: float = Query(0.06, ge=0.01, le=0.40),
    l3_floodway: bool = Query(False),
    init_state_mode: Literal["cold", "warm_live"] = Query("cold"),
    warm_start_version: Optional[str] = Query(None, max_length=80),
):
    version = sync_manager.data_version
    if data_version is not None and data_version != version:
        raise HTTPException(409, "Research data changed; run the scenario again before exporting")
    seg_alphas = _parse_optional_seg_alphas(seg_alphas_json)
    rain4, barriers = _parse_optional_spatial_overrides(downstream_rain_4zones_json, custom_barriers_json)
    eng = get_engine()
    req = PredictFloodRequest(
        discharge_rate=discharge_rate,
        rainfall_24h=rainfall_24h,
        tide_level=tide_level,
        infra_state=infra_state,  # type: ignore[arg-type]
        compare_baseline=compare_baseline,  # type: ignore[arg-type]
        engine_mode=engine_mode,  # type: ignore[arg-type]
        culvert_alpha=culvert_alpha,
        retrofit_design_id=retrofit_design_id,
        seg_alphas=seg_alphas,
        downstream_rain_4zones_mm=rain4,
        custom_barriers=barriers,
        channel_profile=channel_profile, l1_tier=l1_tier, rail_alpha=rail_alpha,
        init_state_mode=init_state_mode, warm_start_version=warm_start_version,
        ql1a_alpha=ql1a_alpha, l3_floodway=l3_floodway,
    )
    fc = eng.export_scenario_geojson(req)
    if version != sync_manager.data_version:
        raise HTTPException(409, "Research data changed during export; retry")
    fc["metadata"]["data_version"] = version
    fc["metadata"]["model_interpretation_vi"] = DELTA_H_NOTE_VI
    fc["metadata"]["model_interpretation_en"] = DELTA_H_NOTE_EN
    return PlainTextResponse(
        content=json.dumps(fc, ensure_ascii=False),
        media_type="application/geo+json",
        headers={"Content-Disposition": 'attachment; filename="baha_flood_scenario.geojson"'},
    )


@router.get("/spatial/{layer_name}")
def get_spatial_layer(layer_name: str):
    eng = get_engine()
    if layer_name not in eng.geo_layers:
        raise HTTPException(status_code=404, detail=f"Unknown spatial layer: {layer_name}")
    return eng.geo_layers[layer_name]


# --- Operational Persistence Routes (SQLite WAL) ---


@router.get("/ops/summary")
def ops_summary():
    return ops_db.get_ops_summary()


@router.get("/ops/telegram/status")
def get_telegram_status():
    return telegram_bot.get_status()


@router.get("/ops/zalo/status")
def get_zalo_status():
    return zalo_bot.get_status()


@router.post("/bot/zalo/webhook")
async def zalo_webhook(
    request: Request,
    x_bot_api_secret_token: Optional[str] = Header(default=None, alias="X-Bot-Api-Secret-Token"),
):
    secret = core_config.ZALO_WEBHOOK_SECRET
    if not secret:
        if core_config.ENV_MODE == "production":
            raise HTTPException(
                status_code=503,
                detail="Zalo webhook secret is not configured in production",
            )
    elif not x_bot_api_secret_token or not secrets.compare_digest(x_bot_api_secret_token, secret):
        raise HTTPException(status_code=401, detail="Invalid or missing X-Bot-Api-Secret-Token")
    payload = await request.json()
    await zalo_bot.handle_update(payload)
    return {"ok": True}


_ZALO_MAP_TOKEN_RE = re.compile(r"^[a-f0-9]{16,32}$")


@router.get("/bot/zalo/map-image/{token}.png", include_in_schema=False)
def get_zalo_map_image(token: str):
    if not _ZALO_MAP_TOKEN_RE.fullmatch(token):
        raise HTTPException(status_code=404, detail="Map image not found")
    png = zalo_bot.get_ephemeral_map_png(token)
    if png is None:
        raise HTTPException(status_code=404, detail="Map image expired or not found")
    return Response(
        content=png,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=600"},
    )


@router.get("/bot/current-map", dependencies=[Depends(_prediction_slot)])
async def get_bot_current_map(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    label: str = Query("", max_length=120),
):
    return await flood_formatter.get_current_map_payload(lat=lat, lon=lon, location_name=label)


@router.get("/ops/field-surveys")
def get_field_surveys(response: Response, x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")):
    _require_operator_key(x_api_key)
    response.headers["Cache-Control"] = "private, no-store"
    return {"items": ops_db.list_field_surveys()}


@router.put("/ops/field-surveys/{checkpoint_id}")
def update_field_survey(
    checkpoint_id: str, payload: FieldSurveyUpdate,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    updated = ops_db.update_field_survey(checkpoint_id, payload.model_dump(exclude_unset=True), actor=_operator_ref())
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Checkpoint not found: {checkpoint_id}")
    return updated


@router.post("/ops/field-surveys/{checkpoint_id}/verify")
def verify_field_survey(
    checkpoint_id: str, payload: FieldSurveyVerification,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    try:
        updated = ops_db.verify_field_survey(checkpoint_id, payload.reviewer_name, _operator_ref())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if updated is None:
        raise HTTPException(404, "Checkpoint not found")
    return updated


@router.get("/ops/field-surveys/{checkpoint_id}/history")
def survey_history(checkpoint_id: str, response: Response, x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")):
    _require_operator_key(x_api_key)
    response.headers["Cache-Control"] = "private, no-store"
    return {"items": ops_db.list_survey_history(checkpoint_id)}


@router.get("/ops/field-surveys/export.csv")
def export_field_surveys_csv(x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")):
    _require_operator_key(x_api_key)
    csv_text = ops_db.export_field_surveys_csv()
    return PlainTextResponse(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="field_survey_CT01_culverts_and_Nov2025_HWM.csv"', "Cache-Control": "private, no-store"},
    )


_PHOTO_NAME_RE = re.compile(r"^[a-f0-9]{16,32}\.(?:jpg|jpeg|png|webp)$")
_PHOTO_URL_PREFIX = "/api/ops/incidents/photos/"


@router.get("/ops/incidents")
def get_incidents(response: Response, status: Optional[str] = Query(None), x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")):
    _require_operator_key(x_api_key)
    response.headers["Cache-Control"] = "private, no-store"
    return {"items": ops_db.list_incidents(status=status)}


@router.get("/public/incidents")
def get_public_incidents(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {"items": ops_db.list_public_incidents()}


@router.get("/ops/incidents/photos/{filename}")
async def get_incident_photo(filename: str, x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")):
    _require_operator_key(x_api_key)
    if not photo_storage.PHOTO_NAME_RE.fullmatch(filename):
        raise HTTPException(status_code=404, detail="Photo not found")
    root = core_config.INCIDENT_PHOTOS_DIR.resolve()
    candidate = (root / filename).resolve()
    if root in candidate.parents and candidate.is_file():
        return FileResponse(candidate, headers={"Cache-Control": "private, no-store"})
    fetched = await photo_storage.read_incident_photo(filename)
    if fetched is None:
        raise HTTPException(status_code=404, detail="Photo not found")
    data, media_type = fetched
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "private, no-store"},
    )


@router.post("/ops/incidents", status_code=201)
def create_incident(payload: IncidentCreate, request: Request):
    limits.check(f"incident:{request.client.host if request.client else 'unknown'}", 10, 60)
    return ops_db.create_incident(payload.model_dump())


@router.post("/ops/incidents/ai-filter")
async def ai_filter_incidents(
    payload: IncidentAiFilterRequest,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    limits.check("incident_ai_filter", 6, 60)
    if not core_config.GEMINI_API_KEY:
        raise HTTPException(status_code=503, detail="Chưa cấu hình BAHA_GEMINI_API_KEY trên máy chủ.")

    open_items = ops_db.list_incidents(status="OPEN")
    targets = [
        inc
        for inc in open_items
        if not payload.only_unchecked or inc.get("ai_triage_status", "UNCHECKED") == "UNCHECKED"
    ][: payload.max_items]

    valid_count = 0
    spam_count = 0
    failed_count = 0
    updated_items = []

    for inc in targets:
        img_bytes: Optional[bytes] = None
        fname = photo_storage.extract_photo_filename(str(inc.get("photo_url") or ""))
        if fname:
            fetched = await photo_storage.read_incident_photo(fname)
            if fetched is not None:
                img_bytes = fetched[0]

        res = await classify_incident_spam_with_gemini(inc, image_bytes=img_bytes)
        if res is None:
            failed_count += 1
            continue
        saved = ops_db.update_incident_ai_triage(
            int(inc["id"]),
            res["verdict"],
            res["reason_vi"],
            auto_resolve=payload.auto_resolve_spam,
        )
        if saved is not None:
            updated_items.append(saved)
        if res["verdict"] == "VALID":
            valid_count += 1
        else:
            spam_count += 1

    return {
        "scanned": len(targets),
        "valid_count": valid_count,
        "spam_count": spam_count,
        "failed_count": failed_count,
        "items": updated_items,
    }


@router.patch("/ops/incidents/{incident_id}")
def patch_incident_status(
    incident_id: int,
    payload: IncidentStatusPatch,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    updated = ops_db.update_incident_status(incident_id, payload.status)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Incident not found: {incident_id}")
    return updated


@router.get("/ops/bulletins")
def get_bulletins(limit: int = Query(20, ge=1, le=100)):
    return {"items": ops_db.list_bulletins(limit=limit)}


@router.post("/ops/bulletins", status_code=201)
def create_bulletin(
    payload: BulletinCreate,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    saved = ops_db.create_bulletin(payload.model_dump())
    telegram_bot.schedule_bulletin_alert(saved)
    zalo_bot.schedule_bulletin_alert(saved)
    return saved


@router.get("/ops/telemetry")
def get_dam_telemetry(limit: int = Query(20, ge=1, le=100)):
    return {
        "active": ops_db.get_active_dam_telemetry(),
        "items": ops_db.list_dam_telemetry(limit=limit),
    }


@router.post("/ops/telemetry", status_code=201)
def record_dam_telemetry(
    payload: DamTelemetryCreate,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    saved = ops_db.record_dam_telemetry(payload.model_dump(), actor=_operator_ref())
    telegram_bot.schedule_telemetry_alert(saved)
    zalo_bot.schedule_telemetry_alert(saved)
    return saved


@router.delete("/ops/telemetry/active")
def clear_active_dam_telemetry(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    cleared = ops_db.clear_active_dam_telemetry()
    return {"cleared": cleared}


@router.post("/ops/scada/ingest")
async def ingest_evn_scada(
    request: Request,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    raw_bytes = await request.body()
    if not raw_bytes or len(raw_bytes) > 524288:
        raise HTTPException(status_code=400, detail="Invalid SCADA payload size")
    raw_text = raw_bytes.decode("utf-8", errors="replace").strip()
    ctype = (request.headers.get("content-type") or "").lower()

    if "application/json" in ctype:
        try:
            body = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="Invalid SCADA JSON payload") from exc
        if isinstance(body, dict) and isinstance(body.get("html"), str):
            parsed = evn_scada.parse_evn_scada_html(body["html"])
        elif isinstance(body, dict):
            parsed = body
        else:
            raise HTTPException(status_code=400, detail="Invalid SCADA JSON payload")
    elif "text/html" in ctype or raw_text.startswith("<"):
        parsed = evn_scada.parse_evn_scada_html(raw_text)
    else:
        try:
            body = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="Payload must be EVN HTML or valid JSON") from exc
        if isinstance(body, dict) and isinstance(body.get("html"), str):
            parsed = evn_scada.parse_evn_scada_html(body["html"])
        elif isinstance(body, dict):
            parsed = body
        else:
            raise HTTPException(status_code=400, detail="Invalid SCADA JSON payload")

    if not parsed.get("available"):
        raise HTTPException(
            status_code=422,
            detail=f"Could not extract reservoir SCADA readings ({parsed.get('error') or 'unavailable'})",
        )
    inserted = ops_db.record_scada_snapshot(parsed)
    live_weather.invalidate_live_cache()
    return {
        "ok": True,
        "inserted": inserted,
        "latest_obs_time": parsed.get("latest_obs_time"),
        "total_release_m3s": parsed.get("total_release_m3s"),
        "routed_confluence_m3s": parsed.get("routed_confluence_m3s"),
    }


@router.get("/ops/field-calibration")
def get_field_calibration():
    return ops_db.compute_field_calibration_profile()


@router.get("/ops/telemetry/draft-feed")
async def fetch_telemetry_draft_feed(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    if not TELEMETRY_FEED_URL:
        return {
            "configured": False,
            "draft": None,
            "note": "Chưa cấu hình biến môi trường BAHA_TELEMETRY_FEED_URL.",
        }
    parsed_url = urllib.parse.urlparse(TELEMETRY_FEED_URL)
    if parsed_url.scheme not in ("http", "https"):
        raise HTTPException(400, "BAHA_TELEMETRY_FEED_URL must use http or https")

    async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
        resp = await client.get(TELEMETRY_FEED_URL)
        resp.raise_for_status()
        raw_text = resp.text[:524288]

    draft: dict
    try:
        obj = json.loads(raw_text)
        if isinstance(obj, list):
            obj = obj[0] if obj else {}
        if not isinstance(obj, dict):
            raise ValueError("JSON feed must be an object or array of objects")
        draft = {
            "discharge_rate": obj.get("discharge_rate"),
            "cung_son_level_m": obj.get("cung_son_level_m"),
            "rainfall_24h": obj.get("rainfall_24h"),
            "tide_level": obj.get("tide_level"),
            "source_ref": str(obj.get("source_ref") or f"Feed {parsed_url.netloc}"),
            "notes": str(obj.get("notes") or ""),
        }
    except ValueError:
        if raw_text.lstrip().startswith("<") or "<html" in raw_text[:2048].lower():
            plain = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", raw_text))
            m_date = re.search(r"Ngày:\s*([0-9]{1,2}/[0-9]{1,2}/[0-9]{4})", plain)
            m_up = re.search(r"Mực nước thượng lưu:\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)", plain, re.I)
            m_down = re.search(r"Mực nước hạ lưu:\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)", plain, re.I)
            m_in = re.search(r"Lưu lượng về:\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)", plain, re.I)
            m_out = re.search(r"Lưu lượng xả:\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)", plain, re.I)
            if not m_out:
                raise HTTPException(422, "HTML feed did not contain recognizable reservoir discharge telemetry")
            q_out = float(m_out.group(1).replace(",", ""))
            source_ref = (
                f"SBH.vn — Tình hình sản xuất ngày {m_date.group(1)}"
                if m_date
                else f"SBH.vn ({parsed_url.netloc})"
            )
            note_parts = []
            if m_up:
                note_parts.append(f"MN thượng lưu {m_up.group(1)} m")
            if m_down:
                note_parts.append(f"MN hạ lưu {m_down.group(1)} m")
            if m_in:
                note_parts.append(f"Q về {m_in.group(1)} m³/s")
            if q_out < 500.0:
                note_parts.append("Hồ không xả lũ (<500 m³/s; giữ Theo dõi nền)")
            draft = {
                "discharge_rate": q_out,
                "cung_son_level_m": None,
                "rainfall_24h": None,
                "tide_level": None,
                "source_ref": source_ref,
                "notes": " • ".join(note_parts),
            }
        else:
            reader = csv.DictReader(io.StringIO(raw_text))
            row = next(reader, None)
            if not row:
                raise HTTPException(422, "Telemetry feed returned empty CSV/JSON payload")
            draft = {
                "discharge_rate": float(row["discharge_rate"]) if row.get("discharge_rate") else None,
                "cung_son_level_m": float(row["cung_son_level_m"]) if row.get("cung_son_level_m") else None,
                "rainfall_24h": float(row["rainfall_24h"]) if row.get("rainfall_24h") else None,
                "tide_level": float(row["tide_level"]) if row.get("tide_level") else None,
                "source_ref": str(row.get("source_ref") or f"CSV Feed {parsed_url.netloc}"),
                "notes": str(row.get("notes") or ""),
            }

    return {"configured": True, "draft": draft}


@router.get("/ops/sar/stac-search")
async def search_sar_stac(
    days_back: int = Query(45, ge=1, le=365),
    limit: int = Query(8, ge=1, le=20),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    limits.check("stac_search", 10, 60)
    return await asyncio.to_thread(sar_stac_ingest.search_sentinel1_stac, days_back, limit)


@router.post("/ops/sar/stac-ingest")
async def ingest_sar_stac(
    payload: StacIngestRequest,
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    _require_operator_key(x_api_key)
    limits.check("stac_ingest", 3, 60)
    with limits.slot("stac_ingest"):
        try:
            entry = await asyncio.to_thread(sar_stac_ingest.ingest_sentinel1_scene, payload.item_id)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        status = sync_manager.bump_version(entry["id"])
        return {"ingested": entry, **status}


@router.get("/validation/holdout-2026")
def get_holdout_2026_validation():
    path = core_config.SPATIAL_DIR / "holdout_2026_validation.json"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Holdout 2026 validation bundle not available")
    return json.loads(path.read_text(encoding="utf-8-sig"))


def _build_assistant_fallback_reply(
    req: AssistantChatRequest,
    has_active_dispatch: bool,
) -> AssistantChatResponse:
    is_en = req.lang == "en"
    q = req.message.lower()
    is_dss = req.portal == "dss"

    followups = (
        ["What do S0/S1/S2 mean?", "Why is no flood layer shown?", "How to pause/resume?"]
        if is_en
        else (
            ["S0/S1/S2 là gì?", "LSG 2D khác AI Nhanh ra sao?", "Cách xuất báo cáo?"]
            if is_dss
            else ["Sao chưa thấy màu ngập?", "Cách tra cứu quanh nhà?", "Tạm dừng hướng dẫn?"]
        )
    )

    if any(k in q for k in ("s0", "s1", "s2", "hạ tầng", "cao tốc", "expressway", "ct.01")):
        reply = (
            "Think of 3 snapshots of the same floodplain: S0 is natural ground with no roads blocking water, S1 adds older roads/rail (pre-expressway), and S2 adds the North–South Expressway CT.01. Comparing S2 − S1 shows extra water backed up by the expressway."
            if is_en
            else "Hãy hình dung 3 bức ảnh chụp cùng một cánh đồng lũ: S0 là đất tự nhiên chưa có đường chắn, S1 là khi có đường cũ (trước cao tốc), còn S2 là khi thêm cao tốc CT.01. So sánh S2 − S1 giúp thấy phần nước dâng thêm do cao tốc."
        )
    elif any(k in q for k in ("delta", "Δh", "dâng", "backwater", "extra rise")):
        reply = (
            "Δh (extra rise) is the difference in water depth between two infrastructure states, like two bowls filled with the same water but one has a narrower drain. A positive Δh means deeper water due to blockage; negative means relief after widening culverts."
            if is_en
            else "Δh (nước dâng thêm) là độ chênh mực nước giữa hai trạng thái hạ tầng — giống như hai chậu nước cùng lượng nước nhưng một chậu bị hẹp cống thoát. Số dương là bị dâng thêm, số âm là đã giảm ngập."
        )
    elif any(k in q for k in ("m3", "m³", "lưu lượng", "discharge", "xả")):
        reply = (
            "m³/s measures how many cubic meters of water pass a river section every second — imagine 1 cubic meter as a large 1,000-liter rooftop water tank. Higher release means more water entering the lower plain."
            if is_en
            else "m³/s là số mét khối nước chảy qua mặt cắt sông trong 1 giây — hãy tưởng tượng 1 m³ giống một bồn nước inox 1.000 lít trên sân thượng. Số càng lớn thì nước đổ về hạ du càng mạnh."
        )
    elif any(k in q for k in ("lsg", "fast", "ai nhanh", "chi tiết", "2d", "sar", "vệ tinh")):
        reply = (
            "Fast AI gives quick estimates from learned patterns (great for rapid checks), while LSG 2D calculates water movement cell-by-cell like pouring water over a 3D terrain tray. SAR overlays show real Sentinel-1 satellite radar images captured through clouds."
            if is_en
            else "AI Nhanh ước tính tức thì theo mẫu đã học để xem nhanh, còn LSG 2D mô phỏng nước chảy từng ô địa hình giống như rót nước lên sa bàn 3D. Lớp SAR là ảnh vệ tinh radar Sentinel-1 thật, chụp xuyên qua mây."
        )
    elif any(k in q for k in ("màu ngập", "không thấy", "theo dõi nền", "background", "chưa có ngập", "flood color", "no flood")):
        status_note = (
            ("Currently an official release dispatch is active." if has_active_dispatch else "Currently the system is in Background Watch mode (no active dam release alert).")
            if is_en
            else ("Hiện đang có công điện xả đập hoạt động." if has_active_dispatch else "Hiện hệ thống đang ở chế độ Theo dõi nền (chưa có công điện xả đập khẩn).")
        )
        reply = (
            f"{status_note} The Citizen Portal never fakes flood colors — flood overlays and depth alerts only appear when an official release dispatch is live. You can still search your area, view EVN data, or check the Expert Portal for scenarios."
            if is_en
            else f"{status_note} Cổng Người dân giữ 100% dữ liệu thật, không vẽ màu ngập giả. Vùng ngập chỉ hiện khi có công điện xả đập chính thức; lúc bình thường bạn vẫn có thể tìm địa danh, xem biểu đồ EVN hoặc mở Cổng Chuyên gia để chạy kịch bản."
        )
    elif any(k in q for k in ("tạm dừng", "tiếp tục", "pause", "resume", "hướng dẫn", "tutorial")):
        reply = (
            "Tap Pause anytime to explore freely — the spotlight clears and a small Resume pill stays in the corner remembering your exact group and step, even after refreshing or switching portals."
            if is_en
            else "Bạn bấm 'Tạm dừng' bất cứ lúc nào để tự dùng web — lớp mờ sẽ tắt và còn thanh nhỏ 'Tiếp tục hướng dẫn' ở góc màn hình. Vị trí học được lưu lại kể cả khi tải lại trang hoặc chuyển cổng."
        )
    else:
        step_hint = (
            (f" Right now you are on: {req.step_title}." if req.step_title else "")
            if is_en
            else (f" Hiện bạn đang ở mục: {req.step_title}." if req.step_title else "")
        )
        reply = (
            f"The live AI service is currently unavailable, so I am answering with built-in help.{step_hint} "
            f"Use Next / Back / Pause to walk through the screen, or try searching a location, toggling overlays, or asking about S0/S1/S2, Δh, m³/s, or SAR."
            if is_en
            else f"Hiện trợ lý AI trực tuyến tạm chưa kết nối được nên mình hỗ trợ bằng kho giải đáp sẵn.{step_hint} "
            f"Bạn có thể bấm Tiếp theo / Quay lại / Tạm dừng để xem từng mục, hoặc hỏi nhanh về S0/S1/S2, Δh, m³/s, SAR, cách tra cứu và cách báo cáo ngập."
        )
    return AssistantChatResponse(reply=reply, source="fallback", suggested_followups=followups)


@router.post("/assistant/chat", response_model=AssistantChatResponse)
async def assistant_chat(request: Request, req: AssistantChatRequest):
    limits.check(f"assistant:{request.client.host if request.client else 'unknown'}", 20, 60)
    active_tel = ops_db.get_active_dam_telemetry()
    has_dispatch = active_tel is not None
    if active_tel is not None:
        live_context = (
            f"LIVE_OFFICIAL dispatch active (Q={active_tel['discharge_rate']} m3/s, ref={active_tel['source_ref']})"
        )
    else:
        live_context = f"{req.live_mode or 'BACKGROUND_WATCH'} (no active official dam release dispatch in DB)"

    reply = await ask_webgis_tutorial_assistant(
        req.message,
        portal=req.portal,
        lang=req.lang,
        live_context=live_context,
        group_title=req.group_title,
        step_title=req.step_title,
        step_summary=req.step_summary,
        ui_context=req.ui_context,
        history=[item.model_dump() for item in req.history],
    )
    if reply:
        followups = (
            ["Explain this step simpler", "What should I click next?"]
            if req.lang == "en"
            else ["Giải thích bước này dễ hiểu hơn", "Bước tiếp theo nên thử gì?"]
        )
        return AssistantChatResponse(reply=reply, source="gemini", suggested_followups=followups)
    return _build_assistant_fallback_reply(req, has_dispatch)
