"""Security/data-integrity regressions with temporary SQLite and synthetic grids only."""

import asyncio
from datetime import datetime, timezone
import gc
import os
from pathlib import Path
import secrets
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

os.environ["BAHA_OPERATOR_API_KEY"] = secrets.token_urlsafe(32)
os.environ["BAHA_ENV"] = "production"
os.environ["BAHA_ENABLE_AUTO_SYNC"] = "false"
# Never let a developer .env connect these isolated tests to a real database.
os.environ["BAHA_DATABASE_URL"] = ""
os.environ["DATABASE_URL"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from app.api import routes
from app.core import config
from app.core.request_limits import RequestLimits
from app.models.surrogate_engine import SurrogateEngine
from app.services import evn_scada, live_weather, ops_db, sar_stac_ingest


class SecurityRegressions(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="baha-security-")
        self.db_patch = patch.object(ops_db, "OPS_DB_PATH", Path(self.temp.name) / "ops.db")
        self.db_patch.start()
        with patch.object(ops_db, "_seed_field_surveys_if_empty"):
            ops_db.init_db()
        with ops_db._get_conn() as conn:
            conn.execute("INSERT INTO field_surveys (checkpoint_id,corridor_zone,latitude_deg,longitude_deg,dem_elev_m,modeled_delta_h_m,modeled_extra_duration_h,updated_at) VALUES ('TEST','audit',13,109,1,0,0,'test')")
        self.limits_patch = patch.object(routes, "limits", RequestLimits())
        self.limits_patch.start()
        self.app = FastAPI()
        self.app.include_router(routes.router)
        self.client = TestClient(self.app)
        self.headers = {"X-API-Key": config.OPERATOR_API_KEY}

    def tearDown(self):
        self.client.close()
        self.limits_patch.stop()
        self.db_patch.stop()
        gc.collect()
        self.temp.cleanup()

    def test_operator_actions_reject_missing_and_wrong_keys(self):
        for headers in ({}, {"X-API-Key": "wrong"}):
            for path in ("/ops/field-surveys", "/ops/field-surveys/export.csv", "/ops/incidents", "/ops/incidents/photos/" + "a" * 24 + ".jpg"):
                denied = self.client.get("/api" + path, headers=headers)
                self.assertEqual(denied.status_code, 401, path)
                self.assertEqual(denied.headers["Cache-Control"], "no-store")
            self.assertEqual(self.client.put("/api/ops/field-surveys/TEST", json={"structure_type": "box"}, headers=headers).status_code, 401)
            self.assertEqual(self.client.post("/api/ops/field-surveys/TEST/verify", json={"reviewer_name": "Reviewer"}, headers=headers).status_code, 401)
            self.assertEqual(self.client.get("/api/ops/field-surveys/TEST/history", headers=headers).status_code, 401)
            for suffix in ("", "?force_full=true"):
                self.assertEqual(self.client.post("/api/reload-research-data" + suffix, headers=headers).status_code, 401)
            self.assertEqual(self.client.post("/api/ops/telemetry", json={"discharge_rate": 5000, "source_ref": "test"}, headers=headers).status_code, 401)
            self.assertEqual(self.client.delete("/api/ops/telemetry/active", headers=headers).status_code, 401)
            self.assertEqual(self.client.get("/api/ops/telemetry/draft-feed", headers=headers).status_code, 401)
            self.assertEqual(self.client.get("/api/ops/sar/stac-search", headers=headers).status_code, 401)
            self.assertEqual(self.client.post("/api/ops/sar/stac-ingest", json={"item_id": "S1A_TEST_SCENE_01"}, headers=headers).status_code, 401)
        self.assertEqual(ops_db.list_survey_history("TEST"), [])

    def test_measurements_require_explicit_review_and_edits_invalidate_it(self):
        url = "/api/ops/field-surveys/TEST"
        r = self.client.put(url, json={"structure_type": "box"}, headers=self.headers)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["survey_status"], "PENDING")
        self.assertEqual(self.client.put(url, json={"survey_status": "VERIFIED"}, headers=self.headers).status_code, 422)
        self.assertEqual(self.client.post(url + "/verify", json={"reviewer_name": "Reviewer"}, headers=self.headers).status_code, 422)
        self.client.put(url, json={"west_hwm_m": 1.2, "east_hwm_m": 0.8, "surveyor_name": "Surveyor"}, headers=self.headers)
        r = self.client.post(url + "/verify", json={"reviewer_name": "Reviewer"}, headers=self.headers)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["survey_status"], "VERIFIED")
        r = self.client.put(url, json={"west_hwm_m": 1.4}, headers=self.headers)
        self.assertEqual(r.json()["survey_status"], "PENDING")
        history = self.client.get(url + "/history", headers=self.headers).json()["items"]
        self.assertEqual([x["action"] for x in history], ["UPDATE", "VERIFY", "UPDATE", "UPDATE"])
        self.assertEqual(history[1]["reviewer_name"], "Reviewer")
        self.assertNotIn(config.OPERATOR_API_KEY, str(history))

    def test_csv_neutralizes_formulas_but_preserves_numeric_values(self):
        self.client.put("/api/ops/field-surveys/TEST", json={"notes": "\t=1+1", "structure_type": "+1+1", "invert_elev_m": -2.5}, headers=self.headers)
        import csv, io
        row = next(csv.DictReader(io.StringIO(self.client.get("/api/ops/field-surveys/export.csv", headers=self.headers).text)))
        self.assertEqual(row["notes_and_photo_id"], "'\t=1+1")
        self.assertEqual(row["structure_type_box_pipe_bridge"], "'+1+1")
        self.assertEqual(row["invert_elev_m_MSL"], "-2.5")

    def test_public_incidents_only_publish_verified_redacted_locations(self):
        for status in ("OPEN", "VERIFIED", "RESOLVED"):
            item = ops_db.create_incident(dict(
                location_name="PRIVATE_HOME", latitude_deg=13.123456, longitude_deg=109.123456,
                category="FLOOD_DEPTH", severity="CRITICAL", measured_depth_m=1,
                reporter_name="PRIVATE_NAME", description="PRIVATE_PHONE", photo_url="PRIVATE_PHOTO",
            ))
            ops_db.update_incident_status(item["id"], status)
        response = self.client.get("/api/public/incidents?status=OPEN")
        items = response.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["status"], "VERIFIED")
        self.assertEqual(items[0]["latitude_deg"], 13.123)
        self.assertEqual(items[0]["longitude_deg"], 109.123)
        self.assertEqual(set(items[0]), {"id", "created_at", "latitude_deg", "longitude_deg", "category", "severity", "measured_depth_m", "status", "location_name", "reporter_name", "description"})
        self.assertNotIn("PRIVATE_", response.text)
        private = self.client.get("/api/ops/incidents", headers=self.headers)
        self.assertEqual(len(private.json()["items"]), 3)
        self.assertIn("PRIVATE_NAME", private.text)
        self.assertIn("no-store", private.headers["Cache-Control"])
        surveys = self.client.get("/api/ops/field-surveys", headers=self.headers)
        self.assertEqual(surveys.status_code, 200)
        self.assertIn("no-store", surveys.headers["Cache-Control"])

    def test_photo_auth_covers_local_cache_and_remote_storage(self):
        filename = "a" * 24 + ".jpg"
        url = "/api/ops/incidents/photos/" + filename
        photo_path = Path(self.temp.name) / filename
        with patch.object(config, "INCIDENT_PHOTOS_DIR", Path(self.temp.name)), patch.object(routes.photo_storage, "read_incident_photo", new_callable=AsyncMock) as read:
            read.return_value = (b"remote-photo", "image/jpeg")
            self.assertEqual(self.client.get(url).status_code, 401)
            read.assert_not_called()
            remote = self.client.get(url, headers=self.headers)
            self.assertEqual(remote.content, b"remote-photo")
            self.assertIn("no-store", remote.headers["Cache-Control"])
            photo_path.write_bytes(b"cached-photo")
            read.reset_mock()
            self.assertEqual(self.client.get(url, headers={"X-API-Key": "wrong"}).status_code, 401)
            cached = self.client.get(url, headers=self.headers)
            self.assertEqual(cached.content, b"cached-photo")
            self.assertIn("no-store", cached.headers["Cache-Control"])
            read.assert_not_called()

    def test_xlsx_has_no_survey_data_without_operator_auth(self):
        private_rows = [{"notes": "PRIVATE_SURVEY"}]
        engine = SimpleNamespace(predict_scenario=lambda req: SimpleNamespace(data_version=1))
        with patch.object(routes, "get_engine", return_value=engine), patch.object(routes.live_weather, "get_live_conditions", new_callable=AsyncMock, return_value={}), patch.object(ops_db, "list_field_surveys", return_value=private_rows) as surveys, patch.object(ops_db, "list_scada_history", return_value=[]), patch.object(routes.excel_export, "build_operational_report_xlsx", return_value=b"xlsx") as build:
            public = self.client.get("/api/export/report.xlsx")
            self.assertEqual(public.status_code, 200)
            self.assertEqual(build.call_args.args[3], [])
            surveys.assert_not_called()
            private = self.client.get("/api/export/report.xlsx", headers=self.headers)
            self.assertEqual(private.status_code, 200)
            self.assertEqual(build.call_args.args[3], private_rows)
            self.assertIn("no-store", private.headers["Cache-Control"])
            build.reset_mock()
            self.assertEqual(self.client.get("/api/export/report.xlsx", headers={"X-API-Key": "wrong"}).status_code, 401)
            build.assert_not_called()

    def test_reload_is_authenticated_and_throttled_without_rebuilding(self):
        with patch.object(routes.sync_manager, "check_and_sync", return_value={"updated": True}) as reload_mock:
            self.assertEqual(self.client.post("/api/reload-research-data", headers=self.headers).status_code, 200)
            r = self.client.post("/api/reload-research-data", headers=self.headers)
            self.assertEqual(r.status_code, 429)
            self.assertIn("Retry-After", r.headers)
            reload_mock.assert_called_once_with(force_sync=True, force_full=False)

    def test_public_incidents_are_rate_limited(self):
        payload = dict(location_name="Audit", latitude_deg=13, longitude_deg=109, category="FLOOD_DEPTH", severity="INFO", reporter_name="Audit", description="<b>inert text</b>")
        for _ in range(10):
            self.assertEqual(self.client.post("/api/ops/incidents", json=payload).status_code, 201)
        self.assertEqual(self.client.post("/api/ops/incidents", json=payload).status_code, 429)
        self.assertEqual(len(ops_db.list_incidents()), 10)

    def test_query_enum_validation_and_export_version_conflict(self):
        with patch.object(routes, "get_engine") as engine:
            for endpoint in ("cross-section", "point-inspect?lat=13&lon=109", "export/scenario.geojson"):
                sep = "&" if "?" in endpoint else "?"
                self.assertEqual(self.client.get("/api/" + endpoint + sep + "infra_state=invalid").status_code, 422)
            with patch.object(routes.sync_manager, "data_version", 2):
                self.assertEqual(self.client.get("/api/export/scenario.geojson?data_version=1").status_code, 409)
            engine.assert_not_called()

    def test_fresh_database_has_no_demo_incident_or_active_bulletin(self):
        self.assertEqual(ops_db.list_incidents(), [])
        self.assertIsNone(ops_db.get_ops_summary()["active_bulletin"])
        with ops_db._get_conn() as conn:
            ops_db._seed_bulletins_if_empty(conn)
        with patch.object(ops_db, "_seed_field_surveys_if_empty"):
            ops_db.init_db()
        self.assertEqual(len(ops_db.list_bulletins()), 1)  # retain historical record
        self.assertIsNone(ops_db.get_ops_summary()["active_bulletin"])

    def test_production_refuses_missing_short_or_example_keys(self):
        for key in ("", "short", "baha-ops-2026", " " * 40):
            with patch.object(config, "OPERATOR_API_KEY", key), self.assertRaises(RuntimeError):
                config.validate_operator_config()
        config.validate_operator_config()
        with patch.object(routes, "OPERATOR_API_KEY", ""):
            self.assertEqual(self.client.put("/api/ops/field-surveys/TEST", json={}, headers={"X-API-Key": ""}).status_code, 401)

    def test_legacy_verification_requires_review_without_losing_measurements(self):
        with ops_db._get_conn() as conn:
            conn.execute("UPDATE field_surveys SET survey_status='VERIFIED', west_hwm_m=1.25 WHERE checkpoint_id='TEST'")
        with patch.object(ops_db, "_seed_field_surveys_if_empty"):
            ops_db.init_db()
            ops_db.init_db()  # migration is idempotent
        row = ops_db.list_field_surveys()[0]
        self.assertEqual(row["survey_status"], "PENDING")
        self.assertEqual(row["west_hwm_m"], 1.25)
        self.assertEqual([r["action"] for r in ops_db.list_survey_history("TEST")], ["REVIEW_REQUIRED"])

    def test_admission_slots_release_after_failure_and_windows_expire(self):
        limiter = RequestLimits()
        with limiter.slot("test"):
            with self.assertRaises(HTTPException):
                with limiter.slot("test"):
                    pass
        with self.assertRaises(ValueError):
            with limiter.slot("test"):
                raise ValueError("synthetic failure")
        with limiter.slot("test"):
            pass
        with patch("app.core.request_limits.time.monotonic", return_value=100):
            limiter.check("test", 1, 60)
            with self.assertRaises(HTTPException):
                limiter.check("test", 1, 60)
        with patch("app.core.request_limits.time.monotonic", return_value=161):
            limiter.check("test", 1, 60)

    def test_slot_wait_queue_and_single_conn_ops_summary(self):
        limiter = RequestLimits()
        entered = threading.Event()
        release = threading.Event()

        def holder():
            with limiter.slot("wait-test", maximum=1):
                entered.set()
                release.wait(timeout=1.0)

        t = threading.Thread(target=holder)
        t.start()
        self.assertTrue(entered.wait(timeout=1.0))
        try:
            with self.assertRaises(HTTPException) as ctx:
                with limiter.slot("wait-test", maximum=1, wait_s=0.05):
                    pass
            self.assertEqual(ctx.exception.status_code, 429)

            releaser = threading.Timer(0.1, release.set)
            releaser.start()
            with limiter.slot("wait-test", maximum=1, wait_s=0.5):
                pass
            releaser.join(timeout=1.0)
        finally:
            release.set()
            t.join(timeout=1.0)

        with patch.object(ops_db, "_get_conn", wraps=ops_db._get_conn) as spy:
            summary = ops_db.get_ops_summary()
            self.assertEqual(spy.call_count, 1)
            self.assertIn("field_calibration", summary)

    def test_inspector_has_no_safe_label_for_missing_model_data(self):
        eng = self._synthetic_engine()
        eng._wgs_to_utm = SimpleNamespace(transform=lambda lon, lat: (99, 99))
        with patch.object(routes, "get_engine", return_value=eng):
            point = self.client.get("/api/point-inspect?lat=13&lon=109").json()
        self.assertEqual(point["risk_tier"], "OUT_OF_DOMAIN")
        eng._wgs_to_utm = SimpleNamespace(transform=lambda lon, lat: (0.5, 1.5))
        eng.active_fp[:] = False
        point = eng.inspect_point(13, 109, 16100, 260, 1.9, "S2", "S1")
        self.assertEqual(point.risk_tier, "NO_DATA")
        self.assertFalse(point.nested_30m_available)

    def test_nested30_only_exposed_for_reference_scenario(self):
        eng = self._synthetic_engine()
        for q, r, tide, state, baseline, alpha, design in [
            (1000, 260, 1.9, "S2", "S1", .06, None),
            (16100, 0, 1.9, "S2", "S1", .06, None),
            (16100, 260, 1.0, "S2", "S1", .06, None),
            (16100, 260, 1.9, "S0", "S0", .06, None),
            (16100, 260, 1.9, "S2", "S1", .2, None),
            (16100, 260, 1.9, "S2", "S1", .06, "P-04"),
        ]:
            p = eng.inspect_point(13, 109, q, r, tide, state, baseline, culvert_alpha=alpha, retrofit_design_id=design, channel_profile="paper1_base")
            self.assertFalse(p.nested_30m_available)
            self.assertIsNone(p.nested_30m_delta_h_m)
        p_c4 = eng.inspect_point(13, 109, 16100, 260, 1.9, "S2", "S1")
        self.assertFalse(p_c4.nested_30m_available)
        self.assertIsNone(p_c4.nested_30m_delta_h_m)
        self.assertAlmostEqual(
            eng.inspect_point(13, 109, 16100, 260, 1.9, "S2", "S1", channel_profile="paper1_base").nested_30m_delta_h_m,
            .296,
        )

    @staticmethod
    def _synthetic_engine():
        eng = SurrogateEngine.__new__(SurrogateEngine)
        zero, one = np.zeros((2, 2)), np.ones((2, 2))
        eng._predict_grids = lambda *a: (zero, zero, zero, zero, 0, "fast_lgbm", .06, None)
        eng._predict_grids_with_meta = lambda *a, **kw: (eng._predict_grids(*a), None, {})
        eng._wgs_to_utm = SimpleNamespace(transform=lambda lon, lat: (0.5, 1.5))
        eng.mesh_xmin, eng.mesh_ymax, eng.dx, eng.H, eng.W = 0, 2, 1, 2, 2
        eng.patch30 = dict(xmin=0, ymax=2, dx=1, dh30=one * .296, dem30=one * 5.55)
        eng.active_fp, eng.dem_S0, eng.signed_exp = one.astype(bool), one, zero
        return eng

    def test_rain_windows_use_timestamps_at_noon_and_reject_gaps(self):
        anchor = datetime(2026, 12, 8, 12, tzinfo=timezone.utc)
        start = int(datetime(2026, 12, 7, tzinfo=timezone.utc).timestamp())
        hourly = dict(time=[start + i * 3600 for i in range(73)], precipitation=[1 if i <= 24 else 2 for i in range(73)], wind_speed_10m=[10] * 73)
        past, future, wind = live_weather._rain_windows(hourly, anchor)
        self.assertEqual((past, future, wind), (36, 48, 10))
        hourly["precipitation"][30] = None
        with self.assertRaises(ValueError):
            live_weather._rain_windows(hourly, anchor)
        hourly["time"].pop()
        with self.assertRaises(ValueError):
            live_weather._rain_windows(hourly, anchor)

    def test_offline_weather_cannot_be_applied_as_current_and_refresh_is_coalesced(self):
        with patch.object(live_weather, "SPATIAL_DIR", Path(self.temp.name)):
            fallback = live_weather._build_offline_fallback("test")
        self.assertIsNone(fallback["suggested_inputs"])
        self.assertIsNone(fallback["valid_at"])
        self.assertTrue(fallback["is_stale"])
        async def check():
            with patch.object(live_weather, "_CACHE_LOCK", asyncio.Lock()), patch.object(live_weather, "_CACHE_DATA", None), patch.object(live_weather, "_CACHE_TS", 0), patch.object(live_weather, "_fetch_from_open_meteo", return_value=fallback) as fetch:
                results = await asyncio.gather(*(live_weather.get_live_conditions(force_refresh=True) for _ in range(8)))
                self.assertEqual(fetch.call_count, 1)
                self.assertEqual(len(results), 8)
        asyncio.run(check())

    def test_field_calibration_and_stac_item_validation(self):
        # Pending survey must not populate FIELD_VERIFIED calibration
        self.client.put(
            "/api/ops/field-surveys/TEST",
            json={"west_hwm_m": 1.2, "east_hwm_m": 0.9, "aperture_width_m": 6.0, "barrel_count": 2, "debris_blockage_pct": 25.0, "surveyor_name": "Tester"},
            headers=self.headers,
        )
        cal_pending = self.client.get("/api/ops/field-calibration").json()
        self.assertEqual(cal_pending["n_verified_surveys"], 0)
        self.assertIsNone(cal_pending["mae_m"])

        # After VERIFY, calibration computes MAE/RMSE & 4-segment alpha
        self.assertEqual(
            self.client.post("/api/ops/field-surveys/TEST/verify", json={"reviewer_name": "Reviewer"}, headers=self.headers).status_code,
            200,
        )
        cal = self.client.get("/api/ops/field-calibration").json()
        self.assertEqual(cal["n_verified_surveys"], 1)
        self.assertEqual(cal["n_verified_hwm"], 1)
        self.assertAlmostEqual(cal["mae_m"], 0.3, places=3)
        self.assertAlmostEqual(cal["seg_alphas"][2], 0.06, places=3)

        # Reject path traversal or invalid STAC item IDs
        for bad_id in ("../evil", "bad/item_id", "short"):
            self.assertEqual(
                self.client.post("/api/ops/sar/stac-ingest", json={"item_id": bad_id}, headers=self.headers).status_code,
                422,
            )
            with self.assertRaises(ValueError):
                sar_stac_ingest._validate_item_id(bad_id)

    def test_evn_scada_parser_and_year_rollover(self):
        sample_html = """
        <table class="tblgridtd">
          <tr>
            <td>Sông Ba Hạ<br/>Đồng bộ lúc: 23:46 31/12</td>
            <td>31/12 23:00</td>
            <td>104.95</td><td>105</td><td>101</td>
            <td>150</td><td>100</td><td>60</td><td>40</td><td>1</td><td>1</td>
          </tr>
          <tr>
            <td>Sông Hinh<br/>Đồng bộ lúc: 23:46 31/12</td>
            <td>31/12 22:00</td>
            <td>208.88</td><td>209</td><td>196</td>
            <td>75.5</td><td>25</td><td>0</td><td>25</td><td>0</td><td>1</td>
          </tr>
        </table>
        """
        now_ict = datetime(2027, 1, 1, 0, 15, tzinfo=evn_scada.TZ_ICT)
        parsed = evn_scada.parse_evn_scada_html(sample_html, now_ict=now_ict)
        self.assertTrue(parsed["available"])
        self.assertEqual(parsed["total_release_m3s"], 125.0)
        self.assertAlmostEqual(parsed["routed_confluence_m3s"], 120.0, places=2)
        self.assertAlmostEqual(parsed["total_inflow_m3s"], 225.5, places=2)
        self.assertTrue(parsed["sbh"]["obs_datetime_iso"].startswith("2026-12-31T23:00:00"))
        self.assertIsNone(parsed["error"])

    def test_fetch_from_open_meteo_handles_null_tuy_hoa_glofas_and_evn_scada(self):
        class _FakeResp:
            def __init__(self, payload):
                self._payload = payload

            def raise_for_status(self):
                return None

            def json(self):
                return self._payload

        now = datetime.now(timezone.utc)
        anchor = now.replace(minute=0, second=0, microsecond=0)
        start_ts = int(anchor.timestamp()) - 48 * 3600
        times = [start_ts + i * 3600 for i in range(97)]
        rain = [1.0 if i <= 48 else 2.0 for i in range(97)]
        wind = [12.0] * 97
        local_day = now.astimezone(evn_scada.TZ_ICT).date().isoformat()

        wx_payload = {"hourly": {"time": times, "precipitation": rain, "wind_speed_10m": wind}}
        flood_payload = [
            {"daily": {"time": [local_day], "river_discharge": [120.62]}},
            {"daily": {"time": [local_day], "river_discharge": [None]}},
        ]
        marine_payload = {"hourly": {"time": [int(anchor.timestamp())], "sea_level_height_msl": [0.15]}}
        extra_payload = [wx_payload for _ in live_weather._EXTRA_SUBZONES]
        fake_evn = {
            "available": True,
            "sbh": {"reservoir_id": "27", "reservoir_name": "Sông Ba Hạ", "sum_qx_m3s": 0.0, "obs_time_raw": "24/12 23:00"},
            "song_hinh": {"reservoir_id": "71", "reservoir_name": "Sông Hinh", "sum_qx_m3s": 21.69, "obs_time_raw": "24/12 19:00"},
            "total_release_m3s": 21.69,
            "routed_confluence_m3s": 20.82,
            "total_inflow_m3s": 128.72,
            "latest_obs_time": "2026-12-24T23:00:00+07:00",
            "sync_info": "Đồng bộ lúc: 23:46 24/12",
            "fetched_at": now.isoformat(),
            "error": None,
        }

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, **kwargs):
                if "flood-api.open-meteo.com" in url:
                    return _FakeResp(flood_payload)
                if "marine-api.open-meteo.com" in url:
                    return _FakeResp(marine_payload)
                lat_param = url.split("latitude=", 1)[1].split("&", 1)[0] if "latitude=" in url else ""
                if "," in lat_param and "api.open-meteo.com" in url:
                    return _FakeResp(extra_payload)
                return _FakeResp(wx_payload)

        async def _check():
            with (
                patch.object(live_weather.httpx, "AsyncClient", _FakeClient),
                patch.object(evn_scada, "fetch_latest_evn_scada_safe", new=AsyncMock(return_value=fake_evn)),
            ):
                return await live_weather._fetch_from_open_meteo()

        res = asyncio.run(_check())
        self.assertEqual(res["source_mode"], "live_open_meteo")
        self.assertFalse(res["is_stale"])
        self.assertEqual(res["discharge_source"], "evn_scada")
        self.assertAlmostEqual(res["effective_discharge_m3s"], 20.8, places=1)
        self.assertAlmostEqual(res["suggested_inputs"]["discharge_rate"], 20.8, places=1)
        self.assertEqual(len(res["downstream_rain_4zones_last24h_mm"]), 4)
        self.assertEqual(res["glofas_tuy_hoa_m3s"], round(120.62 * 1.12, 1))

    def test_surrogate_state_coalescing_deduplicates_inflight_and_propagates_errors(self):
        from collections import OrderedDict
        from app.models.surrogate_engine import EngineeringParams

        def _make_engine(predict_fn):
            eng = SurrogateEngine.__new__(SurrogateEngine)
            eng._cache_lock = threading.Lock()
            eng._state_cache = OrderedDict()
            eng._inflight_states = {}
            eng.c4_lsg_available = False
            eng.c4_fast_available = False
            eng.lsg_v3_available = False
            eng.coarse_mesh = None
            eng.lsg_depth_model = None
            eng.lsg_dur_model = None
            eng.depth_schema = "pure"
            eng.dur_schema = "pure"
            eng.low_flow_power = 1.0
            eng.static_feats = np.zeros((4, 8), dtype=np.float32)
            eng.static_feats_v3 = None
            eng.depth_model = SimpleNamespace(predict=predict_fn)
            eng.dur_model = SimpleNamespace(predict=lambda x: np.full(x.shape[0], 2.0, dtype=np.float32))
            return eng

        # Case 1: deduplicate concurrent identical requests
        entered = threading.Event()
        release = threading.Event()
        call_count = 0
        count_lock = threading.Lock()

        def _slow_predict(x):
            nonlocal call_count
            with count_lock:
                call_count += 1
            entered.set()
            release.wait(timeout=2.0)
            return np.full(x.shape[0], 1.25, dtype=np.float32)

        eng = _make_engine(_slow_predict)
        params = EngineeringParams()
        results = []
        errors = []

        def _worker(q_val):
            try:
                results.append(eng._predict_single_state(q_val, 330.0, 1.6, "S2", "fast_lgbm", params, None, None, None))
            except BaseException as exc:
                errors.append(exc)

        t1 = threading.Thread(target=_worker, args=(12800.0,))
        t2 = threading.Thread(target=_worker, args=(12800.0,))
        t1.start()
        self.assertTrue(entered.wait(timeout=2.0))
        t2.start()
        threading.Event().wait(0.05)
        self.assertTrue(t2.is_alive())
        release.set()
        t1.join(timeout=2.0)
        t2.join(timeout=2.0)

        self.assertEqual(errors, [])
        self.assertEqual(call_count, 1)
        self.assertEqual(len(results), 2)
        self.assertIs(results[0], results[1])
        self.assertEqual(eng._inflight_states, {})

        # Case 2: propagate owner failure to waiters and clear inflight entry
        entered2 = threading.Event()
        release2 = threading.Event()
        err_calls = 0

        def _failing_predict(_x):
            nonlocal err_calls
            with count_lock:
                err_calls += 1
            entered2.set()
            release2.wait(timeout=2.0)
            raise RuntimeError("synthetic solver failure")

        eng_err = _make_engine(_failing_predict)
        err_results = []

        def _worker_err():
            try:
                eng_err._predict_single_state(12800.0, 330.0, 1.6, "S2", "fast_lgbm", params, None, None, None)
            except BaseException as exc:
                err_results.append(exc)

        te1 = threading.Thread(target=_worker_err)
        te2 = threading.Thread(target=_worker_err)
        te1.start()
        self.assertTrue(entered2.wait(timeout=2.0))
        te2.start()
        threading.Event().wait(0.05)
        release2.set()
        te1.join(timeout=2.0)
        te2.join(timeout=2.0)

        self.assertEqual(err_calls, 1)
        self.assertEqual(len(err_results), 2)
        self.assertTrue(all(isinstance(e, RuntimeError) and "synthetic solver failure" in str(e) for e in err_results))
        self.assertEqual(eng_err._inflight_states, {})

    def test_stac_search_filters_scenes_missing_active_floodplain(self):
        captured_body = {}

        class _FakeResp:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "features": [
                        {
                            "id": "S1D_IW_GRDH_1SDV_20261228T223611_20261228T223636_006111_00BD7E",
                            "geometry": {
                                "type": "Polygon",
                                "coordinates": [[[109.17041, 11.298801], [109.482018, 12.810677], [107.209694, 13.249958], [106.911606, 11.741882], [109.17041, 11.298801]]],
                            },
                            "properties": {"datetime": "2026-12-28T22:36:24Z", "platform": "sentinel-1d", "sat:orbit_state": "descending", "sat:relative_orbit": 120},
                            "assets": {"vv": {}, "vh": {}},
                        },
                        {
                            "id": "S1D_IW_GRDH_1SDV_20261228T223546_20261228T223611_006111_00BD7E",
                            "geometry": {
                                "type": "Polygon",
                                "coordinates": [[[109.482033, 12.810767], [109.796242, 14.321918], [107.508453, 14.757554], [107.209709, 13.250049], [109.482033, 12.810767]]],
                            },
                            "properties": {"datetime": "2026-12-28T22:35:59Z", "platform": "sentinel-1d", "sat:orbit_state": "descending", "sat:relative_orbit": 120},
                            "assets": {"vv": {}, "vh": {}},
                        },
                    ]
                }

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def post(self, url, json=None):
                captured_body.update(json or {})
                return _FakeResp()

        with patch.object(sar_stac_ingest, "SAR_CATALOG_PATH", Path(self.temp.name) / "sar_catalog.json"), \
             patch.object(sar_stac_ingest.httpx, "Client", _FakeClient):
            res = sar_stac_ingest.search_sentinel1_stac(days_back=45, limit=8)

        self.assertEqual(captured_body["limit"], 16)
        self.assertEqual(res["count"], 1)
        self.assertEqual(
            [s["item_id"] for s in res["scenes"]],
            ["S1D_IW_GRDH_1SDV_20261228T223546_20261228T223611_006111_00BD7E"],
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
