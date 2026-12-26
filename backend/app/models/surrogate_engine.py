"""Production 3-state AI Surrogate & Physics-Guided LSG Hybrid inference engine."""

import base64
from collections import OrderedDict
import io
import json
import os
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
from PIL import Image
import pyproj
from scipy import ndimage

from app.core.config import PHYSICS_MEAN_MS, SPATIAL_DIR, WEIGHTS_DIR, evaluate_operational_alert
from app.models.physics_2d import compute_ct01_lateral_thrust, rasterize_custom_barriers, run_2d_inertial_solver
from app.services import ops_db
from app.schemas.flood import (
    CorridorSegmentStatus,
    CrossSectionPoint,
    CrossSectionResponse,
    CustomBarrierImpactSummary,
    CustomBarrierSpec,
    PointInspectResponse,
    PredictFloodRequest,
    PredictFloodResponse,
)

STATE_TO_ID = {"S0": 0, "S1": 1, "S2": 2}
SURFACE_CLASS_MAP = {
    0: "LAND_FLOODPLAIN",
    1: "PERMANENT_WATER",
    2: "MIXED_WATER_BANK",
    3: "RIVERBED_SANDBAR",
    4: "OCEAN_ESTUARY",
    5: "UPLAND_HIGH",
}
MAX_STATE_CACHE_ENTRIES = 96


def _build_pure_features(static_feats: np.ndarray, q: float, r: float, tide: float, infra_id: int) -> np.ndarray:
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


def _build_lsg_features(
    static_feats: np.ndarray, q: float, r: float, tide: float, infra_id: int, hc_up_vec: np.ndarray
) -> np.ndarray:
    n = static_feats.shape[0]
    b = np.broadcast_to(np.array([q, r, tide, float(infra_id)], dtype=np.float32), (n, 4))
    return np.hstack([b, static_feats, hc_up_vec[:, None].astype(np.float32)])


def _compute_wse_features_v3(
    hc_300: np.ndarray, elev_gap_2d: np.ndarray, active_fp: np.ndarray
) -> Tuple[np.ndarray, np.ndarray]:
    """Exact mirror of script 32 compute_wse_features_2d (11 scale-invariant features on active_fp)."""
    hc_bilin = ndimage.zoom(hc_300, (2, 2), order=1).astype(np.float32)
    hc_lift = hc_300.repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)
    hc_max3 = ndimage.maximum_filter(hc_300, 3).repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)
    hc_min3 = ndimage.minimum_filter(hc_300, 3).repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)
    mean3_c = ndimage.uniform_filter(hc_300, 3)
    hc_mean3 = mean3_c.repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)
    var3_c = np.maximum(0.0, ndimage.uniform_filter(hc_300 ** 2, 3) - mean3_c ** 2)
    hc_std3 = np.sqrt(var3_c).repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)

    gy, gx = np.gradient(hc_300)
    hc_grad_x = gx.repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)
    hc_grad_y = gy.repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)
    wet_frac3 = ndimage.uniform_filter((hc_300 > 0.02).astype(np.float32), 3).repeat(2, axis=0).repeat(2, axis=1).astype(np.float32)

    h_hydro_local = np.where(
        hc_lift > 0.02,
        np.clip(hc_lift + np.clip(elev_gap_2d, -2.5, 2.5), 0.0, hc_max3 + 2.5),
        0.0,
    ).astype(np.float32)
    hc_bilin_minus_lift = (hc_bilin - hc_lift).astype(np.float32)

    wse_mat = np.column_stack([
        hc_bilin[active_fp],
        hc_lift[active_fp],
        h_hydro_local[active_fp],
        hc_bilin_minus_lift[active_fp],
        hc_max3[active_fp],
        hc_min3[active_fp],
        hc_mean3[active_fp],
        hc_std3[active_fp],
        hc_grad_x[active_fp],
        hc_grad_y[active_fp],
        wet_frac3[active_fp],
    ]).astype(np.float32)
    return wse_mat, hc_bilin[active_fp].astype(np.float32)


def _encode_rgba_data_url(rgba: np.ndarray, upscale: bool = True) -> str:
    h, w, _ = rgba.shape
    img = Image.fromarray(rgba, mode="RGBA")
    if upscale:
        img = img.resize((w * 2, h * 2), resample=Image.Resampling.BILINEAR)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _colorize_depth(h_grid: np.ndarray) -> str:
    h, w = h_grid.shape
    h_src = np.maximum(np.asarray(h_grid, dtype=np.float32), 0.0)
    h_up = np.asarray(
        Image.fromarray(h_src, mode="F").resize((w * 2, h * 2), resample=Image.Resampling.BILINEAR),
        dtype=np.float32,
    )
    t = np.clip((h_up - 0.12) / 3.5, 0.0, 1.0)
    r = np.where(t < 0.5, 56 - 54 * (t / 0.5), 2 + 122 * ((t - 0.5) / 0.5))
    g = np.where(t < 0.5, 189 - 90 * (t / 0.5), 99 - 41 * ((t - 0.5) / 0.5))
    b = np.where(t < 0.5, 248 - 30 * (t / 0.5), 218 + 19 * ((t - 0.5) / 0.5))
    edge = np.clip((h_up - 0.06) / 0.10, 0.0, 1.0)
    edge = edge * edge * (3.0 - 2.0 * edge)
    alpha = np.clip((125.0 + 115.0 * t) * edge, 0.0, 240.0)
    vis = alpha >= 1.0
    rgba = np.zeros((h * 2, w * 2, 4), dtype=np.uint8)
    rgba[~vis, 0] = 56
    rgba[~vis, 1] = 189
    rgba[~vis, 2] = 248
    rgba[vis, 0] = r[vis].astype(np.uint8)
    rgba[vis, 1] = g[vis].astype(np.uint8)
    rgba[vis, 2] = b[vis].astype(np.uint8)
    rgba[vis, 3] = alpha[vis].astype(np.uint8)
    return _encode_rgba_data_url(rgba, upscale=False)


def _colorize_delta_h(dh_grid: np.ndarray, valid_mask: np.ndarray) -> str:
    h, w = dh_grid.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    pos = valid_mask & (dh_grid >= 0.03)
    neg = valid_mask & (dh_grid <= -0.03)

    tp = np.clip((dh_grid - 0.03) / 0.42, 0.0, 1.0)
    rgba[pos, 0] = (245 - 25 * tp[pos]).astype(np.uint8)
    rgba[pos, 1] = (158 - 120 * tp[pos]).astype(np.uint8)
    rgba[pos, 2] = (11 + 27 * tp[pos]).astype(np.uint8)
    rgba[pos, 3] = (145 + 95 * tp[pos]).astype(np.uint8)

    tn = np.clip((-dh_grid - 0.03) / 0.35, 0.0, 1.0)
    rgba[neg, 0] = (56 - 27 * tn[neg]).astype(np.uint8)
    rgba[neg, 1] = (189 - 60 * tn[neg]).astype(np.uint8)
    rgba[neg, 2] = (248 - 32 * tn[neg]).astype(np.uint8)
    rgba[neg, 3] = (130 + 85 * tn[neg]).astype(np.uint8)
    return _encode_rgba_data_url(rgba)


def _colorize_duration(dur_grid: np.ndarray) -> str:
    h, w = dur_grid.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    wet = dur_grid >= 0.25
    t = np.clip((dur_grid - 0.25) / 11.5, 0.0, 1.0)
    rgba[wet, 0] = (250 - 97 * t[wet]).astype(np.uint8)
    rgba[wet, 1] = (204 - 177 * t[wet]).astype(np.uint8)
    rgba[wet, 2] = (21 + 6 * t[wet]).astype(np.uint8)
    rgba[wet, 3] = (135 + 105 * t[wet]).astype(np.uint8)
    return _encode_rgba_data_url(rgba)


class SurrogateEngine:
    def __init__(self) -> None:
        with np.load(SPATIAL_DIR / "webapp_grid_150m.npz") as grid:
            self.dx = float(grid["dx"][0])
            self.mesh_xmin = float(grid["mesh_xmin"][0])
            self.mesh_ymax = float(grid["mesh_ymax"][0])
            self.active_fp = grid["active_fp"].astype(bool)
            self.static_feats = grid["static_feats"].astype(np.float32)
            self.dem_bare = grid["dem_bare"].astype(np.float32)
            self.dem_S0 = grid["dem_S0"].astype(np.float32)
            self.exp_mask = grid["exp_mask"].astype(np.uint8)
            self.ql1a_mask = grid["ql1a_mask"].astype(np.uint8)
            self.bc_mask = grid["bc_mask"].astype(np.uint8)
            self.signed_exp = grid["signed_exp"].astype(np.float32)
            self.lat_grid = grid["lat_grid"].astype(np.float32)
            self.lon_grid = grid["lon_grid"].astype(np.float32)
            self.mesh_corners_lonlat = grid["mesh_corners_lonlat"].tolist()
            self.sar_corners_lonlat = grid["sar_corners_lonlat"].tolist()
            self.patch30_corners_lonlat = (
                grid["patch30_corners_lonlat"].tolist() if "patch30_corners_lonlat" in grid.files else []
            )
            if "is_exp_face_x" in grid.files:
                self.is_exp_face_x = grid["is_exp_face_x"].astype(bool)
            else:
                emb_exp = np.where((self.exp_mask == 1) & (self.dem_bare < 25.0) & (self.bc_mask == 0), 3.5, 0.0)
                self.is_exp_face_x = (emb_exp[:, :-1] > 0) | (emb_exp[:, 1:] > 0)

            self.static_feats_v3: Optional[np.ndarray] = (
                grid["static_feats_v3"].astype(np.float32) if "static_feats_v3" in grid.files else None
            )
            self.elev_gap_2d: Optional[np.ndarray] = (
                grid["elev_gap_2d"].astype(np.float32) if "elev_gap_2d" in grid.files else None
            )
            self.barrier_geom_by_state: Dict[str, np.ndarray] = {}
            self.emb_2d_by_state: Dict[str, np.ndarray] = {}
            self.west_bar_2d_by_state: Dict[str, np.ndarray] = {}
            for st in ("S0", "S1", "S2"):
                if f"barrier_geom_{st}" in grid.files:
                    self.barrier_geom_by_state[st] = grid[f"barrier_geom_{st}"].astype(np.float32)
                if f"emb_{st}_2d" in grid.files:
                    self.emb_2d_by_state[st] = grid[f"emb_{st}_2d"].astype(np.float32)
                if f"west_bar_{st}_2d" in grid.files:
                    self.west_bar_2d_by_state[st] = grid[f"west_bar_{st}_2d"].astype(np.float32)
            self.hoa_thinh_commune_mask: Optional[np.ndarray] = (
                grid["hoa_thinh_commune_mask"].astype(bool) if "hoa_thinh_commune_mask" in grid.files else None
            )
            self.d8_connected_w_mask: Optional[np.ndarray] = (
                grid["d8_connected_w_mask"].astype(bool) if "d8_connected_w_mask" in grid.files else None
            )
            self.ocean_mask: np.ndarray = (
                grid["ocean_mask"].astype(bool) if "ocean_mask" in grid.files else (self.dem_bare <= 0.35)
            )
            shape_hw = self.dem_bare.shape
            self.wc80_frac: np.ndarray = (
                grid["wc80_frac"].astype(np.float32) if "wc80_frac" in grid.files else np.zeros(shape_hw, dtype=np.float32)
            )
            self.osm_river_frac: np.ndarray = (
                grid["osm_river_frac"].astype(np.float32) if "osm_river_frac" in grid.files else np.zeros(shape_hw, dtype=np.float32)
            )
            self.sandbar_frac: np.ndarray = (
                grid["sandbar_frac"].astype(np.float32) if "sandbar_frac" in grid.files else np.zeros(shape_hw, dtype=np.float32)
            )
            self.wetland_frac: np.ndarray = (
                grid["wetland_frac"].astype(np.float32) if "wetland_frac" in grid.files else np.zeros(shape_hw, dtype=np.float32)
            )
            self.land_frac: np.ndarray = (
                grid["land_frac"].astype(np.float32) if "land_frac" in grid.files else np.ones(shape_hw, dtype=np.float32)
            )
            self.surface_class: np.ndarray = (
                grid["surface_class"].astype(np.uint8)
                if "surface_class" in grid.files
                else np.where(self.active_fp, 0, np.where(self.ocean_mask, 4, 5)).astype(np.uint8)
            )

        self.H, self.W = self.dem_bare.shape
        self.cell_area_km2 = (self.dx * self.dx) / 1e6
        inland_fp_box = (~self.ocean_mask) & (self.dem_bare > 0.35) & (self.dem_bare < 22.0)
        self.permanent_water_wc80_inland_km2 = round(float(self.wc80_frac[inland_fp_box].sum() * self.cell_area_km2), 2)
        self.permanent_water_osm_river_km2 = round(float(self.osm_river_frac[inland_fp_box].sum() * self.cell_area_km2), 2)
        self.permanent_water_inland_km2 = round(
            float((self.wc80_frac[inland_fp_box] + self.osm_river_frac[inland_fp_box]).sum() * self.cell_area_km2), 2
        )
        self.permanent_water_upland_km2 = round(
            float(self.wc80_frac[(~self.ocean_mask) & (self.dem_bare >= 22.0)].sum() * self.cell_area_km2), 2
        )
        self.ocean_area_km2 = round(float(self.ocean_mask.sum() * self.cell_area_km2), 2)
        pw_excluded = inland_fp_box & (~self.active_fp)
        self.mixed_bank_excluded_land_km2 = round(float((1.0 - self.wc80_frac[pw_excluded]).sum() * self.cell_area_km2), 2)
        self.flood_display_mask = self.active_fp & (self.land_frac >= 0.5)

        self.coarse_mesh: Optional[Dict[str, Any]] = None
        coarse_path = SPATIAL_DIR / "webapp_coarse_600m.npz"
        if coarse_path.exists():
            with np.load(coarse_path) as cm:
                self.coarse_mesh = {
                    k: (float(cm[k][0]) if k in ("dx", "mesh_xmin", "mesh_ymax") else cm[k])
                    for k in cm.files
                }

        self.coarse_300m_mesh: Optional[Dict[str, Any]] = None
        coarse300_path = SPATIAL_DIR / "webapp_coarse_300m_carved.npz"
        if coarse300_path.exists():
            with np.load(coarse300_path) as cm3:
                self.coarse_300m_mesh = {
                    k: (float(cm3[k][0]) if k in ("dx", "mesh_xmin", "mesh_ymax") else cm3[k])
                    for k in cm3.files
                }

        self.patch30: Optional[Dict[str, Any]] = None
        p30_path = SPATIAL_DIR / "nested_30m_patch.npz"
        if p30_path.exists():
            with np.load(p30_path) as p30:
                self.patch30 = {
                    "dx": float(p30["dx"][0]),
                    "xmin": float(p30["xmin"][0]),
                    "ymax": float(p30["ymax"][0]),
                    "dh30": p30["dh30"].astype(np.float32),
                    "dem30": p30["dem30"].astype(np.float32),
                }
                if not self.patch30_corners_lonlat and "corners_lonlat" in p30.files:
                    self.patch30_corners_lonlat = p30["corners_lonlat"].tolist()

        self.west_zone = self.active_fp & (self.signed_exp > 0) & (self.signed_exp <= 5000.0)
        self.southern_west_strip = self.active_fp & (self.lat_grid < 13.00) & (self.signed_exp > 0) & (self.signed_exp <= 6000.0)
        self.hoa_thinh_west = self.southern_west_strip
        self.road_fp = self.active_fp & ((self.exp_mask == 1) | (self.ql1a_mask == 1) | (self.bc_mask == 1))
        self.lat_row_means = self.lat_grid.mean(axis=1)
        self._wgs_to_utm = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:32649", always_xy=True)

        self.segment_masks = {
            "Cao tốc CT.01 — Bắc Tuy An": self.active_fp & (self.exp_mask == 1) & (self.lat_grid >= 13.075),
            "Cao tốc CT.01 — Phú Hòa (Sông Ba)": self.active_fp & (self.exp_mask == 1) & (self.lat_grid >= 13.025) & (self.lat_grid < 13.075),
            "Cao tốc CT.01 — Tây Hòa (Hòa Thịnh)": self.active_fp & (self.exp_mask == 1) & (self.lat_grid >= 12.975) & (self.lat_grid < 13.025),
            "Cao tốc CT.01 — Đông Hòa (Bàn Thạch)": self.active_fp & (self.exp_mask == 1) & (self.lat_grid < 12.975),
            "Quốc lộ 1A (Hành lang Bắc – Nam)": self.active_fp & (self.ql1a_mask == 1),
        }

        depth_bundle = joblib.load(WEIGHTS_DIR / "webapp_depth_3state_lgbm.pkl")
        dur_bundle = joblib.load(WEIGHTS_DIR / "webapp_duration_3state_lgbm.pkl")
        self.depth_model = depth_bundle["model"]
        self.dur_model = dur_bundle["model"]
        self.depth_schema = str(depth_bundle.get("schema", "pure_legacy_8h"))
        self.dur_schema = str(dur_bundle.get("schema", "pure_legacy_8h"))
        self.low_flow_power = int(depth_bundle.get("low_flow_power", 2))
        for _tag, _mdl, _schema in (
            ("depth", self.depth_model, self.depth_schema),
            ("dur", self.dur_model, self.dur_schema),
        ):
            if _schema == "pure_geom_12h":
                if self.static_feats_v3 is None or len(self.barrier_geom_by_state) != 3:
                    raise RuntimeError(f"Model '{_tag}' uses pure_geom_12h but webapp_grid_150m.npz lacks static_feats_v3 or 3 barrier_geom states")
                _nf = getattr(_mdl, "n_features_in_", 25)
                if _nf != 25:
                    raise RuntimeError(f"Model '{_tag}' pure_geom_12h expected 25 features, got {_nf}")

        lsg_d_path = WEIGHTS_DIR / "webapp_lsg_depth_lgbm.pkl"
        lsg_t_path = WEIGHTS_DIR / "webapp_lsg_duration_lgbm.pkl"
        lsg_v3_path = WEIGHTS_DIR / "webapp_lsg_v3_depth_lgbm.pkl"
        self.lsg_depth_model = joblib.load(lsg_d_path)["model"] if lsg_d_path.exists() else None
        self.lsg_dur_model = joblib.load(lsg_t_path)["model"] if lsg_t_path.exists() else None
        self.lsg_v3_depth_model = joblib.load(lsg_v3_path)["model"] if lsg_v3_path.exists() else None
        lgbm_threads_raw = os.getenv("BAHA_LGBM_THREADS", "").strip()
        if lgbm_threads_raw.isdigit() and int(lgbm_threads_raw) > 0:
            lgbm_threads = int(lgbm_threads_raw)
            for mdl in (self.depth_model, self.dur_model, self.lsg_depth_model, self.lsg_dur_model, self.lsg_v3_depth_model):
                if mdl is not None and hasattr(mdl, "set_params"):
                    mdl.set_params(n_jobs=lgbm_threads)
        self.lsg_v3_available = bool(
            self.coarse_300m_mesh is not None
            and self.lsg_v3_depth_model is not None
            and self.static_feats_v3 is not None
            and self.elev_gap_2d is not None
            and len(self.barrier_geom_by_state) == 3
        )
        self.lsg_available = bool(
            self.lsg_v3_available
            or (self.coarse_mesh is not None and self.lsg_depth_model is not None and self.lsg_dur_model is not None)
        )
        self.lsg_version = "lsg_v3_carved_300m_12h" if self.lsg_v3_available else "lsg_v1_600m_8h"

        self.research_metrics = json.loads((SPATIAL_DIR / "research_metrics.json").read_text(encoding="utf-8"))
        _v3_cpu_ms = self.research_metrics.get("lsg_v3_benchmark", {}).get("metadata", {}).get("cpu_mean_fine_150m_ms")
        self.physics_mean_ms = float(_v3_cpu_ms) if isinstance(_v3_cpu_ms, (int, float)) and _v3_cpu_ms > 0 else PHYSICS_MEAN_MS
        self.retrofit_designs: Dict[str, List[float]] = {}
        pareto_all = self.research_metrics.get("five_gaps_physics_surrogate", {}).get(
            "gap_E_pareto_retrofitting_Q16100", {}
        ).get("all_verified_150m_designs", [])
        for d in pareto_all:
            if "design_id" in d and "seg_alphas" in d:
                self.retrofit_designs[d["design_id"]] = [float(x) for x in d["seg_alphas"]]
        culv_12h = self.research_metrics.get("culvert_12h_warmstart", {}).get("part1_12h_q18133", [])
        for d in culv_12h:
            did = d.get("design")
            als = d.get("alphas")
            if did and isinstance(als, list) and len(als) == 4:
                self.retrofit_designs[str(did)] = [float(x) for x in als]

        self.geo_layers: Dict[str, Any] = {}
        for lname in ("corridors", "bridges_culverts", "survey_checkpoints"):
            self.geo_layers[lname] = json.loads((SPATIAL_DIR / f"{lname}.geojson").read_text(encoding="utf-8"))
        admin_path = SPATIAL_DIR / "admin_boundaries.geojson"
        if admin_path.exists():
            self.geo_layers["admin_boundaries"] = json.loads(admin_path.read_text(encoding="utf-8"))

        self._cache_lock = threading.Lock()
        self._state_cache: OrderedDict[tuple, Tuple[np.ndarray, np.ndarray, float]] = OrderedDict()

        # Warm up LightGBM thread pool once at startup (per-model feature schema)
        _wd = (
            self._build_pure_geom_12h_features(5000.0, 200.0, 1.6, "S2", row_slice=slice(0, 32))
            if self.depth_schema == "pure_geom_12h"
            else _build_pure_features(self.static_feats[:32], 5000.0, 200.0, 1.6, 2)
        )
        _wt = (
            _wd
            if self.dur_schema == self.depth_schema
            else (
                self._build_pure_geom_12h_features(5000.0, 200.0, 1.6, "S2", row_slice=slice(0, 32))
                if self.dur_schema == "pure_geom_12h"
                else _build_pure_features(self.static_feats[:32], 5000.0, 200.0, 1.6, 2)
            )
        )
        _ = self.depth_model.predict(_wd)
        _ = self.dur_model.predict(_wt)
        if self.lsg_v3_available and self.lsg_v3_depth_model is not None and self.static_feats_v3 is not None:
            w_dyn = np.broadcast_to(np.array([200.0, 1.6, 0.72], dtype=np.float32), (32, 3))
            w_bg = self.barrier_geom_by_state["S2"][:32]
            w_wse = np.zeros((32, 11), dtype=np.float32)
            _ = self.lsg_v3_depth_model.predict(np.hstack([w_dyn, self.static_feats_v3[:32], w_bg, w_wse]))
        elif self.lsg_available and self.lsg_depth_model is not None:
            _ = self.lsg_depth_model.predict(
                _build_lsg_features(self.static_feats[:32], 5000.0, 200.0, 1.6, 2, np.zeros(32, dtype=np.float32))
            )

    def _build_pure_geom_12h_features(
        self,
        q: float,
        r: float,
        tide: float,
        state: str,
        row_slice: Optional[slice] = None,
        cr: float = 0.72,
    ) -> np.ndarray:
        assert self.static_feats_v3 is not None
        sf = self.static_feats_v3[row_slice] if row_slice is not None else self.static_feats_v3
        bg = self.barrier_geom_by_state[state][row_slice] if row_slice is not None else self.barrier_geom_by_state[state]
        dyn = np.broadcast_to(np.array([q, r, tide, cr], dtype=np.float32), (sf.shape[0], 4))
        return np.hstack([dyn, sf, bg]).astype(np.float32)

    def _resolve_engineering_params(
        self,
        infra_state: str,
        culvert_alpha: float,
        retrofit_design_id: Optional[str],
        seg_alphas: Optional[List[float]],
    ) -> Tuple[float, Optional[Tuple[float, ...]], Optional[str]]:
        eff_alpha = round(float(culvert_alpha), 4)
        resolved_seg: Optional[Tuple[float, ...]] = None
        resolved_design: Optional[str] = None

        if infra_state == "S2":
            if seg_alphas is not None and len(seg_alphas) == 4:
                resolved_seg = tuple(round(float(x), 4) for x in seg_alphas)
                resolved_design = retrofit_design_id or "CUSTOM"
            elif retrofit_design_id == "FIELD_VERIFIED":
                cal = ops_db.compute_field_calibration_profile()
                if cal["n_verified_surveys"] > 0:
                    resolved_seg = tuple(float(x) for x in cal["seg_alphas"])
                    resolved_design = "FIELD_VERIFIED"
            elif retrofit_design_id and retrofit_design_id in self.retrofit_designs:
                resolved_seg = tuple(self.retrofit_designs[retrofit_design_id])
                resolved_design = retrofit_design_id
                if retrofit_design_id == "P-01":
                    resolved_seg = None
                    eff_alpha = 0.06
        return eff_alpha, resolved_seg, resolved_design

    def _predict_single_state(
        self,
        q: float,
        r: float,
        tide: float,
        state: str,
        mode_used: str,
        culvert_alpha: float,
        seg_alphas: Optional[Tuple[float, ...]],
        rain4_key: Optional[Tuple[float, ...]],
        custom_barriers: Optional[List[CustomBarrierSpec]],
        barriers_key: Optional[tuple],
    ) -> Tuple[np.ndarray, np.ndarray, float]:
        r_eff = float(np.mean(rain4_key)) if (mode_used == "lsg_hybrid" and rain4_key is not None) else float(r)
        is_dry_forcing = (q <= 1.0) and (r_eff <= 0.1) and (rain4_key is None or max(rain4_key) <= 0.1)
        norm_alpha = 0.06 if (state not in ("S1", "S2") or abs(culvert_alpha - 0.06) <= 1e-4) else round(float(culvert_alpha), 4)
        norm_seg = seg_alphas if state == "S2" else None
        norm_rain4 = rain4_key if mode_used == "lsg_hybrid" else None
        norm_barriers = barriers_key if mode_used == "lsg_hybrid" else None

        state_key = (
            round(float(q), 1),
            round(float(r_eff), 1),
            round(float(tide), 2),
            state,
            mode_used,
            norm_alpha,
            norm_seg,
            norm_rain4,
            norm_barriers,
        )
        with self._cache_lock:
            cached = self._state_cache.get(state_key)
            if cached is not None:
                self._state_cache.move_to_end(state_key)
                return cached

        state_id = STATE_TO_ID[state]
        t0 = time.perf_counter()
        if mode_used == "lsg_hybrid" and self.lsg_v3_available and self.coarse_300m_mesh is not None and self.lsg_v3_depth_model is not None and self.static_feats_v3 is not None and self.elev_gap_2d is not None:
            hc_300, dur_300, _ = run_2d_inertial_solver(
                self.coarse_300m_mesh,
                q,
                r_eff,
                tide,
                infra_state=state,
                sim_hours=12.0,
                culvert_alpha=norm_alpha,
                seg_alphas=norm_seg,
                dt_max=18.0,
                downstream_rain_4zones_mm=norm_rain4,
                custom_barriers=custom_barriers,
                runoff_coeff=0.72,
                dynamic_tide=True,
                rain_rate_per_24h=True,
            )
            wse_mat, hc_bilin_v = _compute_wse_features_v3(hc_300, self.elev_gap_2d, self.active_fp)
            if custom_barriers and state in self.emb_2d_by_state and state in self.west_bar_2d_by_state:
                fine_meta = {
                    "dem_bare": self.dem_bare,
                    "dx": self.dx,
                    "mesh_xmin": self.mesh_xmin,
                    "mesh_ymax": self.mesh_ymax,
                    "ocean_mask": self.dem_bare <= 0.0,
                }
                c_mask150, c_rise150, _, _ = rasterize_custom_barriers(fine_meta, custom_barriers)
                emb_dyn = np.maximum(self.emb_2d_by_state[state], np.where(c_mask150, c_rise150, 0.0)).astype(np.float32)
                dist_emb = (
                    np.minimum(ndimage.distance_transform_edt(emb_dyn <= 0) * self.dx, 5000.0).astype(np.float32)
                    if np.any(emb_dyn > 0)
                    else np.full_like(emb_dyn, 5000.0, dtype=np.float32)
                )
                emb_m3 = ndimage.uniform_filter(emb_dyn, 3, mode="constant").astype(np.float32)
                emb_m9 = ndimage.uniform_filter(emb_dyn, 9, mode="constant").astype(np.float32)
                b_geom = np.column_stack([
                    emb_dyn[self.active_fp],
                    dist_emb[self.active_fp],
                    emb_m3[self.active_fp],
                    emb_m9[self.active_fp],
                    self.west_bar_2d_by_state[state][self.active_fp],
                ]).astype(np.float32)
            else:
                b_geom = self.barrier_geom_by_state[state]

            z_300 = self.coarse_300m_mesh["dem_S0"].astype(np.float32)
            wse_lift = (z_300 + hc_300).repeat(2, axis=0).repeat(2, axis=1)
            wet300_lift = (hc_300 > 0.02).repeat(2, axis=0).repeat(2, axis=1)
            h_hydro_v = np.where(wet300_lift, np.maximum(0.0, wse_lift - self.dem_S0), 0.0).astype(np.float32)[self.active_fp]
            r_peak_eff = max(norm_rain4) if norm_rain4 is not None else r_eff

            if is_dry_forcing:
                h_v = h_hydro_v
            elif q < 1000.0 and r_peak_eff < 50.0:
                w = float(np.clip(max((q - 800.0) / 200.0, (r_peak_eff - 30.0) / 20.0), 0.0, 1.0))
                if w <= 0.0:
                    h_v = h_hydro_v
                else:
                    dyn = np.broadcast_to(np.array([r_eff, tide, 0.72], dtype=np.float32), (self.static_feats_v3.shape[0], 3))
                    X_v3 = np.hstack([dyn, self.static_feats_v3, b_geom, wse_mat])
                    h_lsg = np.clip(hc_bilin_v + self.lsg_v3_depth_model.predict(X_v3), 0.0, None).astype(np.float32)
                    h_v = ((1.0 - w) * h_hydro_v + w * h_lsg).astype(np.float32)
            else:
                dyn = np.broadcast_to(np.array([r_eff, tide, 0.72], dtype=np.float32), (self.static_feats_v3.shape[0], 3))
                X_v3 = np.hstack([dyn, self.static_feats_v3, b_geom, wse_mat])
                h_v = np.clip(hc_bilin_v + self.lsg_v3_depth_model.predict(X_v3), 0.0, None).astype(np.float32)
            dur_up = ndimage.zoom(dur_300, (2, 2), order=1).astype(np.float32)[self.active_fp]
            d_v = np.where(h_v < 0.05, 0.0, np.clip(dur_up, 0.0, 12.0)).astype(np.float32)
            inf_ms = (time.perf_counter() - t0) * 1000.0
        elif (
            mode_used == "lsg_hybrid"
            and self.coarse_mesh is not None
            and self.lsg_depth_model is not None
            and self.lsg_dur_model is not None
        ):
            Hc, Wc = self.coarse_mesh["dem_bare"].shape
            zf = (self.H / Hc, self.W / Wc)
            hc, _, _ = run_2d_inertial_solver(
                self.coarse_mesh,
                q,
                r_eff,
                tide,
                infra_state=state,
                sim_hours=8.0,
                culvert_alpha=norm_alpha,
                seg_alphas=norm_seg,
                dt_max=24.0,
                downstream_rain_4zones_mm=norm_rain4,
                custom_barriers=custom_barriers,
            )
            hc_up = ndimage.zoom(hc, zf, order=1).astype(np.float32)[self.active_fp]
            X_lsg = _build_lsg_features(self.static_feats, q, r_eff, tide, state_id, hc_up)
            # Paper 2 post-lock finding: avoid clamping dry 600 m parents (LSG_raw recovers overbank storage)
            if is_dry_forcing:
                h_v = np.clip(hc_up, 0.0, None).astype(np.float32)
            else:
                h_v = np.clip(hc_up + self.lsg_depth_model.predict(X_lsg), 0.0, None).astype(np.float32)
            d_v = np.where(
                h_v < 0.05, 0.0, np.clip(self.lsg_dur_model.predict(X_lsg), 0.0, 12.0)
            ).astype(np.float32)
            inf_ms = (time.perf_counter() - t0) * 1000.0
        else:
            if is_dry_forcing:
                h_v = np.zeros(self.static_feats.shape[0], dtype=np.float32)
                d_v = np.zeros(self.static_feats.shape[0], dtype=np.float32)
                inf_ms = (time.perf_counter() - t0) * 1000.0
            else:
                depth_schema = getattr(self, "depth_schema", "pure_legacy_8h")
                dur_schema = getattr(self, "dur_schema", "pure_legacy_8h")
                low_pow = int(getattr(self, "low_flow_power", 2))
                X_d = (
                    self._build_pure_geom_12h_features(q, r, tide, state)
                    if depth_schema == "pure_geom_12h"
                    else _build_pure_features(self.static_feats, q, r, tide, state_id)
                )
                X_t = (
                    X_d
                    if dur_schema == depth_schema
                    else (
                        self._build_pure_geom_12h_features(q, r, tide, state)
                        if dur_schema == "pure_geom_12h"
                        else _build_pure_features(self.static_feats, q, r, tide, state_id)
                    )
                )
                if q < 1000.0 and r < 50.0:
                    scale = float(np.clip(max(q / 1000.0, r / 50.0), 0.0, 1.0) ** low_pow)
                    h_v = (np.clip(self.depth_model.predict(X_d), 0.0, None) * scale).astype(np.float32)
                    inf_ms = (time.perf_counter() - t0) * 1000.0
                    d_raw = np.clip(self.dur_model.predict(X_t), 0.0, 12.0) * scale
                    d_v = np.where(h_v < 0.05, 0.0, d_raw).astype(np.float32)
                else:
                    h_v = np.clip(self.depth_model.predict(X_d), 0.0, None).astype(np.float32)
                    inf_ms = (time.perf_counter() - t0) * 1000.0
                    d_v = np.clip(self.dur_model.predict(X_t), 0.0, 12.0).astype(np.float32)

        entry = (h_v, d_v, inf_ms)
        with self._cache_lock:
            self._state_cache[state_key] = entry
            self._state_cache.move_to_end(state_key)
            if len(self._state_cache) > MAX_STATE_CACHE_ENTRIES:
                self._state_cache.popitem(last=False)
        return entry

    def predict_grids(
        self,
        q: float,
        r: float,
        tide: float,
        infra_state: str,
        compare_baseline: str,
        engine_mode: str = "fast_lgbm",
        culvert_alpha: float = 0.06,
        retrofit_design_id: Optional[str] = None,
        seg_alphas: Optional[List[float]] = None,
        downstream_rain_4zones_mm: Optional[List[float]] = None,
        custom_barriers: Optional[List[CustomBarrierSpec]] = None,
    ) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, float, str, float, Optional[str]]:
        eff_alpha, resolved_seg, resolved_design = self._resolve_engineering_params(
            infra_state, culvert_alpha, retrofit_design_id, seg_alphas
        )
        rain4_key = (
            tuple(round(float(x), 1) for x in downstream_rain_4zones_mm)
            if downstream_rain_4zones_mm is not None and len(downstream_rain_4zones_mm) == 4
            else None
        )
        barriers_key = (
            tuple(
                (
                    round(float(b.lat_start), 4),
                    round(float(b.lon_start), 4),
                    round(float(b.lat_end), 4),
                    round(float(b.lon_end), 4),
                    round(float(b.crest_rise_m), 2),
                    round(float(b.culvert_alpha), 3),
                )
                for b in custom_barriers
            )
            if custom_barriers
            else None
        )
        needs_physics = (
            engine_mode == "lsg_hybrid"
            or (infra_state in ("S1", "S2") and abs(eff_alpha - 0.06) > 1e-4)
            or (infra_state == "S2" and resolved_seg is not None)
            or rain4_key is not None
            or barriers_key is not None
        )
        mode_used = "lsg_hybrid" if (needs_physics and self.lsg_available) else "fast_lgbm"

        h_act_v, d_act_v, inf_ms = self._predict_single_state(
            q, r, tide, infra_state, mode_used, eff_alpha, resolved_seg, rain4_key, custom_barriers, barriers_key
        )
        h_base_v, d_base_v, _ = self._predict_single_state(
            q, r, tide, compare_baseline, mode_used, 0.06, None, rain4_key, None, None
        )

        h_act = np.zeros((self.H, self.W), dtype=np.float32)
        h_base = np.zeros((self.H, self.W), dtype=np.float32)
        d_act = np.zeros((self.H, self.W), dtype=np.float32)
        d_base = np.zeros((self.H, self.W), dtype=np.float32)

        h_act[self.active_fp] = h_act_v
        h_base[self.active_fp] = h_base_v
        d_act[self.active_fp] = d_act_v
        d_base[self.active_fp] = d_base_v

        return h_act, h_base, d_act, d_base, inf_ms, mode_used, eff_alpha, resolved_design

    _predict_grids = predict_grids

    def extract_cross_section_from_grids(
        self, h_act: np.ndarray, h_base: np.ndarray, lat_deg: float, infra_state: str, compare_baseline: str
    ) -> CrossSectionResponse:
        row_idx = int(np.argmin(np.abs(self.lat_row_means - lat_deg)))
        actual_lat = float(self.lat_row_means[row_idx])
        ground = self.dem_S0[row_idx, :].copy()
        if infra_state == "S1":
            emb_mask = (self.ql1a_mask[row_idx, :] == 1) & (ground < 25.0) & (self.bc_mask[row_idx, :] == 0)
            ground[emb_mask] += 1.8
        elif infra_state == "S2":
            emb_ql = (self.ql1a_mask[row_idx, :] == 1) & (ground < 25.0) & (self.bc_mask[row_idx, :] == 0)
            emb_ex = (self.exp_mask[row_idx, :] == 1) & (ground < 25.0) & (self.bc_mask[row_idx, :] == 0)
            ground[emb_ql] += 1.8
            ground[emb_ex] += 3.5

        s_act = self.dem_S0[row_idx, :] + h_act[row_idx, :]
        s_base = self.dem_S0[row_idx, :] + h_base[row_idx, :]
        dh_row = h_act[row_idx, :] - h_base[row_idx, :]
        sd_km = self.signed_exp[row_idx, :] / 1000.0
        lons = self.lon_grid[row_idx, :]

        focus = np.where((sd_km >= -7.0) & (sd_km <= 9.0))[0]
        if len(focus) < 10:
            focus = np.arange(0, self.W, 2)

        pts: List[CrossSectionPoint] = []
        max_dh = 0.0
        for c in focus:
            dh_val = float(dh_row[c])
            if dh_val > max_dh and sd_km[c] >= 0:
                max_dh = dh_val
            pts.append(
                CrossSectionPoint(
                    easting_km=round((self.mesh_xmin + (c + 0.5) * self.dx) / 1000.0, 3),
                    lon=round(float(lons[c]), 5),
                    signed_dist_km=round(float(sd_km[c]), 3),
                    ground_m=round(float(ground[c]), 2),
                    stage_base_m=round(float(s_base[c]), 2),
                    stage_active_m=round(float(s_act[c]), 2),
                    delta_h_m=round(dh_val, 3),
                    is_ct01=bool(self.exp_mask[row_idx, c] == 1),
                    is_ql1a=bool(self.ql1a_mask[row_idx, c] == 1),
                )
            )
        return CrossSectionResponse(
            latitude_deg=round(actual_lat, 5),
            infra_state=infra_state,
            compare_baseline=compare_baseline,
            max_delta_h_m=round(max_dh, 3),
            points=pts,
        )

    def predict_scenario(self, req: PredictFloodRequest) -> PredictFloodResponse:
        infra_state = req.infra_state
        if req.infrastructure_active is False and infra_state == "S2":
            infra_state = "S0"

        h_act, h_base, d_act, d_base, inf_ms, mode_used, eff_alpha, active_design = self._predict_grids(
            req.discharge_rate,
            req.rainfall_24h,
            req.tide_level,
            infra_state,
            req.compare_baseline,
            req.engine_mode,
            req.culvert_alpha,
            req.retrofit_design_id,
            req.seg_alphas,
            req.downstream_rain_4zones_mm,
            req.custom_barriers,
        )
        dh = h_act - h_base
        dt_h = d_act - d_base

        custom_summary: Optional[CustomBarrierImpactSummary] = None
        active_coarse_mesh = self.coarse_300m_mesh if self.lsg_v3_available else self.coarse_mesh
        if req.custom_barriers and active_coarse_mesh is not None:
            c_mask_c, _, _, total_len_km = rasterize_custom_barriers(active_coarse_mesh, req.custom_barriers)
            n_cells_coarse = int(c_mask_c.sum())
            coarse_dx = float(active_coarse_mesh.get("dx", 300.0 if self.lsg_v3_available else 600.0))
            rep_factor = max(1, int(round(coarse_dx / self.dx)))
            affected_mask = self.active_fp & (dh >= 0.03)
            aff_area = round(float(affected_mask.sum() * self.cell_area_km2), 2)
            if n_cells_coarse > 0:
                c_mask_150 = np.repeat(np.repeat(c_mask_c, rep_factor, axis=0), rep_factor, axis=1)[: self.H, : self.W]
                near_custom = (
                    self.active_fp
                    & (h_act > 0.05)
                    & (ndimage.distance_transform_edt(~c_mask_150) * self.dx <= 5000.0)
                )
                dh_custom = dh[near_custom] if near_custom.any() else dh[affected_mask]
            else:
                dh_custom = dh[affected_mask]
            custom_summary = CustomBarrierImpactSummary(
                barrier_count=len(req.custom_barriers),
                total_length_km=round(total_len_km, 2),
                rasterized_600m_cells=n_cells_coarse,
                coarse_grid_m=coarse_dx,
                affected_area_km2=aff_area,
                p95_delta_h_m=round(float(np.percentile(dh_custom, 95)), 3) if len(dh_custom) else 0.0,
                max_delta_h_m=round(float(dh_custom.max()), 3) if len(dh_custom) else 0.0,
                barriers=req.custom_barriers,
            )

        wet_act = self.active_fp & (h_act >= 0.15)
        wet_base = self.active_fp & (h_base >= 0.15)
        w_wet = self.west_zone & (h_act > 0.05)
        ht_wet = self.southern_west_strip & (h_act > 0.05)

        dh_w = dh[w_wet]
        dh_ht = dh[ht_wet]
        dt_w = dt_h[self.west_zone & (d_act > 0.05)]
        sws_p95 = round(float(np.percentile(dh_ht, 95)), 3) if len(dh_ht) else 0.0
        d8_p95 = 0.0
        if self.d8_connected_w_mask is not None:
            d8_wet = self.d8_connected_w_mask & (h_act > 0.05)
            d8_p95 = round(float(np.percentile(dh[d8_wet], 95)), 3) if d8_wet.any() else 0.0
        ht_comm_p95 = 0.0
        if self.hoa_thinh_commune_mask is not None:
            htc_wet = self.hoa_thinh_commune_mask & (h_act > 0.05)
            ht_comm_p95 = round(float(np.percentile(dh[htc_wet], 95)), 3) if htc_wet.any() else 0.0

        _, thrust_p95, _ = compute_ct01_lateral_thrust(self.is_exp_face_x, h_act, infra_state)

        d_roads = h_act[self.road_fp]
        n_rd = max(len(d_roads), 1)
        safe_pct = float((d_roads < 0.15).sum() / n_rd * 100.0)
        caut_pct = float(((d_roads >= 0.15) & (d_roads < 0.30)).sum() / n_rd * 100.0)
        imp_pct = float((d_roads >= 0.30).sum() / n_rd * 100.0)

        seg_statuses: List[CorridorSegmentStatus] = []
        for sname, smask in self.segment_masks.items():
            vals = h_act[smask]
            if len(vals) == 0:
                continue
            imp_s = float((vals >= 0.30).mean() * 100.0)
            cau_s = float(((vals >= 0.15) & (vals < 0.30)).mean() * 100.0)
            mx = float(vals.max())
            p95 = float(np.percentile(vals, 95))
            mn = float(vals.mean())
            st = "IMPASSABLE" if imp_s >= 15.0 or p95 >= 0.45 else ("CAUTION" if cau_s + imp_s >= 10.0 or p95 >= 0.20 else "SAFE")
            seg_statuses.append(
                CorridorSegmentStatus(
                    segment_name=sname,
                    status=st,
                    max_depth_m=round(mx, 2),
                    mean_depth_m=round(mn, 2),
                    impassable_pct=round(imp_s, 1),
                    caution_pct=round(cau_s, 1),
                )
            )

        rd_y, rd_x = np.where(self.road_fp & (h_act >= 0.15))
        road_feats = []
        for ry, rx in zip(rd_y, rd_x):
            dep = float(h_act[ry, rx])
            road_feats.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [round(float(self.lon_grid[ry, rx]), 5), round(float(self.lat_grid[ry, rx]), 5)]},
                "properties": {
                    "depth_m": round(dep, 2),
                    "severity": "IMPASSABLE" if dep >= 0.30 else "CAUTION",
                    "corridor": "CT.01" if self.exp_mask[ry, rx] == 1 else ("QL.1A" if self.ql1a_mask[ry, rx] == 1 else "Bridge/Culvert"),
                },
            })

        depth_url = _colorize_depth(np.where(self.flood_display_mask, h_act, 0.0))
        dh_url = _colorize_delta_h(dh, self.flood_display_mask & ((h_act > 0.05) | (h_base > 0.05)))
        dur_url = _colorize_duration(np.where(self.flood_display_mask, d_act, 0.0))
        xs = self.extract_cross_section_from_grids(h_act, h_base, req.cross_section_lat, infra_state, req.compare_baseline)

        inund_km2 = round(float(self.land_frac[wet_act].sum() * self.cell_area_km2), 2)
        base_inund_km2 = round(float(self.land_frac[wet_base].sum() * self.cell_area_km2), 2)
        gross_wet_km2 = round(float(wet_act.sum() * self.cell_area_km2), 2)
        riverbed_wet_km2 = round(float((1.0 - self.land_frac[wet_act]).sum() * self.cell_area_km2), 2)
        dh_p95 = round(float(np.percentile(dh_w, 95)), 3) if len(dh_w) else 0.0
        imp_round = round(imp_pct, 1)
        alert_lvl, alert_lbl, alert_actions = evaluate_operational_alert(
            req.discharge_rate, inund_km2, dh_p95, imp_round, round(thrust_p95, 2), infra_state
        )

        # Conservative household exposure proxy calibrated to lower Ba floodplain density (~75 households/km2 >=0.5m)
        deep_km2 = float(self.land_frac[self.active_fp & (h_act >= 0.50)].sum() * self.cell_area_km2)
        est_households = int(round(deep_km2 * 78.0))

        def _fmt_vi(val: float) -> str:
            return f"{val:.2f}".replace(".", ",")

        area_note_vi = (
            f"Ngập đất liền ròng {_fmt_vi(inund_km2)} km² (gộp lưới 150 m: {_fmt_vi(gross_wet_km2)} km²); "
            f"đã tách {_fmt_vi(self.permanent_water_inland_km2)} km² sông, hồ, ao nội địa "
            f"({_fmt_vi(self.permanent_water_wc80_inland_km2)} km² WC 80 + {_fmt_vi(self.permanent_water_osm_river_km2)} km² sông hẹp OSM), "
            f"{_fmt_vi(riverbed_wet_km2)} km² bãi bồi/kênh hẹp ướt và {_fmt_vi(self.ocean_area_km2)} km² biển/cửa sông. "
            f"Chú thích: {_fmt_vi(self.mixed_bank_excluded_land_km2)} km² đất ven sông/hồ trong ô hỗn hợp pool_any bị tách riêng."
        )

        rain_mode = (
            "idw_4zone"
            if req.downstream_rain_4zones_mm is not None and len(req.downstream_rain_4zones_mm) == 4
            else "uniform"
        )
        phys_ms = float(getattr(self, "physics_mean_ms", PHYSICS_MEAN_MS))
        return PredictFloodResponse(
            inference_time_ms=round(inf_ms, 2),
            speedup_vs_physics=round(phys_ms / max(inf_ms, 1.0), 1),
            engine_mode_used=mode_used,
            effective_culvert_alpha=eff_alpha,
            active_retrofit_design=active_design,
            infra_state=infra_state,
            compare_baseline=req.compare_baseline,
            max_flood_depth_m=round(float(h_act[self.active_fp].max()), 2) if self.active_fp.any() else 0.0,
            inundated_area_km2=inund_km2,
            baseline_inundated_area_km2=base_inund_km2,
            gross_active_floodplain_wet_km2=gross_wet_km2,
            permanent_water_inland_km2=self.permanent_water_inland_km2,
            permanent_water_wc80_inland_km2=self.permanent_water_wc80_inland_km2,
            permanent_water_osm_river_km2=self.permanent_water_osm_river_km2,
            permanent_water_upland_km2=self.permanent_water_upland_km2,
            ocean_area_km2=self.ocean_area_km2,
            riverbed_sandbar_wet_km2=riverbed_wet_km2,
            mixed_bank_excluded_land_km2=self.mixed_bank_excluded_land_km2,
            area_accounting_note_vi=area_note_vi,
            backwater_delta_H_mean_m=round(float(dh_w.mean()), 3) if len(dh_w) else 0.0,
            backwater_delta_H_p95_m=dh_p95,
            backwater_delta_H_max_m=round(float(dh_w.max()), 3) if len(dh_w) else 0.0,
            hoa_thinh_p95_delta_H_m=sws_p95,
            southern_west_strip_p95_delta_H_m=sws_p95,
            d8_connected_p95_delta_H_m=d8_p95,
            hoa_thinh_commune_p95_delta_H_m=ht_comm_p95,
            lsg_version=(
                self.lsg_version
                if mode_used == "lsg_hybrid"
                else ("fast_lgbm_12h" if getattr(self, "depth_schema", "pure_legacy_8h") == "pure_geom_12h" else "fast_lgbm_8h")
            ),
            stagnation_p95_hours=round(float(np.percentile(d_act[w_wet], 95)), 2) if w_wet.any() else 0.0,
            extra_stagnation_p95_hours=round(float(np.percentile(dt_w, 95)), 2) if len(dt_w) else 0.0,
            lateral_thrust_p95_kn_m=round(thrust_p95, 2),
            road_safe_pct=round(safe_pct, 1),
            road_caution_pct=round(caut_pct, 1),
            road_impassable_pct=imp_round,
            alert_level=alert_lvl,
            alert_label_vi=alert_lbl,
            recommended_actions=alert_actions,
            estimated_exposed_households=est_households,
            cut_off_segments=seg_statuses,
            flooded_road_geojson={"type": "FeatureCollection", "features": road_feats},
            depth_overlay_data_url=depth_url,
            delta_h_overlay_data_url=dh_url,
            duration_overlay_data_url=dur_url,
            mesh_corners_lonlat=self.mesh_corners_lonlat,
            cross_section=xs,
            custom_barrier_summary=custom_summary,
            downstream_rain_mode=rain_mode,
        )

    def inspect_point(
        self,
        lat: float,
        lon: float,
        discharge_rate: float,
        rainfall_24h: float,
        tide_level: float,
        infra_state: str,
        compare_baseline: str,
        engine_mode: str = "fast_lgbm",
        culvert_alpha: float = 0.06,
        retrofit_design_id: Optional[str] = None,
        downstream_rain_4zones_mm: Optional[List[float]] = None,
        custom_barriers: Optional[List[CustomBarrierSpec]] = None,
    ) -> PointInspectResponse:
        h_act, h_base, d_act, d_base, _, _, _, _ = self._predict_grids(
            discharge_rate,
            rainfall_24h,
            tide_level,
            infra_state,
            compare_baseline,
            engine_mode,
            culvert_alpha,
            retrofit_design_id,
            None,
            downstream_rain_4zones_mm,
            custom_barriers,
        )
        x_utm, y_utm = self._wgs_to_utm.transform(lon, lat)
        col = int((x_utm - self.mesh_xmin) // self.dx)
        row = int((self.mesh_ymax - y_utm) // self.dx)

        n30_avail = False
        n30_dh = None
        n30_dem = None
        if (
            self.patch30 is not None
            and infra_state == "S2" and compare_baseline == "S1"
            and (abs(discharge_rate - 18133.43) < 1.0 or abs(discharge_rate - 16100.0) < 1.0)
            and abs(rainfall_24h - 260.0) < 1e-6
            and abs(tide_level - 1.9) < 1e-6
            and abs(culvert_alpha - 0.06) < 1e-6
            and retrofit_design_id in (None, "P-01")
            and downstream_rain_4zones_mm is None
            and not custom_barriers
        ):
            pcol = int((x_utm - self.patch30["xmin"]) // self.patch30["dx"])
            prow = int((self.patch30["ymax"] - y_utm) // self.patch30["dx"])
            Hp30, Wp30 = self.patch30["dh30"].shape
            if 0 <= prow < Hp30 and 0 <= pcol < Wp30:
                n30_avail = True
                n30_dh = round(float(self.patch30["dh30"][prow, pcol]), 3)
                n30_dem = round(float(self.patch30["dem30"][prow, pcol]), 2)

        if not (0 <= row < self.H and 0 <= col < self.W):
            return PointInspectResponse(
                latitude_deg=round(lat, 5),
                longitude_deg=round(lon, 5),
                in_domain=False,
                in_active_floodplain=False,
                ground_elev_m=0.0,
                flood_depth_m=0.0,
                baseline_depth_m=0.0,
                water_surface_elev_m=0.0,
                delta_h_m=0.0,
                duration_hours=0.0,
                extra_duration_hours=0.0,
                signed_dist_ct01_km=0.0,
                side_of_ct01="CORRIDOR",
                risk_tier="OUT_OF_DOMAIN",
                surface_type="OUT_OF_DOMAIN",
                advisory_vi="Vị trí nằm ngoài ranh giới lưới mô phỏng thủy lực Hạ du Sông Ba Hạ.",
            )

        in_fp = bool(self.active_fp[row, col])
        elev = float(self.dem_S0[row, col])
        depth = float(h_act[row, col])
        depth_b = float(h_base[row, col])
        dh_val = depth - depth_b
        dur = float(d_act[row, col])
        dur_extra = dur - float(d_base[row, col])
        sd_km = float(self.signed_exp[row, col]) / 1000.0
        side = "CORRIDOR" if abs(sd_km) < 0.12 else ("WEST_UPSTREAM" if sd_km > 0 else "EAST_DOWNSTREAM")
        sc_arr = getattr(self, "surface_class", None)
        surface_type = SURFACE_CLASS_MAP.get(int(sc_arr[row, col]), "LAND_FLOODPLAIN") if sc_arr is not None else "LAND_FLOODPLAIN"
        wc_arr = getattr(self, "wc80_frac", None)
        osm_arr = getattr(self, "osm_river_frac", None)
        perm_water_pct = round(
            float(min(1.0, (wc_arr[row, col] if wc_arr is not None else 0.0) + (osm_arr[row, col] if osm_arr is not None else 0.0)) * 100.0),
            1,
        )
        sb_arr = getattr(self, "sandbar_frac", None)
        wl_arr = getattr(self, "wetland_frac", None)
        sandbar_pct = round(
            float(min(1.0, (sb_arr[row, col] if sb_arr is not None else 0.0) + (wl_arr[row, col] if wl_arr is not None else 0.0)) * 100.0),
            1,
        )

        if not in_fp:
            if surface_type == "PERMANENT_WATER":
                tier = "PERMANENT_WATER"
                adv = (
                    f"Mặt nước thường xuyên (sông, hồ, đầm, ao — chiếm {perm_water_pct:.0f}% ô lưới 150 m "
                    "theo WorldCover 80 / sông OSM). Không tính vào diện tích đất liền bị ngập."
                )
            elif surface_type == "OCEAN_ESTUARY":
                tier = "PERMANENT_WATER"
                adv = "Mặt biển Đông / cửa sông chịu triều (cao độ ≤ 0,35 m). Không tính vào diện tích đất liền bị ngập."
            elif surface_type == "MIXED_WATER_BANK":
                tier = "NO_DATA"
                adv = (
                    f"Ô ven sông/hồ hỗn hợp ({perm_water_pct:.0f}% mặt nước thường xuyên, "
                    f"{max(0.0, 100.0 - perm_water_pct):.0f}% đất ven bờ). Ô này được tách khỏi lưới đất thuần 150 m "
                    "để không trộn nước sông vào diện ngập; đối chiếu lớp mặt nước 30 m khi lũ lớn."
                )
            else:
                tier = "NO_DATA"
                adv = f"Địa hình đồi núi cao ({elev:.1f} m MSL ≥ 22 m), nằm ngoài vùng ngập đồng bằng hạ du."
            n30_avail, n30_dh, n30_dem = False, None, None
        elif depth >= 1.2:
            tier = "EXTREME"
            adv = "NGUY HIỂM ĐẶC BIỆT: Ngập sâu ≥1,2m — Di dời người dân lên điểm cao kiên cố ngay lập tức, cắt điện hạ áp."
        elif depth >= 0.30:
            tier = "HIGH"
            adv = "NGẬP SÂU / CHIA CẮT (≥0,30m): Cấm mọi phương tiện đường bộ đi qua; kê cao tài sản và theo dõi nước dềnh."
        elif depth >= 0.15:
            tier = "CAUTION"
            adv = "CẢNH BÁO NGẬP NÔNG (0,15–0,30m): Xe gầm thấp khó lưu thông; chuẩn bị phương án kê đồ đạc."
        else:
            tier = "SAFE"
            adv = "An toàn (<0,15m) ở kịch bản hiện tại."

        if in_fp and surface_type in ("RIVERBED_SANDBAR", "PERMANENT_WATER"):
            adv += (
                " (Lưu ý: ô thuộc bãi bồi/lòng sông mùa khô hoặc nhánh sông hẹp OSM — "
                "phần diện tích lòng dẫn đã được tách khỏi diện tích ngập đất liền ròng.)"
            )

        return PointInspectResponse(
            latitude_deg=round(lat, 5),
            longitude_deg=round(lon, 5),
            in_domain=True,
            in_active_floodplain=in_fp,
            ground_elev_m=round(elev, 2),
            flood_depth_m=round(depth, 2),
            baseline_depth_m=round(depth_b, 2),
            water_surface_elev_m=round(elev + depth, 2),
            delta_h_m=round(dh_val, 3),
            duration_hours=round(dur, 2),
            extra_duration_hours=round(dur_extra, 2),
            signed_dist_ct01_km=round(sd_km, 2),
            side_of_ct01=side,
            risk_tier=tier,
            surface_type=surface_type,  # type: ignore[arg-type]
            permanent_water_pct=perm_water_pct,
            riverbed_sandbar_pct=sandbar_pct,
            advisory_vi=adv,
            nested_30m_available=n30_avail,
            nested_30m_delta_h_m=n30_dh,
            nested_30m_dem_m=n30_dem,
        )

    def export_scenario_geojson(self, req: PredictFloodRequest) -> Dict[str, Any]:
        h_act, h_base, d_act, _, _, mode_used, eff_alpha, active_design = self._predict_grids(
            req.discharge_rate,
            req.rainfall_24h,
            req.tide_level,
            req.infra_state,
            req.compare_baseline,
            req.engine_mode,
            req.culvert_alpha,
            req.retrofit_design_id,
            req.seg_alphas,
            req.downstream_rain_4zones_mm,
            req.custom_barriers,
        )
        dh = h_act - h_base
        wet_all = self.active_fp & (h_act >= 0.15)
        net_km2 = round(float(self.land_frac[wet_all].sum() * self.cell_area_km2), 2)
        gross_km2 = round(float(wet_all.sum() * self.cell_area_km2), 2)
        sandbar_wet_km2 = round(float((1.0 - self.land_frac[wet_all]).sum() * self.cell_area_km2), 2)
        rr, cc = np.where(self.flood_display_mask & (h_act >= 0.15))
        features = []
        for r_i, c_i in zip(rr, cc):
            features.append({
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [round(float(self.lon_grid[r_i, c_i]), 5), round(float(self.lat_grid[r_i, c_i]), 5)],
                },
                "properties": {
                    "depth_m": round(float(h_act[r_i, c_i]), 2),
                    "delta_h_m": round(float(dh[r_i, c_i]), 3),
                    "duration_h": round(float(d_act[r_i, c_i]), 2),
                    "ground_m": round(float(self.dem_S0[r_i, c_i]), 2),
                    "land_frac": round(float(self.land_frac[r_i, c_i]), 3),
                },
            })
        return {
            "type": "FeatureCollection",
            "metadata": {
                "discharge_rate_m3s": req.discharge_rate,
                "rainfall_24h_mm": req.rainfall_24h,
                "tide_level_m": req.tide_level,
                "infra_state": req.infra_state,
                "compare_baseline": req.compare_baseline,
                "engine_mode": mode_used,
                "culvert_alpha": eff_alpha,
                "retrofit_design_id": active_design,
                "flooded_cells_count": len(features),
                "inundated_area_net_land_km2": net_km2,
                "gross_active_floodplain_wet_km2": gross_km2,
                "permanent_water_inland_km2": self.permanent_water_inland_km2,
                "riverbed_sandbar_wet_km2": sandbar_wet_km2,
            },
            "features": features,
        }


engine: SurrogateEngine | None = None


def get_engine() -> SurrogateEngine:
    global engine
    if engine is None:
        engine = SurrogateEngine()
    return engine


def reload_engine() -> SurrogateEngine:
    """Atomically construct a fresh SurrogateEngine from disk and swap the active reference."""
    global engine
    new_engine = SurrogateEngine()
    engine = new_engine
    return new_engine
