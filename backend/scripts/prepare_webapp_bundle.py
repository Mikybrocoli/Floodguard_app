"""
Production WebApp Data & Model Bundle Builder (v3.0).
Supports:
- Standalone operation when external research folders are absent (e.g., inside Docker/prod servers).
- Fast lightweight sync for JSON/GeoJSON/CSV edits with strict RFC-8259 JSON sanitization (no NaN/Inf).
- Upgrade/rebuild of 150m grid, 600m coarse physics mesh, nested 30m hotspot patch, 6 Sentinel-1 SAR tiles,
  and 3-state Pure + LSG-Physics-Guided LightGBM weights.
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
from scipy.stats import qmc

APP_BACKEND = Path(__file__).resolve().parents[1]
ROOT_XU_LY = Path(os.environ["BAHA_RESEARCH_ROOT"]) if os.environ.get("BAHA_RESEARCH_ROOT") else APP_BACKEND.parents[1]

DATA_SPATIAL = APP_BACKEND / "data" / "spatial"
DATA_TILES = APP_BACKEND / "data" / "tiles"
DATA_WEIGHTS = APP_BACKEND / "data" / "weights"


def ensure_data_dirs() -> None:
    for p in (DATA_SPATIAL, DATA_TILES, DATA_WEIGHTS):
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


def render_sar_tiles():
    """Render all 6 Sentinel-1A/1C SAR flood masks (2020, 2021, and 4-stage Nov 2025) to RGBA PNGs."""
    ensure_data_dirs()
    spatial = ROOT_XU_LY / "spatial_data"
    with rasterio.open(spatial / "flood_sar_20201111.tif") as s20:
        m20 = s20.read(1)
        tr = s20.transform
        h, w = m20.shape
    with rasterio.open(spatial / "flood_sar_20211130.tif") as s21:
        m21 = s21.read(1)
    with rasterio.open(spatial / "flood_sar_20251115.tif") as s15:
        m15 = s15.read(1)
    with rasterio.open(spatial / "flood_sar_20251116.tif") as s16:
        m16 = s16.read(1)
    with rasterio.open(spatial / "flood_sar_20251121.tif") as s25:
        m25 = s25.read(1)
    with rasterio.open(spatial / "flood_sar_20251128.tif") as s28:
        m28 = s28.read(1)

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
    a25[(m25 == 1) & (m21 == 0)] = [0, 245, 212, 235]
    _write_rgba_png(a25, DATA_TILES / "sar_20251121.png", out_size)

    a28 = np.zeros((h, w, 4), dtype=np.uint8)
    a28[(m28 == 1) & (m25 == 1)] = [37, 99, 235, 220]
    a28[(m28 == 1) & (m25 == 0)] = [245, 158, 11, 225]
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

    consolidated = _sanitize_json_numbers({
        "branch1_2021_baseline": b1,
        "nov2025_sar_did_shap": n25,
        "five_gaps_physics_surrogate": fg,
        "hydro_meteo": hm,
        "nov2025_satellite_catalog": sat_cat,
        "field_survey_records": field_records,
    })
    _atomic_write_text(
        DATA_SPATIAL / "research_metrics.json",
        json.dumps(consolidated, ensure_ascii=False, indent=2, allow_nan=False),
    )
    return {"mode": "lightweight", "corridors": len(corridor_feats), "field_records": len(field_records)}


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


def _sync_lsg_weights() -> None:
    results = ROOT_XU_LY / "results"
    pairs = [
        (results / "fastflood_lsg_lgbm.pkl", DATA_WEIGHTS / "webapp_lsg_depth_lgbm.pkl"),
        (results / "fastflood_duration_lgbm.pkl", DATA_WEIGHTS / "webapp_lsg_duration_lgbm.pkl"),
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

    mesh_fine = sim_mod.build_mesh_at_pool(sim_mod.POOL_FINE)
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
    )

    _export_coarse_600m_mesh(sim_mod)
    _sync_lsg_weights()

    with np.load(ROOT_XU_LY / "results" / "lhs_180_cache.npz") as cache:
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

    mesh_fine = sim_mod.build_mesh_at_pool(sim_mod.POOL_FINE)
    sar_corners = render_sar_tiles()
    patch30_corners = render_nested_30m_tile() or []
    _export_coarse_600m_mesh(sim_mod)
    _sync_lsg_weights()

    with np.load(DATA_SPATIAL / "webapp_grid_150m.npz") as existing:
        existing_dict = {k: existing[k] for k in existing.files}
    existing_dict["is_exp_face_x"] = mesh_fine["is_exp_face_x"].astype(bool)
    existing_dict["sar_corners_lonlat"] = np.array(sar_corners, dtype=np.float64)
    existing_dict["patch30_corners_lonlat"] = np.array(patch30_corners, dtype=np.float64)
    _atomic_save_npz(DATA_SPATIAL / "webapp_grid_150m.npz", **existing_dict)

    lw = sync_lightweight_assets()
    return {**lw, "mode": "upgrade_assets", "elapsed_s": round(time.time() - t0, 2)}


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "upgrade"
    if mode == "full":
        res = rebuild_full_bundle()
    else:
        res = upgrade_bundle_assets()
    print("WEBAPP_BUNDLE_READY:", res)
