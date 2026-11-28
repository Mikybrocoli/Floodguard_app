"""Standalone vectorized 2D Local-Inertial Shallow-Water Solver (Bates et al., 2010)
with sub-grid culvert orifice + broad-crested embankment weir equations (Johnston et al., 2021).
"""

from typing import Dict, Optional, Sequence, Tuple
import numpy as np

G = 9.81


def run_2d_inertial_solver(
    mesh: Dict[str, np.ndarray | float],
    q_peak_m3s: float,
    rain_24h_mm: float,
    tide_m: float,
    infra_state: str = "S2",
    sim_hours: float = 8.0,
    culvert_alpha: float = 0.06,
    seg_alphas: Optional[Sequence[float]] = None,
    dt_max: float = 24.0,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Run vectorized 2D local-inertial shallow-water solver on a prepared mesh dictionary.

    Returns (h_max, dur_h_ge_030m, haz_max).
    """
    dx = float(mesh["dx"])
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
        cfrac_x = np.where(bar_x, float(culvert_alpha), 1.0).astype(np.float32)
        cfrac_y = np.where(bar_y, float(culvert_alpha), 1.0).astype(np.float32)
        if seg_alphas is not None and len(seg_alphas) == 4:
            for k in range(4):
                cfrac_x[mesh["is_exp_face_x"] & (mesh["exp_seg_x"] == k)] = float(seg_alphas[k])
                cfrac_y[mesh["is_exp_face_y"] & (mesh["exp_seg_y"] == k)] = float(seg_alphas[k])
    else:
        bar_x = bar_y = zc_x = zc_y = cfrac_x = cfrac_y = None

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

    rain_rate_ms = (0.72 * (rain_24h_mm / 1000.0)) / (sim_hours * 3600.0)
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

        if t <= t_peak:
            q_frac = 0.25 + 0.75 * (t / max(t_peak, 1.0))
        else:
            q_frac = 1.0 - 0.55 * ((t - t_peak) / max(total_sec - t_peak, 1.0))

        q_cur = q_peak_m3s * q_frac
        h[inflow_mask] += np.float32((q_cur / (n_inflow * cell_area)) * dt)
        h[~ocean_mask] += np.float32(rain_rate_ms * dt)
        h[ocean_mask] = np.maximum(0.0, np.float32(tide_m) - z[ocean_mask])

        eta = z + h

        # X-faces
        eta_max_x = np.maximum(eta[:, :-1], eta[:, 1:])
        hf_x = np.maximum(0.0, eta_max_x - z_max_x)
        wet_x = hf_x > 0.002
        deta_x = (eta[:, 1:] - eta[:, :-1]) * inv_dx
        denom_x = 1.0 + np.float32(G) * dt32 * n2_x * np.abs(qx) / np.maximum(hf_x, 0.05) ** np.float32(7.0 / 3.0)
        qx_new = np.where(wet_x, (qx - np.float32(G) * hf_x * dt32 * deta_x) / denom_x, 0.0)

        if use_barrier:
            d_eta_b = eta[:, :-1] - eta[:, 1:]
            sgn_x = np.sign(d_eta_b)
            h_culv = np.minimum(hf_x, 1.2)
            q_orifice = 0.62 * cfrac_x * h_culv * np.sqrt(two_g * np.minimum(np.abs(d_eta_b), 4.0)) * sgn_x
            h_over = np.maximum(0.0, eta_max_x - zc_x)
            q_weir = 1.55 * (h_over ** 1.5) * sgn_x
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
            d_eta_by = eta[:-1, :] - eta[1:, :]
            sgn_y = np.sign(d_eta_by)
            h_culv_y = np.minimum(hf_y, 1.2)
            q_orifice_y = 0.62 * cfrac_y * h_culv_y * np.sqrt(two_g * np.minimum(np.abs(d_eta_by), 4.0)) * sgn_y
            h_over_y = np.maximum(0.0, eta_max_y - zc_y)
            q_weir_y = 1.55 * (h_over_y ** 1.5) * sgn_y
            qy_new = np.where(bar_y, np.where(wet_y, q_orifice_y + q_weir_y, 0.0), qy_new)

        max_flux_y = np.float32(0.24 * dx) * np.where(qy_new >= 0, h[:-1, :], h[1:, :]) / dt32
        qy = np.clip(qy_new, -max_flux_y, max_flux_y).astype(np.float32)

        dh.fill(0.0)
        dh[:, :-1] -= qx * inv_dx * dt32
        dh[:, 1:] += qx * inv_dx * dt32
        dh[:-1, :] -= qy * inv_dx * dt32
        dh[1:, :] += qy * inv_dx * dt32
        h = np.maximum(0.0, h + dh)
        h[ocean_mask] = np.maximum(0.0, np.float32(tide_m) - z[ocean_mask])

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
    """Compute lateral hydrostatic thrust (kN/m) across CT.01 barrier faces (S2 only)."""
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
