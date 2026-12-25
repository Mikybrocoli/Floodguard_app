"""Standalone vectorized 2D Local-Inertial Shallow-Water Solver (Bates et al., 2010)
with sub-grid culvert orifice + broad-crested embankment weir equations (Johnston et al., 2021).
"""

from functools import lru_cache
import math
from typing import Any, Dict, Optional, Sequence, Tuple
import numpy as np
import pyproj

G = 9.81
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
    if infra_state == "S1":
        bar_x, bar_y = mesh["is_bar_S1_x"], mesh["is_bar_S1_y"]
        zc_x, zc_y = mesh["zc_S1_x"], mesh["zc_S1_y"]
        cfrac_x = np.where(bar_x, float(culvert_alpha), 1.0).astype(np.float32)
        cfrac_y = np.where(bar_y, float(culvert_alpha), 1.0).astype(np.float32)
    elif infra_state == "S2":
        bar_x, bar_y = mesh["is_bar_S2_x"], mesh["is_bar_S2_y"]
        zc_x, zc_y = mesh["zc_S2_x"], mesh["zc_S2_y"]
        cfrac_x = np.where(bar_x, float(ql1a_alpha), 1.0).astype(np.float32)
        cfrac_y = np.where(bar_y, float(ql1a_alpha), 1.0).astype(np.float32)
        if seg_alphas is not None and len(seg_alphas) == 4:
            for k in range(4):
                cfrac_x[mesh["is_exp_face_x"] & (mesh["exp_seg_x"] == k)] = float(seg_alphas[k])
                cfrac_y[mesh["is_exp_face_y"] & (mesh["exp_seg_y"] == k)] = float(seg_alphas[k])
        elif "is_exp_face_x" in mesh and "is_exp_face_y" in mesh:
            cfrac_x[mesh["is_exp_face_x"]] = float(culvert_alpha)
            cfrac_y[mesh["is_exp_face_y"]] = float(culvert_alpha)
        else:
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
    t = 0.0
    t_peak = 0.40 * total_sec
    cell_area = dx * dx
    inv_dx = np.float32(1.0 / dx)
    dh = np.zeros_like(h)
    vx = np.zeros_like(h)
    vy = np.zeros_like(h)
    two_g = np.float32(2.0 * G)
    step_cnt = 0

    while t < total_sec:
        h_max_val = float(h.max())
        dt = min(dt_max, 0.65 * dx / np.sqrt(G * max(h_max_val, 0.4)))
        if t + dt > total_sec:
            dt = total_sec - t
        dt32 = np.float32(dt)

        t_eval = (t + 0.5 * dt) if dynamic_tide else t
        if t_eval <= t_peak:
            q_frac = 0.25 + 0.75 * (t_eval / max(t_peak, 1.0))
        else:
            q_frac = 1.0 - 0.55 * ((t_eval - t_peak) / max(total_sec - t_peak, 1.0))

        q_cur = q_peak_m3s * q_frac
        h[inflow_mask] += np.float32((q_cur / (n_inflow * cell_area)) * dt)
        if rain_grid_ms is not None:
            h += rain_grid_ms * dt32
        else:
            h[~ocean_mask] += np.float32(rain_rate_ms * dt)
        tide_cur = (
            max(0.2, tide_m + 0.35 * math.sin(2.0 * math.pi * t_eval / (12.42 * 3600.0)))
            if dynamic_tide
            else tide_m
        )
        h[ocean_mask] = np.maximum(0.0, np.float32(tide_cur) - z[ocean_mask])

        eta = z + h

        # X-faces
        eta_max_x = np.maximum(eta[:, :-1], eta[:, 1:])
        hf_x = np.maximum(0.0, eta_max_x - z_max_x)
        wet_x = hf_x > 0.002
        deta_x = (eta[:, 1:] - eta[:, :-1]) * inv_dx
        denom_x = 1.0 + np.float32(G) * dt32 * n2_x * np.abs(qx) / np.maximum(hf_x, 0.05) ** np.float32(7.0 / 3.0)
        qx_new = np.where(wet_x, (qx - np.float32(G) * hf_x * dt32 * deta_x) / denom_x, 0.0)

        if use_barrier:
            q_orifice = _culvert_flux(eta[:, :-1], eta[:, 1:], z_max_x, cfrac_x)
            q_weir = _weir_flux(eta[:, :-1], eta[:, 1:], zc_x)
            qx_new = np.where(bar_x, np.where(wet_x, q_orifice + q_weir, 0.0), qx_new)

        max_flux_x = np.float32(0.24 * dx) * np.where(qx_new >= 0, h[:, :-1], h[:, 1:]) / dt32
        qx = np.clip(qx_new, -max_flux_x, max_flux_x).astype(np.float32)

        # Y-faces
        eta_max_y = np.maximum(eta[:-1, :], eta[1:, :])
        hf_y = np.maximum(0.0, eta_max_y - z_max_y)
        wet_y = hf_y > 0.002
        deta_y = (eta[1:, :] - eta[:-1, :]) * inv_dx
        denom_y = 1.0 + np.float32(G) * dt32 * n2_y * np.abs(qy) / np.maximum(hf_y, 0.05) ** np.float32(7.0 / 3.0)
        qy_new = np.where(wet_y, (qy - np.float32(G) * hf_y * dt32 * deta_y) / denom_y, 0.0)

        if use_barrier:
            q_orifice_y = _culvert_flux(eta[:-1, :], eta[1:, :], z_max_y, cfrac_y)
            q_weir_y = _weir_flux(eta[:-1, :], eta[1:, :], zc_y)
            qy_new = np.where(bar_y, np.where(wet_y, q_orifice_y + q_weir_y, 0.0), qy_new)

        max_flux_y = np.float32(0.24 * dx) * np.where(qy_new >= 0, h[:-1, :], h[1:, :]) / dt32
        qy = np.clip(qy_new, -max_flux_y, max_flux_y).astype(np.float32)

        dh.fill(0.0)
        dh[:, :-1] -= qx * inv_dx * dt32
        dh[:, 1:] += qx * inv_dx * dt32
        dh[:-1, :] -= qy * inv_dx * dt32
        dh[1:, :] += qy * inv_dx * dt32
        h = np.maximum(0.0, h + dh)
        h[ocean_mask] = np.maximum(0.0, np.float32(tide_cur) - z[ocean_mask])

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

        step_cnt += 1
        t += dt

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
