"""Saved cost data and design resolution, without running a hydraulic simulation."""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.api import routes
from app.models.surrogate_engine import SurrogateEngine
from app.schemas.flood import PredictFloodRequest


@pytest.fixture
def metrics():
    path = Path(__file__).resolve().parents[1] / "data/spatial/research_metrics.json"
    return json.loads(path.read_text(encoding="utf-8"))


def test_metadata_restores_saved_economics(monkeypatch, metrics):
    engine = SimpleNamespace(
        research_metrics=metrics, c4_lsg_available=True, c4_available=True,
        mesh_corners_lonlat=[], patch30_corners_lonlat=[], sar_corners_lonlat=[],
        permanent_water_inland_km2=0, permanent_water_wc80_inland_km2=0,
        permanent_water_osm_river_km2=0, permanent_water_upland_km2=0,
        ocean_area_km2=0, mixed_bank_excluded_land_km2=0,
        lsg_available=True, lsg_version="fixture",
    )
    monkeypatch.setattr(routes, "get_engine", lambda: engine)
    monkeypatch.setattr(routes.ops_db, "compute_field_calibration_profile", lambda: {})
    monkeypatch.setattr(routes.sar_stac_ingest, "load_sar_catalog", lambda: [])
    response = routes.get_metadata()
    assert response["paper2_defense_cba"] == metrics["paper2_defense_cba"]
    assert response["paper2_defense_cba"]["cba"]["designs"]["D06_L1_med"]["CAPEX_MUSD_central"] == 2.0
    assert response["culvert_12h_warmstart"] == metrics["culvert_12h_warmstart"]


def test_four_segment_design_and_portfolio_resolve_without_losing_layers(metrics):
    engine = SurrogateEngine.__new__(SurrogateEngine)
    engine.c4_available = True
    summary = metrics["paper2_defense_cba"]
    design = next(row for row in summary["tier_a_designs"] if row["design_id"] == "D08_L1med_L2_1500")
    config = summary["culvert_configs"][design["l2_config"]]
    engine.paper2_portfolios = {design["design_id"]: {
        "seg_alphas": tuple(config["ct01_alphas"]), "l1_tier": design["l1_tier"],
        "rail_alpha": config["rail_alpha"], "ql1a_alpha": config["ql1a_alpha"],
        "l3_floodway": False, "operational_envelope": design["operational_envelope"],
    }}
    row = next(row for row in metrics["culvert_12h_warmstart"]["part1_12h_q18133"] if row["design"] == "P-02")
    engine.retrofit_designs = {"P-02": row["alphas"]}
    request = PredictFloodRequest(infra_state="S2", compare_baseline="S2", engine_mode="lsg_hybrid",
                                 retrofit_design_id="P-02", seg_alphas=row["alphas"])
    params = engine._resolve_engineering_params(request.infra_state, request.culvert_alpha,
                                               request.retrofit_design_id, request.seg_alphas)
    assert params.seg_alphas == tuple(row["alphas"])
    assert params.design_id == "P-02"
    portfolio = engine._resolve_engineering_params("S2", 0.06, design["design_id"], None)
    assert portfolio.l1_tier == "L1_med"
    assert portfolio.seg_alphas == tuple(config["ct01_alphas"])
    assert portfolio.rail_alpha == config["rail_alpha"]
    assert portfolio.ql1a_alpha == config["ql1a_alpha"]
    assert portfolio.operational_envelope_ok is True
