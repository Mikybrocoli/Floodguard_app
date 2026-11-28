"""Production integration & physics verification suite for BaHa-FloodGuard v3.0."""

import os
import sys
import tempfile
from pathlib import Path

_TMP_DB = Path(tempfile.gettempdir()) / "baha_floodguard_test_ops.db"
os.environ["BAHA_OPS_DB_PATH"] = str(_TMP_DB)

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import FRONTEND_DIST_DIR, OPERATOR_API_KEY
from app.main import app


def test_production_suite():
    with TestClient(app) as client:
        # 1. Health & Readiness
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        h = r_health.json()
        assert h["status"] == "ok" and h["active_cells"] == 18463 and h["lsg_available"] is True
        assert "X-Content-Type-Options" in r_health.headers
        print("1. Health OK:", h)

        r_ready = client.get("/api/ready")
        assert r_ready.status_code == 200
        rd = r_ready.json()
        assert rd["ready"] is True and rd["patch30_available"] is True and rd["ops_db_connected"] is True
        print("2. Ready OK:", rd)

        # 2. Metadata & 6 SAR overlays + 30m hotspot + key locations
        r_meta = client.get("/api/metadata")
        assert r_meta.status_code == 200
        meta = r_meta.json()
        assert len(meta["presets"]) == 4
        assert len(meta["sar_overlays"]) == 6
        assert len(meta["key_locations"]) >= 8
        assert len(meta["patch30_corners_lonlat"]) == 4
        print("3. Metadata OK: 6 SAR overlays & 30m patch corners verified")

        # 3. SHAP & Spatial layers (including bridges_culverts)
        r_shap = client.get("/api/shap-explain")
        assert r_shap.status_code == 200
        assert len(r_shap.json()["era_2025_post_ct01"]["ranking"]) == 10

        for layer in ("corridors", "bridges_culverts", "survey_checkpoints"):
            rl = client.get(f"/api/spatial/{layer}")
            assert rl.status_code == 200 and len(rl.json()["features"]) > 0
        print("4. SHAP & Spatial layers OK")

        # 4. All 6 SAR PNGs + 30m hotspot PNG
        for fn in (
            "sar_20201111.png",
            "sar_20211130.png",
            "sar_20251115.png",
            "sar_20251116.png",
            "sar_20251121.png",
            "sar_20251128.png",
            "nested_30m_hotspot.png",
        ):
            r_tile = client.get(f"/static/tiles/{fn}")
            assert r_tile.status_code == 200 and len(r_tile.content) > 500
        print("5. All 7 raster tiles (6 SAR + 30m hotspot) served OK")

        # 5. Fast LGBM & Physics Thrust Correctness (S1 thrust must be 0.0)
        r_s1 = client.post(
            "/api/predict-flood",
            json={
                "discharge_rate": 9200.0,
                "rainfall_24h": 180.0,
                "tide_level": 1.6,
                "infra_state": "S1",
                "compare_baseline": "S0",
                "engine_mode": "fast_lgbm",
            },
        )
        assert r_s1.status_code == 200
        p_s1 = r_s1.json()
        assert p_s1["lateral_thrust_p95_kn_m"] == 0.0
        assert p_s1["inference_time_ms"] < 250.0

        r_fast = client.post(
            "/api/predict-flood",
            json={
                "discharge_rate": 16100.0,
                "rainfall_24h": 260.0,
                "tide_level": 1.9,
                "infra_state": "S2",
                "compare_baseline": "S1",
                "engine_mode": "fast_lgbm",
            },
        )
        assert r_fast.status_code == 200
        pf = r_fast.json()
        assert pf["engine_mode_used"] == "fast_lgbm"
        assert pf["alert_level"] == "LEVEL_4_EMERGENCY"
        assert pf["lateral_thrust_p95_kn_m"] > 0.0
        print(f"6. Fast LGBM Q=16,100 S2 OK: {pf['inference_time_ms']}ms | ΔH p95={pf['backwater_delta_H_p95_m']}m | thrust={pf['lateral_thrust_p95_kn_m']} kN/m")

        # 6. LSG Hybrid Physics Monotonicity (Gap A alpha sweep & Gap E Pareto P-04 < P-01)
        dh_by_alpha = {}
        for alpha in (0.02, 0.06, 0.20):
            r_a = client.post(
                "/api/predict-flood",
                json={
                    "discharge_rate": 16100.0,
                    "rainfall_24h": 260.0,
                    "tide_level": 1.9,
                    "infra_state": "S2",
                    "compare_baseline": "S1",
                    "engine_mode": "lsg_hybrid",
                    "culvert_alpha": alpha,
                },
            )
            assert r_a.status_code == 200
            pa = r_a.json()
            assert pa["engine_mode_used"] == "lsg_hybrid"
            dh_by_alpha[alpha] = pa["backwater_delta_H_p95_m"]
        assert dh_by_alpha[0.02] > dh_by_alpha[0.06] > dh_by_alpha[0.20], f"Non-monotonic alpha: {dh_by_alpha}"

        r_p4 = client.post(
            "/api/predict-flood",
            json={
                "discharge_rate": 16100.0,
                "rainfall_24h": 260.0,
                "tide_level": 1.9,
                "infra_state": "S2",
                "compare_baseline": "S1",
                "engine_mode": "lsg_hybrid",
                "retrofit_design_id": "P-04",
            },
        )
        assert r_p4.status_code == 200
        pp4 = r_p4.json()
        assert pp4["active_retrofit_design"] == "P-04"
        assert pp4["backwater_delta_H_p95_m"] < dh_by_alpha[0.06]
        print(f"7. LSG Physics Monotonicity OK: alpha={dh_by_alpha} | P-04={pp4['backwater_delta_H_p95_m']}m")

        # 7. Point Inspect (including nested 30m patch at CT01-CP-07) & Live Conditions & GeoJSON Export
        r_pt = client.get("/api/point-inspect?lat=13.0004&lon=109.2938&discharge_rate=16100&rainfall_24h=260&tide_level=1.9")
        assert r_pt.status_code == 200
        pt = r_pt.json()
        assert pt["in_domain"] is True and pt["nested_30m_available"] is True and pt["nested_30m_delta_h_m"] is not None
        print(f"8. Point Inspect CT01-CP-07 OK: h={pt['flood_depth_m']}m, 30m_ΔH={pt['nested_30m_delta_h_m']}m")

        r_live = client.get("/api/live-conditions")
        assert r_live.status_code == 200
        lv = r_live.json()
        assert lv["source_mode"] in ("live_open_meteo", "offline_fallback")
        assert len(lv["stations"]) == 4
        print(f"9. Live/Fallback Meteo OK: mode={lv['source_mode']}, Q_cs={lv['glofas_cung_son_m3s']} m3/s")

        r_geo = client.get("/api/export/scenario.geojson?discharge_rate=16100&rainfall_24h=260&tide_level=1.9")
        assert r_geo.status_code == 200 and len(r_geo.json()["features"]) > 100
        print("10. GeoJSON export OK:", len(r_geo.json()["features"]), "cells")

        # 8. Operational SQLite CRUD + API Key Auth
        r_sv = client.get("/api/ops/field-surveys")
        assert r_sv.status_code == 200 and len(r_sv.json()["items"]) == 12
        r_csv = client.get("/api/ops/field-surveys/export.csv")
        assert r_csv.status_code == 200 and "CT01-CP-07" in r_csv.text

        r_inc_new = client.post(
            "/api/ops/incidents",
            json={
                "location_name": "Test Checkpoint CT01-CP-07",
                "latitude_deg": 13.0004,
                "longitude_deg": 109.2938,
                "category": "CULVERT_CLOGGING",
                "severity": "WARNING",
                "measured_depth_m": 0.45,
                "reporter_name": "Automated Test",
                "description": "Integration test incident entry",
            },
        )
        assert r_inc_new.status_code == 201
        inc_id = r_inc_new.json()["id"]

        # Unauthenticated PATCH must be rejected 401
        r_unauth = client.patch(f"/api/ops/incidents/{inc_id}", json={"status": "VERIFIED"})
        assert r_unauth.status_code == 401

        r_auth = client.patch(
            f"/api/ops/incidents/{inc_id}",
            json={"status": "RESOLVED"},
            headers={"X-API-Key": OPERATOR_API_KEY},
        )
        assert r_auth.status_code == 200 and r_auth.json()["status"] == "RESOLVED"

        r_bul_unauth = client.post(
            "/api/ops/bulletins",
            json={
                "author": "Test",
                "alert_level": "LEVEL_3_WARNING",
                "title": "Test",
                "message": "Test message",
                "discharge_rate": 6000,
                "rainfall_24h": 200,
                "tide_level": 1.6,
                "infra_state": "S2",
                "culvert_alpha": 0.06,
                "inundated_area_km2": 80.0,
                "west_p95_delta_h_m": 0.05,
                "road_impassable_pct": 12.0,
            },
        )
        assert r_bul_unauth.status_code == 401
        print("11. Ops SQLite CRUD & X-API-Key auth OK")

        # 9. Sync status & reload
        r_sync = client.get("/api/sync-status")
        assert r_sync.status_code == 200
        v0 = r_sync.json()["data_version"]
        r_reload = client.post("/api/reload-research-data")
        assert r_reload.status_code == 200 and r_reload.json()["data_version"] == v0 + 1

        # 10. Unified Production SPA Serving (when dist is built)
        if (FRONTEND_DIST_DIR / "index.html").exists():
            r_spa = client.get("/")
            assert r_spa.status_code == 200 and "BaHa-FloodGuard" in r_spa.text
            print("12. Unified Production SPA Root (/) OK")


if __name__ == "__main__":
    try:
        test_production_suite()
        print("ALL_PRODUCTION_TESTS_PASSED")
    finally:
        for suf in ("", "-wal", "-shm"):
            p = Path(str(_TMP_DB) + suf)
            if p.exists():
                p.unlink()
