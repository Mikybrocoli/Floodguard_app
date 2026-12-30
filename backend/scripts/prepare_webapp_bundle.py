"""
Production WebApp Data & Model Bundle Builder (v3.1.0).
Supports:
- Standalone operation when external research folders are absent (e.g., inside Docker/prod servers).
- Fast lightweight sync for JSON/GeoJSON/CSV edits with strict RFC-8259 JSON sanitization (no NaN/Inf).
- Upgrade/rebuild of 150m grid, carved 300m physics mesh (plus 600m fallback), nested 30m hotspot patch,
  6 Sentinel-1 RTC SAR tiles, and 3-state fast 12h + LSG-v3 LightGBM weights.
"""

import importlib
import json
import math
import os
import shutil
import sys
import time
from pathlib import Path
from typing import Any

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from PIL import Image
import pyproj
import rasterio
from scipy import ndimage
from scipy.stats import qmc

APP_BACKEND = Path(__file__).resolve().parents[1]
ROOT_XU_LY = Path(os.environ["BAHA_RESEARCH_ROOT"]) if os.environ.get("BAHA_RESEARCH_ROOT") else APP_BACKEND.parents[1]

DATA_SPATIAL = APP_BACKEND / "data" / "spatial"
DATA_TILES = APP_BACKEND / "data" / "tiles"
DATA_FIGURES = APP_BACKEND / "data" / "figures"
DATA_WEIGHTS = APP_BACKEND / "data" / "weights"
FRONTEND_PUBLIC_FIGURES = APP_BACKEND.parent / "frontend" / "public" / "figures"
FRONTEND_PUBLIC_THUMBS = FRONTEND_PUBLIC_FIGURES / "thumbs"

CURATED_Q1_FIGURES = (
    "Q1_Fig1_Study_Area_DEM_RTC.png",
    "Q1_Fig2_Nov2025_RTC_DiD_TreeSHAP.png",
    "Q1_Fig3_CT01_QL1A_3Zone_D8_Separation.png",
    "Q1_Fig4_Upstream_SCADA_VPMC_Routing.png",
    "Q1_Fig6_ThreeState_Counterfactual_and_Clogging.png",
    "Q1_Fig7_LSG_v3_Culvert12h_CSI_VPMC_Synthesis.png",
    "Q1_Fig8_Holdout_2026_OutOfTime_Validation.png",
    "Paper2_Fig4_Economic_CBA_and_Equity.png",
    "Paper2_Fig5_Spatial_Decision_Map_5in1.png",
)


def ensure_data_dirs() -> None:
    for p in (DATA_SPATIAL, DATA_TILES, DATA_FIGURES, DATA_WEIGHTS):
        p.mkdir(parents=True, exist_ok=True)


def has_external_research_sources() -> bool:
    return (ROOT_XU_LY / "spatial_data").is_dir() and (ROOT_XU_LY / "results").is_dir()


def _sanitize_json_numbers(obj: Any) -> Any:
    """Recursively replace NaN/Inf floats with None so output is strictly RFC-8259 compliant."""
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, np.floating):
        val = float(obj)
        return val if math.isfinite(val) else None
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, dict):
        return {k: _sanitize_json_numbers(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize_json_numbers(v) for v in obj]
    return obj


def _atomic_write_text(dst: Path, content: str) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(dst.suffix + ".tmp")
    tmp.write_text(content, encoding="utf-8")
    os.replace(tmp, dst)


def _atomic_save_npz(dst: Path, **arrays: Any) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(dst.suffix + ".tmp.npz")
    with open(tmp, "wb") as f:
        np.savez_compressed(f, **arrays)
    os.replace(tmp, dst)


def _build_features(static_feats: np.ndarray, q: float, r: float, tide: float, infra_id: int) -> np.ndarray:
    n = static_feats.shape[0]
    is_s1 = 1.0 if infra_id == 1 else 0.0
    is_s2 = 1.0 if infra_id == 2 else 0.0
    west_exp = static_feats[:, 6]
    west_ql1a = static_feats[:, 7]
    b = np.broadcast_to(np.array([q, r, tide, float(infra_id), is_s1, is_s2], dtype=np.float32), (n, 6))
    inter = np.column_stack([
        is_s2 * west_exp,
        is_s1 * west_ql1a,
        (q / 10000.0) * west_exp,
    ]).astype(np.float32)
    return np.hstack([b, static_feats, inter])


def _utm_corners_to_lonlat(xmin: float, ymax: float, dx: float, height: int, width: int):
    xmax = xmin + width * dx
    ymin = ymax - height * dx
    tr = pyproj.Transformer.from_crs("EPSG:32649", "EPSG:4326", always_xy=True)
    pts_utm = [(xmin, ymax), (xmax, ymax), (xmax, ymin), (xmin, ymin)]
    return [[round(float(lon), 6), round(float(lat), 6)] for lon, lat in (tr.transform(x, y) for x, y in pts_utm)]


def _write_rgba_png(rgba_arr: np.ndarray, dst: Path, out_size: tuple[int, int], resample=Image.Resampling.NEAREST) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(dst.stem + ".tmp.png")
    img = Image.fromarray(rgba_arr, mode="RGBA").resize(out_size, resample=resample)
    img.save(tmp, format="PNG", optimize=True)
    os.replace(tmp, dst)


def _atomic_copy_file(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(dst.name + ".tmp")
    shutil.copy2(src, tmp)
    os.replace(tmp, dst)


def _write_webp_thumbnail(src: Path, dst: Path, max_width: int = 1200, quality: int = 84) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(dst.stem + ".tmp.webp")
    with Image.open(src) as raw:
        if raw.mode in ("RGBA", "LA") or (raw.mode == "P" and "transparency" in raw.info):
            rgba = raw.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[3])
            img = bg
        else:
            img = raw.convert("RGB")
        if img.width > max_width:
            new_h = max(1, round(img.height * (max_width / img.width)))
            img = img.resize((max_width, new_h), Image.Resampling.LANCZOS)
        img.save(tmp, format="WEBP", quality=quality, method=4)
    os.replace(tmp, dst)


def render_sar_tiles():
    """Render all 6 Sentinel-1A/1C flood masks (preferring calibrated 3-state 0/1/255 RTC) to RGBA PNGs."""
    ensure_data_dirs()
    spatial = ROOT_XU_LY / "spatial_data"
    rtc_dir = spatial / "sar_rtc"

    def _load_mask(date_str: str) -> tuple[np.ndarray, Any]:
        rtc_path = rtc_dir / f"flood_{date_str}.tif"
        src_path = rtc_path if rtc_path.exists() else (spatial / f"flood_sar_{date_str}.tif")
        with rasterio.open(src_path) as ds:
            return ds.read(1), ds.transform

    m20, tr = _load_mask("20201111")
    h, w = m20.shape
    m21, _ = _load_mask("20211130")
    m15, _ = _load_mask("20251115")
    m16, _ = _load_mask("20251116")
    m25, _ = _load_mask("20251121")
    m28, _ = _load_mask("20251128")

    sar_corners = _utm_corners_to_lonlat(tr.c, tr.f, tr.a, h, w)
    out_size = (w // 2, h // 2)

    a20 = np.zeros((h, w, 4), dtype=np.uint8)
    a20[m20 == 1] = [56, 189, 248, 210]
    _write_rgba_png(a20, DATA_TILES / "sar_20201111.png", out_size)

    a21 = np.zeros((h, w, 4), dtype=np.uint8)
    a21[m21 == 1] = [14, 165, 233, 215]
    _write_rgba_png(a21, DATA_TILES / "sar_20211130.png", out_size)

    a15 = np.zeros((h, w, 4), dtype=np.uint8)
    a15[m15 == 1] = [56, 189, 248, 205]
    _write_rgba_png(a15, DATA_TILES / "sar_20251115.png", out_size)

    a16 = np.zeros((h, w, 4), dtype=np.uint8)
    a16[m16 == 1] = [34, 211, 238, 210]
    _write_rgba_png(a16, DATA_TILES / "sar_20251116.png", out_size)

    a25 = np.zeros((h, w, 4), dtype=np.uint8)
    a25[(m25 == 1) & (m21 == 1)] = [2, 132, 199, 220]
    a25[(m25 == 1) & (m21 != 1)] = [0, 245, 212, 235]
    _write_rgba_png(a25, DATA_TILES / "sar_20251121.png", out_size)

    a28 = np.zeros((h, w, 4), dtype=np.uint8)
    a28[(m28 == 1) & (m25 == 1)] = [37, 99, 235, 220]
    a28[(m28 == 1) & (m25 != 1)] = [245, 158, 11, 225]
    _write_rgba_png(a28, DATA_TILES / "sar_20251128.png", out_size)
    return sar_corners


def render_nested_30m_tile():
    """Export 30m nested micro-topography Hoa Thinh hotspot PNG and compact NPZ patch."""
    ensure_data_dirs()
    maps_path = ROOT_XU_LY / "results" / "nov2025_Q16100_maps.npz"
    if not maps_path.exists():
        return None
    with np.load(maps_path) as m:
        dh30 = m["patch30_dh_ct01"].astype(np.float32)
        dem30 = m["patch30_dem"].astype(np.float32)
        xmin30 = float(m["patch30_xmin"][0])
        ymax30 = float(m["patch30_ymax"][0])

    Hp, Wp = dh30.shape
    corners = _utm_corners_to_lonlat(xmin30, ymax30, 30.0, Hp, Wp)

    rgba = np.zeros((Hp, Wp, 4), dtype=np.uint8)
    pos = dh30 >= 0.03
    neg = dh30 <= -0.03
    tp = np.clip((dh30 - 0.03) / 0.65, 0.0, 1.0)
    rgba[pos, 0] = (245 + 10 * tp[pos]).astype(np.uint8)
    rgba[pos, 1] = (158 - 140 * tp[pos]).astype(np.uint8)
    rgba[pos, 2] = (11 + 45 * tp[pos]).astype(np.uint8)
    rgba[pos, 3] = (150 + 95 * tp[pos]).astype(np.uint8)

    tn = np.clip((-dh30 - 0.03) / 0.35, 0.0, 1.0)
    rgba[neg, 0] = (56 - 20 * tn[neg]).astype(np.uint8)
    rgba[neg, 1] = (189 - 50 * tn[neg]).astype(np.uint8)
    rgba[neg, 2] = (248 - 30 * tn[neg]).astype(np.uint8)
    rgba[neg, 3] = (120 + 80 * tn[neg]).astype(np.uint8)

    _write_rgba_png(rgba, DATA_TILES / "nested_30m_hotspot.png", (Wp * 2, Hp * 2), resample=Image.Resampling.BILINEAR)
    _atomic_save_npz(
        DATA_SPATIAL / "nested_30m_patch.npz",
        dx=np.array([30.0], dtype=np.float32),
        xmin=np.array([xmin30], dtype=np.float64),
        ymax=np.array([ymax30], dtype=np.float64),
        dh30=dh30,
        dem30=dem30,
        corners_lonlat=np.array(corners, dtype=np.float64),
    )
    return corners


def _paper2_defense_cba(pilot, multistorm, firo, economic) -> dict:
    """Keep source keys and summary metrics, omitting raw simulations and cell lists."""
    def pick(row, *keys):
        return {key: row[key] for key in keys if key in row}

    summary = {}
    if pilot:
        calibration = pilot["stage0_calibration"]
        candidates = {}
        for name, row in pick(calibration["candidates"], "C0_uncal", "C4_d35_n025").items():
            candidate = pick(row, "dz_carve_m", "n_chan", "selection_score", "nov21_all_valid_csi",
                             "nov21_all_valid_bias", "nov21_open_sar_csi", "nov21_open_sar_bias")
            box = row["channel_box_wc80"]
            candidate["channel_box_wc80"] = {
                **pick(box, "peak_lag_h_vs_0300", "peak_sim_time_ict", "peak_sim_wse_m"),
                "variants": {"original": pick(
                    box["variants"]["original"], "kendall_tau_b", "spearman_rho", "delta_error_mae_m",
                    "delta_error_rmse_m", "delta_error_max_abs_m", "nov21_06h_obs_exc_m", "nov21_06h_sim_exc_m",
                )},
            }
            candidates[name] = candidate
        summary["stage0_calibration"] = {"selected_b0_cal": calibration["selected_b0_cal"], "candidates": candidates}
        summary["stage1_ladder"] = pick(pilot.get("stage1_ladder", {}), "support", "risk_transfer_audit")

    if multistorm:
        summary.update(pick(multistorm, "metadata", "empirical_storage_2020_2025"))
        tiers = multistorm["l1_analysis"]["storms"]["Storm_H"]["tiers"]
        summary["l1_analysis"] = {"storms": {"Storm_H": {"tiers": {
            name: pick(tier, "routed_peak_m3s", "routed_peak_hour", "dQ_peak_cut_m3s", "peak_reduction_pct",
                       "vol_0_126h_routed_mod_Mm3", "vol_diff_pct") for name, tier in tiers.items()
        }}}}
        summary["culvert_configs"] = {
            name: pick(config, "mode", "ct01_alphas", "rail_alpha", "ql1a_alpha", "culvert_added_span_m",
                       "ql25_29_locked_alpha") for name, config in multistorm["culvert_configs"].items()
        }
        summary["l3_configs"] = {"l3_4km_080": pick(
            multistorm["l3_configs"]["l3_4km_080"], "corridor", "crest_add_m", "n_total_cells", "weir_length_m",
            "min_dist_built_m", "min_crop_frac",
        )}
        designs = []
        for row in multistorm["tier_a_designs"]:
            design = pick(row, "design_id", "label", "l1_tier", "l2_config", "l3_config", "operational_envelope",
                          "within_range_by_scenario", "culvert_added_span_m", "weir_length_m", "equiv_cost_index_m",
                          "E_dose_red_pct", "ZRT_major_storms", "ZRT_all_storms")
            design["storms"] = {
                storm: {"All_BuiltUp_WME": pick(zones["All_BuiltUp_WME"], "dose_change_pct")}
                for storm, zones in row["storms"].items()
            }
            designs.append(design)
        summary["tier_a_designs"] = designs
        summary["pareto"] = pick(multistorm["pareto"], "zrt_major_operational_equiv_cost")

    if firo:
        zones = ("All_BuiltUp_WME", "Zone_W_BuiltUp", "Zone_M_BuiltUp", "Zone_E_BuiltUp")
        lead_summary = {}
        for storm, strategies in pick(firo["lead_time_summary"], "Storm_H", "Storm_X").items():
            lead_summary[storm] = {}
            for strategy, leads in strategies.items():
                lead_summary[storm][strategy] = {
                    lead: {zone: pick(metrics[zone], "dose_change_pct", "dh_mean_cm", "new_wet_pct",
                                      "zone_mean_pass", "no_local_increase") for zone in zones}
                    for lead, metrics in leads.items()
                }
        summary["lead_time_summary"] = lead_summary
        summary["trigger_curve"] = pick(firo["trigger_curve"], "triggers_m3s", "n_mc",
                                        "zone_m_FA_L1med_L2_15k_pct", "curves")

    if economic:
        cba = economic["cba"]
        summary["cba"] = pick(cba, "assumptions", "baseline_Storm_H_damage_MUSD")
        summary["cba"]["designs"] = {
            name: pick(row, "label", "operational_envelope", "has_l1", "CAPEX_MUSD_central", "CAPEX_MUSD_p10_p90",
                      "Event_Avoided_Storm_H_MUSD", "Event_Avoided_Storm_X_MUSD", "Event_Avoided_Storm_M_gated_MUSD",
                      "Delta_EAD_gated_MUSD_yr", "PV30_Benefit_gated_MUSD_central", "NPV30_gated_MUSD_p50",
                      "BCR_gated_p10_p50_p90", "BCR_uncond_p10_p50_p90", "BCR_central_r3_r7",
                      "forecast_BCR_common_D08_rule", "Zone_Equity_Storm_H_MUSD")
            for name, row in cba["designs"].items()
        }
    return summary


def sync_lightweight_assets() -> dict:
    """Fast (<0.3s) sync of JSON metrics, OSM GeoJSONs, GPS checkpoints & filled field survey CSV."""
    if not has_external_research_sources():
        return {"mode": "standalone_bundle", "updated": False}

    ensure_data_dirs()
    spatial = ROOT_XU_LY / "spatial_data"
    results = ROOT_XU_LY / "results"
    survey_csv = ROOT_XU_LY / "templates" / "field_survey_CT01_culverts_and_Nov2025_HWM.csv"

    raw_osm = json.loads((spatial / "osm_infrastructure.geojson").read_text(encoding="utf-8"))
    corridor_feats = []
    crossing_feats = []

    for feat in raw_osm.get("features", []):
        props = feat.get("properties", {})
        cat = props.get("category", "other_road")
        if cat in ("expressway", "ql1a", "railway", "river"):
            corridor_feats.append({
                "type": "Feature",
                "geometry": feat["geometry"],
                "properties": {
                    "osm_id": props.get("osm_id"),
                    "category": cat,
                    "ref": props.get("ref", ""),
                    "name": props.get("name", ""),
                },
            })
        if props.get("bridge") == "yes" or props.get("tunnel") == "culvert":
            coords = feat["geometry"]["coordinates"]
            mid = coords[len(coords) // 2]
            crossing_feats.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": mid},
                "properties": {
                    "kind": "culvert" if props.get("tunnel") == "culvert" else "bridge",
                    "name": props.get("name", "") or props.get("ref", ""),
                },
            })

    _atomic_write_text(
        DATA_SPATIAL / "corridors.geojson",
        json.dumps(_sanitize_json_numbers({"type": "FeatureCollection", "features": corridor_feats}), ensure_ascii=False, allow_nan=False),
    )
    _atomic_write_text(
        DATA_SPATIAL / "bridges_culverts.geojson",
        json.dumps(_sanitize_json_numbers({"type": "FeatureCollection", "features": crossing_feats}), ensure_ascii=False, allow_nan=False),
    )

    cp_text = (spatial / "priority_CT01_survey_checkpoints.geojson").read_text(encoding="utf-8")
    _atomic_write_text(DATA_SPATIAL / "survey_checkpoints.geojson", cp_text)

    admin_src = spatial / "hoa_thinh_2025_boundary.geojson"
    if admin_src.exists():
        raw_admin = json.loads(admin_src.read_text(encoding="utf-8"))
        if raw_admin.get("type") == "Feature":
            admin_fc = {"type": "FeatureCollection", "features": [raw_admin]}
        else:
            admin_fc = raw_admin
        _atomic_write_text(
            DATA_SPATIAL / "admin_boundaries.geojson",
            json.dumps(_sanitize_json_numbers(admin_fc), ensure_ascii=False, allow_nan=False),
        )

    def _read_opt_json(filename: str):
        p = results / filename
        if not p.exists():
            return None
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return None

    field_records = []
    if survey_csv.exists():
        df = pd.read_csv(survey_csv, dtype=str).fillna("")
        for _, row in df.iterrows():
            obs_dh = str(row.get("observed_delta_H_m", "")).strip()
            w_hwm = str(row.get("west_HWM_Nov2025_m_above_ground", "")).strip()
            e_hwm = str(row.get("east_HWM_Nov2025_m_above_ground", "")).strip()
            if obs_dh or w_hwm or e_hwm:
                field_records.append(row.to_dict())

    b1 = json.loads((results / "branch1_sar_shap_results.json").read_text(encoding="utf-8"))
    n25 = json.loads((results / "nov2025_sar_did_shap_results.json").read_text(encoding="utf-8"))
    fg = json.loads((results / "five_gaps_upgraded_results.json").read_text(encoding="utf-8"))
    hm = json.loads((spatial / "hydro_meteo_2020_2025_2026.json").read_text(encoding="utf-8"))
    sat_cat_path = spatial / "nov2025_satellite_catalog.json"
    sat_cat = json.loads(sat_cat_path.read_text(encoding="utf-8")) if sat_cat_path.exists() else {}

    # Curated Paper 1 finalized audit summaries
    coa_raw = _read_opt_json("corrected_observation_audit.json")
    corrected_rtc_audit = None
    if coa_raw:
        did_valid_rows = []
        for row in coa_raw.get("did", []):
            band = row.get("band", [])
            valid = row.get("valid", {})
            did_valid_rows.append({
                "band_label": f"{band[0]}–{band[1]} m" if len(band) == 2 else str(band),
                "valid_w_e": row.get("valid_w_e", []),
                "placebo": valid.get("placebo"),
                "vs_2021": valid.get("vs_2021"),
                "vs_mean20_21": valid.get("vs_mean20_21"),
                "vs_five": valid.get("vs_five"),
            })
        corrected_rtc_audit = {
            "timeline": coa_raw.get("timeline", {}),
            "shared_wet_21_and_28_km2": coa_raw.get("shared_wet_21_and_28_km2"),
            "dry_season": coa_raw.get("dry_season", {}),
            "did_valid": did_valid_rows,
        }

    sep_raw = _read_opt_json("ct01_separation_audit_results.json")
    ct01_separation_audit = None
    if sep_raw:
        m1 = sep_raw.get("module1_multicollinearity", {})
        m2 = sep_raw.get("module2_within_year_nested_ablation", {})
        m2_25 = m2.get("within_year_2025_post_ct01", {}).get("contrasts_1km_bootstrap", {})
        m4 = sep_raw.get("module4_three_zone_and_physics", {})
        ct01_separation_audit = {
            "linear_redundancy_ols": m1.get("linear_redundancy_ols", {}),
            "nonlinear_oos_m2_predicting_ct01": m1.get("nonlinear_oos_m2_predicting_ct01", {}),
            "within_2025_contrasts": {
                k: {
                    "auc_a": v.get("auc_a"),
                    "auc_b": v.get("auc_b"),
                    "delta_auc": v.get("delta_auc"),
                }
                for k, v in m2_25.items()
            },
            "sar_rtc_3zone_did": m4.get("sar_rtc_3zone_did", {}),
            "physics_2d_3zone_all_fp": m4.get("physics_2d_3zone_crosscheck", {}).get("all_floodplain", {}),
        }

    csi_raw = _read_opt_json("csi_landcover_vpmc_audit_results.json")
    worldcover_vpmc_audit = None
    if csi_raw:
        worldcover_vpmc_audit = {
            "denominator_reconciliation": csi_raw.get("denominator_reconciliation", {}),
            "worldcover_aggregated_breakdown": csi_raw.get("worldcover_aggregated_breakdown", {}),
            "vpmc_125h_invariance_audit": csi_raw.get("vpmc_125h_invariance_audit", {}),
        }

    culv_raw = _read_opt_json("culvert_12h_and_warmstart_results.json")
    culvert_12h_warmstart = None
    if culv_raw:
        p1_rows = culv_raw.get("part1_12h_multi_storm_screening", [])
        culvert_12h_warmstart = {
            "metadata": culv_raw.get("metadata", {}),
            "part1_12h_q18133": [r for r in p1_rows if float(r.get("q_m3s", 0.0)) > 15000.0],
            "part2_125h_warmstart_verification": culv_raw.get("part2_125h_warmstart_verification", []),
        }

    lsg3_raw = _read_opt_json("lsg_v3_wse_12h_results.json")
    lsg_v3_benchmark = None
    if lsg3_raw:
        lsg_v3_benchmark = {
            "metadata": lsg3_raw.get("metadata", {}),
            "regime_a_unseen36_12h": lsg3_raw.get("regime_a_unseen36_12h", {}),
            "regime_b_discharge_ood_gt9500_12h": lsg3_raw.get("regime_b_discharge_ood_gt9500_12h", {}),
            "regime_c_exact_nov2025_18133_12h": lsg3_raw.get("regime_c_exact_nov2025_18133_12h", {}),
            "regime_d_strict_zero_s2_ood_12h": lsg3_raw.get("regime_d_strict_zero_s2_ood_12h", {}),
            "lsg_v3_top15_features": lsg3_raw.get("lsg_v3_top15_features", []),
        }

    paper2_defense_cba = _paper2_defense_cba(
        _read_opt_json("integrated_5in1_pilot_results.json"),
        _read_opt_json("paper2_multistorm_pareto_results.json"),
        _read_opt_json("paper2_firo_uncertainty_results.json"),
        _read_opt_json("paper2_economic_cba_results.json"),
    )
    consolidated = _sanitize_json_numbers({
        "paper2_defense_cba": paper2_defense_cba,
        "branch1_2021_baseline": b1,
        "nov2025_sar_did_shap": n25,
        "five_gaps_physics_surrogate": fg,
        "hydro_meteo": hm,
        "nov2025_satellite_catalog": sat_cat,
        "field_survey_records": field_records,
        "corrected_rtc_audit": corrected_rtc_audit or {},
        "ct01_separation_audit": ct01_separation_audit or {},
        "worldcover_vpmc_audit": worldcover_vpmc_audit or {},
        "culvert_12h_warmstart": culvert_12h_warmstart or {},
        "lsg_v3_benchmark": lsg_v3_benchmark or {},
    })
    _atomic_write_text(
        DATA_SPATIAL / "research_metrics.json",
        json.dumps(consolidated, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
    )

    def _read_opt_json_sig(filename: str):
        p = results / filename
        if not p.exists():
            return None
        try:
            return json.loads(p.read_text(encoding="utf-8-sig"))
        except Exception:
            return None

    p2_summary = _read_opt_json_sig("paper2_multizone_ood_2025_2026_results.json")
    p2_ablation = _read_opt_json_sig("paper2_phase1_projection_ablation.json")
    p2_v2 = _read_opt_json_sig("paper2_phase0d_v2_audit.json")
    predictability_bundle: dict[str, Any] = {}
    if p2_summary and p2_summary.get("decision"):
        predictability_bundle["decision"] = p2_summary["decision"]
    if p2_v2 and "nwp" in p2_v2 and "windows" in p2_v2["nwp"]:
        windows = p2_v2["nwp"]["windows"]
        if "W6" in windows and "W7" in windows:
            predictability_bundle["nwp_windows"] = {
                "W6": {
                    "cycles": windows["W6"]["cycles"],
                    "lag48_h": windows["W6"]["lag48_h"],
                },
                "W7": {
                    "cycles": windows["W7"]["cycles"],
                    "lag48_h": windows["W7"]["lag48_h"],
                    "delayed_cycles": windows["W7"]["delayed_cycles"],
                },
            }
    if p2_ablation and "phase1b" in p2_ablation:
        c16 = p2_ablation["phase1b"].get("cases", {}).get("joint_ood")
        if isinstance(c16, dict):
            predictability_bundle["joint_ood"] = {
                k: {"csi_015m": c16[k]["csi_015m"]}
                for k in (
                    "S2_pure_code_locked",
                    "S2_pure_geometry_locked",
                    "S2_locked_conserved",
                    "S2_unprojected_raw",
                )
                if k in c16 and "csi_015m" in c16[k]
            }
    if predictability_bundle:
        _atomic_write_text(
            DATA_SPATIAL / "paper2_predictability_bundle.json",
            json.dumps(_sanitize_json_numbers(predictability_bundle), ensure_ascii=False, indent=2, allow_nan=False),
        )
    holdout_2026 = _read_opt_json_sig("holdout_2026_validation_results.json")
    if holdout_2026:
        _atomic_write_text(
            DATA_SPATIAL / "holdout_2026_validation.json",
            json.dumps(_sanitize_json_numbers(holdout_2026), ensure_ascii=False, indent=2, allow_nan=False),
        )
    synced_figures = 0
    synced_thumbs = 0
    src_fig_dir = ROOT_XU_LY / "figures"
    if src_fig_dir.is_dir():
        for fname in CURATED_Q1_FIGURES:
            src_f = src_fig_dir / fname
            if src_f.is_file():
                _atomic_copy_file(src_f, FRONTEND_PUBLIC_FIGURES / fname)
                synced_figures += 1
                _write_webp_thumbnail(src_f, FRONTEND_PUBLIC_THUMBS / f"{src_f.stem}.webp")
                synced_thumbs += 1
    return {
        "mode": "lightweight",
        "corridors": len(corridor_feats),
        "field_records": len(field_records),
        "has_admin_boundaries": admin_src.exists(),
        "has_paper2_defense_cba": bool(paper2_defense_cba),
        "has_paper2_predictability_bundle": bool(predictability_bundle),
        "has_holdout_2026_validation": bool(holdout_2026),
        "has_lsg_v3_bench": lsg_v3_benchmark is not None,
        "synced_q1_figures": synced_figures,
        "synced_q1_thumbs": synced_thumbs,
    }


def _export_coarse_600m_mesh(sim_mod) -> None:
    mc = sim_mod.build_mesh_at_pool(sim_mod.POOL_COARSE)
    _atomic_save_npz(
        DATA_SPATIAL / "webapp_coarse_600m.npz",
        dx=np.array([mc["dx"]], dtype=np.float32),
        mesh_xmin=np.array([mc["mesh_xmin"]], dtype=np.float64),
        mesh_ymax=np.array([mc["mesh_ymax"]], dtype=np.float64),
        dem_bare=mc["dem_bare"].astype(np.float32),
        dem_S0=mc["dem_S0"].astype(np.float32),
        manning=mc["manning"].astype(np.float32),
        inflow_mask=mc["inflow_mask"].astype(bool),
        ocean_mask=mc["ocean_mask"].astype(bool),
        is_bar_S1_x=mc["is_bar_S1_x"].astype(bool),
        is_bar_S1_y=mc["is_bar_S1_y"].astype(bool),
        zc_S1_x=mc["zc_S1_x"].astype(np.float32),
        zc_S1_y=mc["zc_S1_y"].astype(np.float32),
        is_bar_S2_x=mc["is_bar_S2_x"].astype(bool),
        is_bar_S2_y=mc["is_bar_S2_y"].astype(bool),
        zc_S2_x=mc["zc_S2_x"].astype(np.float32),
        zc_S2_y=mc["zc_S2_y"].astype(np.float32),
        is_exp_face_x=mc["is_exp_face_x"].astype(bool),
        is_exp_face_y=mc["is_exp_face_y"].astype(bool),
        exp_seg_x=mc["exp_seg_x"].astype(np.int32),
        exp_seg_y=mc["exp_seg_y"].astype(np.int32),
    )


def _build_carved_300m_mesh_no_torch(mesh_fine_v2: dict, mesh_300: dict) -> dict:
    """Exact NumPy mirror of 32_lsg_v3_wse_12h_surrogate.build_carved_coarse_mesh (no torch dependency)."""
    m = dict(mesh_300)
    r = 2
    z15 = mesh_fine_v2["dem_S0"]
    dr15 = mesh_fine_v2["dist_river"]
    bc15 = mesh_fine_v2["bc_mask"]
    exp15 = mesh_fine_v2["exp_mask"]
    Hc, Wc = m["dem_S0"].shape
    sl_h, sl_w = Hc * r, Wc * r

    z_blk = z15[:sl_h, :sl_w].reshape(Hc, r, Wc, r)
    z_min = z_blk.min(axis=(1, 3))
    z_p25 = np.percentile(z_blk, 25, axis=(1, 3)).astype(np.float32)
    has_riv = dr15[:sl_h, :sl_w].reshape(Hc, r, Wc, r).min(axis=(1, 3)) <= 300.0
    m["dem_S0"] = np.where(has_riv, z_min, z_p25).astype(np.float32)

    exp_cnt = exp15[:sl_h, :sl_w].reshape(Hc, r, Wc, r).sum(axis=(1, 3))
    exp_bc_cnt = ((exp15 > 0) & (bc15 > 0))[:sl_h, :sl_w].reshape(Hc, r, Wc, r).sum(axis=(1, 3))
    no_bc_exp = (exp_cnt > 0) & ((exp_bc_cnt / np.maximum(exp_cnt, 1)) < 0.40)
    fp = m["dem_bare"] < 25.0
    emb_exp = np.where(no_bc_exp & fp, 3.5, 0.0).astype(np.float32)
    emb_ql1a = np.where((m["ql1a_mask"] == 1) & fp & (m["bc_mask"] == 0), 1.8, 0.0).astype(np.float32)
    emb_s1 = np.maximum.reduce([emb_ql1a, m["emb_rail"], m["emb_ql25_29"]]).astype(np.float32)
    emb_s2 = np.maximum(emb_s1, emb_exp).astype(np.float32)

    m["is_bar_S1_x"] = (emb_s1[:, :-1] > 0) | (emb_s1[:, 1:] > 0)
    m["is_bar_S1_y"] = (emb_s1[:-1, :] > 0) | (emb_s1[1:, :] > 0)
    m["zc_S1_x"] = np.maximum(m["dem_S0"][:, :-1], m["dem_S0"][:, 1:]) + np.maximum(emb_s1[:, :-1], emb_s1[:, 1:])
    m["zc_S1_y"] = np.maximum(m["dem_S0"][:-1, :], m["dem_S0"][1:, :]) + np.maximum(emb_s1[:-1, :], emb_s1[1:, :])
    m["is_bar_S2_x"] = (emb_s2[:, :-1] > 0) | (emb_s2[:, 1:] > 0)
    m["is_bar_S2_y"] = (emb_s2[:-1, :] > 0) | (emb_s2[1:, :] > 0)
    m["zc_S2_x"] = np.maximum(m["dem_S0"][:, :-1], m["dem_S0"][:, 1:]) + np.maximum(emb_s2[:, :-1], emb_s2[:, 1:])
    m["zc_S2_y"] = np.maximum(m["dem_S0"][:-1, :], m["dem_S0"][1:, :]) + np.maximum(emb_s2[:-1, :], emb_s2[1:, :])
    m["is_exp_face_x"] = (emb_exp[:, :-1] > 0) | (emb_exp[:, 1:] > 0)
    m["is_exp_face_y"] = (emb_exp[:-1, :] > 0) | (emb_exp[1:, :] > 0)
    # Retain the exact pooled cell heights for the L3 crest calculation.
    m["carved_emb_exp"] = emb_exp
    m["carved_emb_ql1a"] = emb_ql1a
    return m


def _add_paper2_corridor_and_l3_fields(mesh_300_target: dict, mesh_300_base: dict, pareto_json: dict | None) -> dict:
    target = mesh_300_target
    fp = (mesh_300_base["dem_bare"] < 25.0) & (mesh_300_base["bc_mask"] == 0)
    m_ct = (mesh_300_base["exp_mask"] == 1) & fp
    m_ql = (mesh_300_base["ql1a_mask"] == 1) & fp & ~m_ct
    m_rail = (mesh_300_base["railway_mask"] == 1) & fp & ~m_ct & ~m_ql
    target["is_ql1a_face_x"] = (m_ql[:, :-1] | m_ql[:, 1:]) & ~target["is_exp_face_x"]
    target["is_ql1a_face_y"] = (m_ql[:-1, :] | m_ql[1:, :]) & ~target["is_exp_face_y"]
    target["is_rail_face_x"] = (m_rail[:, :-1] | m_rail[:, 1:]) & ~target["is_exp_face_x"] & ~target["is_ql1a_face_x"]
    target["is_rail_face_y"] = (m_rail[:-1, :] | m_rail[1:, :]) & ~target["is_exp_face_y"] & ~target["is_ql1a_face_y"]

    target["zc_S2_l3_4km_x"] = target["zc_S2_x"].astype(np.float32, copy=True)
    target["zc_S2_l3_4km_y"] = target["zc_S2_y"].astype(np.float32, copy=True)
    cells = (pareto_json or {}).get("l3_configs", {}).get("l3_4km_080", {}).get("ct_cells", [])
    if cells:
        z = target["dem_S0"]
        height, width = z.shape
        fw_mask300 = np.zeros(z.shape, dtype=bool)
        for cell in cells:
            row = np.clip(cell["row"] // 2, 0, height - 1)
            col = np.clip(cell["col"] // 2, 0, width - 1)
            fw_mask300[row, col] = True
        emb_exp = target["carved_emb_exp"].copy()
        emb_ql1a = target["carved_emb_ql1a"].copy()
        emb_exp[fw_mask300] = np.minimum(emb_exp[fw_mask300], 0.8)
        emb_ql1a[fw_mask300] = np.minimum(emb_ql1a[fw_mask300], 0.8)
        emb = np.maximum.reduce([emb_exp, emb_ql1a, target["emb_rail"], target["emb_ql25_29"]])
        target["zc_S2_l3_4km_x"][:] = np.maximum(z[:, :-1], z[:, 1:]) + np.maximum(emb[:, :-1], emb[:, 1:])
        target["zc_S2_l3_4km_y"][:] = np.maximum(z[:-1, :], z[1:, :]) + np.maximum(emb[:-1, :], emb[1:, :])
    return target


def _build_paper2_meshes(mesh_fine_v2: dict, mesh_300: dict) -> tuple[dict, dict, dict]:
    pilot = importlib.import_module("40_integrated_5in1_flood_defense_pilot")
    mesh_fine_c4 = pilot.make_carved_mesh(mesh_fine_v2, dz_carve=3.5, n_chan=0.025)
    mesh_carved_300 = _build_carved_300m_mesh_no_torch(mesh_fine_v2, mesh_300)
    mesh_300_c4 = _build_carved_300m_mesh_no_torch(mesh_fine_c4, mesh_300)
    mesh_300_c4["manning"] = mesh_300["manning"].astype(np.float32, copy=True)
    mesh_300_c4["manning"][(mesh_300["perm_water"] == 1) & ~mesh_300["ocean_mask"]] = 0.025

    path = ROOT_XU_LY / "results" / "paper2_multistorm_pareto_results.json"
    pareto_json = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    for target in (mesh_carved_300, mesh_300_c4):
        _add_paper2_corridor_and_l3_fields(target, mesh_300, pareto_json)
    return mesh_carved_300, mesh_fine_c4, mesh_300_c4


def _export_carved_300m_mesh(mesh_carved: dict, filename: str = "webapp_coarse_300m_carved.npz") -> None:
    _atomic_save_npz(
        DATA_SPATIAL / filename,
        dx=np.array([mesh_carved["dx"]], dtype=np.float32),
        mesh_xmin=np.array([mesh_carved["mesh_xmin"]], dtype=np.float64),
        mesh_ymax=np.array([mesh_carved["mesh_ymax"]], dtype=np.float64),
        dem_bare=mesh_carved["dem_bare"].astype(np.float32),
        dem_S0=mesh_carved["dem_S0"].astype(np.float32),
        manning=mesh_carved["manning"].astype(np.float32),
        inflow_mask=mesh_carved["inflow_mask"].astype(bool),
        ocean_mask=mesh_carved["ocean_mask"].astype(bool),
        is_bar_S1_x=mesh_carved["is_bar_S1_x"].astype(bool),
        is_bar_S1_y=mesh_carved["is_bar_S1_y"].astype(bool),
        zc_S1_x=mesh_carved["zc_S1_x"].astype(np.float32),
        zc_S1_y=mesh_carved["zc_S1_y"].astype(np.float32),
        is_bar_S2_x=mesh_carved["is_bar_S2_x"].astype(bool),
        is_bar_S2_y=mesh_carved["is_bar_S2_y"].astype(bool),
        zc_S2_x=mesh_carved["zc_S2_x"].astype(np.float32),
        zc_S2_y=mesh_carved["zc_S2_y"].astype(np.float32),
        is_exp_face_x=mesh_carved["is_exp_face_x"].astype(bool),
        is_exp_face_y=mesh_carved["is_exp_face_y"].astype(bool),
        exp_seg_x=mesh_carved["exp_seg_x"].astype(np.int32),
        exp_seg_y=mesh_carved["exp_seg_y"].astype(np.int32),
        **{key: mesh_carved[key] for key in (
            "is_ql1a_face_x", "is_ql1a_face_y", "is_rail_face_x", "is_rail_face_y",
            "zc_S2_l3_4km_x", "zc_S2_l3_4km_y",
        ) if key in mesh_carved},
    )


def _lsg_static_features(mesh_fine: dict, mesh_300: dict, active_fp: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    z_300 = mesh_300["dem_S0"].astype(np.float32)
    z_150 = mesh_fine["dem_S0"].astype(np.float32)
    elev_gap_2d = (z_300.repeat(2, axis=0).repeat(2, axis=1) - z_150).astype(np.float32)

    static_names = [
        "dem_bare", "hand", "slope", "twi", "dist_river", "manning",
        "west_exp", "west_ql1a", "culv_dens", "signed_exp",
        "railway_mask", "ql25_ql29_mask", "tpi", "lat", "lon",
    ]
    static_feats_v3 = np.column_stack(
        [mesh_fine[k][active_fp] for k in static_names] + [elev_gap_2d[active_fp]]
    ).astype(np.float32)
    return elev_gap_2d, static_feats_v3


def _compute_lsg_v3_and_domain_arrays(sim_mod, mod20, mesh_fine_v2: dict, mesh_carved_300: dict, active_fp: np.ndarray,
                                     mesh_fine_c4: dict, mesh_300_c4: dict) -> dict[str, np.ndarray]:
    from affine import Affine
    from rasterio.features import rasterize
    from scipy import ndimage
    from shapely.geometry import shape
    from shapely.ops import transform as shp_transform

    elev_gap_2d, static_feats_v3 = _lsg_static_features(mesh_fine_v2, mesh_carved_300, active_fp)
    elev_gap_c4_2d, static_feats_v3_c4 = _lsg_static_features(mesh_fine_c4, mesh_300_c4, active_fp)

    fp = mesh_fine_v2["dem_bare"] < 25.0
    no_bc = mesh_fine_v2["bc_mask"] == 0
    emb_ql1a = np.where((mesh_fine_v2["ql1a_mask"] == 1) & fp & no_bc, 1.8, 0.0).astype(np.float32)
    emb_rail = mesh_fine_v2["emb_rail"].astype(np.float32)
    emb_ql25 = mesh_fine_v2["emb_ql25_29"].astype(np.float32)
    emb_exp = np.where((mesh_fine_v2["exp_mask"] == 1) & fp & no_bc, 3.5, 0.0).astype(np.float32)

    emb_s0 = np.zeros_like(emb_ql1a, dtype=np.float32)
    emb_s1 = np.maximum.reduce([emb_ql1a, emb_rail, emb_ql25]).astype(np.float32)
    emb_s2 = np.maximum(emb_s1, emb_exp).astype(np.float32)

    west_s0 = np.zeros_like(mesh_fine_v2["west_ql1a"], dtype=np.float32)
    west_s1 = mesh_fine_v2["west_ql1a"].astype(np.float32)
    west_s2 = np.maximum(mesh_fine_v2["west_ql1a"], mesh_fine_v2["west_exp"]).astype(np.float32)

    extras: dict[str, np.ndarray] = {
        "static_feats_v3": static_feats_v3,
        "elev_gap_2d": elev_gap_2d,
        "elev_gap_c4_2d": elev_gap_c4_2d,
        "static_feats_v3_c4": static_feats_v3_c4,
        "emb_S0_2d": emb_s0,
        "emb_S1_2d": emb_s1,
        "emb_S2_2d": emb_s2,
        "west_bar_S0_2d": west_s0,
        "west_bar_S1_2d": west_s1,
        "west_bar_S2_2d": west_s2,
    }
    for sid, emb, west_bar in [(0, emb_s0, west_s0), (1, emb_s1, west_s1), (2, emb_s2, west_s2)]:
        if np.any(emb > 0):
            dist_emb = np.minimum(ndimage.distance_transform_edt(emb <= 0) * 150.0, 5000.0).astype(np.float32)
        else:
            dist_emb = np.full_like(emb, 5000.0, dtype=np.float32)
        emb_m3 = ndimage.uniform_filter(emb, 3, mode="constant").astype(np.float32)
        emb_m9 = ndimage.uniform_filter(emb, 9, mode="constant").astype(np.float32)
        extras[f"barrier_geom_S{sid}"] = np.column_stack([
            emb[active_fp], dist_emb[active_fp], emb_m3[active_fp], emb_m9[active_fp], west_bar[active_fp]
        ]).astype(np.float32)

    # Official Hòa Thịnh commune mask rasterized onto 150 m grid
    H, W = active_fp.shape
    dx = float(mesh_fine_v2["dx"])
    tf = Affine(dx, 0.0, float(mesh_fine_v2["mesh_xmin"]), 0.0, -dx, float(mesh_fine_v2["mesh_ymax"]))
    admin_path = ROOT_XU_LY / "spatial_data" / "hoa_thinh_2025_boundary.geojson"
    if admin_path.exists():
        raw_ht = json.loads(admin_path.read_text(encoding="utf-8"))
        feat = raw_ht["features"][0] if raw_ht.get("type") == "FeatureCollection" else raw_ht
        tr = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:32649", always_xy=True)
        geom_utm = shp_transform(tr.transform, shape(feat["geometry"]))
        ht_mask = rasterize([(geom_utm, 1)], out_shape=(H, W), transform=tf, fill=0, dtype="uint8") > 0
        extras["hoa_thinh_commune_mask"] = (ht_mask & active_fp).astype(bool)
    else:
        extras["hoa_thinh_commune_mask"] = np.zeros((H, W), dtype=bool)

    # Vectorized D8 steepest-descent flow-path catchment draining into CT.01 (matches Script 23)
    dem30, _ = sim_mod.load_tif("dem_bare_30m.tif")
    exp30, _ = sim_mod.load_tif("expressway_mask.tif")
    ct01_target = ndimage.binary_dilation(exp30 > 0, iterations=1)
    h30, w30 = dem30.shape
    z_sm = ndimage.gaussian_filter(dem30.astype(np.float64), sigma=1.0)
    offsets = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
    dists = [math.sqrt(2.0), 1.0, math.sqrt(2.0), 1.0, 1.0, math.sqrt(2.0), 1.0, math.sqrt(2.0)]
    rr, cc = np.indices((h30, w30), dtype=np.int32)
    best_slope = np.zeros((h30, w30), dtype=np.float64)
    next_r, next_c = rr.copy(), cc.copy()
    for (dr, dc), dist in zip(offsets, dists):
        nr = np.clip(rr + dr, 0, h30 - 1)
        nc = np.clip(cc + dc, 0, w30 - 1)
        slp = (z_sm - z_sm[nr, nc]) / dist
        better = slp > best_slope
        best_slope = np.where(better, slp, best_slope)
        next_r = np.where(better, nr, next_r)
        next_c = np.where(better, nc, next_c)
    t_flat = ct01_target.ravel()
    nxt = (next_r * w30 + next_c).ravel()
    idx_flat = np.arange(h30 * w30, dtype=np.int32)
    cur = np.where(t_flat, idx_flat, nxt)
    for _ in range(int(math.ceil(math.log2(200)))):
        cur = cur[cur]
    d8_hits30 = t_flat[cur].reshape(h30, w30)
    d8_hits_150 = sim_mod.pool_any(d8_hits30[sim_mod.R0:sim_mod.R1, sim_mod.C0:sim_mod.C1], 5) > 0
    signed_exp = mesh_fine_v2["signed_exp"]
    extras["d8_connected_w_mask"] = (active_fp & (signed_exp > 0.0) & (signed_exp <= 4000.0) & d8_hits_150).astype(bool)
    return extras


def _compute_surface_water_arrays(sim_mod, mesh_fine: dict) -> dict[str, np.ndarray]:
    """Compute 30 m -> 150 m sub-grid water/sandbar/land fractions and surface_class via hydraulic_common."""
    scripts_dir = str(ROOT_XU_LY / "scripts")
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    hydro = importlib.import_module("hydraulic_common")
    wc30 = sim_mod.load_tif("worldcover_30m_utm49n.tif")[0]
    dr30 = sim_mod.load_tif("dist_to_river_m.tif")[0]
    hand30 = sim_mod.load_tif("hand_m.tif")[0]
    return hydro.compute_surface_water_arrays(
        wc30,
        dr30,
        hand30,
        mesh_fine["dem_bare"],
        mesh_fine["ocean_mask"].astype(bool),
        mesh_fine["perm_water"],
        r0=sim_mod.R0,
        r1=sim_mod.R1,
        c0=sim_mod.C0,
        c1=sim_mod.C1,
    )


def render_permanent_water_tile(sim_mod, mesh_fine: dict) -> dict[str, Any]:
    """Render 30 m permanent inland water (WC 80 + OSM river) and dry riverbed sandbar RGBA PNG."""
    ensure_data_dirs()
    sl = (slice(sim_mod.R0, sim_mod.R1), slice(sim_mod.C0, sim_mod.C1))
    wc_sl = sim_mod.load_tif("worldcover_30m_utm49n.tif")[0][sl]
    dr_sl = sim_mod.load_tif("dist_to_river_m.tif")[0][sl]
    hand_sl = sim_mod.load_tif("hand_m.tif")[0][sl]
    h5, w5 = mesh_fine["dem_bare"].shape[0] * 5, mesh_fine["dem_bare"].shape[1] * 5
    wc_sl = wc_sl[:h5, :w5]
    dr_sl = dr_sl[:h5, :w5]
    hand_sl = hand_sl[:h5, :w5]

    ocean30 = mesh_fine["ocean_mask"].astype(bool).repeat(5, axis=0).repeat(5, axis=1)
    water_inland_30 = ((wc_sl == 80) | (dr_sl == 0)) & (~ocean30)
    sandbar_30 = ((((wc_sl == 60) & (dr_sl <= 300.0) & (hand_sl <= 2.0)) | (wc_sl == 90)) & (~water_inland_30) & (~ocean30))

    w_smooth = ndimage.gaussian_filter(water_inland_30.astype(np.float32), sigma=0.75, mode="nearest")
    s_smooth = ndimage.gaussian_filter(sandbar_30.astype(np.float32), sigma=0.75, mode="nearest")
    w_cov = np.clip((w_smooth - 0.15) / 0.70, 0.0, 1.0)
    w_cov = w_cov * w_cov * (3.0 - 2.0 * w_cov)
    s_cov = np.clip((s_smooth - 0.15) / 0.70, 0.0, 1.0)
    s_cov = s_cov * s_cov * (3.0 - 2.0 * s_cov) * (1.0 - w_cov)

    # Composite water [15, 98, 168, 215] over sandbar [148, 163, 184, 150] without dark fringes
    a_w = w_cov * (215.0 / 255.0)
    a_s = s_cov * (150.0 / 255.0)
    a_out = a_w + a_s * (1.0 - a_w)
    safe_a = np.maximum(a_out, 1e-6)
    r = (15.0 * a_w + 148.0 * a_s * (1.0 - a_w)) / safe_a
    g = (98.0 * a_w + 163.0 * a_s * (1.0 - a_w)) / safe_a
    b = (168.0 * a_w + 184.0 * a_s * (1.0 - a_w)) / safe_a

    vis = a_out > (1.0 / 255.0)
    rgba = np.zeros((h5, w5, 4), dtype=np.uint8)
    # Fill RGB cleanly on transparent edge neighbors to avoid linear-filtering dark halos
    rgba[~vis, 0] = 15
    rgba[~vis, 1] = 98
    rgba[~vis, 2] = 168
    rgba[vis, 0] = np.clip(r[vis], 0.0, 255.0).astype(np.uint8)
    rgba[vis, 1] = np.clip(g[vis], 0.0, 255.0).astype(np.uint8)
    rgba[vis, 2] = np.clip(b[vis], 0.0, 255.0).astype(np.uint8)
    rgba[vis, 3] = np.clip(a_out[vis] * 255.0, 0.0, 255.0).astype(np.uint8)
    _write_rgba_png(rgba, DATA_TILES / "permanent_water_30m.png", (w5, h5), resample=Image.Resampling.BILINEAR)
    return {
        "permanent_water_30m_px": int(water_inland_30.sum()),
        "sandbar_wetland_30m_px": int(sandbar_30.sum()),
    }


def _sync_lsg_weights() -> None:
    results = ROOT_XU_LY / "results"
    pairs = [
        (results / "fastflood_lsg_lgbm.pkl", DATA_WEIGHTS / "webapp_lsg_depth_lgbm.pkl"),
        (results / "fastflood_duration_lgbm.pkl", DATA_WEIGHTS / "webapp_lsg_duration_lgbm.pkl"),
        (results / "fastflood_lsg_v3_wse_12h.pkl", DATA_WEIGHTS / "webapp_lsg_v3_depth_lgbm.pkl"),
        (results / "fastflood_webapp_depth_12h_geom.pkl", DATA_WEIGHTS / "webapp_depth_3state_lgbm.pkl"),
        (results / "fastflood_webapp_duration_12h_geom.pkl", DATA_WEIGHTS / "webapp_duration_3state_lgbm.pkl"),
        (results / "fastflood_lsg_v3_c4_12h.pkl", DATA_WEIGHTS / "webapp_lsg_v3_c4_depth_lgbm.pkl"),
        (results / "fastflood_webapp_depth_12h_c4.pkl", DATA_WEIGHTS / "webapp_depth_3state_c4_lgbm.pkl"),
        (results / "fastflood_webapp_duration_12h_c4.pkl", DATA_WEIGHTS / "webapp_duration_3state_c4_lgbm.pkl"),
    ]
    for src, dst in pairs:
        if src.exists():
            tmp = dst.with_suffix(".tmp.pkl")
            shutil.copy2(src, tmp)
            os.replace(tmp, dst)


def rebuild_full_bundle() -> dict:
    """Full rebuild (~18s): re-grids 150m & 600m bundles, renders 6 SAR + 30m tiles, retrains 3-state models, and syncs JSONs."""
    if not has_external_research_sources():
        return {"mode": "standalone_bundle", "updated": False}

    ensure_data_dirs()
    t0 = time.time()
    scripts_dir = str(ROOT_XU_LY / "scripts")
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    sim_mod = importlib.import_module("07_upgrade_5_gaps_physics_surrogate")
    mod20 = importlib.import_module("20_fullfactors_reruns_and_audit")

    mesh_fine = sim_mod.build_mesh_at_pool(sim_mod.POOL_FINE)
    mesh_fine_v2 = mod20.build_expanded_mesh_at_pool(5)
    mesh_300 = mod20.build_expanded_mesh_at_pool(10)
    mesh_carved_300, mesh_fine_c4, mesh_300_c4 = _build_paper2_meshes(mesh_fine_v2, mesh_300)
    H, W = mesh_fine["dem_bare"].shape
    dx = mesh_fine["dx"]
    active_fp = (
        (mesh_fine["dem_bare"] > 0.35)
        & (mesh_fine["dem_bare"] < 22.0)
        & (~mesh_fine["ocean_mask"])
        & (mesh_fine["perm_water"] == 0)
    )

    static_feats = np.column_stack([
        mesh_fine["dem_bare"][active_fp],
        mesh_fine["hand"][active_fp],
        mesh_fine["slope"][active_fp],
        mesh_fine["twi"][active_fp],
        mesh_fine["dist_river"][active_fp],
        mesh_fine["manning"][active_fp],
        mesh_fine["west_exp"][active_fp],
        mesh_fine["west_ql1a"][active_fp],
        mesh_fine["culv_dens"][active_fp],
        mesh_fine["signed_exp"][active_fp],
    ]).astype(np.float32)

    mesh_corners = _utm_corners_to_lonlat(mesh_fine["mesh_xmin"], mesh_fine["mesh_ymax"], dx, H, W)
    sar_corners = render_sar_tiles()
    patch30_corners = render_nested_30m_tile() or []
    render_permanent_water_tile(sim_mod, mesh_fine)
    water_extras = _compute_surface_water_arrays(sim_mod, mesh_fine)
    lsg_v3_extras = _compute_lsg_v3_and_domain_arrays(
        sim_mod, mod20, mesh_fine_v2, mesh_carved_300, active_fp, mesh_fine_c4, mesh_300_c4,
    )

    _atomic_save_npz(
        DATA_SPATIAL / "webapp_grid_150m.npz",
        dx=np.array([dx], dtype=np.float32),
        mesh_xmin=np.array([mesh_fine["mesh_xmin"]], dtype=np.float64),
        mesh_ymax=np.array([mesh_fine["mesh_ymax"]], dtype=np.float64),
        active_fp=active_fp,
        static_feats=static_feats,
        dem_bare=mesh_fine["dem_bare"],
        dem_S0=mesh_fine["dem_S0"],
        exp_mask=mesh_fine["exp_mask"],
        ql1a_mask=mesh_fine["ql1a_mask"],
        bc_mask=mesh_fine["bc_mask"],
        ocean_mask=mesh_fine["ocean_mask"],
        is_exp_face_x=mesh_fine["is_exp_face_x"].astype(bool),
        signed_exp=mesh_fine["signed_exp"],
        west_exp=mesh_fine["west_exp"],
        west_ql1a=mesh_fine["west_ql1a"],
        lat_grid=mesh_fine["lat"],
        lon_grid=mesh_fine["lon"],
        mesh_corners_lonlat=np.array(mesh_corners, dtype=np.float64),
        sar_corners_lonlat=np.array(sar_corners, dtype=np.float64),
        patch30_corners_lonlat=np.array(patch30_corners, dtype=np.float64),
        **water_extras,
        **lsg_v3_extras,
    )

    _export_coarse_600m_mesh(sim_mod)
    _export_carved_300m_mesh(mesh_carved_300)
    _export_carved_300m_mesh(mesh_300_c4, "webapp_coarse_300m_c4.npz")
    _sync_lsg_weights()

    results = ROOT_XU_LY / "results"
    fast12_d = results / "fastflood_webapp_depth_12h_geom.pkl"
    fast12_t = results / "fastflood_webapp_duration_12h_geom.pkl"
    cache_12h = results / "lhs_180_cache_12h_v3_carved300.npz"

    if fast12_d.exists() and fast12_t.exists():
        pass
    elif cache_12h.exists():
        trainer_12h = importlib.import_module("37_train_fast_lgbm_12h_webapp")
        trainer_12h.main()
        _sync_lsg_weights()
    else:
        with np.load(results / "lhs_180_cache.npz") as cache:
            depth_matrix = cache["depth_matrix"]
            dur_matrix = cache["dur_matrix"]

        sampler = qmc.LatinHypercube(d=3, seed=42)
        u = sampler.random(n=60)
        Q_vals = 1000.0 + u[:, 0] * 19000.0
        R_vals = 50.0 + u[:, 1] * 450.0
        T_vals = 0.5 + u[:, 2] * 1.7

        rng = np.random.default_rng(42)
        corr_mask_act = np.abs(mesh_fine["signed_exp"][active_fp]) <= 5000.0
        corr_idx = np.where(corr_mask_act)[0]
        other_idx = np.where(~corr_mask_act)[0]
        sub_idx = np.concatenate([
            rng.choice(corr_idx, size=min(2400, len(corr_idx)), replace=False),
            rng.choice(other_idx, size=1600, replace=False),
        ])
        sf_sub = static_feats[sub_idx]

        X_list, yh_list, yd_list = [], [], []
        for i in range(60):
            q_i, r_i, t_i = float(Q_vals[i]), float(R_vals[i]), float(T_vals[i])
            for infra_id in (0, 1, 2):
                idx = 3 * i + infra_id
                X_list.append(_build_features(sf_sub, q_i, r_i, t_i, infra_id))
                yh_list.append(depth_matrix[idx, sub_idx])
                yd_list.append(dur_matrix[idx, sub_idx])

        X_tr = np.vstack(X_list)
        depth_model = lgb.LGBMRegressor(
            n_estimators=420, num_leaves=63, max_depth=9, learning_rate=0.055,
            subsample=0.85, colsample_bytree=0.85, random_state=42, n_jobs=-1, verbose=-1
        )
        dur_model = lgb.LGBMRegressor(
            n_estimators=360, num_leaves=63, max_depth=9, learning_rate=0.055,
            subsample=0.85, colsample_bytree=0.85, random_state=42, n_jobs=-1, verbose=-1
        )
        depth_model.fit(X_tr, np.concatenate(yh_list))
        dur_model.fit(X_tr, np.concatenate(yd_list))

        d_tmp = DATA_WEIGHTS / "webapp_depth_3state_lgbm.tmp.pkl"
        d_dst = DATA_WEIGHTS / "webapp_depth_3state_lgbm.pkl"
        joblib.dump({"model": depth_model, "n_features": X_tr.shape[1]}, d_tmp)
        os.replace(d_tmp, d_dst)

        t_tmp = DATA_WEIGHTS / "webapp_duration_3state_lgbm.tmp.pkl"
        t_dst = DATA_WEIGHTS / "webapp_duration_3state_lgbm.pkl"
        joblib.dump({"model": dur_model, "n_features": X_tr.shape[1]}, t_tmp)
        os.replace(t_tmp, t_dst)

    lw = sync_lightweight_assets()
    elapsed = round(time.time() - t0, 2)
    return {"mode": "full", "elapsed_s": elapsed, **lw}


def upgrade_bundle_assets() -> dict:
    """Fast upgrade (~3s) when 3-state weights already exist: adds 600m mesh, 30m patch, 6 SAR tiles & LSG weights."""
    if not has_external_research_sources():
        return {"mode": "standalone_bundle", "updated": False}

    if not (DATA_WEIGHTS / "webapp_depth_3state_lgbm.pkl").exists() or not (DATA_SPATIAL / "webapp_grid_150m.npz").exists():
        return rebuild_full_bundle()

    ensure_data_dirs()
    t0 = time.time()
    scripts_dir = str(ROOT_XU_LY / "scripts")
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    sim_mod = importlib.import_module("07_upgrade_5_gaps_physics_surrogate")
    mod20 = importlib.import_module("20_fullfactors_reruns_and_audit")

    mesh_fine = sim_mod.build_mesh_at_pool(sim_mod.POOL_FINE)
    mesh_fine_v2 = mod20.build_expanded_mesh_at_pool(5)
    mesh_300 = mod20.build_expanded_mesh_at_pool(10)
    mesh_carved_300, mesh_fine_c4, mesh_300_c4 = _build_paper2_meshes(mesh_fine_v2, mesh_300)

    sar_corners = render_sar_tiles()
    patch30_corners = render_nested_30m_tile() or []
    pw_stats = render_permanent_water_tile(sim_mod, mesh_fine)
    water_extras = _compute_surface_water_arrays(sim_mod, mesh_fine)
    _export_coarse_600m_mesh(sim_mod)
    _export_carved_300m_mesh(mesh_carved_300)
    _export_carved_300m_mesh(mesh_300_c4, "webapp_coarse_300m_c4.npz")
    _sync_lsg_weights()

    with np.load(DATA_SPATIAL / "webapp_grid_150m.npz") as existing:
        existing_dict = {k: existing[k] for k in existing.files}
    active_fp = existing_dict["active_fp"].astype(bool)
    lsg_v3_extras = _compute_lsg_v3_and_domain_arrays(
        sim_mod, mod20, mesh_fine_v2, mesh_carved_300, active_fp, mesh_fine_c4, mesh_300_c4,
    )
    existing_dict["is_exp_face_x"] = mesh_fine["is_exp_face_x"].astype(bool)
    existing_dict["ocean_mask"] = mesh_fine["ocean_mask"].astype(bool)
    existing_dict["sar_corners_lonlat"] = np.array(sar_corners, dtype=np.float64)
    existing_dict["patch30_corners_lonlat"] = np.array(patch30_corners, dtype=np.float64)
    existing_dict.update(water_extras)
    existing_dict.update(lsg_v3_extras)
    _atomic_save_npz(DATA_SPATIAL / "webapp_grid_150m.npz", **existing_dict)

    lw = sync_lightweight_assets()
    return {
        **lw,
        **pw_stats,
        "mode": "upgrade_assets",
        "elapsed_s": round(time.time() - t0, 2),
        "hoa_thinh_commune_cells": int(lsg_v3_extras["hoa_thinh_commune_mask"].sum()),
        "d8_connected_w_cells": int(lsg_v3_extras["d8_connected_w_mask"].sum()),
        "lsg_v3_weights_present": (DATA_WEIGHTS / "webapp_lsg_v3_depth_lgbm.pkl").exists(),
    }


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "upgrade"
    if mode == "full":
        res = rebuild_full_bundle()
    elif mode in ("light", "lightweight", "sync"):
        res = sync_lightweight_assets()
    else:
        res = upgrade_bundle_assets()
    print("WEBAPP_BUNDLE_READY:", res)
