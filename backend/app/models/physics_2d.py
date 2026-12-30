"""Standalone vectorized 2D Local-Inertial Shallow-Water Solver (Bates et al., 2010)
with sub-grid culvert orifice + broad-crested embankment weir equations (Johnston et al., 2021).
"""

from functools import lru_cache
import math
from typing import Any, Dict, Optional, Sequence, Tuple
import numpy as np
import pyproj

G = 9.81
L1_PEAK_FACTORS = {"L1_low": 0.9022, "L1_med": 0.8228, "L1_high": 0.7751}
DOWNSTREAM_RAIN_POINTS = (
    (13.048, 109.054),    # Cung Son
    (13.095, 109.305),    # Tuy Hoa
    (12.946, 109.205),    # Hoa Thinh
    (13.28670, 109.27097),  # O Loan
)
_WGS_TO_UTM49N = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:32649", always_xy=True)


def _scalar_float(val: Any, default: float = 0.0) -> float:
    if val is None:
        return float(default)
    arr = np.asarray(val, dtype=np.float64)
    return float(arr.flat[0]) if arr.size > 0 else float(default)


@lru_cache(maxsize=4)
def _downstream_idw_weights_cached(
    H: int, W: int, dx: float, xmin: float, ymax: float, ocean_bytes: bytes
) -> np.ndarray:
    ocean_mask = np.frombuffer(ocean_bytes, dtype=bool).reshape((H, W))
    y_idx, x_idx = np.indices((H, W), dtype=np.float64)
    xs = xmin + (x_idx + 0.5) * dx
    ys = ymax - (y_idx + 0.5) * dx
    # Inverse-distance-squared weights in UTM 49N matching Paper 2's 4 downstream rain proxies
    px_py = [_WGS_TO_UTM49N.transform(lon, lat) for lat, lon in DOWNSTREAM_RAIN_POINTS]
    weights = np.stack(
        [1.0 / ((xs - px) ** 2 + (ys - py) ** 2 + 100.0) for px, py in px_py],
        axis=0,
    )
    weights /= np.maximum(weights.sum(axis=0, keepdims=True), 1e-12)
    weights[:, ocean_mask] = 0.0
    return weights.astype(np.float32)


def rasterize_custom_barriers(
    mesh: Dict[str, Any],
    custom_barriers: Optional[Sequence[Any]],
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """Rasterize custom road/dike line segments onto the coarse 2D solver grid without mutating mesh."""
    z = mesh["dem_bare"] if "dem_bare" in mesh else mesh["dem_S0"]
    H, W = z.shape
    dx = _scalar_float(mesh.get("dx"), 600.0)
    xmin = _scalar_float(mesh.get("mesh_xmin"), 0.0)
    ymax = _scalar_float(mesh.get("mesh_ymax"), H * dx)
    ocean = mesh["ocean_mask"]

    mask = np.zeros((H, W), dtype=bool)
    rise = np.zeros((H, W), dtype=np.float32)
    alpha = np.ones((H, W), dtype=np.float32)
    total_len_km = 0.0

    if not custom_barriers:
        return mask, rise, alpha, total_len_km

    for item in custom_barriers:
        if isinstance(item, dict):
            lat0, lon0 = float(item["lat_start"]), float(item["lon_start"])
            lat1, lon1 = float(item["lat_end"]), float(item["lon_end"])
            cr = float(item.get("crest_rise_m", 3.0))
            ca = float(item.get("culvert_alpha", 0.06))
        else:
            lat0, lon0 = float(item.lat_start), float(item.lon_start)
            lat1, lon1 = float(item.lat_end), float(item.lon_end)
            cr = float(item.crest_rise_m)
            ca = float(item.culvert_alpha)

        x0, y0 = _WGS_TO_UTM49N.transform(lon0, lat0)
        x1, y1 = _WGS_TO_UTM49N.transform(lon1, lat1)
        seg_len_m = math.hypot(x1 - x0, y1 - y0)
        total_len_km += seg_len_m / 1000.0
        steps = max(2, int(math.ceil(seg_len_m / (dx * 0.25)))) + 1
        xs = np.linspace(x0, x1, steps)
        ys = np.linspace(y0, y1, steps)
        cols = np.floor((xs - xmin) / dx).astype(int)
        rows = np.floor((ymax - ys) / dx).astype(int)
        in_bounds = (rows >= 0) & (rows < H) & (cols >= 0) & (cols < W)
        for r_i, c_i in zip(rows[in_bounds], cols[in_bounds]):
            if not ocean[r_i, c_i] and float(z[r_i, c_i]) < 25.0:
                mask[r_i, c_i] = True
                rise[r_i, c_i] = max(float(rise[r_i, c_i]), cr)
                alpha[r_i, c_i] = min(float(alpha[r_i, c_i]), ca)

    return mask, rise, alpha, total_len_km


def _weir_flux(upstream: np.ndarray, downstream: np.ndarray, crest: np.ndarray) -> np.ndarray:
    """Signed unit discharge for a rectangular broad crest (free + submerged regimes)."""
    head = np.maximum(np.maximum(upstream, downstream) - crest, 0.0)
    tail = np.maximum(np.minimum(upstream, downstream) - crest, 0.0)
    depth = np.maximum((2.0 / 3.0) * head, tail)
    return (
        1.55 * 1.5 * np.sqrt(3.0) * depth
        * np.sqrt(np.maximum(head - depth, 0.0))
        * np.sign(upstream - downstream)
    )


def _culvert_flux(
    left: np.ndarray,
    right: np.ndarray,
    invert: np.ndarray,
    width_fraction: np.ndarray,
    height: float = 1.2,
    cd: float = 0.62,
) -> np.ndarray:
    """Vertically integrated rectangular culvert orifice/free-surface discharge."""
    up = np.maximum(np.maximum(left, right) - invert, 0.0)
    down = np.maximum(np.minimum(left, right) - invert, 0.0)
    top = np.minimum(height, up)
    drowned = np.minimum(top, down)
    pressurized = drowned * np.sqrt(up - down)
    free = (2.0 / 3.0) * ((up - drowned) ** 1.5 - (up - top) ** 1.5)
    return cd * width_fraction * np.sqrt(2.0 * G) * (pressurized + free) * np.sign(left - right)


def build_inflow_hydrograph_frac(
    total_sec: float, l1_tier: Optional[str] = None, step_s: float = 60.0
) -> Tuple[np.ndarray, np.ndarray]:
    """Sample the triangular inflow and move any L1 peak excess into pre-release."""
    if not np.isfinite(total_sec) or total_sec <= 0 or not np.isfinite(step_s) or step_s <= 0:
        raise ValueError("total_sec and step_s must be finite and positive")
    t_peak = 0.40 * total_sec
    pre_end = 0.35 * total_sec
    t = np.unique(np.r_[np.arange(0.0, total_sec, step_s, dtype=np.float64), pre_end, t_peak, total_sec])
    base = np.where(
        t <= t_peak,
        0.25 + 0.75 * (t / max(t_peak, 1.0)),
        1.0 - 0.55 * ((t - t_peak) / max(total_sec - t_peak, 1.0)),
    )
    if l1_tier is None:
        return t, base
    if l1_tier not in L1_PEAK_FACTORS:
        raise ValueError(f"Unknown L1 tier: {l1_tier!r}")

    cap = L1_PEAK_FACTORS[l1_tier]
    # Keep the cap crossings exact even when step_s spans the entire storm.
    crossings = np.flatnonzero((base[:-1] < cap) != (base[1:] < cap))
    times = t[crossings] + (cap - base[crossings]) * np.diff(t)[crossings] / np.diff(base)[crossings]
    new_t = np.union1d(t, times)
    base = np.interp(new_t, t, base)
    t = new_t
    integrate = np.trapezoid if hasattr(np, "trapezoid") else np.trapz
    capped = np.minimum(base, cap)
    excess = integrate(base - capped, t)
    room = np.where(t <= pre_end, cap - capped, 0.0)
    # Find a uniform lift, saturating individual samples at the cap. Integrate
    # on the returned grid so partial end intervals receive their actual weight.
    low, high = 0.0, room.max()
    for _ in range(48):
        lift = (low + high) / 2.0
        if integrate(np.minimum(room, lift), t) < excess:
            low = lift
        else:
            high = lift
    return t, capped + np.minimum(room, high)


def run_2d_inertial_solver(
    mesh: Dict[str, np.ndarray | float],
    q_peak_m3s: float,
    rain_24h_mm: float,
    tide_m: float,
    infra_state: str = "S2",
    sim_hours: float = 8.0,
    culvert_alpha: float = 0.06,
    ql1a_alpha: float = 0.06,
    seg_alphas: Optional[Sequence[float]] = None,
    dt_max: float = 24.0,
    downstream_rain_4zones_mm: Optional[Sequence[float]] = None,
    custom_barriers: Optional[Sequence[Any]] = None,
    runoff_coeff: float = 0.72,
    dynamic_tide: bool = False,
    rain_rate_per_24h: bool = False,
    rail_alpha: float = 0.06,
    l3_floodway: bool = False,
    l1_tier: Optional[str] = None,
    diagnostics: Optional[Dict[str, Any]] = None,
    initial_state: Optional[Dict[str, np.ndarray]] = None,
    inflow_series: Optional[Tuple[np.ndarray, np.ndarray]] = None,
    capture_final_state: bool = False,
    tide_offset_s: float = 0.0,
    hourly_rain: Optional[Tuple[np.ndarray, np.ndarray]] = None,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Run vectorized 2D local-inertial shallow-water solver on a prepared mesh dictionary.

    Returns (h_max, dur_h_ge_030m, haz_max).
    """
    dx = _scalar_float(mesh.get("dx"), 600.0)
    z = mesh["dem_S0"]
    H, W = z.shape
    n2 = (mesh["manning"] ** 2).astype(np.float32)
    n2_x = 0.5 * (n2[:, :-1] + n2[:, 1:])
    n2_y = 0.5 * (n2[:-1, :] + n2[1:, :])
    z_max_x = np.maximum(z[:, :-1], z[:, 1:])
    z_max_y = np.maximum(z[:-1, :], z[1:, :])

    use_barrier = infra_state in ("S1", "S2")
    l3_active = False
    l3_ix = l3_iy = None
    l3_zc_x = l3_zc_y = None
    if infra_state == "S1":
        bar_x, bar_y = mesh["is_bar_S1_x"], mesh["is_bar_S1_y"]
        zc_x, zc_y = mesh["zc_S1_x"], mesh["zc_S1_y"]
        has_corridor_faces = (
            ("is_rail_face_x" in mesh and "is_rail_face_y" in mesh)
            or ("is_ql1a_face_x" in mesh and "is_ql1a_face_y" in mesh)
        )
        if has_corridor_faces:
            # Lock QL.25/29 at 0.06 and ignore CT.01's culvert_alpha on S1.
            cfrac_x = np.where(bar_x, 0.06, 1.0).astype(np.float32)
            cfrac_y = np.where(bar_y, 0.06, 1.0).astype(np.float32)
            if "is_rail_face_x" in mesh and "is_rail_face_y" in mesh:
                mx_r = bar_x & mesh["is_rail_face_x"]
                my_r = bar_y & mesh["is_rail_face_y"]
                cfrac_x[mx_r] = float(rail_alpha)
                cfrac_y[my_r] = float(rail_alpha)
            if "is_ql1a_face_x" in mesh and "is_ql1a_face_y" in mesh:
                mx_q = bar_x & mesh["is_ql1a_face_x"]
                my_q = bar_y & mesh["is_ql1a_face_y"]
                cfrac_x[mx_q] = float(ql1a_alpha)
                cfrac_y[my_q] = float(ql1a_alpha)
        else:
            cfrac_x = np.where(bar_x, float(ql1a_alpha), 1.0).astype(np.float32)
            cfrac_y = np.where(bar_y, float(ql1a_alpha), 1.0).astype(np.float32)
    elif infra_state == "S2":
        bar_x, bar_y = mesh["is_bar_S2_x"], mesh["is_bar_S2_y"]
        if l3_floodway and "zc_S2_l3_4km_x" in mesh and "zc_S2_l3_4km_y" in mesh:
            zc_x, zc_y = mesh["zc_S2_l3_4km_x"], mesh["zc_S2_l3_4km_y"]
            if diagnostics is not None:
                l3_ix = np.nonzero((mesh["zc_S2_x"] - mesh["zc_S2_l3_4km_x"]) > 1e-4)
                l3_iy = np.nonzero((mesh["zc_S2_y"] - mesh["zc_S2_l3_4km_y"]) > 1e-4)
                l3_zc_x = zc_x[l3_ix]
                l3_zc_y = zc_y[l3_iy]
                l3_active = True
        else:
            zc_x, zc_y = mesh["zc_S2_x"], mesh["zc_S2_y"]
        legacy_faces = "is_rail_face_x" not in mesh and "is_ql1a_face_x" not in mesh
        base_alpha = float(ql1a_alpha) if legacy_faces else 0.06
        cfrac_x = np.where(bar_x, base_alpha, 1.0).astype(np.float32)
        cfrac_y = np.where(bar_y, base_alpha, 1.0).astype(np.float32)
        if "is_rail_face_x" in mesh and "is_rail_face_y" in mesh:
            cfrac_x[mesh["is_rail_face_x"]] = float(rail_alpha)
            cfrac_y[mesh["is_rail_face_y"]] = float(rail_alpha)
        if "is_ql1a_face_x" in mesh and "is_ql1a_face_y" in mesh:
            cfrac_x[mesh["is_ql1a_face_x"]] = float(ql1a_alpha)
            cfrac_y[mesh["is_ql1a_face_y"]] = float(ql1a_alpha)
        if seg_alphas is not None and len(seg_alphas) == 4:
            for k in range(4):
                cfrac_x[mesh["is_exp_face_x"] & (mesh["exp_seg_x"] == k)] = float(seg_alphas[k])
                cfrac_y[mesh["is_exp_face_y"] & (mesh["exp_seg_y"] == k)] = float(seg_alphas[k])
        elif "is_exp_face_x" in mesh and "is_exp_face_y" in mesh:
            cfrac_x[mesh["is_exp_face_x"]] = float(culvert_alpha)
            cfrac_y[mesh["is_exp_face_y"]] = float(culvert_alpha)
        elif legacy_faces:
            cfrac_x = np.where(bar_x, float(culvert_alpha), 1.0).astype(np.float32)
            cfrac_y = np.where(bar_y, float(culvert_alpha), 1.0).astype(np.float32)
    else:
        bar_x = bar_y = zc_x = zc_y = cfrac_x = cfrac_y = None

    if custom_barriers:
        c_mask, c_rise, c_alpha, _ = rasterize_custom_barriers(mesh, custom_barriers)
        if c_mask.any():
            if not use_barrier:
                bar_x = np.zeros_like(z_max_x, dtype=bool)
                bar_y = np.zeros_like(z_max_y, dtype=bool)
                zc_x = z_max_x.copy()
                zc_y = z_max_y.copy()
                cfrac_x = np.ones_like(z_max_x, dtype=np.float32)
                cfrac_y = np.ones_like(z_max_y, dtype=np.float32)
            else:
                bar_x = bar_x.copy()
                bar_y = bar_y.copy()
                zc_x = zc_x.copy()
                zc_y = zc_y.copy()
                cfrac_x = cfrac_x.copy()
                cfrac_y = cfrac_y.copy()
            cb_x = c_mask[:, :-1] | c_mask[:, 1:]
            cb_y = c_mask[:-1, :] | c_mask[1:, :]
            rise_x = np.maximum(c_rise[:, :-1], c_rise[:, 1:])
            rise_y = np.maximum(c_rise[:-1, :], c_rise[1:, :])
            ax = np.where(cb_x, np.minimum(c_alpha[:, :-1], c_alpha[:, 1:]), 1.0).astype(np.float32)
            ay = np.where(cb_y, np.minimum(c_alpha[:-1, :], c_alpha[1:, :]), 1.0).astype(np.float32)
            bar_x = bar_x | cb_x
            bar_y = bar_y | cb_y
            zc_x = np.where(cb_x, np.maximum(zc_x, z_max_x + rise_x), zc_x)
            zc_y = np.where(cb_y, np.maximum(zc_y, z_max_y + rise_y), zc_y)
            cfrac_x = np.where(cb_x, np.minimum(cfrac_x, ax), cfrac_x)
            cfrac_y = np.where(cb_y, np.minimum(cfrac_y, ay), cfrac_y)
            use_barrier = True

    if use_barrier:
        bi_x, bi_y = np.nonzero(bar_x), np.nonzero(bar_y)
        z_max_bx, zc_bx, cf_bx = z_max_x[bi_x], zc_x[bi_x], cfrac_x[bi_x]
        z_max_by, zc_by, cf_by = z_max_y[bi_y], zc_y[bi_y], cfrac_y[bi_y]

    inflow_mask = mesh["inflow_mask"]
    n_inflow = max(int(inflow_mask.sum()), 1)
    ocean_mask = mesh["ocean_mask"]

    h = np.zeros((H, W), dtype=np.float32)
    h[ocean_mask] = np.maximum(0.0, np.float32(tide_m) - z[ocean_mask])
    h_max = h.copy()
    dur_h = np.zeros((H, W), dtype=np.float32)
    haz_max = np.zeros((H, W), dtype=np.float32)

    qx = np.zeros((H, W - 1), dtype=np.float32)
    qy = np.zeros((H - 1, W), dtype=np.float32)
    if initial_state is not None:
        for name, target in (("h", h), ("qx", qx), ("qy", qy), ("dur_h", dur_h)):
            source = initial_state[name]
            if source.shape != target.shape or not np.isfinite(source).all():
                raise ValueError(f"Invalid restart field {name}")
            target[:] = source
        h_max = h.copy()

    t_arrival_h: Optional[np.ndarray] = None
    dh_dt_max_mh: Optional[np.ndarray] = None
    h_prev: Optional[np.ndarray] = None
    t_prev = 0.0
    if diagnostics is not None:
        t_arrival_h = np.full((H, W), -1.0, dtype=np.float32)
        dh_dt_max_mh = np.zeros((H, W), dtype=np.float32)
        if initial_state is not None:
            t_arrival_h[(~ocean_mask) & (h >= 0.15)] = np.float32(0.0)
        h_prev = h.copy()

    rain_denom_s = 86400.0 if rain_rate_per_24h else (sim_hours * 3600.0)
    rain_grid_ms: Optional[np.ndarray] = None
    if (
        downstream_rain_4zones_mm is not None
        and len(downstream_rain_4zones_mm) == 4
        and "mesh_xmin" in mesh
        and "mesh_ymax" in mesh
    ):
        w_idw = _downstream_idw_weights_cached(
            H,
            W,
            dx,
            _scalar_float(mesh.get("mesh_xmin"), 0.0),
            _scalar_float(mesh.get("mesh_ymax"), H * dx),
            ocean_mask.tobytes(),
        )
        rain_arr = np.asarray(downstream_rain_4zones_mm, dtype=np.float32)
        rain_grid_ms = np.einsum("i,ijk->jk", rain_arr, w_idw) * np.float32(runoff_coeff / (1000.0 * rain_denom_s))
    rain_rate_ms = (runoff_coeff * (rain_24h_mm / 1000.0)) / rain_denom_s
    total_sec = sim_hours * 3600.0
    if l1_tier is not None:
        t_hyd, q_hyd = build_inflow_hydrograph_frac(total_sec, l1_tier)
    t = 0.0
    t_peak = 0.40 * total_sec
    cell_area = dx * dx
    inv_dx = np.float32(1.0 / dx)
    dh = np.zeros_like(h)
    vx = np.zeros_like(h)
    vy = np.zeros_like(h)
    two_g = np.float32(2.0 * G)
    step_cnt = 0
    l3_over_x = np.zeros(l3_ix[0].size, dtype=bool) if l3_active and l3_ix is not None else None
    l3_over_y = np.zeros(l3_iy[0].size, dtype=bool) if l3_active and l3_iy is not None else None
    l3_max_head = -999.0

    while t < total_sec:
        h_max_val = float(h.max())
        dt = min(dt_max, 0.65 * dx / np.sqrt(G * max(h_max_val, 0.4)))
        if t + dt > total_sec:
            dt = total_sec - t
        dt32 = np.float32(dt)

        t_eval = (t + 0.5 * dt) if dynamic_tide else t
        if l1_tier is not None:
            q_frac = float(np.interp(t_eval, t_hyd, q_hyd))
        elif t_eval <= t_peak:
            q_frac = 0.25 + 0.75 * (t_eval / max(t_peak, 1.0))
        else:
            q_frac = 1.0 - 0.55 * ((t_eval - t_peak) / max(total_sec - t_peak, 1.0))

        q_cur = (np.interp(t_eval, *inflow_series) if inflow_series is not None
                 else q_peak_m3s * q_frac)
        h[inflow_mask] += np.float32((q_cur / (n_inflow * cell_area)) * dt)
        if hourly_rain is not None:
            # Accumulated precipitation in mm at interval edges conserves rain
            # even when an adaptive step straddles an hourly boundary.
            mm0, mm1 = np.interp([t, t + dt], *hourly_rain)
            h[~ocean_mask] += np.float32((mm1 - mm0) * runoff_coeff / 1000.0)
        elif rain_grid_ms is not None:
            h += rain_grid_ms * dt32
        else:
            h[~ocean_mask] += np.float32(rain_rate_ms * dt)
        tide_cur = (
            max(0.2, tide_m + 0.35 * math.sin(2.0 * math.pi * (t_eval + tide_offset_s) / (12.42 * 3600.0)))
            if dynamic_tide
            else tide_m
        )
        h[ocean_mask] = np.maximum(0.0, np.float32(tide_cur) - z[ocean_mask])

        eta = z + h

        if l3_active and l3_ix is not None and l3_iy is not None and l3_zc_x is not None and l3_zc_y is not None:
            if l3_ix[0].size > 0 and l3_over_x is not None:
                hx = np.maximum(eta[:, :-1][l3_ix], eta[:, 1:][l3_ix]) - l3_zc_x
                l3_over_x |= hx > 0.0
                l3_max_head = max(l3_max_head, float(hx.max()))
            if l3_iy[0].size > 0 and l3_over_y is not None:
                hy = np.maximum(eta[:-1, :][l3_iy], eta[1:, :][l3_iy]) - l3_zc_y
                l3_over_y |= hy > 0.0
                l3_max_head = max(l3_max_head, float(hy.max()))

        # X-faces
        eta_max_x = np.maximum(eta[:, :-1], eta[:, 1:])
        hf_x = np.maximum(0.0, eta_max_x - z_max_x)
        wet_x = hf_x > 0.002
        deta_x = (eta[:, 1:] - eta[:, :-1]) * inv_dx
        denom_x = 1.0 + np.float32(G) * dt32 * n2_x * np.abs(qx) / np.maximum(hf_x, 0.05) ** np.float32(7.0 / 3.0)
        qx_new = np.where(wet_x, (qx - np.float32(G) * hf_x * dt32 * deta_x) / denom_x, 0.0)

        if use_barrier and bi_x[0].size > 0:
            left, right = eta[:, :-1][bi_x], eta[:, 1:][bi_x]
            q_orifice = _culvert_flux(left, right, z_max_bx, cf_bx)
            q_weir = _weir_flux(left, right, zc_bx)
            qx_new[bi_x] = np.where(wet_x[bi_x], q_orifice + q_weir, 0.0)

        max_flux_x = np.float32(0.24 * dx) * np.where(qx_new >= 0, h[:, :-1], h[:, 1:]) / dt32
        qx = np.clip(qx_new, -max_flux_x, max_flux_x).astype(np.float32)

        # Y-faces
        eta_max_y = np.maximum(eta[:-1, :], eta[1:, :])
        hf_y = np.maximum(0.0, eta_max_y - z_max_y)
        wet_y = hf_y > 0.002
        deta_y = (eta[1:, :] - eta[:-1, :]) * inv_dx
        denom_y = 1.0 + np.float32(G) * dt32 * n2_y * np.abs(qy) / np.maximum(hf_y, 0.05) ** np.float32(7.0 / 3.0)
        qy_new = np.where(wet_y, (qy - np.float32(G) * hf_y * dt32 * deta_y) / denom_y, 0.0)

        if use_barrier and bi_y[0].size > 0:
            top, bottom = eta[:-1, :][bi_y], eta[1:, :][bi_y]
            q_orifice_y = _culvert_flux(top, bottom, z_max_by, cf_by)
            q_weir_y = _weir_flux(top, bottom, zc_by)
            qy_new[bi_y] = np.where(wet_y[bi_y], q_orifice_y + q_weir_y, 0.0)

        max_flux_y = np.float32(0.24 * dx) * np.where(qy_new >= 0, h[:-1, :], h[1:, :]) / dt32
        qy = np.clip(qy_new, -max_flux_y, max_flux_y).astype(np.float32)

        dh.fill(0.0)
        dh[:, :-1] -= qx * inv_dx * dt32
        dh[:, 1:] += qx * inv_dx * dt32
        dh[:-1, :] -= qy * inv_dx * dt32
        dh[1:, :] += qy * inv_dx * dt32
        h = np.maximum(0.0, h + dh)
        h[ocean_mask] = np.maximum(0.0, np.float32(tide_cur) - z[ocean_mask])

        if t_arrival_h is not None:
            newly_wet = (t_arrival_h < 0.0) & (~ocean_mask) & (h >= 0.15)
            if newly_wet.any():
                t_arrival_h[newly_wet] = np.float32(t / 3600.0)

        h_max = np.maximum(h_max, h)
        dur_h += np.where(h >= 0.30, np.float32(dt / 3600.0), np.float32(0.0))

        if step_cnt % 8 == 0:
            vx.fill(0.0)
            vx[:, :-1] += 0.5 * np.abs(qx)
            vx[:, 1:] += 0.5 * np.abs(qx)
            vy.fill(0.0)
            vy[:-1, :] += 0.5 * np.abs(qy)
            vy[1:, :] += 0.5 * np.abs(qy)
            v_mag = np.minimum(np.hypot(vx, vy) / np.maximum(h, 0.08), 8.0)
            haz_max = np.maximum(haz_max, h * (v_mag + 0.5))
            if dh_dt_max_mh is not None and h_prev is not None and step_cnt > 0:
                dt_win_h = (t + dt - t_prev) / 3600.0
                if dt_win_h > 1e-6:
                    rate_mh = (h - h_prev) / np.float32(dt_win_h)
                    dh_dt_max_mh = np.maximum(dh_dt_max_mh, np.where(~ocean_mask, rate_mh, np.float32(0.0)))
                    h_prev[:] = h
                    t_prev = t + dt

        step_cnt += 1
        t += dt

    if l3_active and diagnostics is not None and l3_ix is not None and l3_iy is not None and l3_over_x is not None and l3_over_y is not None:
        diagnostics["l3_overtopped_faces"] = int(l3_over_x.sum() + l3_over_y.sum())
        diagnostics["l3_total_faces"] = int(l3_ix[0].size + l3_iy[0].size)
        diagnostics["l3_max_head_m"] = round(float(l3_max_head), 3) if l3_max_head > -900.0 else None

    if diagnostics is not None and t_arrival_h is not None and dh_dt_max_mh is not None:
        if h_prev is not None and t > t_prev + 1e-6:
            dt_win_h = (t - t_prev) / 3600.0
            rate_mh = (h - h_prev) / np.float32(dt_win_h)
            dh_dt_max_mh = np.maximum(dh_dt_max_mh, np.where(~ocean_mask, rate_mh, np.float32(0.0)))
        diagnostics["t_arrival_h"] = t_arrival_h
        diagnostics["dh_dt_max_mh"] = dh_dt_max_mh

    if capture_final_state and diagnostics is not None:
        diagnostics["final_state"] = {"h": h, "qx": qx, "qy": qy, "dur_h": dur_h}
    return h_max, dur_h, haz_max


def compute_ct01_lateral_thrust(
    is_exp_face_x: np.ndarray, h_grid: np.ndarray, infra_state: str
) -> Tuple[float, float, float]:
    """Snapshot/h_max-envelope proxy of lateral hydrostatic thrust (kN/m) across CT.01 faces (S2 only).
    Note: when applied to peak-envelope h_max grids, does not enforce cross-face simultaneity or terrain-datum alignment."""
    if infra_state != "S2":
        return 0.0, 0.0, 0.0
    if not np.any(is_exp_face_x):
        return 0.0, 0.0, 0.0
    h_w = h_grid[:, :-1][is_exp_face_x]
    h_e = h_grid[:, 1:][is_exp_face_x]
    thrust_vals = 0.5 * G * np.abs(h_w ** 2 - h_e ** 2)
    return (
        float(np.mean(thrust_vals)),
        float(np.percentile(thrust_vals, 95)),
        float(np.max(thrust_vals)),
    )
