"""Offline, paired CT.01 sensitivity screening; no field data or paid services.

Run from any directory with the existing research Python environment. Existing
production meshes and model weights are read only. Results are scenario ranges,
not confidence intervals or observed causal effects.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys
import time

import numpy as np
from scipy.ndimage import gaussian_filter

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
from app.models.physics_2d import run_2d_inertial_solver


def fingerprint(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp.json")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    tmp.replace(path)


def terrain_mesh(mesh, error):
    """Use ONE error field for both states; preserve above-ground crest rises."""
    out = dict(mesh)
    old = mesh["dem_S0"]
    new = (old + error).astype(np.float32)
    out["dem_S0"] = new
    out["dem_bare"] = (mesh["dem_bare"] + error).astype(np.float32)
    for axis, left, right in (("x", (slice(None), slice(None, -1)), (slice(None), slice(1, None))),
                              ("y", (slice(None, -1), slice(None)), (slice(1, None), slice(None)))):
        delta = np.maximum(new[left], new[right]) - np.maximum(old[left], old[right])
        for key in mesh:
            if key.startswith("zc_") and key.endswith("_" + axis):
                out[key] = (mesh[key] + delta).astype(np.float32)
    return out


def classify(low, high, tolerance=0.01):
    if low > tolerance:
        return "positive_in_tested_cases"
    if high < -tolerance:
        return "negative_in_tested_cases"
    if low < -tolerance and high > tolerance:
        return "changes_sign"
    return "unresolved"


def solve_pair(mesh, q, rain, tide, alpha=.06, dt=18.):
    shared = dict(sim_hours=12., rain_rate_per_24h=True, dynamic_tide=True, dt_max=dt)
    h1 = run_2d_inertial_solver(mesh, q, rain, tide, infra_state="S1", **shared)[0]
    h2 = run_2d_inertial_solver(mesh, q, rain, tide, infra_state="S2", culvert_alpha=alpha, **shared)[0]
    if not np.isfinite(h1).all() or not np.isfinite(h2).all():
        raise ValueError("Non-finite paired solution")
    return h1, h2


def summarize(cases, zones, tolerance=0.01):
    output = []
    for name, mask in zones.items():
        if not mask.any():
            raise ValueError(f"Empty fixed spatial support: {name}")
        means = [case["zones"][name]["mean_m"] for case in cases]
        p95s = [case["zones"][name]["p95_m"] for case in cases]
        output.append({
            "id": name, "cells": int(mask.sum()),
            "mean_m": {"median": float(np.median(means)), "min": min(means), "max": max(means)},
            "spatial_p95_m": {"median": float(np.median(p95s)), "min": min(p95s), "max": max(p95s)},
            "mean_direction": classify(min(means), max(means), tolerance),
            "positive_mean_cases": sum(x > tolerance for x in means),
            "case_count": len(cases),
        })
    return output


def load_mesh(path):
    with np.load(path, allow_pickle=False) as archive:
        mesh = {key: archive[key].copy() for key in archive.files}
    for key in ("dx", "mesh_xmin", "mesh_ymax"):
        mesh[key] = float(mesh[key].flat[0])
    return mesh


def fixed_zones(mesh, grid_path):
    # Aggregate the existing 150 m masks onto aligned 300 m cells. Support is
    # held fixed across every run, including dry cells (no state-dependent mask).
    h, w = mesh["dem_S0"].shape
    with np.load(grid_path, allow_pickle=False) as grid:
        if grid["active_fp"].shape != (h * 2, w * 2):
            raise ValueError("150 m and 300 m grids are not aligned")
        for key in ("mesh_xmin", "mesh_ymax"):
            if not np.isclose(float(grid[key].flat[0]), mesh[key], atol=0.01, rtol=0):
                raise ValueError("Grid origins differ")
        active = grid["active_fp"].astype(bool)
        signed = grid["signed_exp"]
        masks = {"west_0_5km": active & (signed > 0) & (signed <= 5000)}
        if "hoa_thinh_commune_mask" in grid.files:
            masks["hoa_thinh_commune"] = active & grid["hoa_thinh_commune_mask"].astype(bool)
        return {name: mask.reshape(h, 2, w, 2).mean(axis=(1, 3)) >= .5
                for name, mask in masks.items()}


def cases_to_run():
    cases = [{"id": "reference", "group": "reference"}]
    for key, vals in (("q_factor", (.8, 1.2)), ("rain_factor", (.8, 1.2)),
                      ("manning_factor", (.8, 1.2)), ("tide_offset_m", (-.3, .3)),
                      ("culvert_alpha", (.02, .15)), ("terrain_amplitude_m", (-1., -.5, .5, 1.))):
        cases += [{"id": f"{key}_{v:g}", "group": key, key: v} for v in vals]
    cases += [
        {"id": "crest_lower_1m", "group": "crest", "crest_offset_m": -1.},
        {"id": "crest_upper_1m", "group": "crest", "crest_offset_m": 1.},
        {"id": "combined_lower", "group": "combined", "q_factor": .8, "rain_factor": .8,
         "manning_factor": .8, "tide_offset_m": -.3, "culvert_alpha": .15, "terrain_amplitude_m": -.5},
        {"id": "combined_upper", "group": "combined", "q_factor": 1.2, "rain_factor": 1.2,
         "manning_factor": 1.2, "tide_offset_m": .3, "culvert_alpha": .02, "terrain_amplitude_m": .5},
    ]
    return cases


def production_diagnostic():
    """Compare the currently bundled engines on their identical 150 m supports.

    This is disagreement between two predictions, not error against observations.
    """
    from app.models.surrogate_engine import SurrogateEngine
    engine = SurrogateEngine()
    if not engine.c4_fast_available or not engine.c4_lsg_available:
        return {"status": "unavailable", "reason": "Both C4 engines are required"}
    masks = {"west_0_5km": engine.active_fp & (engine.signed_exp > 0) & (engine.signed_exp <= 5000)}
    with np.load(BACKEND / "data/spatial/webapp_grid_150m.npz", allow_pickle=False) as grid:
        if "hoa_thinh_commune_mask" in grid:
            masks["hoa_thinh_commune"] = engine.active_fp & grid["hoa_thinh_commune_mask"].astype(bool)
    deltas = {}
    for mode in ("fast_lgbm", "lsg_hybrid"):
        grids = engine.predict_grids(16100., 260., 1.9, "S2", "S1", engine_mode=mode, channel_profile="c4_d35_n025")
        if grids[5] != mode:
            raise ValueError("Requested diagnostic engine silently fell back")
        deltas[mode] = grids[0] - grids[1]
    return {"status": "completed", "mesh_m": 150, "scope": "reference forcing only, cold 12h C4",
            "meaning": "model disagreement only; neither model is observed truth", "zones": {
                name: {**{mode: {"mean_m": float(delta[mask].mean()), "spatial_p95_m": float(np.percentile(delta[mask], 95))}
                          for mode, delta in deltas.items()},
                       "mean_absolute_delta_disagreement_m": float(np.mean(np.abs(deltas["fast_lgbm"][mask] - deltas["lsg_hybrid"][mask])))}
                for name, mask in masks.items() if mask.any()}}


def run(args):
    started = time.monotonic()
    spatial = BACKEND / "data/spatial"
    mesh_path = spatial / "webapp_coarse_300m_c4.npz"
    grid_path = spatial / "webapp_grid_150m.npz"
    mesh = load_mesh(mesh_path)
    zones = fixed_zones(mesh, grid_path)
    rng = np.random.default_rng(42)
    pattern = gaussian_filter(rng.normal(size=mesh["dem_S0"].shape), sigma=3)
    pattern /= np.max(np.abs(pattern))
    # Pin boundary cells and taper towards them: do not change ocean/inflow datum.
    from scipy.ndimage import distance_transform_edt
    interior = ~(mesh["ocean_mask"].astype(bool) | mesh["inflow_mask"].astype(bool))
    interior[[0, -1], :] = False
    interior[:, [0, -1]] = False
    pattern *= np.minimum(distance_transform_edt(interior) / 3, 1)
    configurations = cases_to_run()
    fabdem_path = BACKEND / "data/research/fabdem_300m.tif"
    fabdem_error = None
    if fabdem_path.exists():
        import rasterio
        with rasterio.open(fabdem_path) as src:
            fabdem = src.read(1)
            if src.crs.to_epsg() != 32649 or fabdem.shape != mesh["dem_S0"].shape:
                raise ValueError("FABDEM CRS or shape mismatch")
            if not np.allclose((src.transform.c, src.transform.f, src.transform.a, -src.transform.e),
                               (mesh["mesh_xmin"], mesh["mesh_ymax"], mesh["dx"], mesh["dx"]), atol=.01, rtol=0):
                raise ValueError("FABDEM transform mismatch")
            if not np.isfinite(fabdem[interior]).all():
                raise ValueError("FABDEM has missing interior elevations")
            fabdem_error = np.where(interior, fabdem - mesh["dem_bare"], 0)
            fabdem_error *= np.minimum(distance_transform_edt(interior) / 3, 1)
        configurations.append({"id": "fabdem_alternative", "group": "terrain_source"})
    signature = {"solver_sha256": fingerprint(Path(run_2d_inertial_solver.__code__.co_filename)),
                 "mesh_sha256": fingerprint(mesh_path), "grid_sha256": fingerprint(grid_path),
                 "audit_sha256": fingerprint(Path(__file__)), "sim_hours": args.hours,
                 "q_m3s": 16100., "rain_mm": 260., "tide_m": 1.9,
                 "fabdem_sha256": fingerprint(fabdem_path) if fabdem_path.exists() else None,
                 "source_files": {str(path.relative_to(BACKEND)).replace('\\', '/'): fingerprint(path)
                                  for path in [BACKEND / "app/models/surrogate_engine.py",
                                               *[BACKEND / f"data/weights/{name}" for name in
                                                 ("webapp_depth_3state_c4_lgbm.pkl", "webapp_duration_3state_c4_lgbm.pkl", "webapp_lsg_v3_c4_depth_lgbm.pkl")]]
                                  if path.exists()}}
    signature_id = hashlib.sha256(json.dumps(signature, sort_keys=True).encode()).hexdigest()[:16]
    cache_dir = BACKEND / "data/research/delta_h_cache" / signature_id
    rows = []
    # Cache only derived research runs, never operational data or model weights.
    for case in configurations:
        cache = cache_dir / (case["id"] + ".json")
        if cache.exists():
            row = json.loads(cache.read_text(encoding="utf-8"))
        else:
            t0 = time.monotonic()
            error = fabdem_error if case["id"] == "fabdem_alternative" else pattern * case.get("terrain_amplitude_m", 0)
            work = terrain_mesh(mesh, error)
            if "crest_offset_m" in case:
                # Change only the CT.01 addition above shared S1 structures.
                for axis in ("x", "y"):
                    s1, s2 = work[f"zc_S1_{axis}"], work[f"zc_S2_{axis}"]
                    addition = np.maximum(s2 - s1, 0)
                    work[f"zc_S2_{axis}"] = np.where(addition > 0, s1 + np.maximum(addition + case["crest_offset_m"], 0), s2)
            work["manning"] = mesh["manning"] * case.get("manning_factor", 1)
            q = signature["q_m3s"] * case.get("q_factor", 1)
            rain = signature["rain_mm"] * case.get("rain_factor", 1)
            tide = signature["tide_m"] + case.get("tide_offset_m", 0)
            h1, h2 = solve_pair(work, q, rain, tide, case.get("culvert_alpha", .06))
            dh = h2 - h1
            row = {"case": case, "runtime_s": round(time.monotonic() - t0, 2), "zones": {
                name: {"mean_m": float(np.mean(dh[mask])), "p95_m": float(np.percentile(dh[mask], 95)),
                       "negative_cell_fraction": float(np.mean(dh[mask] < -.01)),
                       "positive_cell_fraction": float(np.mean(dh[mask] > .01))}
                for name, mask in zones.items()}}
            if case["id"] == "reference":
                h1_ref, h2_ref = solve_pair(work, q, rain, tide, dt=9.)
                delta_ref = h2_ref - h1_ref
                row["timestep_check_18s_vs_9s"] = {
                    name: {"mean_absolute_delta_difference_m": float(np.abs(delta_ref[mask] - dh[mask]).mean()),
                           "max_absolute_delta_difference_m": float(np.abs(delta_ref[mask] - dh[mask]).max()),
                           "spatial_p95_difference_m": float(np.percentile(delta_ref[mask], 95) - np.percentile(dh[mask], 95))}
                    for name, mask in zones.items()}
            write_json(cache, row)
        rows.append(row)
        print(f"{len(rows)}/{len(configurations)}: {case['id']} ({row['runtime_s']} s)", flush=True)
    report = {
        "schema_version": 1, "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "screening_only", "cost": "existing_local_compute_and_open_data",
        "scope": {**signature, "profile": "c4_d35_n025", "mesh_m": 300,
                  "comparison": "S2_minus_S1", "initial_state": "cold",
                  "quantity": "difference_of_12h_maximum_depths" if args.hours == 12 else "difference_of_maximum_depths",
                  "forcing": "synthetic_hydrograph_not_observed_event_reconstruction",
                  "rain_rate_per_24h": True, "dynamic_tide": True},
        "interpretation": {
            "range_type": "min_max_over_tested_assumptions_not_95pct_confidence_interval",
            "spatial_p95": "95th percentile across fixed spatial cells, not confidence",
            "direction_tolerance_m": .01, "tolerance_is": "reporting_rule_not_dem_accuracy",
            "terrain": "one_seed42_correlated_pattern_sigma3cells_with_boundary_taper; amplitudes are stress assumptions, not measured error",
            "support": "fixed_300m_cells_at_least_half_covered_by_150m_zone_including_dry_cells",
            "fabdem": "alternative bare ground with retained channel offsets and pinned/tapered boundaries; derived from Copernicus, not independent validation" if fabdem_error is not None else "not_tested",
            "limits": ["No field validation of centimetre-scale depths or causal CT.01 effect.",
                       "Coarse screening only; no grid-convergence claim.",
                       "Selected assumptions do not span all uncertainty; case frequencies are not probabilities.",
                       "Positive spatial P95 does not imply a whole-zone increase.",
                       "Does not automatically apply to the currently selected WebGIS scenario."]},
        "zones": summarize(rows, zones), "cases": rows,
    }
    report["production_engine_diagnostic"] = production_diagnostic()
    report["runtime_s"] = round(time.monotonic() - started, 2)
    # Keep old audits separate: their time, mesh, forcing and wet masks differ.
    research = BACKEND.parents[1] / "results"
    report["archived_evidence"] = []
    for filename in ("nov2025_construction_stage_uncertainty.json", "culvert_design_sensitivity.json",
                     "did_sensitivity_parallel_trends_results.json", "corrected_observation_audit.json"):
        path = research / filename
        if path.exists():
            evidence = {"file": filename, "sha256": fingerprint(path), "pooled_into_range": False}
            raw = json.loads(path.read_text(encoding="utf-8"))
            if filename == "nov2025_construction_stage_uncertainty.json":
                envelope = raw["construction_stage_hydraulic_envelope_150m"]
                evidence.update(boundary_conditions=envelope["boundary_conditions"],
                                regimes=[{key: r[key] for key in ("regime_id", "west_mean_delta_H_CT01_m", "west_p95_delta_H_CT01_m", "hoa_thinh_p95_delta_H_CT01_m")}
                                         for r in envelope["regimes"]],
                                limitation="wet support varies per regime; not pooled with fixed-support screening")
            if filename == "corrected_observation_audit.json":
                evidence.update(time_matched_rtc_extent=raw["hydraulic"]["rtc_valid"]["s2_at_overpass"],
                                limitation="satellite extent only, not observed depth or CT.01 causal attribution")
            report["archived_evidence"].append(evidence)
    write_json(BACKEND / "data/research/delta_h_robustness.json", report)
    write_json(research / "delta_h_robustness.json", report)
    print(json.dumps({"zones": report["zones"], "runtime_s": report["runtime_s"]}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hours", type=float, default=12.)
    args = parser.parse_args()
    if args.hours != 12:
        parser.error("The published screening uses a fixed 12-hour horizon")
    run(args)
