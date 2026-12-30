"""Rolling SCADA hindcast on C4. Only physical end states enter the next run."""

import hashlib
import json
import logging
import os
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile

import numpy as np

from app.core.config import OPS_DIR
from app.models.physics_2d import run_2d_inertial_solver
from app.services import ops_db, vpmc_router


@dataclass
class Snapshot:
    status: str
    version: str = ""
    start: float = 0
    end: float = 0
    mesh_id: str = ""
    reset_at: float = 0
    window_sig: str = ""
    states: dict = field(default_factory=dict)

    def summary(self):
        return dict(status=self.status, version=self.version or self.status,
                    antecedent_hours=(self.end - self.start) / 3600 if self.states else 0,
                    observed_until=datetime.fromtimestamp(self.end, timezone.utc).isoformat() if self.end else None)


def mesh_signature(mesh):
    digest = hashlib.sha256(b"warm-c4-v1")
    for key in sorted(mesh):
        digest.update(key.encode())
        digest.update(np.asarray(mesh[key]).tobytes())
    return digest.hexdigest()


def rain_window(hourly, end):
    # Precipitation at each timestamp covers the preceding hour.
    samples = {int(t): float(mm) for t, mm in zip(hourly.get("time", []), hourly.get("precipitation", []))
               if mm is not None and np.isfinite(mm) and mm >= 0 and t <= end}
    if not samples:
        return None
    last = max(samples)
    if end - last > 3600:
        return None
    first = last
    while first - 3600 in samples and last - first < 71 * 3600:
        first -= 3600
    edges = np.arange(first - 3600, last + 1, 3600)
    return edges, np.r_[0., np.cumsum([samples[t] for t in edges[1:]])]


class WarmStartManager:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.RLock()
        self.build_lock = threading.Lock()
        self.current = None

    def _read(self):
        with self.lock:
            if self.current is None:
                try:
                    with np.load(self.path, allow_pickle=False) as data:
                        meta = json.loads(str(data["meta"]))
                        states = {}
                        if meta["status"] == "ready":
                            states = {s: {k: data[f"{s}_{k}"] for k in ("h", "qx", "qy", "dur_h")}
                                      for s in ("S0", "S1", "S2")}
                        self.current = Snapshot(**meta, states=states)
                except (OSError, ValueError, TypeError, KeyError, BadZipFile):
                    self.current = Snapshot("missing_history")
            return self.current

    def get(self, mesh_id=None, now=None):
        snap = self._read()
        now = time.time() if now is None else now
        if snap.end and (now - snap.end > 86400 or snap.end > now):
            return Snapshot("auto_reset_stale", end=snap.end)
        if mesh_id and snap.mesh_id and snap.mesh_id != mesh_id:
            return Snapshot("mesh_changed")
        return snap

    def _save(self, snapshot):
        meta = vars(snapshot).copy()
        states = meta.pop("states")
        arrays = {f"{s}_{k}": value for s, fields in states.items() for k, value in fields.items()}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = NamedTemporaryFile(dir=self.path.parent, delete=False)
        try:
            with tmp:
                np.savez_compressed(tmp, meta=json.dumps(meta), **arrays)
            os.replace(tmp.name, self.path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
        self.current = snapshot

    def reset(self):
        with self.lock:
            snap = Snapshot("manual_reset", reset_at=time.time())
            self._save(snap)
            return snap

    def update(self, mesh, mesh_id, rows, hourly, now):
        with self.build_lock:
            prior = self._read()
            routed = vpmc_router.route_scada_series_vpmc(rows, now)
            if routed is None:
                return self.get(mesh_id, now.timestamp())
            ts, q = routed
            if ts[-1] < now.timestamp() - 86400:
                return self.get(mesh_id, now.timestamp())
            rain = rain_window(hourly, ts[-1])
            if rain is None:
                return self.get(mesh_id, now.timestamp())
            edges, cumulative = rain
            end = float(edges[-1])
            start = max(ts[0], float(edges[0]), end - 72 * 3600)
            if end - start < 7200 or end < prior.end:
                return self.get(mesh_id, now.timestamp())
            # Common breakpoints make the signature include every change in
            # both boundary series, including corrections to earlier readings.
            grid = np.unique(np.r_[start, ts[(ts > start) & (ts < end)],
                                   edges[(edges > start) & (edges < end)], end])
            flow = np.interp(grid, ts, q)
            total = np.interp(grid, edges, cumulative) - np.interp(start, edges, cumulative)

            def signature(mask):
                digest = hashlib.sha256(mesh_id.encode())
                for arr in (grid, flow, total):
                    digest.update(arr[mask].tobytes())
                return digest.hexdigest()

            day_start = grid - 86400
            last_high = np.maximum.accumulate(np.where(flow >= 400, grid, -np.inf))
            dry_days = ((day_start >= start) & (last_high < day_start)
                        & (np.interp(day_start, grid, flow) < 400)
                        & (total - np.interp(day_start, grid, total) < 50))
            dry_window = end - start >= 72 * 3600 and flow.max() < 500 and total[-1] < 50
            status = "auto_reset_dry" if dry_days[-1] or dry_window else "ready"
            if end <= prior.reset_at:
                return prior
            # Replay a corrected observation window from its most recent dry
            # boundary. Manual resets also exclude all earlier observations.
            restart = max(prior.reset_at, grid[dry_days][-1] if dry_days.any() else start)
            if status == "ready" and start < restart:
                start = restart
                grid = np.r_[start, grid[grid > start]]
                flow = np.interp(grid, ts, q)
                total = np.interp(grid, edges, cumulative) - np.interp(start, edges, cumulative)
            window_sig = signature(slice(None))
            if window_sig == prior.window_sig or window_sig == prior.version:
                return prior
            if status == "ready":
                exact_resume = bool(
                    prior.states
                    and prior.mesh_id == mesh_id
                    and prior.start == start
                    and prior.end in grid
                    and signature(grid <= prior.end) == prior.version
                )
                rolling_resume = bool(
                    not exact_resume
                    and prior.states
                    and prior.mesh_id == mesh_id
                    and prior.reset_at <= prior.start
                    and start > prior.start
                    and start <= prior.end < end
                    and (end - prior.start) <= 120 * 3600
                    and (not dry_days.any() or grid[dry_days][-1] <= prior.start)
                )
                if rolling_resume:
                    if prior.end not in grid:
                        grid = np.unique(np.r_[grid, prior.end])
                        flow = np.interp(grid, ts, q)
                        total = np.interp(grid, edges, cumulative) - np.interp(start, edges, cumulative)
                    snap_start = prior.start
                    begin = prior.end
                    resume = True
                    tail = grid >= prior.end
                    tail_total = total[tail] - np.interp(prior.end, grid, total)
                    d_chain = hashlib.sha256(mesh_id.encode())
                    d_chain.update(prior.version.encode())
                    for arr in (grid[tail], flow[tail], tail_total):
                        d_chain.update(arr.tobytes())
                    version = d_chain.hexdigest()
                else:
                    snap_start = start
                    begin = prior.end if exact_resume else start
                    resume = exact_resume
                    version = window_sig
                snap = Snapshot(status, version, snap_start, end, mesh_id, prior.reset_at, window_sig)
                for state in ("S0", "S1", "S2"):
                    diag = {}
                    run_2d_inertial_solver(
                        mesh, 0., 0., 1.4, infra_state=state, sim_hours=(end - begin) / 3600,
                        dt_max=18., dynamic_tide=True, tide_offset_s=begin - snap_start,
                        inflow_series=(grid - begin, flow), hourly_rain=(grid - begin, total),
                        initial_state=prior.states[state] if resume else None,
                        diagnostics=diag, capture_final_state=True,
                    )
                    snap.states[state] = diag["final_state"]
            else:
                snap = Snapshot(status, window_sig, start, end, mesh_id, prior.reset_at, window_sig)
            with self.lock:
                if self._read() is prior:  # A manual reset can supersede a running replay.
                    self._save(snap)
                return self._read()


manager = WarmStartManager(OPS_DIR / "warm_start_state_300m.npz")


def refresh_from_weather(hourly):
    from app.models import surrogate_engine

    try:
        engine = surrogate_engine.engine
        if engine is None or not engine.c4_lsg_available:
            return
        if not ops_db._is_postgres() and not ops_db.OPS_DB_PATH.exists():
            return
        try:
            rows = ops_db.list_scada_history(hours=96)
        except Exception as exc:
            if "no such table" in str(exc).lower():
                return
            raise
        manager.update(engine.coarse_300m_c4_mesh, engine.warm_mesh_id,
                       rows, hourly, datetime.now(timezone.utc))
    except Exception:
        logging.getLogger(__name__).exception("SCADA warm-start refresh failed")
