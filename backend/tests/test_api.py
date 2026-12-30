"""Production integration & physics verification suite for BaHa-FloodGuard v3.1.0."""

from datetime import datetime, timedelta, timezone
import gc
import os
import sys
import tempfile
import secrets
from unittest.mock import patch
from pathlib import Path

_TMP_DB = Path(tempfile.gettempdir()) / f"baha_floodguard_test_{secrets.token_hex(8)}.db"
_TMP_SAR_CAT = Path(tempfile.gettempdir()) / f"baha_sar_catalog_test_{secrets.token_hex(8)}.json"
os.environ["BAHA_OPS_DB_PATH"] = str(_TMP_DB)
os.environ["BAHA_OPERATOR_API_KEY"] = secrets.token_urlsafe(32)
os.environ["BAHA_EXPERT_ACCESS_PASSWORD"] = secrets.token_urlsafe(16)
os.environ["BAHA_ENABLE_AUTO_SYNC"] = "false"
os.environ["BAHA_TELEGRAM_ENABLED"] = "false"
os.environ["BAHA_ENV"] = "production"

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import EXPERT_ACCESS_PASSWORD, FRONTEND_DIST_DIR, OPERATOR_API_KEY
from app.main import app
from app.models.physics_2d import run_2d_inertial_solver
from app.services import ops_db, sar_stac_ingest, vpmc_router


def test_production_suite():
    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.sar_stac_ingest.SAR_CATALOG_PATH", _TMP_SAR_CAT),
        TestClient(app) as client,
    ):
        # 1. Health & Readiness
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        h = r_health.json()
        assert h["status"] == "ok" and h["active_cells"] == 18463 and h["lsg_available"] is True
        assert h["lsg_version"] == "lsg_v3_carved_300m_12h"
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
        assert len(meta["presets"]) >= 10
        assert len(meta["sar_overlays"]) == 6
        assert len(meta["key_locations"]) >= 8
        assert len(meta["patch30_corners_lonlat"]) == 4
        assert meta["hotspot_30m_meta"]["p95_delta_h_m"] == 0.36
        assert meta["hotspot_30m_meta"]["p99_delta_h_m"] == 0.651
        assert meta["hotspot_30m_meta"]["max_delta_h_m"] == 1.655
        print("3. Metadata OK: 6 SAR overlays & 30m patch corners verified")

        # 3. SHAP & Spatial layers (including bridges_culverts)
        r_shap = client.get("/api/shap-explain")
        assert r_shap.status_code == 200
        assert len(r_shap.json()["era_2025_post_ct01"]["ranking"]) == 10

        for layer in ("corridors", "bridges_culverts", "survey_checkpoints", "admin_boundaries"):
            rl = client.get(f"/api/spatial/{layer}")
            assert rl.status_code == 200 and len(rl.json()["features"]) > 0
        print("4. SHAP & Spatial layers OK (incl. admin_boundaries)")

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
        max_fast_ms = float(os.getenv("BAHA_TEST_MAX_FAST_MS", "1500.0" if os.getenv("CI") else "500.0"))
        assert (
            p_s1["inference_time_ms"] < max_fast_ms
        ), f"Fast LGBM too slow: {p_s1['inference_time_ms']} ms >= {max_fast_ms} ms"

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
        assert pt["in_domain"] is True and pt["nested_30m_available"] is False
        print(f"8. Point Inspect CT01-CP-07 OK: h={pt['flood_depth_m']}m, 30m_ΔH={pt['nested_30m_delta_h_m']}m")

        r_live = client.get("/api/live-conditions")
        assert r_live.status_code == 200
        lv = r_live.json()
        assert lv["source_mode"] in ("live_open_meteo", "offline_fallback")
        assert len(lv["stations"]) == 4
        assert "evn_scada" in lv and isinstance(lv["evn_scada"], dict)
        assert lv.get("discharge_source") in ("evn_scada", "glofas", "offline_fallback")
        assert lv.get("effective_discharge_m3s") is not None
        assert len(lv.get("downstream_rain_4zones_last24h_mm", [])) == 4
        print(f"9. Live/Fallback Meteo OK: mode={lv['source_mode']}, src={lv['discharge_source']}, Q_eff={lv['effective_discharge_m3s']} m3/s")

        r_geo = client.get("/api/export/scenario.geojson?discharge_rate=16100&rainfall_24h=260&tide_level=1.9")
        assert r_geo.status_code == 200 and len(r_geo.json()["features"]) > 100
        print("10. GeoJSON export OK:", len(r_geo.json()["features"]), "cells")

        # 8. Operational SQLite CRUD + API Key Auth
        r_sv = client.get("/api/ops/field-surveys")
        assert r_sv.status_code == 200 and len(r_sv.json()["items"]) == 16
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

        r_inc_out = client.post(
            "/api/ops/incidents",
            json={
                "location_name": "Da Nang Outside Domain Test",
                "latitude_deg": 16.0544,
                "longitude_deg": 108.2022,
                "category": "FLOOD_DEPTH",
                "severity": "INFO",
                "measured_depth_m": 0.25,
                "reporter_name": "Automated Test",
                "description": "Coordinate outside Phu Yen domain test",
            },
        )
        assert r_inc_out.status_code == 201
        assert (
            client.patch(
                f"/api/ops/incidents/{r_inc_out.json()['id']}",
                json={"status": "RESOLVED"},
                headers={"X-API-Key": OPERATOR_API_KEY},
            ).status_code
            == 200
        )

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
        r_bul_super = client.post(
            "/api/ops/bulletins",
            json={
                "author": "Test",
                "alert_level": "LEVEL_4_EMERGENCY",
                "title": "Superflood Q=18,133.43 test",
                "message": "Verify Q > 18,000 m3/s accepted",
                "discharge_rate": 18133.43,
                "rainfall_24h": 260.0,
                "tide_level": 1.9,
                "infra_state": "S2",
                "culvert_alpha": 0.06,
                "inundated_area_km2": 189.67,
                "west_p95_delta_h_m": 0.298,
                "road_impassable_pct": 12.0,
            },
            headers={"X-API-Key": OPERATOR_API_KEY},
        )
        assert r_bul_super.status_code == 201
        print("11. Ops SQLite CRUD & X-API-Key auth OK")

        # 8b. Tier-2 Dam Telemetry (TTL 6h) & Public Live Status (/api/public/live-status)
        r_pub_bg = client.get("/api/public/live-status")
        assert r_pub_bg.status_code == 200
        pub_bg = r_pub_bg.json()
        assert pub_bg["mode"] == "BACKGROUND_WATCH"
        assert pub_bg["baseline_prediction"] is None
        assert pub_bg["worst_case_prediction"] is None
        assert "0,3300" in pub_bg["disclaimer_vi"] and "0,4132" in pub_bg["disclaimer_vi"]

        tel_payload = {
            "discharge_rate": 18133.43,
            "cung_son_level_m": 38.2,
            "rainfall_24h": 260.0,
            "tide_level": 1.9,
            "source_ref": "Cong dien SBH Integration Test",
            "operator": "Truc ban Test",
            "ttl_hours": 6.0,
            "notes": "Mo 12 cua xa",
        }
        assert client.post("/api/ops/telemetry", json=tel_payload).status_code == 401
        r_tel = client.post("/api/ops/telemetry", json=tel_payload, headers={"X-API-Key": OPERATOR_API_KEY})
        assert r_tel.status_code == 201
        assert r_tel.json()["is_active"] is True and r_tel.json()["remaining_minutes"] > 300

        r_pub_live = client.get("/api/public/live-status")
        assert r_pub_live.status_code == 200
        pub_live = r_pub_live.json()
        assert pub_live["mode"] == "LIVE_OFFICIAL"
        assert pub_live["baseline_prediction"] is not None
        assert pub_live["worst_case_prediction"] is not None
        assert pub_live["uncertainty_summary"]["nominal_alpha"] == 0.06
        assert pub_live["uncertainty_summary"]["worst_case_alpha"] == 0.02
        assert pub_live["uncertainty_summary"]["worst_case_area_km2"] >= 0.0

        # Verify 6-hour TTL expiration guard
        expired_check = ops_db.get_active_dam_telemetry(now_utc=datetime.now(timezone.utc) + timedelta(hours=7))
        assert expired_check is None

        assert client.delete("/api/ops/telemetry/active").status_code == 401
        r_tel_del = client.delete("/api/ops/telemetry/active", headers={"X-API-Key": OPERATOR_API_KEY})
        assert r_tel_del.status_code == 200 and r_tel_del.json()["cleared"] >= 1
        assert client.get("/api/public/live-status").json()["mode"] == "BACKGROUND_WATCH"

        # Verify Q=0.0 m3/s is accepted in both predict-flood and Tier-2 telemetry
        r_q0 = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 0.0, "rainfall_24h": 0.0, "tide_level": 1.4, "infra_state": "S2", "compare_baseline": "S1", "engine_mode": "lsg_hybrid"},
        )
        assert r_q0.status_code == 200 and r_q0.json()["alert_level"] == "LEVEL_1_NORMAL"
        r_tel0 = client.post(
            "/api/ops/telemetry",
            json={"discharge_rate": 0.0, "source_ref": "Test Q=0", "operator": "Truc ban Test", "ttl_hours": 1.0, "notes": "Khong xa lu"},
            headers={"X-API-Key": OPERATOR_API_KEY},
        )
        assert r_tel0.status_code == 201
        assert client.delete("/api/ops/telemetry/active", headers={"X-API-Key": OPERATOR_API_KEY}).status_code == 200

        # Verify Daily Flood History API (including 2017 lookup), Expert Auth, NLP Search & Point Weather
        r_hist = client.get("/api/daily-history?start_date=2025-11-15&end_date=2025-11-22")
        assert r_hist.status_code == 200
        hist = r_hist.json()
        assert len(hist["days"]) == 8
        day21 = next(d for d in hist["days"] if d["date"] == "2025-11-21")
        assert day21["sar_overlay_id"] == "sar_20251121" and day21["discharge_rate_m3s"] == 18133.4

        r_routed_pred = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 18133.43, "rainfall_24h": 260.0, "tide_level": 1.9, "infra_state": "S2", "compare_baseline": "S1", "engine_mode": "fast_lgbm"},
        )
        assert r_routed_pred.status_code == 200
        rp = r_routed_pred.json()
        assert rp["alert_level"] == "LEVEL_4_EMERGENCY"
        assert rp["lsg_version"] == "fast_lgbm_12h_c4"
        assert rp["backwater_delta_H_p95_m"] > 0.05
        assert rp["inference_time_ms"] < max_fast_ms
        r_routed_pt = client.get("/api/point-inspect?lat=13.0004&lon=109.2938&discharge_rate=18133.43&rainfall_24h=260&tide_level=1.9")
        assert r_routed_pt.status_code == 200 and r_routed_pt.json()["nested_30m_available"] is False

        r_hist17 = client.get("/api/daily-history?start_date=2017-11-04&end_date=2017-11-04")
        assert r_hist17.status_code == 200 and len(r_hist17.json()["days"]) == 1

        assert client.post("/api/auth/verify-expert", json={"password": "wrong"}).status_code == 401
        r_auth_exp = client.post("/api/auth/verify-expert", json={"password": EXPERT_ACCESS_PASSWORD})
        assert r_auth_exp.status_code == 200 and r_auth_exp.json()["authorized"] is True

        r_nlp = client.get("/api/locations/search?q=ngap+o+hoa+thinh")
        assert r_nlp.status_code == 200 and len(r_nlp.json()["items"]) >= 1
        assert r_nlp.json()["items"][0]["in_baha_domain"] is True

        r_pw = client.get("/api/live-weather-at?lat=16.0544&lon=108.2022&name=Da+Nang")
        assert r_pw.status_code == 200 and r_pw.json()["in_baha_domain"] is False
        assert r_pw.json()["rain_measured_source"] == "unavailable" and r_pw.json()["rain_measured_24h_mm"] is None

        r_pw_in_empty = client.get("/api/live-weather-at?lat=13.058&lon=109.266&name=Phu+Hoa")
        assert r_pw_in_empty.status_code == 200 and r_pw_in_empty.json()["in_baha_domain"] is True
        assert r_pw_in_empty.json()["rain_measured_source"] == "unavailable" and r_pw_in_empty.json()["rain_measured_24h_mm"] is None

        r_tel_rain = client.post(
            "/api/ops/telemetry",
            json={
                "discharge_rate": 1200.0,
                "rainfall_24h": 42.5,
                "source_ref": "Test Rain Gauge",
                "operator": "Truc ban Test",
                "ttl_hours": 1.0,
                "notes": "Test measured rain",
            },
            headers={"X-API-Key": OPERATOR_API_KEY},
        )
        assert r_tel_rain.status_code == 201
        r_pw_in_op = client.get("/api/live-weather-at?lat=13.058&lon=109.266&name=Phu+Hoa")
        assert r_pw_in_op.status_code == 200
        assert r_pw_in_op.json()["rain_measured_source"] == "operator_telemetry"
        assert r_pw_in_op.json()["rain_measured_24h_mm"] == 42.5
        assert client.delete("/api/ops/telemetry/active", headers={"X-API-Key": OPERATOR_API_KEY}).status_code == 200
        print("11b. Tier-2 (Q>=0), Daily History (2017+), Expert Auth, NLP Search & Region Weather OK")

        # 8c. Field-to-Model Calibration (FIELD_VERIFIED) & Dynamic SAR Catalog
        assert client.put(
            "/api/ops/field-surveys/CT01-CP-07",
            json={"west_hwm_m": 6.45, "east_hwm_m": 6.10, "aperture_width_m": 5.0, "barrel_count": 2, "debris_blockage_pct": 20.0, "surveyor_name": "IntTest"},
            headers={"X-API-Key": OPERATOR_API_KEY},
        ).status_code == 200
        assert client.post(
            "/api/ops/field-surveys/CT01-CP-07/verify",
            json={"reviewer_name": "Reviewer"},
            headers={"X-API-Key": OPERATOR_API_KEY},
        ).status_code == 200
        cal = client.get("/api/ops/field-calibration").json()
        assert cal["n_verified_surveys"] >= 1 and cal["mae_m"] is not None
        hwm_only = {**cal, "n_verified_culverts": 0, "ready_for_simulation": False}
        with patch.object(ops_db, "compute_field_calibration_profile", return_value=hwm_only):
            unverified = client.post("/api/predict-flood", json={
                "discharge_rate": 0.0, "rainfall_24h": 0.0, "retrofit_design_id": "FIELD_VERIFIED",
                "culvert_alpha": 0.20, "seg_alphas": [0.20, 0.20, 0.20, 0.20],
            })
        assert unverified.status_code == 200
        assert unverified.json()["active_retrofit_design"] is None
        assert unverified.json()["effective_culvert_alpha"] == 0.06
        assert unverified.json()["seg_alphas_applied"] is None
        r_fv = client.post(
            "/api/predict-flood",
            json={
                "discharge_rate": 16100.0,
                "rainfall_24h": 260.0,
                "tide_level": 1.9,
                "infra_state": "S2",
                "compare_baseline": "S1",
                "engine_mode": "lsg_hybrid",
                "retrofit_design_id": "FIELD_VERIFIED",
            },
        )
        assert r_fv.status_code == 200 and r_fv.json()["active_retrofit_design"] == "FIELD_VERIFIED"

        import json as _sar_json
        _TMP_SAR_CAT.write_text(
            _sar_json.dumps(
                [
                    {
                        "id": "sar_20251121",
                        "label": "STALE_BASELINE_SHOULD_REFRESH",
                        "url": "/static/tiles/sar_20251121.png",
                        "date_ict": "STALE 37,1h",
                        "area_km2": 64.43,
                    }
                ],
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        sar_stac_ingest.register_local_sar_tile({
            "id": "sar_20261208_test01",
            "label": "Sentinel-1 Test Dynamic",
            "url": "/static/tiles/sar_20251121.png",
            "date_ict": "2026-12-08 18:00 ICT",
            "area_km2": 12.34,
        })
        meta_dyn = client.get("/api/metadata").json()
        assert len(meta_dyn["sar_overlays"]) == 7
        sar21 = next(x for x in meta_dyn["sar_overlays"] if x["id"] == "sar_20251121")
        assert "34,6–36,6h" in sar21["date_ict"]
        print("11c. Field-to-Model Calibration & Dynamic SAR Catalog OK")

        # 9. Sync status & reload
        r_sync = client.get("/api/sync-status")
        assert r_sync.status_code == 200
        v0 = r_sync.json()["data_version"]
        assert client.post("/api/reload-research-data").status_code == 401
        # Reload the packaged models only; never rebuild or overwrite research assets in tests.
        with patch("app.models.auto_sync.bundler.has_external_research_sources", return_value=False):
            r_reload = client.post("/api/reload-research-data", headers={"X-API-Key": OPERATOR_API_KEY})
        assert r_reload.status_code == 200 and r_reload.json()["data_version"] == v0 + 1

        # 14. Paper 2 Nov 2026 W7 double-pulse preset
        r_meta_p2 = client.get("/api/metadata")
        assert r_meta_p2.status_code == 200
        meta_p2 = r_meta_p2.json()
        preset_ids_p2 = {p["id"]: p for p in meta_p2["presets"]}
        assert "nov2026_double_pulse" in preset_ids_p2
        assert abs(preset_ids_p2["nov2026_double_pulse"]["discharge_rate"] - 2525.6) < 0.2
        print("14. Paper 2 Nov 2026 W7 Preset OK (2525.6 m3/s)")

        # 15. Paper 2 8-subzone live rainfall & downstream 4-zone vector
        r_lv_p2 = client.get("/api/live-conditions")
        assert r_lv_p2.status_code == 200
        lv_p2 = r_lv_p2.json()
        assert len(lv_p2.get("subzones_8", [])) == 8
        assert len(lv_p2.get("downstream_rain_4zones_next24h_mm", [])) == 4
        print("15. Paper 2 8-Subzone Rain & 4-Zone Vector OK")

        # 16. New Construction Sandbox (custom_barriers + S2 baseline) & 4-zone IDW rain
        r_bar = client.post(
            "/api/predict-flood",
            json={
                "discharge_rate": 2525.6,
                "rainfall_24h": 180.0,
                "tide_level": 1.45,
                "infra_state": "S2",
                "compare_baseline": "S2",
                "cross_section_lat": 12.99,
                "engine_mode": "lsg_hybrid",
                "culvert_alpha": 0.06,
                "downstream_rain_4zones_mm": [110.0, 140.0, 260.0, 130.0],
                "custom_barriers": [
                    {
                        "name": "Test Barrier Tay Hoa",
                        "lat_start": 12.982,
                        "lon_start": 109.185,
                        "lat_end": 12.995,
                        "lon_end": 109.255,
                        "crest_rise_m": 3.0,
                        "culvert_alpha": 0.04,
                    }
                ],
            },
        )
        assert r_bar.status_code == 200, r_bar.text
        bar_res = r_bar.json()
        assert bar_res.get("downstream_rain_mode") == "idw_4zone"
        bsum = bar_res.get("custom_barrier_summary")
        assert bsum is not None and bsum["barrier_count"] == 1
        assert bsum["rasterized_600m_cells"] > 0
        assert bsum["max_delta_h_m"] > 0.03
        print(f"16. Custom Barrier 600m + LSG_raw OK (cells={bsum['rasterized_600m_cells']}, max_dH={bsum['max_delta_h_m']:.3f}m)")

        # 16b. Cross-endpoint parity (point-inspect, cross-section, export GeoJSON) & HTTP 422 validation
        import json as _json
        barriers_json = _json.dumps([
            {
                "name": "Test Barrier Tay Hoa",
                "lat_start": 12.982,
                "lon_start": 109.185,
                "lat_end": 12.995,
                "lon_end": 109.255,
                "crest_rise_m": 3.0,
                "culvert_alpha": 0.04,
            }
        ])
        rain4_json = _json.dumps([110.0, 140.0, 260.0, 130.0])
        common_qs = {
            "discharge_rate": 2525.6,
            "rainfall_24h": 180.0,
            "tide_level": 1.45,
            "infra_state": "S2",
            "compare_baseline": "S2",
            "engine_mode": "lsg_hybrid",
            "culvert_alpha": 0.06,
            "downstream_rain_4zones_json": rain4_json,
            "custom_barriers_json": barriers_json,
        }
        r_pi_bar = client.get("/api/point-inspect", params={"lat": 12.990, "lon": 109.210, **common_qs})
        assert r_pi_bar.status_code == 200, r_pi_bar.text
        pi_bar = r_pi_bar.json()
        assert pi_bar.get("nested_30m_available") is False
        r_cs_no_bar = client.get(
            "/api/cross-section",
            params={
                "lat": 12.990,
                "discharge_rate": 2525.6,
                "rainfall_24h": 180.0,
                "tide_level": 1.45,
                "infra_state": "S2",
                "compare_baseline": "S2",
                "engine_mode": "lsg_hybrid",
                "culvert_alpha": 0.06,
            },
        )
        assert r_cs_no_bar.status_code == 200 and r_cs_no_bar.json()["max_delta_h_m"] == 0.0
        r_cs_bar = client.get("/api/cross-section", params={"lat": 12.990, **common_qs})
        assert r_cs_bar.status_code == 200, r_cs_bar.text
        assert r_cs_bar.json()["max_delta_h_m"] > 0.03
        # Static 30m patch must stay disabled when 4-zone rain or custom barriers are passed at Q=18133.43
        r_pi_30m = client.get(
            "/api/point-inspect",
            params={
                "lat": 13.0004,
                "lon": 109.2938,
                "discharge_rate": 18133.43,
                "rainfall_24h": 260.0,
                "tide_level": 1.9,
                "infra_state": "S2",
                "compare_baseline": "S1",
                "engine_mode": "lsg_hybrid",
                "culvert_alpha": 0.06,
                "downstream_rain_4zones_json": _json.dumps([220.0, 250.0, 310.0, 260.0]),
            },
        )
        assert r_pi_30m.status_code == 200 and r_pi_30m.json()["nested_30m_available"] is False
        r_geo_bar = client.get("/api/export/scenario.geojson", params=common_qs)
        assert r_geo_bar.status_code == 200 and r_geo_bar.json().get("type") == "FeatureCollection"
        r_bad_json = client.get(
            "/api/point-inspect",
            params={"lat": 12.990, "lon": 109.210, "custom_barriers_json": "{bad"},
        )
        assert r_bad_json.status_code == 422, f"Expected 422, got {r_bad_json.status_code}: {r_bad_json.text}"
        print(f"16b. Cross-Endpoint Parity & HTTP 422 Guard OK (cs_max_dH={r_cs_bar.json()['max_delta_h_m']:.3f}m, pi_dH={pi_bar['delta_h_m']:.3f}m)")

        # 17. GET /api/paper2/predictability
        r_p2_pred = client.get("/api/paper2/predictability")
        assert r_p2_pred.status_code == 200, r_p2_pred.text
        p2_pred = r_p2_pred.json()
        assert len(p2_pred.get("regimes", [])) == 3
        assert "s3_nwp_latency" in p2_pred
        print("17. Paper 2 Predictability Endpoint OK (3 regimes)")

        # 18. POST /api/paper2/forecast-envelope
        r_env = client.post(
            "/api/paper2/forecast-envelope",
            json={
                "sbh_release_m3s": 1800.0,
                "sh_release_m3s": 725.6,
                "sbh_inflow_m3s": 2100.0,
                "sh_inflow_m3s": 850.0,
                "inflow_trend_m3s_per_h": 150.0,
                "rainfall_24h": 160.0,
                "downstream_rain_4zones_mm": [110.0, 140.0, 220.0, 130.0],
                "tide_level": 1.45,
                "infra_state": "S2",
                "compare_baseline": "S2",
                "culvert_alpha": 0.06,
                "retrofit_design_id": "D08_L1med_L2_1500",
                "scada_lag_h": 0,
            },
        )
        assert r_env.status_code == 200, r_env.text
        env_res = r_env.json()
        assert len(env_res.get("horizons", [])) == 5
        expected_q096 = round(0.96 * (1800.0 + 725.6), 2)
        assert abs(env_res["short_lead_096_q_m3s"] - expected_q096) < 0.01
        h0 = env_res["horizons"][0]
        assert h0["lead_h"] == 1
        assert h0["hold_q_m3s"] == h0["trend_q_m3s"] == h0["balance_q_m3s"] == env_res["short_lead_096_q_m3s"]
        balance = env_res["balance_24h_prediction"]
        assert balance["active_retrofit_design"] == "D08_L1med_L2_1500"
        assert balance["seg_alphas_applied"] == [0.08393, 0.1637, 0.10786, 0.06718]
        assert balance["rail_alpha_applied"] == 0.07515 and balance["ql1a_alpha_applied"] == 0.0725
        assert balance["compare_baseline"] == "S2"
        assert env_res["horizons"][-1]["balance_area_km2"] == balance["inundated_area_km2"]
        assert "Cận trên" not in env_res["methodology_note_vi"]
        # Verify recession trajectory (inflow < release -> Balance < Hold at +24 h)
        r_env_rec = client.post(
            "/api/paper2/forecast-envelope",
            json={
                "sbh_release_m3s": 1800.0,
                "sh_release_m3s": 725.6,
                "sbh_inflow_m3s": 600.0,
                "sh_inflow_m3s": 200.0,
                "inflow_trend_m3s_per_h": -150.0,
                "rainfall_24h": 100.0,
                "tide_level": 1.45,
                "infra_state": "S2",
                "culvert_alpha": 0.06,
                "scada_lag_h": 0,
            },
        )
        assert r_env_rec.status_code == 200, r_env_rec.text
        rec_res = r_env_rec.json()
        assert rec_res["horizons"][-1]["balance_q_m3s"] < rec_res["horizons"][-1]["hold_q_m3s"]
        assert "Cận trên" not in rec_res["methodology_note_vi"]
        print(f"18. Paper 2 Forecast Envelope OK (5 horizons, +1h exact q096={env_res['short_lead_096_q_m3s']}, recession_24h={rec_res['horizons'][-1]['balance_q_m3s']})")

        # 19. LSG-v3 4-domain outputs, Monitoring Stations, SCADA QC, VPMC router & XLSX report
        assert "southern_west_strip_p95_delta_H_m" in pp4
        assert "d8_connected_p95_delta_H_m" in pp4
        assert "hoa_thinh_commune_p95_delta_H_m" in pp4
        assert pp4["lsg_version"] == "lsg_v3_c4_300m_12h"
        assert bsum.get("coarse_grid_m") == 300.0

        r_mon = client.get("/api/monitoring/stations?hours=72")
        assert r_mon.status_code == 200
        mon = r_mon.json()
        assert len(mon["reservoirs"]) == 2
        assert len(mon["river_gauges"]) == 2
        assert len(mon["rain_subzones"]) == 8

        # SCADA QC spike detection
        ops_db.record_scada_snapshot({
            "available": True,
            "sbh": {"reservoir_id": "27", "reservoir_name": "Sông Ba Hạ", "obs_datetime_iso": "2026-12-25T08:00:00+07:00", "htl_m": 104.0, "qve_m3s": 200.0, "sum_qx_m3s": 180.0},
            "song_hinh": {"reservoir_id": "71", "reservoir_name": "Sông Hinh", "obs_datetime_iso": "2026-12-25T08:00:00+07:00", "htl_m": 208.0, "qve_m3s": 50.0, "sum_qx_m3s": 20.0},
        })
        ops_db.record_scada_snapshot({
            "available": True,
            "sbh": {"reservoir_id": "27", "reservoir_name": "Sông Ba Hạ", "obs_datetime_iso": "2026-12-25T09:00:00+07:00", "htl_m": 92.0, "qve_m3s": 210.0, "sum_qx_m3s": 190.0},
            "song_hinh": None,
        })
        hist_sbh = ops_db.list_scada_history(hours=336, reservoir_id="27")
        spike_rows = [r for r in hist_sbh if r["obs_datetime_iso"].startswith("2026-12-25T09:00")]
        assert spike_rows and spike_rows[0]["qc_flag"] == "SUSPECT_SPIKE"

        # VPMC 4-reach routing (>=3 OK rows spanning >=2h) and fallback (<3 rows)
        fb = vpmc_router.route_live_scada_vpmc([], {"total_release_m3s": 1000.0})
        assert fb["routing_method"] == "fallback_096_factor" and fb["routed_confluence_m3s"] == 960.0
        vpmc_hist = [
            {"reservoir_id": "27", "obs_datetime_iso": "2026-12-25T06:00:00+07:00", "sum_qx_m3s": 1000.0, "qc_flag": "OK"},
            {"reservoir_id": "27", "obs_datetime_iso": "2026-12-25T07:00:00+07:00", "sum_qx_m3s": 2000.0, "qc_flag": "OK"},
            {"reservoir_id": "27", "obs_datetime_iso": "2026-12-25T08:00:00+07:00", "sum_qx_m3s": 4000.0, "qc_flag": "OK"},
            {"reservoir_id": "71", "obs_datetime_iso": "2026-12-25T06:00:00+07:00", "sum_qx_m3s": 300.0, "qxt_m3s": 200.0, "qxm_m3s": 100.0, "qc_flag": "OK"},
            {"reservoir_id": "71", "obs_datetime_iso": "2026-12-25T08:00:00+07:00", "sum_qx_m3s": 800.0, "qxt_m3s": 600.0, "qxm_m3s": 200.0, "qc_flag": "OK"},
        ]
        vr = vpmc_router.route_live_scada_vpmc(vpmc_hist, {"total_release_m3s": 4800.0, "latest_obs_time": "2026-12-25T08:00:00+07:00"})
        assert vr["routing_method"] == "vpmc_4reach" and 0.0 < vr["routed_confluence_m3s"] < 4800.0

        # XLSX export verification
        import io, zipfile
        r_xlsx = client.get("/api/export/report.xlsx?discharge_rate=5000&rainfall_24h=150&tide_level=1.5&engine_mode=fast_lgbm")
        assert r_xlsx.status_code == 200
        assert r_xlsx.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        with zipfile.ZipFile(io.BytesIO(r_xlsx.content)) as zf:
            names = set(zf.namelist())
            for i in range(1, 5):
                assert f"xl/worksheets/sheet{i}.xml" in names
        print(f"19. LSG-v3 4-domain, Monitoring, QC Spike, VPMC ({vr['routed_confluence_m3s']} m3/s), XLSX OK")

        # 20. Permanent water vs flooded land separation & dry/low-flow checks
        r_pw_tile = client.get("/static/tiles/permanent_water_30m.png")
        assert r_pw_tile.status_code == 200 and len(r_pw_tile.content) > 500
        pw_meta = client.get("/api/metadata").json().get("permanent_water_meta")
        assert pw_meta is not None and pw_meta["inland_water_km2"] > 20.0

        r_dry_fast = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 0.0, "rainfall_24h": 0.0, "tide_level": 1.0, "infra_state": "S2", "compare_baseline": "S1", "engine_mode": "fast_lgbm"},
        )
        assert r_dry_fast.status_code == 200 and r_dry_fast.json()["inundated_area_km2"] == 0.0

        r_low_fast = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 290.0, "rainfall_24h": 0.0, "tide_level": 1.4, "infra_state": "S2", "compare_baseline": "S1", "engine_mode": "fast_lgbm"},
        )
        assert r_low_fast.status_code == 200 and r_low_fast.json()["inundated_area_km2"] < 2.5

        r_dry_lsg = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 0.0, "rainfall_24h": 0.0, "tide_level": 1.4, "infra_state": "S2", "compare_baseline": "S1", "engine_mode": "lsg_hybrid"},
        )
        assert r_dry_lsg.status_code == 200 and r_dry_lsg.json()["inundated_area_km2"] < 5.0

        assert pf["inundated_area_km2"] <= pf["gross_active_floodplain_wet_km2"]
        assert pf["permanent_water_inland_km2"] > 20.0
        assert pf["riverbed_sandbar_wet_km2"] > 0.0
        assert len(pf["area_accounting_note_vi"]) > 20

        r_riv = client.get("/api/point-inspect?lat=13.06411&lon=109.29753&discharge_rate=290&rainfall_24h=0&tide_level=1.4")
        assert r_riv.status_code == 200
        riv = r_riv.json()
        assert riv["surface_type"] == "PERMANENT_WATER" and riv["risk_tier"] == "PERMANENT_WATER"

        r_oc = client.get("/api/point-inspect?lat=13.050&lon=109.380&discharge_rate=290&rainfall_24h=0&tide_level=1.4")
        assert r_oc.status_code == 200
        oc = r_oc.json()
        assert oc["surface_type"] == "OCEAN_ESTUARY" and oc["risk_tier"] == "PERMANENT_WATER"
        print(
            f"20. Water-vs-Flood separation OK: dry_fast=0.0, low_fast={r_low_fast.json()['inundated_area_km2']}, "
            f"dry_lsg={r_dry_lsg.json()['inundated_area_km2']}, Q16100 net={pf['inundated_area_km2']}/{pf['gross_active_floodplain_wet_km2']} km2"
        )

        # 21. Paper 2 calibrated channel, layered defenses and portfolio economics
        assert h["c4_available"] is True
        response = client.get("/api/paper2/defense-portfolios")
        assert response.status_code == 200
        defense = response.json()
        assert defense["available"] is True and len(defense["portfolios"]) == 12
        assert defense["knee_point"]["design_id"] == "D08_L1med_L2_1500"
        designs = {row["design_id"]: row for row in defense["portfolios"]}
        assert designs["D06_L1_med"]["CAPEX_MUSD_central"] == 2.0
        candidates = defense["channel_calibration"]["candidates"]
        rmse = {name: row["channel_box_wc80"]["variants"]["original"]["delta_error_rmse_m"]
                for name, row in candidates.items()}
        assert rmse["C4_d35_n025"] < rmse["C0_uncal"]

        def predict_defense(**controls):
            response = client.post("/api/predict-flood", json={
                "discharge_rate": 18133.43, "infra_state": "S2", "compare_baseline": "S2", **controls,
            })
            assert response.status_code == 200, response.text
            return response.json()

        fast = predict_defense(channel_profile="c4_d35_n025", engine_mode="fast_lgbm")
        assert fast["inference_time_ms"] < max_fast_ms and fast["channel_profile_used"] == "c4_d35_n025"
        assert fast["lsg_version"] == "fast_lgbm_12h_c4"
        hybrid = predict_defense(channel_profile="c4_d35_n025", engine_mode="lsg_hybrid")
        assert hybrid["lsg_version"] == "lsg_v3_c4_300m_12h"
        assert hybrid["backwater_delta_H_max_m"] == 0.0
        d08 = predict_defense(retrofit_design_id="D08_L1med_L2_1500")
        assert d08["l1_tier_applied"] == "L1_med" and d08["effective_peak_discharge_m3s"] < 18133.43
        assert d08["rail_alpha_applied"] > 0.06 and d08["ql1a_alpha_applied"] > 0.06
        assert d08["operational_envelope_ok"] is True and d08["channel_profile_used"] == "c4_d35_n025"
        for controls in ({"retrofit_design_id": "D07_L1_high"}, {"l1_tier": "L1_high", "channel_profile": "c4_d35_n025"}):
            high = predict_defense(**controls)
            assert high["operational_envelope_ok"] is False and high["operational_envelope_warning_vi"]
        assert predict_defense(retrofit_design_id="D10_L1med_L2_3029_L3_4km")["l3_floodway_applied"] is True
        for controls in ({"channel_profile": "c4_d35_n025"}, {"retrofit_design_id": "D08_L1med_L2_1500"}):
            point = client.get("/api/point-inspect", params={
                "lat": 13.0004, "lon": 109.2938, "discharge_rate": 18133.43, **controls,
            })
            assert point.status_code == 200 and point.json()["nested_30m_available"] is False

        # 22. Infrastructure audit regressions (C1–C7)
        # C1 & C7: drawdown metrics & 4-segment CT.01 mean alpha
        assert d08["delta_H_p05_m"] < -0.05 and d08["inundated_area_delta_km2"] < 0.0
        assert d08["effective_culvert_alpha"] > 0.06 and len(d08["seg_alphas_applied"] or []) == 4
        ql_wide = predict_defense(ql1a_alpha=0.20, engine_mode="lsg_hybrid")
        assert ql_wide["east_delta_H_p05_m"] < -0.01

        # C2: custom barrier impact must be isolated from S1-vs-S0 background difference
        barrier_payload = {
            "discharge_rate": 2525.6,
            "rainfall_24h": 180.0,
            "tide_level": 1.45,
            "infra_state": "S1",
            "engine_mode": "lsg_hybrid",
            "custom_barriers": [
                {
                    "name": "Test Isolation Tay Hoa",
                    "lat_start": 12.982,
                    "lon_start": 109.185,
                    "lat_end": 12.995,
                    "lon_end": 109.255,
                    "crest_rise_m": 2.5,
                    "culvert_alpha": 0.05,
                }
            ],
        }
        b_s1s1 = client.post("/api/predict-flood", json={**barrier_payload, "compare_baseline": "S1"}).json()
        b_s1s0 = client.post("/api/predict-flood", json={**barrier_payload, "compare_baseline": "S0"}).json()
        assert abs(b_s1s1["custom_barrier_summary"]["affected_area_km2"] - b_s1s0["custom_barrier_summary"]["affected_area_km2"]) < 0.05

        # C3: L3 floodway diagnostics populated
        l3_res = predict_defense(l3_floodway=True, engine_mode="lsg_hybrid")
        assert l3_res["l3_total_faces"] is not None and l3_res["l3_total_faces"] > 0
        assert l3_res["l3_overtopped_faces"] is not None and l3_res["l3_max_head_m"] is not None
        assert bool(l3_res["l3_status_note_vi"])

        # C4: alert level evaluated on L1-shaved effective peak discharge
        r_l1_alert = client.post(
            "/api/predict-flood",
            json={
                "discharge_rate": 12000.0,
                "rainfall_24h": 0.0,
                "tide_level": 1.4,
                "infra_state": "S2",
                "compare_baseline": "S1",
                "engine_mode": "lsg_hybrid",
                "l1_tier": "L1_med",
            },
        )
        assert r_l1_alert.status_code == 200, r_l1_alert.text
        l1_alert = r_l1_alert.json()
        assert l1_alert["effective_peak_discharge_m3s"] < 11000.0
        assert l1_alert["alert_level"] != "LEVEL_4_EMERGENCY"

        # C5: S1 and S0 road cutoff segments exclude CT.01
        r_s0_seg = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 16100.0, "rainfall_24h": 260.0, "tide_level": 1.9, "infra_state": "S0", "compare_baseline": "S0", "engine_mode": "fast_lgbm"},
        ).json()
        r_s1_seg = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 16100.0, "rainfall_24h": 260.0, "tide_level": 1.9, "infra_state": "S1", "compare_baseline": "S0", "engine_mode": "fast_lgbm"},
        ).json()
        assert all("Cao tốc CT.01" not in seg["segment_name"] for seg in r_s0_seg["cut_off_segments"])
        assert all("Cao tốc CT.01" not in seg["segment_name"] for seg in r_s1_seg["cut_off_segments"])

        # C6: on S1, CT.01 culvert_alpha is ignored while QL.1A alpha applies
        r_s1_ct_ign = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 18133.43, "rainfall_24h": 260.0, "tide_level": 1.9, "infra_state": "S1", "compare_baseline": "S1", "engine_mode": "lsg_hybrid", "culvert_alpha": 0.20},
        ).json()
        assert r_s1_ct_ign["backwater_delta_H_max_m"] == 0.0 and r_s1_ct_ign["east_delta_H_p05_m"] == 0.0
        r_s1_ql = client.post(
            "/api/predict-flood",
            json={"discharge_rate": 18133.43, "rainfall_24h": 260.0, "tide_level": 1.9, "infra_state": "S1", "compare_baseline": "S1", "engine_mode": "lsg_hybrid", "ql1a_alpha": 0.20},
        ).json()
        assert r_s1_ql["east_delta_H_p05_m"] < -0.005 or r_s1_ql["delta_H_p05_m"] < -0.005
        print("22. Infrastructure audit regressions (C1–C7) OK")

        # 10. Unified Production SPA Serving (when dist is built)
        if (FRONTEND_DIST_DIR / "index.html").exists():
            r_spa = client.get("/")
            assert r_spa.status_code == 200 and "BaHa-FloodGuard" in r_spa.text
            r_dss = client.get("/dss")
            assert r_dss.status_code == 200 and "BaHa-FloodGuard" in r_dss.text
            r_man = client.get("/manifest.webmanifest")
            assert r_man.status_code == 200 and "BaHa-FloodGuard" in r_man.text
            r_sw = client.get("/sw.js")
            assert r_sw.status_code == 200 and "CACHE_NAME" in r_sw.text
            r_ico = client.get("/icon.svg")
            assert r_ico.status_code == 200 and "<svg" in r_ico.text
            print("12. Unified Production SPA Roots (/, /dss, PWA assets) OK")


def test_physics_2d_solver_unit():
    import numpy as np

    H, W = 12, 16
    dx = 150.0
    x_idx = np.arange(W, dtype=np.float32)[None, :]
    dem = np.broadcast_to(6.0 - 0.35 * x_idx, (H, W)).copy()
    manning = np.full((H, W), 0.045, dtype=np.float32)
    inflow = np.zeros((H, W), dtype=bool)
    inflow[4:8, 0] = True
    ocean = np.zeros((H, W), dtype=bool)
    ocean[:, -1] = True
    bar_x = np.zeros((H, W - 1), dtype=bool)
    bar_x[:, 8] = True
    bar_y = np.zeros((H - 1, W), dtype=bool)
    zc_x = np.maximum(dem[:, :-1], dem[:, 1:]) + np.where(bar_x, 3.5, 0.0)
    zc_y = np.maximum(dem[:-1, :], dem[1:, :])
    mesh = {
        "dx": dx,
        "dem_S0": dem,
        "manning": manning,
        "inflow_mask": inflow,
        "ocean_mask": ocean,
        "is_bar_S1_x": np.zeros_like(bar_x),
        "is_bar_S1_y": bar_y,
        "zc_S1_x": np.maximum(dem[:, :-1], dem[:, 1:]),
        "zc_S1_y": zc_y,
        "is_bar_S2_x": bar_x,
        "is_bar_S2_y": bar_y,
        "zc_S2_x": zc_x,
        "zc_S2_y": zc_y,
        "is_exp_face_x": bar_x,
        "is_exp_face_y": bar_y,
    }
    h_s0, dur_s0, haz_s0 = run_2d_inertial_solver(mesh, 4000.0, 120.0, 1.0, infra_state="S0", sim_hours=2.0)
    h_s2_tight, _, _ = run_2d_inertial_solver(mesh, 4000.0, 120.0, 1.0, infra_state="S2", sim_hours=2.0, culvert_alpha=0.04)
    h_s2_wide, _, _ = run_2d_inertial_solver(mesh, 4000.0, 120.0, 1.0, infra_state="S2", sim_hours=2.0, culvert_alpha=0.25)
    assert np.isfinite(h_s0).all() and (h_s0 >= 0.0).all()
    assert np.isfinite(dur_s0).all() and np.isfinite(haz_s0).all()
    # Tighter barrier aperture must produce higher upstream (west of col 8) water depth than wider aperture and S0
    assert float(h_s2_tight[:, :8].mean()) > float(h_s2_wide[:, :8].mean()) > float(h_s0[:, :8].mean())
    from app.models.physics_2d import build_inflow_hydrograph_frac

    t_base, base = build_inflow_hydrograph_frac(12 * 3600.0)
    t_med, med = build_inflow_hydrograph_frac(12 * 3600.0, "L1_med")
    integrate = np.trapezoid if hasattr(np, "trapezoid") else np.trapz
    volume = integrate(base, t_base)
    assert abs(integrate(med, t_med) - volume) / volume < 1e-4
    assert np.isclose(med.max(), 0.8228)

    # An untagged barrier represents QL.25/29. Only tagged rail or QL.1A faces may open.
    corridor_mesh = dict(mesh, is_exp_face_x=np.zeros_like(bar_x),
                         is_rail_face_x=np.zeros_like(bar_x), is_rail_face_y=bar_y,
                         is_ql1a_face_x=np.zeros_like(bar_x), is_ql1a_face_y=bar_y)
    nominal, _, _ = run_2d_inertial_solver(corridor_mesh, 4000.0, 120.0, 1.0, sim_hours=2.0)
    opened = {"rail_alpha": 0.25, "ql1a_alpha": 0.25}
    locked, _, _ = run_2d_inertial_solver(corridor_mesh, 4000.0, 120.0, 1.0, sim_hours=2.0, **opened)
    np.testing.assert_array_equal(locked, nominal)
    for tag in ("is_rail_face_x", "is_ql1a_face_x"):
        tagged = {**corridor_mesh, tag: bar_x}
        wide, _, _ = run_2d_inertial_solver(tagged, 4000.0, 120.0, 1.0, sim_hours=2.0, **opened)
        assert wide[:, :8].mean() < nominal[:, :8].mean()

    # C6: on S1, culvert_alpha must not leak onto S1 barriers; ql1a_alpha opens only tagged QL.1A faces
    s1_mesh = dict(
        mesh,
        is_bar_S1_x=bar_x,
        is_bar_S1_y=bar_y,
        zc_S1_x=zc_x,
        zc_S1_y=zc_y,
        is_exp_face_x=np.zeros_like(bar_x),
        is_exp_face_y=bar_y,
        is_rail_face_x=np.zeros_like(bar_x),
        is_rail_face_y=bar_y,
        is_ql1a_face_x=np.zeros_like(bar_x),
        is_ql1a_face_y=bar_y,
    )
    s1_nom, _, _ = run_2d_inertial_solver(s1_mesh, 4000.0, 120.0, 1.0, infra_state="S1", sim_hours=2.0)
    s1_ct_ign, _, _ = run_2d_inertial_solver(s1_mesh, 4000.0, 120.0, 1.0, infra_state="S1", sim_hours=2.0, culvert_alpha=0.25)
    np.testing.assert_array_equal(s1_ct_ign, s1_nom)
    s1_ql_mesh = {**s1_mesh, "is_ql1a_face_x": bar_x}
    s1_ql_wide, _, _ = run_2d_inertial_solver(s1_ql_mesh, 4000.0, 120.0, 1.0, infra_state="S1", sim_hours=2.0, ql1a_alpha=0.25)
    assert s1_ql_wide[:, :8].mean() < s1_nom[:, :8].mean()

    print("13. Physics 2D solver direct unit test OK")


def test_warm_start_replay_and_resets(tmp_path=None):
    import numpy as np
    from app.services import warm_start

    if tmp_path is None:
        with tempfile.TemporaryDirectory() as d:
            return test_warm_start_replay_and_resets(Path(d))

    # Small synthetic floodplain, with its outlet at the opposite end.
    z = np.tile(np.linspace(3, 0, 8, dtype="f4"), (4, 1))
    west = np.zeros(z.shape, dtype=bool)
    west[:, 0] = True
    mesh = dict(dem_S0=z, dx=300., manning=np.full_like(z, .04),
                inflow_mask=west, ocean_mask=np.fliplr(west))
    for state in ("S1", "S2"):
        for face, crest in (("x", np.maximum(z[:, 1:], z[:, :-1])),
                            ("y", np.maximum(z[1:], z[:-1]))):
            mesh[f"is_bar_{state}_{face}"] = np.zeros_like(crest, dtype=bool)
            mesh[f"zc_{state}_{face}"] = crest
    start = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) - timedelta(hours=48)
    rows = []
    hours = []
    for i in range(49):
        stamp = start + timedelta(hours=i)
        hours.append(int(stamp.timestamp()))
        for rid, flow in (("27", 3200.), ("71", 600.)):
            rows.append(dict(reservoir_id=rid, obs_datetime_iso=stamp.isoformat(),
                             sum_qx_m3s=flow, qxm_m3s=0., qc_flag="OK"))
    path = tmp_path / "state.npz"
    mgr = warm_start.WarmStartManager(path)
    now = start + timedelta(hours=48)
    rain = dict(time=hours, precipitation=[1.] * len(hours))
    assert mgr.update(mesh, "c4", [], rain, now).status == "missing_history"
    assert mgr.update(mesh, "c4", rows, {}, now).status == "missing_history"
    with_gap = [r for r in rows if r["reservoir_id"] == "27" or not
                hours[10] < datetime.fromisoformat(r["obs_datetime_iso"]).timestamp() < hours[20]]
    resumed_ts, _ = vpmc_router.route_scada_series_vpmc(with_gap, now)
    assert resumed_ts[0] == hours[20]
    prior = mgr.update(mesh, "c4", rows[:74], rain, now)
    assert prior.summary()["antecedent_hours"] == 36
    assert prior.states["S2"]["dur_h"][1, -2] > 12
    restored = warm_start.WarmStartManager(path)
    np.testing.assert_array_equal(restored.get("c4", now.timestamp()).states["S2"]["h"],
                                  prior.states["S2"]["h"])
    with patch.object(warm_start, "run_2d_inertial_solver", wraps=run_2d_inertial_solver) as solver:
        updated = restored.update(mesh, "c4", rows, rain, now)
        assert len(solver.call_args_list) == 3
        assert all(call.kwargs["sim_hours"] == 12 for call in solver.call_args_list)
        assert restored.update(mesh, "c4", rows, rain, now) is updated
        assert solver.call_count == 3
    assert updated.summary()["antecedent_hours"] == 48
    assert restored.get("c4", now.timestamp() + 25 * 3600).status == "auto_reset_stale"
    assert restored.get("other", now.timestamp()).status == "mesh_changed"
    # Compare a split integration to a full replay with the same boundary series.
    reference = warm_start.WarmStartManager(tmp_path / "reference.npz").update(mesh, "c4", rows, rain, now)
    for field in ("h", "qx", "qy", "dur_h"):
        np.testing.assert_allclose(updated.states["S2"][field], reference.states["S2"][field], atol=.01)

    # Multi-day rolling resume past 72 h (72 h -> 84 h increments by 12 h only)
    start84 = start - timedelta(hours=36)
    rows84 = []
    hours84 = []
    for i in range(85):
        stamp = start84 + timedelta(hours=i)
        hours84.append(int(stamp.timestamp()))
        for rid, flow in (("27", 3200.), ("71", 600.)):
            rows84.append(dict(reservoir_id=rid, obs_datetime_iso=stamp.isoformat(),
                               sum_qx_m3s=flow, qxm_m3s=0., qc_flag="OK"))
    rain84 = dict(time=hours84, precipitation=[1.] * len(hours84))
    now84 = start84 + timedelta(hours=84)
    mgr84 = warm_start.WarmStartManager(tmp_path / "rolling84.npz")
    s72 = mgr84.update(mesh, "c4", rows84[:146], rain84, now84)
    assert s72.summary()["antecedent_hours"] == 72
    with patch.object(warm_start, "run_2d_inertial_solver", wraps=run_2d_inertial_solver) as solver84:
        s84 = mgr84.update(mesh, "c4", rows84, rain84, now84)
        assert len(solver84.call_args_list) == 3
        assert all(call.kwargs["sim_hours"] == 12 for call in solver84.call_args_list)
        assert mgr84.update(mesh, "c4", rows84, rain84, now84) is s84
        assert solver84.call_count == 3
    assert s84.summary()["antecedent_hours"] == 84

    low = [dict(row, sum_qx_m3s=10.) for row in rows]
    dry = restored.update(mesh, "c4", low, dict(time=hours, precipitation=[0.] * len(hours)), now)
    assert dry.status == "auto_reset_dry" and not dry.states
    assert not restored.reset().states
    assert restored.update(mesh, "c4", rows, rain, now).status == "manual_reset"
    print("13b. Warm-start replay, rolling >72h resume & resets OK")


def test_warm_start_api_and_cache(tmp_path=None, monkeypatch=None):
    import numpy as np
    from app.models.surrogate_engine import get_engine
    from app.services import warm_start

    if tmp_path is None:
        with tempfile.TemporaryDirectory() as d:
            return test_warm_start_api_and_cache(Path(d), monkeypatch)

    mgr = warm_start.WarmStartManager(tmp_path / "api.npz")
    mgr_patch = patch.object(warm_start, "manager", mgr) if monkeypatch is None else None
    if monkeypatch is not None:
        monkeypatch.setattr(warm_start, "manager", mgr)
    else:
        mgr_patch.start()
    try:
        with patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB):
            ops_db.init_db()
            client = TestClient(app)
            assert client.get("/api/warm-start/status").json()["status"] == "missing_history"
            assert client.post("/api/warm-start/reset").status_code == 401
            engine = get_engine()
            req = dict(infra_state="S2", compare_baseline="S2", discharge_rate=1000., rainfall_24h=0.,
                       tide_level=1.4, engine_mode="lsg_hybrid")
            url = "/api/predict-flood"
            cold = client.post(url, json=req).json()
            explicit = client.post(url, json=dict(req, init_state_mode="cold")).json()
            assert explicit["depth_overlay_data_url"] == cold["depth_overlay_data_url"]
            assert explicit["warm_start_info"] is None
            warm_req = dict(req, init_state_mode="warm_live", engine_mode="fast_lgbm")
            fallback = client.post(url, json=warm_req).json()
            assert fallback["warm_start_info"]["status"] == "missing_history"
            assert fallback["depth_overlay_data_url"] == cold["depth_overlay_data_url"]
            # Inject a controlled physical restart to check the production C4 path.
            shape = engine.coarse_300m_c4_mesh["dem_S0"].shape
            state = dict(h=np.full(shape, .6, dtype="f4"), dur_h=np.full(shape, 24., dtype="f4"),
                         qx=np.zeros((shape[0], shape[1]-1), dtype="f4"), qy=np.zeros((shape[0]-1, shape[1]), dtype="f4"))
            end = datetime.now(timezone.utc).timestamp()
            mgr._save(warm_start.Snapshot("ready", "observed", end-86400, end, engine.warm_mesh_id,
                                          states={s: state for s in ("S0", "S1", "S2")}))
            result = client.post(url, json=warm_req).json()
            assert result["engine_mode_used"] == "lsg_hybrid" and result["stagnation_p95_hours"] > 12
            assert result["warm_start_info"]["antecedent_hours"] == 24
            pinned = dict(warm_req, warm_start_version="observed")
            geo = client.get("/api/export/scenario.geojson", params=pinned).json()
            assert geo["metadata"]["warm_start_info"] == result["warm_start_info"]
            pt = client.get("/api/point-inspect", params=dict(pinned, lat=12.946, lon=109.205))
            assert pt.status_code == 200
            assert client.get("/api/cross-section", params=pinned).status_code == 200
            from io import BytesIO
            from zipfile import ZipFile
            from unittest.mock import AsyncMock
            with patch("app.services.live_weather.get_live_conditions", AsyncMock(return_value={})):
                exported = client.get("/api/export/report.xlsx", params=pinned)
            assert exported.status_code == 200
            with ZipFile(BytesIO(exported.content)) as book:
                assert b"observed" in book.read("xl/worksheets/sheet1.xml")
            reset = client.post("/api/warm-start/reset", headers={"X-API-Key": OPERATOR_API_KEY})
            assert reset.json()["status"] == "manual_reset"
            assert client.get("/api/export/scenario.geojson", params=pinned).status_code == 409
    finally:
        if mgr_patch is not None:
            mgr_patch.stop()
    print("13c. Warm-start API, cache & export parity OK")


def test_task1_hardening_and_bundle():
    from app.core import config as core_config
    from app.services import paper2_forecast

    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.sar_stac_ingest.SAR_CATALOG_PATH", _TMP_SAR_CAT),
        TestClient(app) as client,
    ):
        # 1. CORS preflight allows DELETE on active telemetry endpoint
        r_cors = client.options(
            "/api/ops/telemetry/active",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "DELETE",
            },
        )
        assert r_cors.status_code == 200, r_cors.text
        allowed = r_cors.headers.get("access-control-allow-methods", "")
        assert "DELETE" in allowed, f"DELETE missing in CORS allow-methods: {allowed}"

        # 2. Zalo webhook returns 503 in production when secret is unconfigured
        with patch.object(core_config, "ENV_MODE", "production"), patch.object(
            core_config, "ZALO_WEBHOOK_SECRET", ""
        ):
            r_zalo = client.post("/api/bot/zalo/webhook", json={"event_name": "user_send_text"})
            assert r_zalo.status_code == 503, r_zalo.text

        # 3. validate_operator_config allows empty EXPERT_ACCESS_PASSWORD, still rejects weak OPERATOR_API_KEY
        with patch.object(core_config, "ENV_MODE", "production"), patch.object(
            core_config, "EXPERT_ACCESS_PASSWORD", ""
        ):
            core_config.validate_operator_config()
            with patch.object(core_config, "OPERATOR_API_KEY", "short"):
                try:
                    core_config.validate_operator_config()
                    raise AssertionError("Expected RuntimeError for weak OPERATOR_API_KEY")
                except RuntimeError:
                    pass

        # 4. Bundled Paper 2 predictability JSON works even when external results dir is missing
        bundle_path = core_config.SPATIAL_DIR / "paper2_predictability_bundle.json"
        assert bundle_path.is_file(), f"Missing bundle: {bundle_path}"
        with patch.object(paper2_forecast, "RESEARCH_RESULTS_DIR", Path("/nonexistent_results_dir_for_docker_test")):
            r_pred = client.get("/api/paper2/predictability")
            assert r_pred.status_code == 200, r_pred.text
            data = r_pred.json()
            assert len(data["regimes"]) == 3
            assert data["s3_nwp_latency"]["w6_cycles"] == 82
            assert data["s3_nwp_latency"]["w7_cycles"] == 26
            assert data["zero_s2_ood_16000"]["lsg_raw_csi_015m"] > 0.2

    print("14. Task 1 hardening & Paper 2 bundle tests OK")


def test_task2_paper2_defense_equity():
    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.sar_stac_ingest.SAR_CATALOG_PATH", _TMP_SAR_CAT),
        TestClient(app) as client,
    ):
        r = client.get("/api/paper2/defense-portfolios")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["available"] is True and len(d["portfolios"]) >= 10
        base = d["baseline_storm_h_damage_musd"]
        assert base["All_BuiltUp"] > 100 and base["Total_Crop"] > 5
        by_id = {p["design_id"]: p for p in d["portfolios"]}
        d01_eq = by_id["D01_P07_single"]["Zone_Equity_Storm_H_MUSD"]
        d10_eq = by_id["D10_L1med_L2_3029_L3_4km"]["Zone_Equity_Storm_H_MUSD"]
        assert d01_eq["Zone_M_BuiltUp"] < 0.0, f"Expected D01 risk transfer in Middle zone: {d01_eq}"
        for k in ("Zone_W_BuiltUp", "Zone_M_BuiltUp", "Zone_E_BuiltUp", "hoa_thinh_total", "crop_total"):
            assert d10_eq[k] > 0.0, f"Expected D10 positive avoided damage for {k}: {d10_eq}"
        rta = d["stage1_ladder"]["risk_transfer_audit"]
        assert rta["P07_single"]["zone_mean_pass"] is False
        assert rta["L1_L2_L3"]["zone_mean_pass"] is True
        l1_leads = d["firo_uncertainty"]["lead_time_summary"]["Storm_H"]["L1_only"]
        for lk in ("lead_0h", "lead_18h", "lead_30h", "lead_42h"):
            assert lk in l1_leads, f"Missing {lk} in FIRO lead_time_summary"
    print("15. Task 2 Paper 2 spatial equity & FIRO lead-time tests OK")


def test_assistant_chat_endpoint():
    from unittest.mock import AsyncMock
    from app.core import config as core_config

    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.sar_stac_ingest.SAR_CATALOG_PATH", _TMP_SAR_CAT),
        TestClient(app) as client,
    ):
        # 1. Fallback response in VI and EN when Gemini key is absent
        with patch.object(core_config, "GEMINI_API_KEY", ""):
            r_vi = client.post(
                "/api/assistant/chat",
                json={
                    "message": "S0 S1 S2 là gì?",
                    "portal": "dss",
                    "lang": "vi",
                    "step_title": "Trạng thái hạ tầng",
                },
            )
            assert r_vi.status_code == 200, r_vi.text
            d_vi = r_vi.json()
            assert d_vi["source"] == "fallback" and "CT.01" in d_vi["reply"]

            r_en = client.post(
                "/api/assistant/chat",
                json={
                    "message": "Why is no flood color shown?",
                    "portal": "citizen",
                    "lang": "en",
                    "live_mode": "BACKGROUND_WATCH",
                },
            )
            assert r_en.status_code == 200, r_en.text
            d_en = r_en.json()
            assert d_en["source"] == "fallback" and "Background Watch" in d_en["reply"]

        # 2. Mocked Gemini response returns source="gemini"
        with patch(
            "app.api.routes.ask_webgis_tutorial_assistant",
            new=AsyncMock(return_value="Đây là câu trả lời thử nghiệm từ Gemini."),
        ):
            r_ai = client.post(
                "/api/assistant/chat",
                json={
                    "message": "Giải thích bước này giúp mình",
                    "portal": "citizen",
                    "lang": "vi",
                    "history": [{"role": "user", "text": "Xin chào"}],
                },
            )
            assert r_ai.status_code == 200, r_ai.text
            d_ai = r_ai.json()
            assert d_ai["source"] == "gemini" and "Gemini" in d_ai["reply"]

        # 3. Empty message rejected with 422
        r_bad = client.post("/api/assistant/chat", json={"message": ""})
        assert r_bad.status_code == 422

    print("16. Assistant chat endpoint tests OK")


def test_task3_dynamic_hazard_and_arrival():
    import numpy as np

    # 1. Direct solver diagnostics contract (keeps 3-tuple return signature)
    H, W = 6, 6
    dem = np.full((H, W), 2.0, dtype=np.float32)
    dem[:, -1] = -1.0
    ocean = np.zeros((H, W), dtype=bool)
    ocean[:, -1] = True
    inflow = np.zeros((H, W), dtype=bool)
    inflow[2, 0] = True
    mesh = {
        "dx": 300.0,
        "dem_S0": dem,
        "manning": np.full((H, W), 0.04, dtype=np.float32),
        "inflow_mask": inflow,
        "ocean_mask": ocean,
    }
    diag = {}
    out = run_2d_inertial_solver(
        mesh, 2500.0, 120.0, 1.0, infra_state="S0", sim_hours=2.0, dt_max=18.0, diagnostics=diag
    )
    assert isinstance(out, tuple) and len(out) == 3
    h_max, dur_h, haz_max = out
    assert "t_arrival_h" in diag and "dh_dt_max_mh" in diag
    assert diag["t_arrival_h"].shape == (H, W) and diag["dh_dt_max_mh"].shape == (H, W)
    assert float(haz_max.max()) > 0.0
    assert float(diag["dh_dt_max_mh"][~ocean].max()) > 0.0
    assert bool((diag["t_arrival_h"][inflow] >= 0.0).all())
    assert h_max.shape == dur_h.shape == haz_max.shape == (H, W)

    # 2. API tests: predict-flood + point-inspect (lsg_hybrid & fast_lgbm)
    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.sar_stac_ingest.SAR_CATALOG_PATH", _TMP_SAR_CAT),
        TestClient(app) as client,
    ):
        r_pred = client.post(
            "/api/predict-flood",
            json={
                "discharge_rate": 16100.0,
                "rainfall_24h": 260.0,
                "tide_level": 1.9,
                "infra_state": "S2",
                "compare_baseline": "S1",
                "engine_mode": "lsg_hybrid",
            },
        )
        assert r_pred.status_code == 200, r_pred.text
        pd = r_pred.json()
        assert pd["max_flow_hazard_index"] > 0.0
        assert pd["high_hazard_area_km2"] >= 0.0
        assert pd["hazard_overlay_data_url"].startswith("data:image/png;base64,")
        assert pd["arrival_overlay_data_url"].startswith("data:image/png;base64,")

        # Flooded Hoa Thinh hotspot (lsg_hybrid)
        r_wet = client.get(
            "/api/point-inspect?lat=13.0004&lon=109.2938&discharge_rate=16100&rainfall_24h=260&tide_level=1.9"
            "&infra_state=S2&compare_baseline=S1&engine_mode=lsg_hybrid"
        )
        assert r_wet.status_code == 200, r_wet.text
        pw = r_wet.json()
        assert pw["flood_depth_m"] >= 0.15
        assert pw["arrival_time_hours"] is not None and 0.0 <= pw["arrival_time_hours"] <= 12.0
        assert pw["rise_rate_m_per_h"] is not None and pw["rise_rate_m_per_h"] >= 0.0
        assert pw["flow_hazard_index"] > 0.0
        assert pw["hazard_tier"] != "SAFE"
        assert pw["hazard_advice_vi"] and pw["hazard_advice_en"]

        # Dry upland high-ground cell (lsg_hybrid)
        r_high = client.get(
            "/api/point-inspect?lat=12.92&lon=109.05&discharge_rate=16100&rainfall_24h=260&tide_level=1.9"
            "&infra_state=S2&compare_baseline=S1&engine_mode=lsg_hybrid"
        )
        assert r_high.status_code == 200, r_high.text
        ph = r_high.json()
        assert ph["in_active_floodplain"] is False
        assert ph["arrival_time_hours"] is None
        assert ph["flow_hazard_index"] == 0.0
        assert ph["hazard_tier"] == "SAFE"

        # Dry floodplain cell (lsg_hybrid)
        r_dry_fp = client.get(
            "/api/point-inspect?lat=12.978&lon=109.245&discharge_rate=16100&rainfall_24h=260&tide_level=1.9"
            "&infra_state=S2&compare_baseline=S1&engine_mode=lsg_hybrid"
        )
        assert r_dry_fp.status_code == 200, r_dry_fp.text
        pfp = r_dry_fp.json()
        assert pfp["flood_depth_m"] < 0.15
        assert pfp["arrival_time_hours"] is None

        # Fast LGBM heuristic disclaimer (mentions LSG 2D)
        r_fast_pt = client.get(
            "/api/point-inspect?lat=13.0004&lon=109.2938&discharge_rate=16100&rainfall_24h=260&tide_level=1.9"
            "&infra_state=S2&compare_baseline=S1&engine_mode=fast_lgbm"
        )
        assert r_fast_pt.status_code == 200, r_fast_pt.text
        pfast = r_fast_pt.json()
        assert pfast["flow_hazard_index"] > 0.0
        assert "LSG 2D" in pfast["hazard_advice_vi"]
        assert "LSG 2D" in pfast["hazard_advice_en"]

    print("17. Task 3 dynamic hazard (h*v), t_arrival & dh/dt tests OK")


def test_holdout_2026_validation_endpoint():
    with (
        patch("app.services.ops_db.OPS_DB_PATH", _TMP_DB),
        patch("app.services.sar_stac_ingest.SAR_CATALOG_PATH", _TMP_SAR_CAT),
        TestClient(app) as client,
    ):
        r = client.get("/api/validation/holdout-2026")
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["schema"] == "baha.holdout_2026_validation.v1"
        prov = data["provenance"]
        assert prov["training_cutoff_year"] == 2025
        assert prov["w7_2026_used_to_fit"] is False
        assert prov["model_modified"] is False
        assert len(prov["frozen_artifacts"]) >= 8
        for key in (
            "pillar_a_sar_12h_comparison",
            "pillar_b_warmstart_multiday_2026",
            "pillar_c_physics_150m_fidelity_2026",
            "pillar_d_inflow_and_gauge_2026",
            "web_highlights",
        ):
            assert key in data, f"Missing section: {key}"
        c4_fast = data["pillar_a_sar_12h_comparison"]["profiles"]["c4_d35_n025"]["modes"]["fast_lgbm"]
        assert len(c4_fast["events_le2025"]) == 9
        assert len(c4_fast["events_2026_rtc_v1"]) == 2
        assert len(c4_fast["events_2026_dry2026_core"]) == 2
    print("18. Holdout 2026 validation endpoint OK")


if __name__ == "__main__":
    try:
        test_production_suite()
        test_physics_2d_solver_unit()
        test_warm_start_replay_and_resets()
        test_warm_start_api_and_cache()
        test_task1_hardening_and_bundle()
        test_task2_paper2_defense_equity()
        test_assistant_chat_endpoint()
        test_task3_dynamic_hazard_and_arrival()
        test_holdout_2026_validation_endpoint()
        print("ALL_PRODUCTION_TESTS_PASSED")
    finally:
        gc.collect()
        for suf in ("", "-wal", "-shm"):
            p = Path(str(_TMP_DB) + suf)
            if p.exists():
                try:
                    p.unlink()
                except PermissionError:
                    pass
        if _TMP_SAR_CAT.exists():
            try:
                _TMP_SAR_CAT.unlink()
            except PermissionError:
                pass
