"""Pure-NumPy 4-reach compound-channel Variable-Parameter Muskingum-Cunge (VPMC) router.

Matches script 24 (24_upstream_channel_routing_scada.py) with parameters locked strictly
on the 5 Pre-CT.01 (2020-2021) Sentinel-1 RTC floods: lambda_loss = 0.12, c_inter = 0.00.
Falls back cleanly to 0.96 * (SBH + Song Hinh) when fewer than 3 valid past readings exist
or the history span is shorter than 2.0 hours.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from functools import lru_cache
import math
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

DT_ROUTE_S = 300.0
LAMBDA_LOSS = 0.12
SOIL_MOISTURE_MAX = 0.56
FALLBACK_FACTOR = 0.96

# Exact OSM + DEM-derived reach geometry from evn_scada_routed_inflow_nov2025.json
REACH_GEOMETRY: Dict[str, Dict[str, float]] = {
    "SBH_Upper": {
        "L_m": 14644.1,
        "S0": 0.003086,
        "B0_m": 270.0,
        "B_fp_m": 210.0,
        "h_bf_m": 8.30,
        "n_chan": 0.028,
        "n_fp": 0.0482,
    },
    "SongHinh_Spillway": {
        "L_m": 22121.5,
        "S0": 0.008614,
        "B0_m": 217.5,
        "B_fp_m": 322.5,
        "h_bf_m": 2.11,
        "n_chan": 0.028,
        "n_fp": 0.0450,
    },
    "SongCon_Tailrace": {
        "L_m": 14992.5,
        "S0": 0.002217,
        "B0_m": 30.0,
        "B_fp_m": 180.0,
        "h_bf_m": 3.63,
        "n_chan": 0.028,
        "n_fp": 0.0589,
    },
    "Ba_Conf_to_Inlet": {
        "L_m": 5478.3,
        "S0": 0.000387,
        "B0_m": 195.0,
        "B_fp_m": 210.0,
        "h_bf_m": 5.06,
        "n_chan": 0.028,
        "n_fp": 0.0406,
    },
}


@lru_cache(maxsize=8)
def _rating_table(reach_name: str) -> Dict[str, np.ndarray]:
    geom = REACH_GEOMETRY[reach_name]
    B0 = geom["B0_m"]
    Bfp = geom["B_fp_m"]
    h_bf = geom["h_bf_m"]
    S0 = geom["S0"]
    nc = geom["n_chan"]
    nf = geom["n_fp"]

    h = np.linspace(0.01, 30.0, 3000)
    s_half = math.sqrt(S0)
    w = 0.5 * (1.0 + np.tanh((h - h_bf) / 0.25))
    h_ov = np.maximum(h - h_bf, 0.0)
    q_ch = (1.0 / nc) * B0 * (h ** (5.0 / 3.0)) * s_half
    q_fp = (1.0 / nf) * Bfp * ((h_ov + 1e-6) ** (5.0 / 3.0)) * s_half * w
    Q = q_ch + q_fp
    B_top = B0 + Bfp * w
    dQ_dh = np.gradient(Q, h)
    ck = np.maximum(dQ_dh / np.maximum(B_top, 1.0), 0.25)
    return {"h": h, "Q": Q, "B_top": B_top, "ck": ck}


def route_vpmc_reach(
    q_in: np.ndarray,
    reach_name: str,
    loss_series_frac: Optional[np.ndarray] = None,
    dt_s: float = DT_ROUTE_S,
) -> Tuple[np.ndarray, np.ndarray]:
    geom = REACH_GEOMETRY[reach_name]
    tab = _rating_table(reach_name)
    L_m = geom["L_m"]
    S0 = geom["S0"]
    n_sub = max(int(round(L_m / 1000.0)), 3)
    dx = L_m / n_sub

    if loss_series_frac is None:
        sub_keep = np.ones_like(q_in, dtype=np.float64)
    else:
        sub_keep = np.power(np.clip(1.0 - loss_series_frac, 0.5, 1.0), 1.0 / n_sub)

    q_cur = np.asarray(q_in, dtype=np.float64).copy()
    for _ in range(n_sub):
        q_out = np.zeros_like(q_cur)
        q_out[0] = q_cur[0] * sub_keep[0]
        for k in range(len(q_cur) - 1):
            q_ref = max(0.5 * (q_cur[k] + q_cur[k + 1]), 5.0)
            ck = float(np.interp(q_ref, tab["Q"], tab["ck"]))
            b_top = float(np.interp(q_ref, tab["Q"], tab["B_top"]))
            K = dx / max(ck, 0.25)
            X = min(max(0.5 * (1.0 - q_ref / max(b_top * S0 * ck * dx, 1e-6)), 0.0), 0.48)
            denom = K * (1.0 - X) + 0.5 * dt_s
            c0 = (0.5 * dt_s - K * X) / denom
            c1 = (0.5 * dt_s + K * X) / denom
            c2 = (K * (1.0 - X) - 0.5 * dt_s) / denom
            q_prev_undamped = q_out[k] / max(sub_keep[k], 1e-6)
            q_next = c0 * q_cur[k + 1] + c1 * q_cur[k] + c2 * q_prev_undamped
            q_out[k + 1] = max(0.0, q_next) * sub_keep[k + 1]
        q_cur = q_out

    ck_series = np.interp(np.maximum(q_in, 5.0), tab["Q"], tab["ck"])
    tau_h = (L_m / ck_series) / 3600.0
    return q_cur, tau_h


def _parse_iso_utc(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone(timedelta(hours=7)))
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _build_causal_series(
    rows: List[Dict[str, Any]],
    t_end: datetime,
    t_grid_s: np.ndarray,
    t_start: datetime,
    field: str,
    fallback_field: Optional[str] = None,
) -> np.ndarray:
    pts: List[Tuple[float, float]] = []
    for r in rows:
        dt = _parse_iso_utc(r.get("obs_datetime_iso"))
        if dt is None or dt > t_end:
            continue
        val = r.get(field)
        if val is None and fallback_field:
            val = r.get(fallback_field)
        if val is None:
            continue
        try:
            fval = max(0.0, float(val))
        except (TypeError, ValueError):
            continue
        if not math.isfinite(fval):
            continue
        pts.append(((dt - t_start).total_seconds(), fval))
    if not pts:
        return np.zeros_like(t_grid_s, dtype=np.float64)
    pts.sort(key=lambda p: p[0])
    # Deduplicate identical timestamps by keeping latest
    dedup: Dict[float, float] = {}
    for ts, v in pts:
        dedup[ts] = v
    xs = np.array(sorted(dedup.keys()), dtype=np.float64)
    ys = np.array([dedup[x] for x in xs], dtype=np.float64)
    # Piecewise linear between past observations; left/right constant hold (strictly causal)
    return np.interp(t_grid_s, xs, ys, left=ys[0], right=ys[-1])


def route_live_scada_vpmc(
    history_rows: List[Dict[str, Any]],
    latest_evn: Dict[str, Any],
    soil_moisture: float = 0.42,
) -> Dict[str, Any]:
    """Route recent QC-passing EVN SCADA history via 4-reach VPMC, or fall back to 0.96x."""
    total_release = float(latest_evn.get("total_release_m3s") or 0.0)
    fallback_q = round(min(20000.0, max(0.0, FALLBACK_FACTOR * total_release)), 2)

    ok_rows = [
        r for r in (history_rows or [])
        if str(r.get("qc_flag", "OK")).upper() == "OK" and _parse_iso_utc(r.get("obs_datetime_iso")) is not None
    ]
    sbh_rows = [r for r in ok_rows if str(r.get("reservoir_id")) == "27"]
    sh_rows = [r for r in ok_rows if str(r.get("reservoir_id")) == "71"]

    sbh_times = sorted({_parse_iso_utc(r["obs_datetime_iso"]) for r in sbh_rows if _parse_iso_utc(r.get("obs_datetime_iso")) is not None})
    if len(sbh_times) < 3:
        return {
            "routed_confluence_m3s": fallback_q,
            "routing_method": "fallback_096_factor",
            "tau_sbh_h": None,
            "tau_sh_h": None,
            "sbh_part_m3s": None,
            "sh_part_m3s": None,
            "n_history_points": len(sbh_times),
        }

    span_h = (sbh_times[-1] - sbh_times[0]).total_seconds() / 3600.0
    if span_h < 2.0:
        return {
            "routed_confluence_m3s": fallback_q,
            "routing_method": "fallback_096_factor",
            "tau_sbh_h": None,
            "tau_sh_h": None,
            "sbh_part_m3s": None,
            "sh_part_m3s": None,
            "n_history_points": len(sbh_times),
        }

    t_end = _parse_iso_utc(latest_evn.get("latest_obs_time")) or sbh_times[-1]
    t_start = max(sbh_times[0], t_end - timedelta(hours=24))
    total_s = max(DT_ROUTE_S, (t_end - t_start).total_seconds())
    n_steps = int(math.ceil(total_s / DT_ROUTE_S)) + 1
    t_grid_s = np.linspace(0.0, total_s, n_steps)

    _, summary = _route_series(sbh_rows, sh_rows, t_start, t_end, t_grid_s, soil_moisture)
    return summary


def route_scada_series_vpmc(rows, now):
    """Route the common, contiguous observed period of both reservoirs in UTC."""
    groups = {}
    for row in rows:
        rid = str(row.get("reservoir_id"))
        ts = _parse_iso_utc(row.get("obs_datetime_iso"))
        if rid not in ("27", "71") or str(row.get("qc_flag", "OK")).upper() != "OK" or ts is None or ts > now:
            continue
        fields = ["sum_qx_m3s"] if rid == "27" else ["sum_qx_m3s", "qxm_m3s"]
        try:
            values = [float(row[k]) for k in fields]
        except (KeyError, ValueError, TypeError):
            continue
        if not all(math.isfinite(v) and v >= 0 for v in values):
            continue
        groups.setdefault(rid, {})[ts] = row
    if any(len(groups.get(rid, {})) < 3 for rid in ("27", "71")):
        return None
    end = min(max(group) for group in groups.values())
    start = end - timedelta(hours=72)
    for group in groups.values():
        stamps = sorted(ts for ts in group if ts <= end)
        if len(stamps) < 3 or end - stamps[-1] > timedelta(hours=3):
            return None
        start = max(start, stamps[0])
        for left, right in zip(stamps, stamps[1:]):
            if right - left > timedelta(hours=3):
                start = max(start, right)
    span = (end - start).total_seconds()
    if span < 7200:
        return None
    grid = np.linspace(0, span, math.ceil(span / DT_ROUTE_S) + 1)
    discharge, _ = _route_series(list(groups["27"].values()), list(groups["71"].values()),
                                 start, end, grid, 0.42)
    return start.timestamp() + grid, discharge


def _route_series(sbh_rows, sh_rows, t_start, t_end, t_grid_s, soil_moisture):
    q_sbh_raw = _build_causal_series(sbh_rows, t_end, t_grid_s, t_start, "sum_qx_m3s")
    q_sh_xm_raw = _build_causal_series(sh_rows, t_end, t_grid_s, t_start, "qxm_m3s") if sh_rows else np.zeros_like(t_grid_s)

    # Derive Song Hinh spillway discharge (qxt = sum_qx - qxm when missing)
    sh_xt_rows: List[Dict[str, Any]] = []
    for r in sh_rows:
        qxt = r.get("qxt_m3s")
        if qxt is None and r.get("sum_qx_m3s") is not None:
            qxt = max(0.0, float(r["sum_qx_m3s"]) - float(r.get("qxm_m3s") or 0.0))
        if qxt is not None:
            sh_xt_rows.append({**r, "qxt_calc": qxt})
    q_sh_xt_raw = _build_causal_series(sh_xt_rows, t_end, t_grid_s, t_start, "qxt_calc") if sh_xt_rows else np.zeros_like(t_grid_s)

    theta_sat = min(1.0, max(0.0, float(soil_moisture) / SOIL_MOISTURE_MAX))
    loss_val = LAMBDA_LOSS * (1.0 - 0.75 * theta_sat)
    loss_arr = np.full_like(t_grid_s, loss_val, dtype=np.float64)

    L_ba_tot = REACH_GEOMETRY["SBH_Upper"]["L_m"] + REACH_GEOMETRY["Ba_Conf_to_Inlet"]["L_m"]
    f_r1 = REACH_GEOMETRY["SBH_Upper"]["L_m"] / L_ba_tot
    f_r3 = REACH_GEOMETRY["Ba_Conf_to_Inlet"]["L_m"] / L_ba_tot

    q_sbh_conf, tau_r1 = route_vpmc_reach(q_sbh_raw, "SBH_Upper", loss_arr * f_r1)
    q_sh_conf, tau_r2a = route_vpmc_reach(q_sh_xt_raw, "SongHinh_Spillway", loss_arr)
    q_sc_ba, _ = route_vpmc_reach(q_sh_xm_raw, "SongCon_Tailrace", loss_arr * 0.5)

    q_inlet_main, tau_r3 = route_vpmc_reach(q_sbh_conf + q_sh_conf, "Ba_Conf_to_Inlet", loss_arr * f_r3)
    q_inlet_sbh, _ = route_vpmc_reach(q_sbh_conf, "Ba_Conf_to_Inlet", loss_arr * f_r3)

    q_sbh_part = float(q_inlet_sbh[-1])
    q_sh_part = float(max(0.0, q_inlet_main[-1] - q_inlet_sbh[-1]) + q_sc_ba[-1])
    q_routed = round(min(20000.0, max(0.0, float(q_inlet_main[-1] + q_sc_ba[-1]))), 2)

    return np.clip(q_inlet_main + q_sc_ba, 0, 20000), {
        "routed_confluence_m3s": q_routed,
        "routing_method": "vpmc_4reach",
        "tau_sbh_h": round(float(tau_r1[-1] + tau_r3[-1]), 2),
        "tau_sh_h": round(float(tau_r2a[-1] + tau_r3[-1]), 2) if sh_rows else None,
        "sbh_part_m3s": round(q_sbh_part, 2),
        "sh_part_m3s": round(q_sh_part, 2),
        "n_history_points": len({_parse_iso_utc(r["obs_datetime_iso"]) for r in sbh_rows}),
    }
