"""Production 3-state AI Surrogate & Physics-Guided LSG Hybrid inference engine."""

import base64
from collections import OrderedDict
from dataclasses import dataclass, replace
import io
import json
import os
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import joblib
from fastapi import HTTPException
import numpy as np
from PIL import Image
import pyproj
from scipy import ndimage

from app.core.config import PHYSICS_MEAN_MS, SPATIAL_DIR, WEIGHTS_DIR, evaluate_operational_alert
from app.models.physics_2d import (
    L1_PEAK_FACTORS, compute_ct01_lateral_thrust, rasterize_custom_barriers, run_2d_inertial_solver,
)
from app.services import ops_db, warm_start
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
L1_HIGH_WARNING_VI = (
    "Cảnh báo ngưỡng hồ: L1_high rút mực nước hồ Sông Ba Hạ ước tính xuống 101,77 m "
    "(< đáy quan trắc 2020–2025 là 102,00 m) trên kịch bản Storm_H. "
    "Chỉ dùng phân tích độ nhạy, chưa đạt chứng nhận quy trình vận hành."
)

GridResult = Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, float, str, float, Optional[str]]


@dataclass(frozen=True)
class EngineeringParams:
    culvert_alpha: float = 0.06
    seg_alphas: Optional[Tuple[float, ...]] = None
    design_id: Optional[str] = None
    channel_profile_eff: str = "c4_d35_n025"
    l1_tier: Optional[str] = None
    rail_alpha: float = 0.06
    ql1a_alpha: float = 0.06
    l3_floodway: bool = False
    operational_envelope_ok: bool = True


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


def _colorize_duration(dur_grid: np.ndarray, antecedent_hours: float = 0.) -> str:
    h, w = dur_grid.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    wet = dur_grid >= 0.25
    t = np.clip((dur_grid - 0.25) / (11.5 + antecedent_hours), 0.0, 1.0)
    rgba[wet, 0] = (250 - 97 * t[wet]).astype(np.uint8)
    rgba[wet, 1] = (204 - 177 * t[wet]).astype(np.uint8)
    rgba[wet, 2] = (21 + 6 * t[wet]).astype(np.uint8)
    rgba[wet, 3] = (135 + 105 * t[wet]).astype(np.uint8)
    return _encode_rgba_data_url(rgba)


def _colorize_hazard(haz_grid: np.ndarray) -> str:
    h, w = haz_grid.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    wet = haz_grid >= 0.15
    if not np.any(wet):
        return _encode_rgba_data_url(rgba)
    v = haz_grid[wet]
    r = np.empty_like(v)
    g = np.empty_like(v)
    b = np.empty_like(v)
    a = np.empty_like(v)
    m1 = v < 0.75
    m2 = (v >= 0.75) & (v < 1.25)
    m3 = v >= 1.25
    u1 = np.clip((v[m1] - 0.15) / 0.60, 0.0, 1.0)
    r[m1], g[m1], b[m1], a[m1] = 253 - 8 * u1, 224 - 66 * u1, 71 - 60 * u1, 145 + 50 * u1
    u2 = np.clip((v[m2] - 0.75) / 0.50, 0.0, 1.0)
    r[m2], g[m2], b[m2], a[m2] = 245 - 25 * u2, 158 - 120 * u2, 11 + 27 * u2, 195 + 30 * u2
    u3 = np.clip((v[m3] - 1.25) / 1.25, 0.0, 1.0)
    r[m3], g[m3], b[m3], a[m3] = 220 - 94 * u3, 38 - 4 * u3, 38 + 168 * u3, 225 + 20 * u3
    rgba[wet, 0] = r.astype(np.uint8)
    rgba[wet, 1] = g.astype(np.uint8)
    rgba[wet, 2] = b.astype(np.uint8)
    rgba[wet, 3] = a.astype(np.uint8)
    return _encode_rgba_data_url(rgba)


def _colorize_arrival(t_arr_grid: np.ndarray, sim_hours: float = 12.0) -> str:
    h, w = t_arr_grid.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    wet = t_arr_grid >= 0.0
    if not np.any(wet):
        return _encode_rgba_data_url(rgba)
    t = np.clip(t_arr_grid[wet], 0.0, sim_hours)
    r = np.empty_like(t)
    g = np.empty_like(t)
    b = np.empty_like(t)
    a = np.empty_like(t)
    m1 = t <= 2.0
    m2 = (t > 2.0) & (t <= 6.0)
    m3 = t > 6.0
    u1 = t[m1] / 2.0
    r[m1], g[m1], b[m1], a[m1] = 220 + 29 * u1, 38 + 77 * u1, 38 - 16 * u1, 235 - 20 * u1
    u2 = (t[m2] - 2.0) / 4.0
    r[m2], g[m2], b[m2], a[m2] = 249 + 1 * u2, 115 + 89 * u2, 22 - 1 * u2, 215 - 30 * u2
    u3 = np.clip((t[m3] - 6.0) / max(sim_hours - 6.0, 1.0), 0.0, 1.0)
    r[m3], g[m3], b[m3], a[m3] = 20 - 18 * u3, 184 - 52 * u3, 166 + 33 * u3, 185 - 35 * u3
    rgba[wet, 0] = r.astype(np.uint8)
    rgba[wet, 1] = g.astype(np.uint8)
    rgba[wet, 2] = b.astype(np.uint8)
    rgba[wet, 3] = a.astype(np.uint8)
    return _encode_rgba_data_url(rgba)


def _upsample_arrival_grid(
    t_arr_coarse: np.ndarray, zoom_factors: Tuple[float, float], target_shape: Tuple[int, int]
) -> np.ndarray:
    valid = (t_arr_coarse >= 0.0).astype(np.float32)
    vals = np.where(valid > 0.5, t_arr_coarse, 0.0).astype(np.float32)
    num = ndimage.zoom(vals, zoom_factors, order=1).astype(np.float32)[: target_shape[0], : target_shape[1]]
    den = ndimage.zoom(valid, zoom_factors, order=1).astype(np.float32)[: target_shape[0], : target_shape[1]]
    out = np.full(target_shape, -1.0, dtype=np.float32)
    ok = den > 0.05
    out[ok] = np.clip(num[ok] / den[ok], 0.0, 12.0)
    return out


def _classify_flow_hazard(
    haz: float, depth: float, is_physics: bool, in_active_fp: bool
) -> Tuple[str, str, str]:
    if not in_active_fp or (haz < 0.25 and depth < 0.15):
        return (
            "SAFE",
            "An toàn: người đi bộ và xe máy có thể di chuyển bình thường.",
            "Safe: pedestrians and motorbikes can pass normally.",
        )
    if haz < 0.75:
        tier = "CAUTION_VEHICLES"
        vi = "Cẩn trọng phương tiện: xe máy và ô tô gầm thấp có thể chết máy; không để trẻ em lội nước."
        en = "Vehicle caution: motorbikes and low-clearance cars may stall; keep children out of floodwater."
    elif haz < 1.25:
        tier = "DANGER_PEDESTRIANS"
        vi = "Nguy hiểm người đi bộ: dòng chảy có thể cuốn trôi người lớn và xe máy — tuyệt đối không băng qua."
        en = "Pedestrian danger: current can sweep away adults and motorbikes — do not cross."
    else:
        tier = "EXTREME_STRUCTURAL"
        vi = "Cực kỳ nguy hiểm: dòng chảy xiết có thể cuốn trôi ô tô và gây hư hại nhà tạm/công trình nhẹ."
        en = "Extreme hazard: strong current can sweep away cars and damage lightweight structures."
    if not is_physics and (depth >= 0.15 or haz >= 0.25):
        vi += " (Ước tính tốc độ cao từ AI — chuyển sang LSG 2D để tính vận tốc dòng xiết & giờ nước về chính xác.)"
        en += " (Fast AI depth-based estimate — switch to LSG 2D physics for exact flow velocity & arrival time.)"
    return tier, vi, en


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
            self.static_feats_v3_c4 = (
                grid["static_feats_v3_c4"].astype(np.float32) if "static_feats_v3_c4" in grid.files else None
            )
            self.elev_gap_c4_2d = (
                grid["elev_gap_c4_2d"].astype(np.float32) if "elev_gap_c4_2d" in grid.files else None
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

        self.coarse_300m_c4_mesh = None
        c4_path = SPATIAL_DIR / "webapp_coarse_300m_c4.npz"
        if c4_path.exists():
            with np.load(c4_path) as cm:
                self.coarse_300m_c4_mesh = {
                    k: (float(cm[k][0]) if k in ("dx", "mesh_xmin", "mesh_ymax") else cm[k])
                    for k in cm.files
                }

        self.l3_ct01_mask_150: Optional[np.ndarray] = None
        _l3_src = self.coarse_300m_c4_mesh if self.coarse_300m_c4_mesh is not None else self.coarse_300m_mesh
        self.warm_mesh_id = warm_start.mesh_signature(self.coarse_300m_c4_mesh) if self.coarse_300m_c4_mesh is not None else None
        if _l3_src is not None and {"zc_S2_x", "zc_S2_l3_4km_x", "zc_S2_y", "zc_S2_l3_4km_y"} <= _l3_src.keys():
            _l3x = (_l3_src["zc_S2_x"] - _l3_src["zc_S2_l3_4km_x"]) > 1e-4
            _l3y = (_l3_src["zc_S2_y"] - _l3_src["zc_S2_l3_4km_y"]) > 1e-4
            _c300 = np.zeros(_l3_src["dem_S0"].shape, dtype=bool)
            _c300[:, :-1] |= _l3x
            _c300[:, 1:] |= _l3x
            _c300[:-1, :] |= _l3y
            _c300[1:, :] |= _l3y
            _l3_150 = _c300.repeat(2, axis=0).repeat(2, axis=1)[: self.H, : self.W]
            self.l3_ct01_mask_150 = (_l3_150 & (self.exp_mask == 1) & (self.dem_bare < 25.0) & (self.bc_mask == 0)).astype(bool)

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
        def optional_weights(filename: str) -> dict:
            path = WEIGHTS_DIR / filename
            return joblib.load(path) if path.is_file() else {}

        depth_c4_bundle = optional_weights("webapp_depth_3state_c4_lgbm.pkl")
        self.depth_c4_model = depth_c4_bundle.get("model")
        self.low_flow_power_c4 = int(depth_c4_bundle.get("low_flow_power", 2))
        self.dur_c4_model = optional_weights("webapp_duration_3state_c4_lgbm.pkl").get("model")
        self.lsg_v3_c4_depth_model = optional_weights("webapp_lsg_v3_c4_depth_lgbm.pkl").get("model")
        c4_models = (self.depth_c4_model, self.dur_c4_model, self.lsg_v3_c4_depth_model)
        c4_geometry = self.static_feats_v3_c4 is not None and len(self.barrier_geom_by_state) == 3
        self.c4_lsg_available = bool(
            c4_geometry and self.coarse_300m_c4_mesh is not None and self.elev_gap_c4_2d is not None
            and self.lsg_v3_c4_depth_model is not None
        )
        self.c4_fast_available = bool(c4_geometry and self.depth_c4_model is not None and self.dur_c4_model is not None)
        self.c4_available = bool(self.c4_lsg_available and self.c4_fast_available)
        lgbm_threads_raw = os.getenv("BAHA_LGBM_THREADS", "").strip()
        if lgbm_threads_raw.isdigit() and int(lgbm_threads_raw) > 0:
            lgbm_threads = int(lgbm_threads_raw)
            for mdl in (self.depth_model, self.dur_model, self.lsg_depth_model, self.lsg_dur_model, self.lsg_v3_depth_model, *c4_models):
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
        defense = self.research_metrics.get("paper2_defense_cba", {})
        configs = defense.get("culvert_configs", {})
        self.paper2_portfolios: Dict[str, Dict[str, Any]] = {}
        for row in defense.get("tier_a_designs", []):
            config = configs.get(row.get("l2_config"), {})
            alphas = tuple(config.get("ct01_alphas", ()))
            self.paper2_portfolios[row["design_id"]] = {
                "l1_tier": row.get("l1_tier"),
                "seg_alphas": alphas if any(abs(a - 0.06) > 1e-4 for a in alphas) else None,
                "rail_alpha": config.get("rail_alpha", 0.06),
                "ql1a_alpha": config.get("ql1a_alpha", 0.06),
                "l3_floodway": row.get("l3_config") == "l3_4km_080",
                "operational_envelope": row.get("operational_envelope", True),
            }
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
        self._state_cache: OrderedDict[tuple, Tuple[np.ndarray, np.ndarray, float, Dict[str, Any]]] = OrderedDict()
        self._inflight_states: Dict[tuple, Tuple[threading.Event, List[Any]]] = {}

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

        for model in c4_models:
            if model is not None:
                model.predict(np.zeros((1, model.n_features_in_), dtype=np.float32))

    def _build_pure_geom_12h_features(
        self,
        q: float,
        r: float,
        tide: float,
        state: str,
        row_slice: Optional[slice] = None,
        cr: float = 0.72,
        static_feats: Optional[np.ndarray] = None,
    ) -> np.ndarray:
        sf = self.static_feats_v3 if static_feats is None else static_feats
        assert sf is not None
        if row_slice is not None:
            sf = sf[row_slice]
        bg = self.barrier_geom_by_state[state][row_slice] if row_slice is not None else self.barrier_geom_by_state[state]
        dyn = np.broadcast_to(np.array([q, r, tide, cr], dtype=np.float32), (sf.shape[0], 4))
        return np.hstack([dyn, sf, bg]).astype(np.float32)

    def _resolve_engineering_params(
        self,
        infra_state: str,
        culvert_alpha: float,
        retrofit_design_id: Optional[str],
        seg_alphas: Optional[List[float]],
        l1_tier: Optional[str] = None,
        rail_alpha: float = 0.06,
        ql1a_alpha: float = 0.06,
        l3_floodway: bool = False,
        channel_profile: str = "c4_d35_n025",
    ) -> EngineeringParams:
        eff_alpha = round(float(culvert_alpha), 4)
        resolved_seg: Optional[Tuple[float, ...]] = None
        resolved_design: Optional[str] = None

        portfolio = self.paper2_portfolios.get(retrofit_design_id)
        envelope_ok = True
        if portfolio and self.c4_available:
            channel_profile = "c4_d35_n025"
        if infra_state == "S2":
            if portfolio:
                resolved_design = retrofit_design_id
                eff_alpha = 0.06
                resolved_seg = portfolio["seg_alphas"]
                l1_tier = portfolio["l1_tier"]
                rail_alpha = portfolio["rail_alpha"]
                ql1a_alpha = portfolio["ql1a_alpha"]
                l3_floodway = portfolio["l3_floodway"]
                envelope_ok = portfolio["operational_envelope"]
            elif retrofit_design_id == "FIELD_VERIFIED":
                cal = ops_db.compute_field_calibration_profile()
                eff_alpha = 0.06
                if cal["ready_for_simulation"]:
                    resolved_seg = tuple(float(x) for x in cal["seg_alphas"])
                    resolved_design = "FIELD_VERIFIED"
            elif seg_alphas is not None and len(seg_alphas) == 4:
                resolved_seg = tuple(round(float(x), 4) for x in seg_alphas)
                resolved_design = retrofit_design_id or "CUSTOM"
            elif retrofit_design_id and retrofit_design_id in self.retrofit_designs:
                resolved_seg = tuple(self.retrofit_designs[retrofit_design_id])
                resolved_design = retrofit_design_id
                if retrofit_design_id == "P-01":
                    resolved_seg = None
                    eff_alpha = 0.06
            if resolved_seg is not None:
                eff_alpha = round(float(np.mean(resolved_seg)), 4)
        elif infra_state == "S1":
            eff_alpha = 0.06
            resolved_seg = None
            resolved_design = None
            l3_floodway = False
        else:
            eff_alpha = 0.06
            resolved_seg = None
            resolved_design = None
            rail_alpha = ql1a_alpha = 0.06
            l3_floodway = False
        return EngineeringParams(
            culvert_alpha=eff_alpha, seg_alphas=resolved_seg, design_id=resolved_design,
            channel_profile_eff=channel_profile, l1_tier=l1_tier,
            rail_alpha=rail_alpha if abs(rail_alpha - 0.06) > 1e-4 else 0.06,
            ql1a_alpha=ql1a_alpha if abs(ql1a_alpha - 0.06) > 1e-4 else 0.06,
            l3_floodway=l3_floodway, operational_envelope_ok=envelope_ok and l1_tier != "L1_high",
        )

    def _predict_single_state(
        self,
        q: float,
        r: float,
        tide: float,
        state: str,
        mode_used: str,
        params: EngineeringParams,
        rain4_key: Optional[Tuple[float, ...]],
        custom_barriers: Optional[List[CustomBarrierSpec]],
        barriers_key: Optional[tuple],
        warm: Optional[warm_start.Snapshot] = None,
    ) -> Tuple[np.ndarray, np.ndarray, float, Dict[str, Any]]:
        r_eff = float(np.mean(rain4_key)) if (mode_used == "lsg_hybrid" and rain4_key is not None) else float(r)
        is_dry_forcing = (q <= 1.0) and (r_eff <= 0.1) and (rain4_key is None or max(rain4_key) <= 0.1)
        culvert_alpha = params.culvert_alpha
        norm_alpha = 0.06 if (state != "S2" or abs(culvert_alpha - 0.06) <= 1e-4) else round(float(culvert_alpha), 4)
        norm_rail = params.rail_alpha if state in ("S1", "S2") else 0.06
        norm_ql1a = params.ql1a_alpha if state in ("S1", "S2") else 0.06
        norm_seg = params.seg_alphas if state == "S2" else None
        norm_l3 = bool(params.l3_floodway and state == "S2")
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
            params.channel_profile_eff, params.l1_tier, norm_rail, norm_ql1a, norm_l3,
            warm.summary()["version"] if warm else None,
        )
        with self._cache_lock:
            cached = self._state_cache.get(state_key)
            if cached is not None:
                self._state_cache.move_to_end(state_key)
                return cached
            inflight_map = getattr(self, "_inflight_states", None)
            if inflight_map is None:
                self._inflight_states = {}
                inflight_map = self._inflight_states
            inflight = inflight_map.get(state_key)
            if inflight is not None:
                ev, holder = inflight
                is_owner = False
            else:
                ev = threading.Event()
                holder = [None, None]
                inflight_map[state_key] = (ev, holder)
                is_owner = True

        if not is_owner:
            ev.wait()
            if holder[1] is not None:
                raise holder[1]
            return holder[0]

        try:
            state_id = STATE_TO_ID[state]
            t0 = time.perf_counter()
            diag: Dict[str, Any] = {}
            use_c4_lsg = params.channel_profile_eff == "c4_d35_n025" and self.c4_lsg_available
            use_c4_fast = params.channel_profile_eff == "c4_d35_n025" and self.c4_fast_available
            if mode_used == "lsg_hybrid" and (use_c4_lsg or self.lsg_v3_available):
                mesh = self.coarse_300m_c4_mesh if use_c4_lsg else self.coarse_300m_mesh
                static = self.static_feats_v3_c4 if use_c4_lsg else self.static_feats_v3
                gap = self.elev_gap_c4_2d if use_c4_lsg else self.elev_gap_2d
                lsg_model = self.lsg_v3_c4_depth_model if use_c4_lsg else self.lsg_v3_depth_model
                hc_300, dur_300, haz_300 = run_2d_inertial_solver(
                    mesh,
                    q,
                    r_eff,
                    tide,
                    infra_state=state,
                    sim_hours=12.0,
                    culvert_alpha=norm_alpha,
                    seg_alphas=norm_seg,
                    rail_alpha=norm_rail,
                    ql1a_alpha=norm_ql1a,
                    l3_floodway=norm_l3,
                    l1_tier=params.l1_tier,
                    dt_max=18.0,
                    downstream_rain_4zones_mm=norm_rain4,
                    custom_barriers=custom_barriers,
                    runoff_coeff=0.72,
                    dynamic_tide=True,
                    rain_rate_per_24h=True,
                    diagnostics=diag,
                    initial_state=warm.states.get(state) if warm else None,
                    tide_offset_s=(warm.end - warm.start) if warm and warm.states else 0.,
                )
                t_arr_300 = diag.pop("t_arrival_h", None)
                dhdt_300 = diag.pop("dh_dt_max_mh", None)
                wse_mat, hc_bilin_v = _compute_wse_features_v3(hc_300, gap, self.active_fp)
                l3_needs_bgeom = (
                    norm_l3
                    and int(diag.get("l3_overtopped_faces") or 0) > 0
                    and self.l3_ct01_mask_150 is not None
                    and bool(self.l3_ct01_mask_150.any())
                )
                if (custom_barriers or l3_needs_bgeom) and state in self.emb_2d_by_state and state in self.west_bar_2d_by_state:
                    emb_dyn = self.emb_2d_by_state[state].copy()
                    if l3_needs_bgeom and self.l3_ct01_mask_150 is not None:
                        emb_dyn[self.l3_ct01_mask_150] = np.minimum(emb_dyn[self.l3_ct01_mask_150], 0.8)
                    if custom_barriers:
                        fine_meta = {
                            "dem_bare": self.dem_bare,
                            "dx": self.dx,
                            "mesh_xmin": self.mesh_xmin,
                            "mesh_ymax": self.mesh_ymax,
                            "ocean_mask": self.dem_bare <= 0.0,
                        }
                        c_mask150, c_rise150, _, _ = rasterize_custom_barriers(fine_meta, custom_barriers)
                        emb_dyn = np.maximum(emb_dyn, np.where(c_mask150, c_rise150, 0.0)).astype(np.float32)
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

                if use_c4_lsg:
                    lifted_depth = hc_300.repeat(2, axis=0).repeat(2, axis=1) + gap
                else:
                    z_300 = mesh["dem_S0"].astype(np.float32)
                    lifted_depth = (z_300 + hc_300).repeat(2, axis=0).repeat(2, axis=1) - self.dem_S0
                wet300_lift = (hc_300 > 0.02).repeat(2, axis=0).repeat(2, axis=1)
                h_hydro_v = np.where(wet300_lift, np.maximum(0.0, lifted_depth), 0.0).astype(np.float32)[self.active_fp]
                r_peak_eff = max(norm_rain4) if norm_rain4 is not None else r_eff

                if is_dry_forcing:
                    h_v = h_hydro_v
                elif q < 1000.0 and r_peak_eff < 50.0:
                    w = float(np.clip(max((q - 800.0) / 200.0, (r_peak_eff - 30.0) / 20.0), 0.0, 1.0))
                    if w <= 0.0:
                        h_v = h_hydro_v
                    else:
                        dyn = np.broadcast_to(np.array([r_eff, tide, 0.72], dtype=np.float32), (static.shape[0], 3))
                        X_v3 = np.hstack([dyn, static, b_geom, wse_mat])
                        h_lsg = np.clip(hc_bilin_v + lsg_model.predict(X_v3), 0.0, None).astype(np.float32)
                        h_v = ((1.0 - w) * h_hydro_v + w * h_lsg).astype(np.float32)
                else:
                    dyn = np.broadcast_to(np.array([r_eff, tide, 0.72], dtype=np.float32), (static.shape[0], 3))
                    X_v3 = np.hstack([dyn, static, b_geom, wse_mat])
                    h_v = np.clip(hc_bilin_v + lsg_model.predict(X_v3), 0.0, None).astype(np.float32)
                dur_up = ndimage.zoom(dur_300, (2, 2), order=1).astype(np.float32)[self.active_fp]
                if warm and warm.states:
                    d_v = np.clip(dur_up, 0., 12. + (warm.end - warm.start) / 3600).astype(np.float32)
                else:
                    d_v = np.where(h_v < 0.05, 0.0, np.clip(dur_up, 0.0, 12.0)).astype(np.float32)
                haz_up = np.maximum(0.0, ndimage.zoom(haz_300, (2, 2), order=1))[: self.H, : self.W].astype(np.float32)[self.active_fp]
                diag["haz_v"] = np.where(h_v < 0.05, 0.0, np.maximum(haz_up, h_v * 0.5)).astype(np.float32)
                if dhdt_300 is not None:
                    dhdt_up = np.maximum(0.0, ndimage.zoom(dhdt_300, (2, 2), order=1))[: self.H, : self.W].astype(np.float32)[self.active_fp]
                    diag["dhdt_v"] = np.where(h_v < 0.05, 0.0, dhdt_up).astype(np.float32)
                else:
                    diag["dhdt_v"] = np.zeros_like(h_v)
                if t_arr_300 is not None:
                    t_arr_up = _upsample_arrival_grid(t_arr_300, (2.0, 2.0), (self.H, self.W))[self.active_fp]
                    t_arr_fb = np.clip(12.0 - np.maximum(d_v, 0.5), 0.0, 12.0).astype(np.float32)
                    diag["t_arr_v"] = np.where(h_v < 0.15, -1.0, np.where(t_arr_up >= 0.0, t_arr_up, t_arr_fb)).astype(np.float32)
                else:
                    diag["t_arr_v"] = np.full_like(h_v, -1.0)
                diag["is_physics_hazard"] = True
                inf_ms = (time.perf_counter() - t0) * 1000.0
            elif (
                mode_used == "lsg_hybrid"
                and self.coarse_mesh is not None
                and self.lsg_depth_model is not None
                and self.lsg_dur_model is not None
            ):
                Hc, Wc = self.coarse_mesh["dem_bare"].shape
                zf = (self.H / Hc, self.W / Wc)
                hc, _, haz_c = run_2d_inertial_solver(
                    self.coarse_mesh,
                    q,
                    r_eff,
                    tide,
                    infra_state=state,
                    sim_hours=8.0,
                    culvert_alpha=norm_alpha,
                    seg_alphas=norm_seg,
                    rail_alpha=norm_rail,
                    ql1a_alpha=norm_ql1a,
                    l3_floodway=norm_l3,
                    l1_tier=params.l1_tier,
                    dt_max=24.0,
                    downstream_rain_4zones_mm=norm_rain4,
                    custom_barriers=custom_barriers,
                    diagnostics=diag,
                )
                t_arr_c = diag.pop("t_arrival_h", None)
                dhdt_c = diag.pop("dh_dt_max_mh", None)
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
                haz_up = np.maximum(0.0, ndimage.zoom(haz_c, zf, order=1))[: self.H, : self.W].astype(np.float32)[self.active_fp]
                diag["haz_v"] = np.where(h_v < 0.05, 0.0, np.maximum(haz_up, h_v * 0.5)).astype(np.float32)
                if dhdt_c is not None:
                    dhdt_up = np.maximum(0.0, ndimage.zoom(dhdt_c, zf, order=1))[: self.H, : self.W].astype(np.float32)[self.active_fp]
                    diag["dhdt_v"] = np.where(h_v < 0.05, 0.0, dhdt_up).astype(np.float32)
                else:
                    diag["dhdt_v"] = np.zeros_like(h_v)
                if t_arr_c is not None:
                    t_arr_up = _upsample_arrival_grid(t_arr_c, zf, (self.H, self.W))[self.active_fp]
                    t_arr_fb = np.clip(12.0 - np.maximum(d_v, 0.5), 0.0, 12.0).astype(np.float32)
                    diag["t_arr_v"] = np.where(h_v < 0.15, -1.0, np.where(t_arr_up >= 0.0, t_arr_up, t_arr_fb)).astype(np.float32)
                else:
                    diag["t_arr_v"] = np.full_like(h_v, -1.0)
                diag["is_physics_hazard"] = True
                inf_ms = (time.perf_counter() - t0) * 1000.0
            else:
                if is_dry_forcing:
                    h_v = np.zeros(self.static_feats.shape[0], dtype=np.float32)
                    d_v = np.zeros(self.static_feats.shape[0], dtype=np.float32)
                    diag["haz_v"] = np.zeros_like(h_v)
                    diag["t_arr_v"] = np.full_like(h_v, -1.0)
                    diag["dhdt_v"] = np.zeros_like(h_v)
                    diag["is_physics_hazard"] = False
                    inf_ms = (time.perf_counter() - t0) * 1000.0
                else:
                    depth_model = self.depth_c4_model if use_c4_fast else self.depth_model
                    dur_model = self.dur_c4_model if use_c4_fast else self.dur_model
                    depth_schema = "pure_geom_12h" if use_c4_fast else self.depth_schema
                    dur_schema = "pure_geom_12h" if use_c4_fast else self.dur_schema
                    low_pow = self.low_flow_power_c4 if use_c4_fast else self.low_flow_power
                    static = self.static_feats_v3_c4 if use_c4_fast else self.static_feats_v3
                    X_d = (
                        self._build_pure_geom_12h_features(q, r, tide, state, static_feats=static)
                        if depth_schema == "pure_geom_12h"
                        else _build_pure_features(self.static_feats, q, r, tide, state_id)
                    )
                    X_t = (
                        X_d
                        if dur_schema == depth_schema
                        else (
                            self._build_pure_geom_12h_features(q, r, tide, state, static_feats=static)
                            if dur_schema == "pure_geom_12h"
                            else _build_pure_features(self.static_feats, q, r, tide, state_id)
                        )
                    )
                    if q < 1000.0 and r < 50.0:
                        scale = float(np.clip(max(q / 1000.0, r / 50.0), 0.0, 1.0) ** low_pow)
                        h_v = (np.clip(depth_model.predict(X_d), 0.0, None) * scale).astype(np.float32)
                        inf_ms = (time.perf_counter() - t0) * 1000.0
                        d_raw = np.clip(dur_model.predict(X_t), 0.0, 12.0) * scale
                        d_v = np.where(h_v < 0.05, 0.0, d_raw).astype(np.float32)
                    else:
                        h_v = np.clip(depth_model.predict(X_d), 0.0, None).astype(np.float32)
                        inf_ms = (time.perf_counter() - t0) * 1000.0
                        d_v = np.clip(dur_model.predict(X_t), 0.0, 12.0).astype(np.float32)
                    diag["haz_v"] = np.where(
                        h_v >= 0.05,
                        h_v * (0.5 + np.minimum(0.6 * np.sqrt(np.maximum(h_v, 0.0)), 1.5)),
                        0.0,
                    ).astype(np.float32)
                    diag["t_arr_v"] = np.where(
                        h_v >= 0.15, np.clip(12.0 - np.maximum(d_v, 0.5), 0.5, 11.5), -1.0
                    ).astype(np.float32)
                    diag["dhdt_v"] = np.where(
                        h_v >= 0.15, np.clip(h_v / 4.8, 0.0, 5.0), 0.0
                    ).astype(np.float32)
                    diag["is_physics_hazard"] = False

            entry = (h_v, d_v, inf_ms, diag)
            with self._cache_lock:
                self._state_cache[state_key] = entry
                self._state_cache.move_to_end(state_key)
                if len(self._state_cache) > MAX_STATE_CACHE_ENTRIES:
                    self._state_cache.popitem(last=False)
            holder[0] = entry
            return entry
        except BaseException as exc:
            holder[1] = exc
            raise
        finally:
            with self._cache_lock:
                inflight_map.pop(state_key, None)
            ev.set()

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
        channel_profile: str = "c4_d35_n025",
        l1_tier: Optional[str] = None,
        rail_alpha: float = 0.06,
        ql1a_alpha: float = 0.06,
        l3_floodway: bool = False,
        init_state_mode: str = "cold",
        warm_start_version: Optional[str] = None,
    ) -> GridResult:
        grids, _, _ = self._predict_grids_with_meta(
            q, r, tide, infra_state, compare_baseline, engine_mode, culvert_alpha, retrofit_design_id,
            seg_alphas, downstream_rain_4zones_mm, custom_barriers, channel_profile, l1_tier,
            rail_alpha, ql1a_alpha, l3_floodway, init_state_mode, warm_start_version,
        )
        return grids

    def _predict_grids_with_meta(
        self, q: float, r: float, tide: float, infra_state: str, compare_baseline: str,
        engine_mode: str, culvert_alpha: float, retrofit_design_id: Optional[str],
        seg_alphas: Optional[List[float]], downstream_rain_4zones_mm: Optional[List[float]],
        custom_barriers: Optional[List[CustomBarrierSpec]], channel_profile: str, l1_tier: Optional[str],
        rail_alpha: float, ql1a_alpha: float, l3_floodway: bool,
        init_state_mode: str = "cold", warm_start_version: Optional[str] = None,
    ) -> Tuple[GridResult, EngineeringParams, Dict[str, Any]]:
        warm = None
        if init_state_mode == "warm_live":
            if not self.c4_lsg_available:
                raise HTTPException(503, "C4 warm-start mesh or model unavailable")
            channel_profile = "c4_d35_n025"
            engine_mode = "lsg_hybrid"
            warm = warm_start.manager.get(self.warm_mesh_id)
            if warm_start_version and warm_start_version != warm.summary()["version"]:
                raise HTTPException(409, "SCADA state changed. Run the scenario again.")
        params = self._resolve_engineering_params(
            infra_state, culvert_alpha, retrofit_design_id, seg_alphas,
            l1_tier, rail_alpha, ql1a_alpha, l3_floodway, channel_profile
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
            or (infra_state == "S2" and abs(params.culvert_alpha - 0.06) > 1e-4)
            or (infra_state == "S2" and params.seg_alphas is not None)
            or params.l1_tier is not None
            or (infra_state in ("S1", "S2") and abs(params.rail_alpha - 0.06) > 1e-4)
            or (infra_state in ("S1", "S2") and abs(params.ql1a_alpha - 0.06) > 1e-4)
            or (infra_state == "S2" and params.l3_floodway)
            or (infra_state == "S2" and retrofit_design_id in self.paper2_portfolios and retrofit_design_id != "D00_B0")
            or rain4_key is not None
            or barriers_key is not None
        )
        c4_requested = params.channel_profile_eff == "c4_d35_n025"
        physics_available = self.lsg_available or (c4_requested and self.c4_lsg_available)
        mode_used = "lsg_hybrid" if needs_physics and physics_available else "fast_lgbm"
        c4_supported = self.c4_lsg_available if mode_used == "lsg_hybrid" else self.c4_fast_available
        if c4_requested and not c4_supported:
            params = replace(params, channel_profile_eff="paper1_base")
        if needs_physics and not physics_available:
            params = replace(
                params, culvert_alpha=0.06, seg_alphas=None,
                design_id="P-01" if params.design_id == "P-01" else None,
                l1_tier=None, rail_alpha=0.06, ql1a_alpha=0.06, l3_floodway=False,
            )
        elif params.rail_alpha != 0.06 or params.ql1a_alpha != 0.06 or params.l3_floodway:
            # Older meshes cannot distinguish rail and QL.1A from the locked QL.25/29 faces.
            mesh = self.coarse_300m_mesh if self.lsg_v3_available else self.coarse_mesh
            if params.channel_profile_eff == "c4_d35_n025":
                mesh = self.coarse_300m_c4_mesh
            params = replace(
                params,
                rail_alpha=params.rail_alpha if mesh is not None and {"is_rail_face_x", "is_rail_face_y"} <= mesh.keys() else 0.06,
                ql1a_alpha=params.ql1a_alpha if mesh is not None and {"is_ql1a_face_x", "is_ql1a_face_y"} <= mesh.keys() else 0.06,
                l3_floodway=bool(params.l3_floodway and mesh is not None and {"zc_S2_l3_4km_x", "zc_S2_l3_4km_y"} <= mesh.keys()),
            )

        h_act_v, d_act_v, inf_ms, diag = self._predict_single_state(
            q, r, tide, infra_state, mode_used, params, rain4_key, custom_barriers, barriers_key, warm
        )
        h_base_v, d_base_v, _, _ = self._predict_single_state(
            q, r, tide, compare_baseline, mode_used,
            EngineeringParams(channel_profile_eff=params.channel_profile_eff), rain4_key, None, None, warm
        )

        h_act = np.zeros((self.H, self.W), dtype=np.float32)
        h_base = np.zeros((self.H, self.W), dtype=np.float32)
        d_act = np.zeros((self.H, self.W), dtype=np.float32)
        d_base = np.zeros((self.H, self.W), dtype=np.float32)

        h_act[self.active_fp] = h_act_v
        h_base[self.active_fp] = h_base_v
        d_act[self.active_fp] = d_act_v
        d_base[self.active_fp] = d_base_v

        if warm:
            diag = {**diag, "warm": warm}
        return (h_act, h_base, d_act, d_base, inf_ms, mode_used, params.culvert_alpha, params.design_id), params, diag

    _predict_grids = predict_grids

    def extract_cross_section_from_grids(
        self, h_act: np.ndarray, h_base: np.ndarray, lat_deg: float, infra_state: str, compare_baseline: str,
        l3_floodway: bool = False,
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
            l3_row = (
                self.l3_ct01_mask_150[row_idx, :]
                if l3_floodway and self.l3_ct01_mask_150 is not None
                else np.zeros(self.W, dtype=bool)
            )
            ground[emb_ex & (~l3_row)] += 3.5
            ground[emb_ex & l3_row] += 0.8

        s_act = self.dem_S0[row_idx, :] + h_act[row_idx, :]
        s_base = self.dem_S0[row_idx, :] + h_base[row_idx, :]
        dh_row = h_act[row_idx, :] - h_base[row_idx, :]

        # Bridge display WSE across permanent river/bank cells solely on the local 1D profile arrays
        # so transect lines don't drop to dry channel beds; active_fp metrics remain untouched.
        chan_mask = (~self.active_fp[row_idx, :]) & np.isin(self.surface_class[row_idx, :], (1, 2))
        col = 0
        while col < self.W:
            if not chan_mask[col]:
                col += 1
                continue
            a = col
            while col < self.W and chan_mask[col]:
                col += 1
            b = col - 1
            if b - a + 1 <= 24:
                c_l = None
                for k in range(a - 1, max(-1, a - 3), -1):
                    if self.active_fp[row_idx, k] and (h_act[row_idx, k] > 0.02 or h_base[row_idx, k] > 0.02):
                        c_l = k
                        break
                c_r = None
                for k in range(b + 1, min(self.W, b + 3)):
                    if self.active_fp[row_idx, k] and (h_act[row_idx, k] > 0.02 or h_base[row_idx, k] > 0.02):
                        c_r = k
                        break
                if c_l is not None and c_r is not None:
                    span = float(c_r - c_l)
                    for c in range(a, b + 1):
                        frac = (c - c_l) / span
                        dem_c = float(self.dem_S0[row_idx, c])
                        s_act[c] = max(dem_c, float(s_act[c_l] + frac * (s_act[c_r] - s_act[c_l])))
                        s_base[c] = max(dem_c, float(s_base[c_l] + frac * (s_base[c_r] - s_base[c_l])))
                        dh_row[c] = s_act[c] - s_base[c]
                elif c_l is not None or c_r is not None:
                    c_ref = c_l if c_l is not None else c_r
                    for c in range(a, b + 1):
                        dem_c = float(self.dem_S0[row_idx, c])
                        s_act[c] = max(dem_c, float(s_act[c_ref]))
                        s_base[c] = max(dem_c, float(s_base[c_ref]))
                        dh_row[c] = s_act[c] - s_base[c]

        sd_km = self.signed_exp[row_idx, :] / 1000.0
        lons = self.lon_grid[row_idx, :]

        focus = np.where((sd_km >= -7.0) & (sd_km <= 9.0))[0]
        if len(focus) < 10:
            focus = np.arange(0, self.W, 2)

        pts: List[CrossSectionPoint] = []
        max_dh = 0.0
        min_dh = 0.0
        for c in focus:
            dh_val = float(dh_row[c])
            if self.active_fp[row_idx, c]:
                if dh_val > max_dh and sd_km[c] >= 0:
                    max_dh = dh_val
                if dh_val < min_dh:
                    min_dh = dh_val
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
            min_delta_h_m=round(min_dh, 3),
            points=pts,
        )

    def predict_scenario(self, req: PredictFloodRequest) -> PredictFloodResponse:
        infra_state = req.infra_state
        if req.infrastructure_active is False and infra_state == "S2":
            infra_state = "S0"

        grids, params, diag = self._predict_grids_with_meta(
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
            req.channel_profile, req.l1_tier, req.rail_alpha, req.ql1a_alpha, req.l3_floodway,
            req.init_state_mode, req.warm_start_version,
        )
        h_act, h_base, d_act, d_base, inf_ms, mode_used, eff_alpha, active_design = grids
        dh = h_act - h_base
        dt_h = d_act - d_base

        custom_summary: Optional[CustomBarrierImpactSummary] = None
        active_coarse_mesh = self.coarse_300m_mesh if self.lsg_v3_available else self.coarse_mesh
        if params.channel_profile_eff == "c4_d35_n025" and mode_used == "lsg_hybrid":
            active_coarse_mesh = self.coarse_300m_c4_mesh
        if req.custom_barriers and active_coarse_mesh is not None:
            rain4_key = (
                tuple(round(float(x), 1) for x in req.downstream_rain_4zones_mm)
                if req.downstream_rain_4zones_mm is not None and len(req.downstream_rain_4zones_mm) == 4
                else None
            )
            same_as_baseline = (
                req.compare_baseline == infra_state
                and params.l1_tier is None
                and params.seg_alphas is None
                and abs(params.culvert_alpha - 0.06) <= 1e-4
                and abs(params.rail_alpha - 0.06) <= 1e-4
                and abs(params.ql1a_alpha - 0.06) <= 1e-4
                and not params.l3_floodway
            )
            if same_as_baseline:
                dh_bar = dh
            else:
                h_nobar_v, _, _, _ = self._predict_single_state(
                    req.discharge_rate, req.rainfall_24h, req.tide_level, infra_state, mode_used,
                    params, rain4_key, None, None, diag.get("warm")
                )
                h_nobar = np.zeros((self.H, self.W), dtype=np.float32)
                h_nobar[self.active_fp] = h_nobar_v
                dh_bar = h_act - h_nobar
            c_mask_c, _, _, total_len_km = rasterize_custom_barriers(active_coarse_mesh, req.custom_barriers)
            n_cells_coarse = int(c_mask_c.sum())
            coarse_dx = float(active_coarse_mesh.get("dx", 300.0 if self.lsg_v3_available else 600.0))
            rep_factor = max(1, int(round(coarse_dx / self.dx)))
            affected_mask = self.active_fp & (dh_bar >= 0.03)
            aff_area = round(float(self.land_frac[affected_mask].sum() * self.cell_area_km2), 2)
            if n_cells_coarse > 0:
                c_mask_150 = np.repeat(np.repeat(c_mask_c, rep_factor, axis=0), rep_factor, axis=1)[: self.H, : self.W]
                near_custom = (
                    self.active_fp
                    & ((h_act > 0.05) | ((h_act - dh_bar) > 0.05))
                    & (ndimage.distance_transform_edt(~c_mask_150) * self.dx <= 5000.0)
                )
                dh_custom = dh_bar[near_custom] if near_custom.any() else dh_bar[affected_mask]
            else:
                dh_custom = dh_bar[affected_mask]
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
        union_wet = (h_act > 0.05) | (h_base > 0.05)
        fp_wet = self.active_fp & union_wet
        w_wet = self.west_zone & union_wet
        ht_wet = self.southern_west_strip & union_wet
        e_wet = self.active_fp & (self.signed_exp < 0) & union_wet

        dh_w = dh[w_wet]
        dh_ht = dh[ht_wet]
        dt_w = dt_h[self.west_zone & ((d_act > 0.05) | (d_base > 0.05))]
        dh_p05 = round(float(np.percentile(dh_w, 5)), 3) if len(dh_w) else 0.0
        east_dh_p05 = round(float(np.percentile(dh[e_wet], 5)), 3) if e_wet.any() else 0.0
        all_dh_mean = round(float(dh[fp_wet].mean()), 4) if fp_wet.any() else 0.0
        extra_stag_p05 = round(float(np.percentile(dt_w, 5)), 2) if len(dt_w) else 0.0
        sws_p95 = round(float(np.percentile(dh_ht, 95)), 3) if len(dh_ht) else 0.0
        d8_p95 = 0.0
        if self.d8_connected_w_mask is not None:
            d8_wet = self.d8_connected_w_mask & union_wet
            d8_p95 = round(float(np.percentile(dh[d8_wet], 95)), 3) if d8_wet.any() else 0.0
        ht_comm_p95 = 0.0
        if self.hoa_thinh_commune_mask is not None:
            htc_wet = self.hoa_thinh_commune_mask & union_wet
            ht_comm_p95 = round(float(np.percentile(dh[htc_wet], 95)), 3) if htc_wet.any() else 0.0

        _, thrust_p95, _ = compute_ct01_lateral_thrust(self.is_exp_face_x, h_act, infra_state)

        if infra_state == "S2":
            road_mask = self.road_fp
            active_segments = self.segment_masks
        elif infra_state == "S1":
            road_mask = self.active_fp & ((self.ql1a_mask == 1) | ((self.bc_mask == 1) & (self.exp_mask == 0)))
            active_segments = {k: v for k, v in self.segment_masks.items() if not k.startswith("Cao tốc CT.01")}
        else:
            road_mask = self.active_fp & (self.ql1a_mask == 1)
            active_segments = {k: v for k, v in self.segment_masks.items() if k.startswith("Quốc lộ 1A")}

        d_roads = h_act[road_mask]
        n_rd = max(len(d_roads), 1)
        safe_pct = float((d_roads < 0.15).sum() / n_rd * 100.0)
        caut_pct = float(((d_roads >= 0.15) & (d_roads < 0.30)).sum() / n_rd * 100.0)
        imp_pct = float((d_roads >= 0.30).sum() / n_rd * 100.0)

        seg_statuses: List[CorridorSegmentStatus] = []
        for sname, smask in active_segments.items():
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

        rd_y, rd_x = np.where(road_mask & (h_act >= 0.15))
        road_feats = []
        for ry, rx in zip(rd_y, rd_x):
            dep = float(h_act[ry, rx])
            road_feats.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [round(float(self.lon_grid[ry, rx]), 5), round(float(self.lat_grid[ry, rx]), 5)]},
                "properties": {
                    "depth_m": round(dep, 2),
                    "severity": "IMPASSABLE" if dep >= 0.30 else "CAUTION",
                    "corridor": "CT.01" if (infra_state == "S2" and self.exp_mask[ry, rx] == 1) else ("QL.1A" if self.ql1a_mask[ry, rx] == 1 else "Bridge/Culvert"),
                },
            })

        depth_url = _colorize_depth(np.where(self.flood_display_mask, h_act, 0.0))
        dh_url = _colorize_delta_h(dh, self.flood_display_mask & union_wet)
        warm_info = diag["warm"].summary() if "warm" in diag else None
        dur_url = _colorize_duration(np.where(self.flood_display_mask, d_act, 0.0),
                                     warm_info["antecedent_hours"] if warm_info else 0.)
        haz_act = np.zeros((self.H, self.W), dtype=np.float32)
        if diag.get("haz_v") is not None:
            haz_act[self.active_fp] = diag["haz_v"]
        t_arr_act = np.full((self.H, self.W), -1.0, dtype=np.float32)
        if diag.get("t_arr_v") is not None:
            t_arr_act[self.active_fp] = diag["t_arr_v"]
        hazard_url = _colorize_hazard(np.where(self.flood_display_mask, haz_act, 0.0))
        arrival_url = _colorize_arrival(np.where(self.flood_display_mask, t_arr_act, -1.0))
        max_haz = round(float(haz_act[self.active_fp].max()), 2) if self.active_fp.any() else 0.0
        high_haz_km2 = round(float(self.land_frac[self.active_fp & (haz_act >= 1.25)].sum() * self.cell_area_km2), 2)
        xs = self.extract_cross_section_from_grids(
            h_act, h_base, req.cross_section_lat, infra_state, req.compare_baseline,
            l3_floodway=params.l3_floodway,
        )

        inund_km2 = round(float(self.land_frac[wet_act].sum() * self.cell_area_km2), 2)
        base_inund_km2 = round(float(self.land_frac[wet_base].sum() * self.cell_area_km2), 2)
        inund_delta_km2 = round(inund_km2 - base_inund_km2, 2)
        gross_wet_km2 = round(float(wet_act.sum() * self.cell_area_km2), 2)
        riverbed_wet_km2 = round(float((1.0 - self.land_frac[wet_act]).sum() * self.cell_area_km2), 2)
        dh_p95 = round(float(np.percentile(dh_w, 95)), 3) if len(dh_w) else 0.0
        imp_round = round(imp_pct, 1)
        eff_peak_q = round(req.discharge_rate * L1_PEAK_FACTORS.get(params.l1_tier, 1.0), 2)
        alert_lvl, alert_lbl, alert_actions = evaluate_operational_alert(
            eff_peak_q, inund_km2, dh_p95, imp_round, round(thrust_p95, 2), infra_state
        )

        l3_over = diag.get("l3_overtopped_faces") if params.l3_floodway else None
        l3_tot = diag.get("l3_total_faces") if params.l3_floodway else None
        l3_head = diag.get("l3_max_head_m") if params.l3_floodway else None
        l3_note: Optional[str] = None
        if params.l3_floodway:
            if l3_over is not None and l3_over > 0 and l3_head is not None:
                l3_note = (
                    f"L3 đã kích hoạt tràn qua {l3_over}/{l3_tot} mặt đập "
                    f"(cột nước tràn cực đại +{l3_head:.2f} m trên ngưỡng +0,8 m)."
                ).replace(".", ",")
            elif l3_head is not None:
                l3_note = (
                    f"Chưa chạm ngưỡng tràn +0,8 m ở mô phỏng 12 giờ này (mực nước lớn nhất tại 28 ô L3 "
                    f"còn thấp hơn đỉnh tràn {abs(l3_head):.2f} m; kết quả kiểm chứng 125,6 giờ của Bài báo 2 "
                    f"ghi nhận giảm −1,64% liều ngập vùng D8)."
                ).replace(".", ",")
            else:
                l3_note = "Chưa ghi nhận tràn qua 28 ô L3 (+0,8 m) ở mô phỏng hiện tại."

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
        if params.channel_profile_eff == "c4_d35_n025":
            version = "lsg_v3_c4_300m_12h" if mode_used == "lsg_hybrid" else "fast_lgbm_12h_c4"
        elif mode_used == "lsg_hybrid":
            version = self.lsg_version
        else:
            version = "fast_lgbm_12h" if self.depth_schema == "pure_geom_12h" else "fast_lgbm_8h"
        return PredictFloodResponse(
            channel_profile_used=params.channel_profile_eff,
            l1_tier_applied=params.l1_tier,
            effective_peak_discharge_m3s=eff_peak_q,
            rail_alpha_applied=params.rail_alpha,
            ql1a_alpha_applied=params.ql1a_alpha,
            l3_floodway_applied=params.l3_floodway,
            seg_alphas_applied=list(params.seg_alphas) if params.seg_alphas is not None else None,
            l3_overtopped_faces=l3_over,
            l3_total_faces=l3_tot,
            l3_max_head_m=l3_head,
            l3_status_note_vi=l3_note,
            operational_envelope_ok=params.operational_envelope_ok,
            operational_envelope_warning_vi=None if params.operational_envelope_ok else L1_HIGH_WARNING_VI,
            inference_time_ms=round(inf_ms, 2),
            speedup_vs_physics=round(phys_ms / max(inf_ms, 1.0), 1),
            engine_mode_used=mode_used,
            warm_start_info=warm_info,
            effective_culvert_alpha=eff_alpha,
            active_retrofit_design=active_design,
            infra_state=infra_state,
            compare_baseline=req.compare_baseline,
            max_flood_depth_m=round(float(h_act[self.active_fp].max()), 2) if self.active_fp.any() else 0.0,
            inundated_area_km2=inund_km2,
            baseline_inundated_area_km2=base_inund_km2,
            inundated_area_delta_km2=inund_delta_km2,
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
            delta_H_p05_m=dh_p05,
            east_delta_H_p05_m=east_dh_p05,
            all_floodplain_delta_H_mean_m=all_dh_mean,
            hoa_thinh_p95_delta_H_m=sws_p95,
            southern_west_strip_p95_delta_H_m=sws_p95,
            d8_connected_p95_delta_H_m=d8_p95,
            hoa_thinh_commune_p95_delta_H_m=ht_comm_p95,
            lsg_version=version,
            stagnation_p95_hours=round(float(np.percentile(d_act[w_wet], 95)), 2) if w_wet.any() else 0.0,
            extra_stagnation_p95_hours=round(float(np.percentile(dt_w, 95)), 2) if len(dt_w) else 0.0,
            extra_stagnation_p05_hours=extra_stag_p05,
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
            hazard_overlay_data_url=hazard_url,
            arrival_overlay_data_url=arrival_url,
            max_flow_hazard_index=max_haz,
            high_hazard_area_km2=high_haz_km2,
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
        channel_profile: str = "c4_d35_n025",
        l1_tier: Optional[str] = None,
        rail_alpha: float = 0.06,
        ql1a_alpha: float = 0.06,
        l3_floodway: bool = False,
        seg_alphas: Optional[List[float]] = None,
        init_state_mode: str = "cold",
        warm_start_version: Optional[str] = None,
    ) -> PointInspectResponse:
        grids, _, diag = self._predict_grids_with_meta(
            discharge_rate,
            rainfall_24h,
            tide_level,
            infra_state,
            compare_baseline,
            engine_mode,
            culvert_alpha,
            retrofit_design_id,
            seg_alphas,
            downstream_rain_4zones_mm,
            custom_barriers,
            channel_profile, l1_tier, rail_alpha, ql1a_alpha, l3_floodway,
            init_state_mode, warm_start_version,
        )
        h_act, h_base, d_act, d_base, _, _, _, _ = grids
        x_utm, y_utm = self._wgs_to_utm.transform(lon, lat)
        col = int((x_utm - self.mesh_xmin) // self.dx)
        row = int((self.mesh_ymax - y_utm) // self.dx)

        n30_avail = False
        n30_dh = None
        n30_dem = None
        if (
            self.patch30 is not None and init_state_mode == "cold"
            and infra_state == "S2" and compare_baseline == "S1"
            and (abs(discharge_rate - 18133.43) < 1.0 or abs(discharge_rate - 16100.0) < 1.0)
            and abs(rainfall_24h - 260.0) < 1e-6
            and abs(tide_level - 1.9) < 1e-6
            and abs(culvert_alpha - 0.06) < 1e-6
            and channel_profile == "paper1_base" and l1_tier is None and not l3_floodway
            and abs(rail_alpha - 0.06) <= 1e-4 and abs(ql1a_alpha - 0.06) <= 1e-4
            and retrofit_design_id in (None, "P-01")
            and seg_alphas is None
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
                arrival_time_hours=None,
                rise_rate_m_per_h=None,
                flow_hazard_index=0.0,
                hazard_tier="SAFE",
                hazard_advice_vi="",
                hazard_advice_en="",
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

        haz_val = 0.0
        arr_h: Optional[float] = None
        rise_mh: Optional[float] = None
        if in_fp:
            haz_v = diag.get("haz_v")
            if haz_v is not None:
                haz_grid = np.zeros((self.H, self.W), dtype=np.float32)
                haz_grid[self.active_fp] = haz_v
                haz_val = round(float(haz_grid[row, col]), 2)
            t_arr_v = diag.get("t_arr_v")
            if t_arr_v is not None and depth >= 0.15:
                t_arr_grid = np.full((self.H, self.W), -1.0, dtype=np.float32)
                t_arr_grid[self.active_fp] = t_arr_v
                raw_arr = float(t_arr_grid[row, col])
                if raw_arr >= 0.0:
                    arr_h = round(raw_arr, 2)
            dhdt_v = diag.get("dhdt_v")
            if dhdt_v is not None and depth >= 0.15:
                dhdt_grid = np.zeros((self.H, self.W), dtype=np.float32)
                dhdt_grid[self.active_fp] = dhdt_v
                rise_mh = round(float(dhdt_grid[row, col]), 2)
        haz_tier, haz_adv_vi, haz_adv_en = _classify_flow_hazard(
            haz_val, depth, bool(diag.get("is_physics_hazard", False)), in_fp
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
            arrival_time_hours=arr_h,
            rise_rate_m_per_h=rise_mh,
            flow_hazard_index=haz_val,
            hazard_tier=haz_tier,  # type: ignore[arg-type]
            hazard_advice_vi=haz_adv_vi,
            hazard_advice_en=haz_adv_en,
        )

    def export_scenario_geojson(
        self, req: PredictFloodRequest, channel_profile: Optional[str] = None,
        l1_tier: Optional[str] = None, rail_alpha: Optional[float] = None,
        ql1a_alpha: Optional[float] = None, l3_floodway: Optional[bool] = None,
    ) -> Dict[str, Any]:
        grids, params, diag = self._predict_grids_with_meta(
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
            req.channel_profile if channel_profile is None else channel_profile,
            req.l1_tier if l1_tier is None else l1_tier,
            req.rail_alpha if rail_alpha is None else rail_alpha,
            req.ql1a_alpha if ql1a_alpha is None else ql1a_alpha,
            req.l3_floodway if l3_floodway is None else l3_floodway,
            req.init_state_mode, req.warm_start_version,
        )
        h_act, h_base, d_act, _, _, mode_used, eff_alpha, active_design = grids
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
                "init_state_mode": req.init_state_mode,
                "warm_start_info": diag["warm"].summary() if "warm" in diag else None,
                "culvert_alpha": eff_alpha,
                "retrofit_design_id": active_design,
                "channel_profile": params.channel_profile_eff,
                "l1_tier": params.l1_tier,
                "rail_alpha": params.rail_alpha,
                "ql1a_alpha": params.ql1a_alpha,
                "l3_floodway": params.l3_floodway,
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
