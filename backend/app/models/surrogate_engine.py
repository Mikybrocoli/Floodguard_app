"""Production 3-state AI Surrogate & Physics-Guided LSG Hybrid inference engine."""

import base64
from collections import OrderedDict
import io
import json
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
MAX_CACHE_ENTRIES = 64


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


def _encode_rgba_data_url(rgba: np.ndarray) -> str:
    h, w, _ = rgba.shape
    img = Image.fromarray(rgba, mode="RGBA").resize((w * 2, h * 2), resample=Image.Resampling.BILINEAR)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _colorize_depth(h_grid: np.ndarray) -> str:
    h, w = h_grid.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    wet = h_grid >= 0.12
    t = np.clip((h_grid - 0.12) / 3.5, 0.0, 1.0)
    r = np.where(t < 0.5, 56 - 54 * (t / 0.5), 2 + 122 * ((t - 0.5) / 0.5))
    g = np.where(t < 0.5, 189 - 90 * (t / 0.5), 99 - 41 * ((t - 0.5) / 0.5))
    b = np.where(t < 0.5, 248 - 30 * (t / 0.5), 218 + 19 * ((t - 0.5) / 0.5))
    alpha = np.clip(125 + 115 * t, 0, 240)
    rgba[wet, 0] = r[wet].astype(np.uint8)
    rgba[wet, 1] = g[wet].astype(np.uint8)
    rgba[wet, 2] = b[wet].astype(np.uint8)
    rgba[wet, 3] = alpha[wet].astype(np.uint8)
    return _encode_rgba_data_url(rgba)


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
    t = np.clip((dur_grid - 0.25) / 7.5, 0.0, 1.0)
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

        self.H, self.W = self.dem_bare.shape
        self.cell_area_km2 = (self.dx * self.dx) / 1e6

        self.coarse_mesh: Optional[Dict[str, Any]] = None
        coarse_path = SPATIAL_DIR / "webapp_coarse_600m.npz"
        if coarse_path.exists():
            with np.load(coarse_path) as cm:
                self.coarse_mesh = {
                    k: (float(cm[k][0]) if k in ("dx", "mesh_xmin", "mesh_ymax") else cm[k])
                    for k in cm.files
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
        self.hoa_thinh_west = self.active_fp & (self.lat_grid < 13.00) & (self.signed_exp > 0) & (self.signed_exp <= 6000.0)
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

        self.depth_model = joblib.load(WEIGHTS_DIR / "webapp_depth_3state_lgbm.pkl")["model"]
        self.dur_model = joblib.load(WEIGHTS_DIR / "webapp_duration_3state_lgbm.pkl")["model"]

        lsg_d_path = WEIGHTS_DIR / "webapp_lsg_depth_lgbm.pkl"
        lsg_t_path = WEIGHTS_DIR / "webapp_lsg_duration_lgbm.pkl"
        self.lsg_depth_model = joblib.load(lsg_d_path)["model"] if lsg_d_path.exists() else None
        self.lsg_dur_model = joblib.load(lsg_t_path)["model"] if lsg_t_path.exists() else None
        self.lsg_available = bool(
            self.coarse_mesh is not None and self.lsg_depth_model is not None and self.lsg_dur_model is not None
        )

        self.research_metrics = json.loads((SPATIAL_DIR / "research_metrics.json").read_text(encoding="utf-8"))
        pareto_all = self.research_metrics.get("five_gaps_physics_surrogate", {}).get(
            "gap_E_pareto_retrofitting_Q16100", {}
        ).get("all_verified_150m_designs", [])
        self.retrofit_designs: Dict[str, List[float]] = {
            d["design_id"]: [float(x) for x in d["seg_alphas"]] for d in pareto_all if "design_id" in d and "seg_alphas" in d
        }

        self.geo_layers: Dict[str, Any] = {}
        for lname in ("corridors", "bridges_culverts", "survey_checkpoints"):
            self.geo_layers[lname] = json.loads((SPATIAL_DIR / f"{lname}.geojson").read_text(encoding="utf-8"))

        self._cache_lock = threading.Lock()
        self._grid_cache: OrderedDict[tuple, Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, float, str]] = OrderedDict()

        # Warm up LightGBM thread pool once at startup
        _ = self.depth_model.predict(_build_pure_features(self.static_feats[:32], 5000.0, 200.0, 1.6, 2))
        _ = self.dur_model.predict(_build_pure_features(self.static_feats[:32], 5000.0, 200.0, 1.6, 2))
        if self.lsg_available:
            _ = self.lsg_depth_model.predict(
                _build_lsg_features(self.static_feats[:32], 5000.0, 200.0, 1.6, 2, np.zeros(32, dtype=np.float32))
            )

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

        cache_key = (
            round(float(q), 1),
            round(float(r), 1),
            round(float(tide), 2),
            infra_state,
            compare_baseline,
            mode_used,
            eff_alpha if infra_state in ("S1", "S2") else 0.06,
            resolved_seg,
            rain4_key,
            barriers_key,
        )
        with self._cache_lock:
            cached = self._grid_cache.get(cache_key)
            if cached is not None:
                self._grid_cache.move_to_end(cache_key)
                h_act, h_base, d_act, d_base, orig_ms, m_used = cached
                return h_act, h_base, d_act, d_base, orig_ms, m_used, eff_alpha, resolved_design

        id_act = STATE_TO_ID[infra_state]
        id_base = STATE_TO_ID[compare_baseline]
        r_eff = float(np.mean(rain4_key)) if rain4_key is not None else float(r)
        is_dry_forcing = (q <= 1.0) and (r_eff <= 0.1) and (rain4_key is None or max(rain4_key) <= 0.1)

        t0 = time.perf_counter()
        if mode_used == "lsg_hybrid" and self.coarse_mesh is not None and self.lsg_depth_model is not None and self.lsg_dur_model is not None:
            Hc, Wc = self.coarse_mesh["dem_bare"].shape
            zf = (self.H / Hc, self.W / Wc)

            hc_act, _, _ = run_2d_inertial_solver(
                self.coarse_mesh,
                q,
                r_eff,
                tide,
                infra_state=infra_state,
                sim_hours=8.0,
                culvert_alpha=eff_alpha,
                seg_alphas=resolved_seg,
                dt_max=24.0,
                downstream_rain_4zones_mm=rain4_key,
                custom_barriers=custom_barriers,
            )
            hc_act_up = ndimage.zoom(hc_act, zf, order=1).astype(np.float32)[self.active_fp]
            X_lsg_act = _build_lsg_features(self.static_feats, q, r_eff, tide, id_act, hc_act_up)
            # Paper 2 post-lock finding: avoid clamping dry 600 m parents (LSG_raw recovers overbank storage)
            if is_dry_forcing:
                h_act_v = np.clip(hc_act_up, 0.0, None).astype(np.float32)
            else:
                h_act_v = np.clip(hc_act_up + self.lsg_depth_model.predict(X_lsg_act), 0.0, None).astype(np.float32)
            d_act_v = np.where(
                h_act_v < 0.05, 0.0, np.clip(self.lsg_dur_model.predict(X_lsg_act), 0.0, 12.0)
            ).astype(np.float32)
            inf_ms = (time.perf_counter() - t0) * 1000.0

            if (
                id_base == id_act
                and abs(eff_alpha - 0.06) <= 1e-4
                and resolved_seg is None
                and barriers_key is None
            ):
                h_base_v = h_act_v
                d_base_v = d_act_v
            else:
                hc_base, _, _ = run_2d_inertial_solver(
                    self.coarse_mesh,
                    q,
                    r_eff,
                    tide,
                    infra_state=compare_baseline,
                    sim_hours=8.0,
                    culvert_alpha=0.06,
                    seg_alphas=None,
                    dt_max=24.0,
                    downstream_rain_4zones_mm=rain4_key,
                    custom_barriers=None,
                )
                hc_base_up = ndimage.zoom(hc_base, zf, order=1).astype(np.float32)[self.active_fp]
                X_lsg_base = _build_lsg_features(self.static_feats, q, r_eff, tide, id_base, hc_base_up)
                if is_dry_forcing:
                    h_base_v = np.clip(hc_base_up, 0.0, None).astype(np.float32)
                else:
                    h_base_v = np.clip(hc_base_up + self.lsg_depth_model.predict(X_lsg_base), 0.0, None).astype(np.float32)
                d_base_v = np.where(
                    h_base_v < 0.05, 0.0, np.clip(self.lsg_dur_model.predict(X_lsg_base), 0.0, 12.0)
                ).astype(np.float32)
        else:
            X_act = _build_pure_features(self.static_feats, q, r, tide, id_act)
            h_act_v = np.clip(self.depth_model.predict(X_act), 0.0, None).astype(np.float32)
            inf_ms = (time.perf_counter() - t0) * 1000.0
            d_act_v = np.clip(self.dur_model.predict(X_act), 0.0, 12.0).astype(np.float32)

            if id_base == id_act:
                h_base_v = h_act_v
                d_base_v = d_act_v
            else:
                X_base = _build_pure_features(self.static_feats, q, r, tide, id_base)
                h_base_v = np.clip(self.depth_model.predict(X_base), 0.0, None).astype(np.float32)
                d_base_v = np.clip(self.dur_model.predict(X_base), 0.0, 12.0).astype(np.float32)

        h_act = np.zeros((self.H, self.W), dtype=np.float32)
        h_base = np.zeros((self.H, self.W), dtype=np.float32)
        d_act = np.zeros((self.H, self.W), dtype=np.float32)
        d_base = np.zeros((self.H, self.W), dtype=np.float32)

        h_act[self.active_fp] = h_act_v
        h_base[self.active_fp] = h_base_v
        d_act[self.active_fp] = d_act_v
        d_base[self.active_fp] = d_base_v

        with self._cache_lock:
            self._grid_cache[cache_key] = (h_act, h_base, d_act, d_base, inf_ms, mode_used)
            if len(self._grid_cache) > MAX_CACHE_ENTRIES:
                self._grid_cache.popitem(last=False)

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
        if req.custom_barriers and self.coarse_mesh is not None:
            c_mask_c, _, _, total_len_km = rasterize_custom_barriers(self.coarse_mesh, req.custom_barriers)
            n_cells_600 = int(c_mask_c.sum())
            affected_mask = self.active_fp & (dh >= 0.03)
            aff_area = round(float(affected_mask.sum() * self.cell_area_km2), 2)
            if n_cells_600 > 0:
                c_mask_150 = np.repeat(np.repeat(c_mask_c, 4, axis=0), 4, axis=1)[: self.H, : self.W]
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
                rasterized_600m_cells=n_cells_600,
                affected_area_km2=aff_area,
                p95_delta_h_m=round(float(np.percentile(dh_custom, 95)), 3) if len(dh_custom) else 0.0,
                max_delta_h_m=round(float(dh_custom.max()), 3) if len(dh_custom) else 0.0,
                barriers=req.custom_barriers,
            )

        wet_act = self.active_fp & (h_act >= 0.15)
        wet_base = self.active_fp & (h_base >= 0.15)
        w_wet = self.west_zone & (h_act > 0.05)
        ht_wet = self.hoa_thinh_west & (h_act > 0.05)

        dh_w = dh[w_wet]
        dh_ht = dh[ht_wet]
        dt_w = dt_h[self.west_zone & (d_act > 0.05)]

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

        depth_url = _colorize_depth(np.where(self.active_fp, h_act, 0.0))
        dh_url = _colorize_delta_h(dh, self.active_fp & ((h_act > 0.05) | (h_base > 0.05)))
        dur_url = _colorize_duration(np.where(self.active_fp, d_act, 0.0))
        xs = self.extract_cross_section_from_grids(h_act, h_base, req.cross_section_lat, infra_state, req.compare_baseline)

        inund_km2 = round(float(wet_act.sum() * self.cell_area_km2), 2)
        dh_p95 = round(float(np.percentile(dh_w, 95)), 3) if len(dh_w) else 0.0
        imp_round = round(imp_pct, 1)
        alert_lvl, alert_lbl, alert_actions = evaluate_operational_alert(
            req.discharge_rate, inund_km2, dh_p95, imp_round, round(thrust_p95, 2), infra_state
        )

        # Conservative household exposure proxy calibrated to lower Ba floodplain density (~75 households/km2 >=0.5m)
        deep_km2 = float((self.active_fp & (h_act >= 0.50)).sum() * self.cell_area_km2)
        est_households = int(round(deep_km2 * 78.0))

        rain_mode = (
            "idw_4zone"
            if req.downstream_rain_4zones_mm is not None and len(req.downstream_rain_4zones_mm) == 4
            else "uniform"
        )
        return PredictFloodResponse(
            inference_time_ms=round(inf_ms, 2),
            speedup_vs_physics=round(PHYSICS_MEAN_MS / max(inf_ms, 1.0), 1),
            engine_mode_used=mode_used,
            effective_culvert_alpha=eff_alpha,
            active_retrofit_design=active_design,
            infra_state=infra_state,
            compare_baseline=req.compare_baseline,
            max_flood_depth_m=round(float(h_act[self.active_fp].max()), 2) if self.active_fp.any() else 0.0,
            inundated_area_km2=inund_km2,
            baseline_inundated_area_km2=round(float(wet_base.sum() * self.cell_area_km2), 2),
            backwater_delta_H_mean_m=round(float(dh_w.mean()), 3) if len(dh_w) else 0.0,
            backwater_delta_H_p95_m=dh_p95,
            backwater_delta_H_max_m=round(float(dh_w.max()), 3) if len(dh_w) else 0.0,
            hoa_thinh_p95_delta_H_m=round(float(np.percentile(dh_ht, 95)), 3) if len(dh_ht) else 0.0,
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

        if not in_fp:
            tier = "NO_DATA"
            adv = "Ô này không thuộc vùng tính toán; không đủ dữ liệu để đánh giá an toàn ngập."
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
        rr, cc = np.where(self.active_fp & (h_act >= 0.15))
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
