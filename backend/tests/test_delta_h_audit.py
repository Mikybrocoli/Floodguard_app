"""Scientific guardrails: paired forcing, preserved structures, honest ranges."""
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
spec = importlib.util.spec_from_file_location("delta_h_audit", BACKEND / "scripts/audit_delta_h.py")
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
from app.services.research_audit import load_delta_h_audit


class DeltaHGuardrails(unittest.TestCase):
    def test_terrain_error_keeps_crest_rise_and_original_mesh(self):
        z = np.array([[1, 2, 4], [2, 1, 3]], dtype=np.float32)
        mesh = {"dem_S0": z, "dem_bare": z.copy()}
        for state, rise in (("S1", 1.8), ("S2", 3.5)):
            mesh[f"zc_{state}_x"] = np.maximum(z[:, :-1], z[:, 1:]) + rise
            mesh[f"zc_{state}_y"] = np.maximum(z[:-1], z[1:]) + rise
        before = {k: v.copy() for k, v in mesh.items()}
        out = audit.terrain_mesh(mesh, np.array([[1, -.5, .3], [-.2, .6, .1]]))
        new = out["dem_S0"]
        for state, rise in (("S1", 1.8), ("S2", 3.5)):
            np.testing.assert_allclose(out[f"zc_{state}_x"] - np.maximum(new[:, :-1], new[:, 1:]), rise, atol=1e-6)
            np.testing.assert_allclose(out[f"zc_{state}_y"] - np.maximum(new[:-1], new[1:]), rise, atol=1e-6)
        for key in mesh:
            np.testing.assert_array_equal(mesh[key], before[key])

    def test_pair_uses_identical_mesh_and_forcing(self):
        mesh = {"test": np.zeros((2, 2))}
        result = (np.zeros((2, 2)), None, None)
        with patch.object(audit, "run_2d_inertial_solver", return_value=result) as solver:
            audit.solve_pair(mesh, 16100, 260, 1.9, alpha=.02)
        first, second = solver.call_args_list
        self.assertIs(first.args[0], second.args[0])
        self.assertEqual(first.args[1:], second.args[1:])
        self.assertEqual(first.kwargs["infra_state"], "S1")
        self.assertEqual(second.kwargs["infra_state"], "S2")
        for key in ("sim_hours", "dt_max", "dynamic_tide", "rain_rate_per_24h"):
            self.assertEqual(first.kwargs[key], second.kwargs[key])
        self.assertNotIn("culvert_alpha", first.kwargs)
        self.assertEqual(second.kwargs["culvert_alpha"], .02)

    def test_nonfinite_pair_is_rejected(self):
        with patch.object(audit, "run_2d_inertial_solver", return_value=(np.array([np.nan]), None, None)):
            with self.assertRaises(ValueError):
                audit.solve_pair({}, 1, 2, 3)

    def test_positive_spatial_p95_does_not_imply_positive_region(self):
        mask = np.ones((2, 2), dtype=bool)
        cases = [{"zones": {"west": {"mean_m": mean, "p95_m": .2}}} for mean in (-.02, .03)]
        summary = audit.summarize(cases, {"west": mask})[0]
        self.assertEqual(summary["mean_direction"], "changes_sign")
        self.assertEqual(audit.classify(-.001, .005), "unresolved")

    def test_empty_support_is_not_reported_as_zero(self):
        with self.assertRaises(ValueError):
            audit.summarize([], {"west": np.zeros((2, 2), dtype=bool)})

    def test_changed_artifact_invalidates_published_range(self):
        with tempfile.TemporaryDirectory(prefix="baha_audit_test_") as temporary:
            root = Path(temporary)
            sources = {"mesh_sha256": "data/spatial/webapp_coarse_300m_c4.npz",
                       "grid_sha256": "data/spatial/webapp_grid_150m.npz",
                       "solver_sha256": "app/models/physics_2d.py", "audit_sha256": "scripts/audit_delta_h.py"}
            scope = {}
            for key, relative in sources.items():
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"original")
                scope[key] = hashlib.sha256(b"original").hexdigest()
            report = root / "data/research/delta_h_robustness.json"
            report.parent.mkdir(parents=True, exist_ok=True)
            report.write_text(json.dumps({"scope": scope}), encoding="utf-8")
            self.assertTrue(load_delta_h_audit(root)["artifacts_current"])
            (root / sources["solver_sha256"]).write_bytes(b"changed")
            self.assertFalse(load_delta_h_audit(root)["artifacts_current"])


if __name__ == "__main__":
    unittest.main()
