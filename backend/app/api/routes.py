"""Production REST API routes for BaHa-FloodGuard WebGIS & Operational DSS."""

import json
from typing import Optional
from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import PlainTextResponse

from app.core.config import (
    ENV_MODE,
    HOTSPOT_30M_META,
    KEY_LOCATIONS,
    OPERATOR_API_KEY,
    PRESET_SCENARIOS,
    SAR_OVERLAY_META,
)
from app.models.auto_sync import sync_manager
from app.models.surrogate_engine import get_engine
from app.schemas.flood import (
    BulletinCreate,
    CrossSectionResponse,
    FieldSurveyUpdate,
    IncidentCreate,
    IncidentStatusPatch,
    PointInspectResponse,
    PredictFloodRequest,
    PredictFloodResponse,
)
from app.services import live_weather, ops_db

router = APIRouter(prefix="/api", tags=["flood"])


def _require_operator_key(x_api_key: Optional[str]) -> None:
    if x_api_key != OPERATOR_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key for operator action")


@router.get("/health")
def health_check():
    eng = get_engine()
    return {
        "status": "ok",
        "env": ENV_MODE,
        "mesh_shape": [eng.H, eng.W],
        "active_cells": int(eng.active_fp.sum()),
        "models_loaded": True,
        "lsg_available": eng.lsg_available,
        "data_version": sync_manager.data_version,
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
    if force_full:
        _require_operator_key(x_api_key)
    return sync_manager.check_and_sync(force_sync=True, force_full=force_full)


@router.get("/metadata")
def get_metadata():
    eng = get_engine()
    m = eng.research_metrics
    fg = m["five_gaps_physics_surrogate"]
    n25 = m["nov2025_sar_did_shap"]
    return {
        "presets": PRESET_SCENARIOS,
        "sar_overlays": SAR_OVERLAY_META,
        "hotspot_30m_meta": HOTSPOT_30M_META,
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


@router.post("/predict-flood", response_model=PredictFloodResponse)
def predict_flood(req: PredictFloodRequest):
    eng = get_engine()
    return eng.predict_scenario(req)


@router.get("/cross-section", response_model=CrossSectionResponse)
def get_cross_section(
    lat: float = Query(13.0004, ge=12.89, le=13.17),
    discharge_rate: float = Query(16100.0, ge=500.0, le=18000.0),
    rainfall_24h: float = Query(260.0, ge=0.0, le=600.0),
    tide_level: float = Query(1.9, ge=0.0, le=3.0),
    infra_state: str = Query("S2"),
    compare_baseline: str = Query("S1"),
    engine_mode: str = Query("fast_lgbm"),
    culvert_alpha: float = Query(0.06, ge=0.01, le=0.40),
    retrofit_design_id: Optional[str] = Query(None),
):
    eng = get_engine()
    h_act, h_base, _, _, _, _, _, _ = eng._predict_grids(
        discharge_rate, rainfall_24h, tide_level, infra_state, compare_baseline, engine_mode, culvert_alpha, retrofit_design_id, None
    )
    return eng.extract_cross_section_from_grids(h_act, h_base, lat, infra_state, compare_baseline)


@router.get("/point-inspect", response_model=PointInspectResponse)
def point_inspect(
    lat: float = Query(..., ge=12.75, le=13.35),
    lon: float = Query(..., ge=108.85, le=109.55),
    discharge_rate: float = Query(16100.0, ge=500.0, le=18000.0),
    rainfall_24h: float = Query(260.0, ge=0.0, le=600.0),
    tide_level: float = Query(1.9, ge=0.0, le=3.0),
    infra_state: str = Query("S2"),
    compare_baseline: str = Query("S1"),
    engine_mode: str = Query("fast_lgbm"),
    culvert_alpha: float = Query(0.06, ge=0.01, le=0.40),
    retrofit_design_id: Optional[str] = Query(None),
):
    eng = get_engine()
    return eng.inspect_point(
        lat, lon, discharge_rate, rainfall_24h, tide_level, infra_state, compare_baseline, engine_mode, culvert_alpha, retrofit_design_id
    )


@router.get("/live-conditions")
async def get_live_conditions(force_refresh: bool = Query(False)):
    return await live_weather.get_live_conditions(force_refresh=force_refresh)


@router.get("/export/scenario.geojson")
def export_scenario_geojson(
    discharge_rate: float = Query(16100.0, ge=500.0, le=18000.0),
    rainfall_24h: float = Query(260.0, ge=0.0, le=600.0),
    tide_level: float = Query(1.9, ge=0.0, le=3.0),
    infra_state: str = Query("S2"),
    compare_baseline: str = Query("S1"),
    engine_mode: str = Query("fast_lgbm"),
    culvert_alpha: float = Query(0.06, ge=0.01, le=0.40),
    retrofit_design_id: Optional[str] = Query(None),
):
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
    )
    fc = eng.export_scenario_geojson(req)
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


@router.get("/ops/field-surveys")
def get_field_surveys():
    return {"items": ops_db.list_field_surveys()}


@router.put("/ops/field-surveys/{checkpoint_id}")
def update_field_survey(checkpoint_id: str, payload: FieldSurveyUpdate):
    updated = ops_db.update_field_survey(checkpoint_id, payload.model_dump(exclude_unset=True))
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Checkpoint not found: {checkpoint_id}")
    return updated


@router.get("/ops/field-surveys/export.csv")
def export_field_surveys_csv():
    csv_text = ops_db.export_field_surveys_csv()
    return PlainTextResponse(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="field_survey_CT01_culverts_and_Nov2025_HWM.csv"'},
    )


@router.get("/ops/incidents")
def get_incidents(status: Optional[str] = Query(None)):
    return {"items": ops_db.list_incidents(status=status)}


@router.post("/ops/incidents", status_code=201)
def create_incident(payload: IncidentCreate):
    return ops_db.create_incident(payload.model_dump())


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
    return ops_db.create_bulletin(payload.model_dump())
