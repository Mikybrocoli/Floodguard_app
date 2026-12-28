"""Automatic file watcher and zero-downtime RAM hot-reload coordinator for research data."""

import asyncio
from datetime import datetime, timezone
import sys
import threading
from pathlib import Path
from typing import Dict, List, Tuple

from app.core.config import BASE_DIR, ENABLE_AUTO_SYNC, ENABLE_LIGHT_AUTO_SYNC, SAR_CATALOG_PATH, SPATIAL_DIR
from app.models.surrogate_engine import reload_engine

RESEARCH_DIR = BASE_DIR.parents[1]
SCRIPTS_DIR = BASE_DIR / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import prepare_webapp_bundle as bundler  # noqa: E402

HEAVY_WATCHED_FILES = [
    RESEARCH_DIR / "results" / "lhs_180_cache_12h_v3_carved300.npz",
    RESEARCH_DIR / "results" / "fastflood_lsg_v3_wse_12h.pkl",
    RESEARCH_DIR / "results" / "fastflood_webapp_depth_12h_geom.pkl",
    RESEARCH_DIR / "results" / "fastflood_webapp_duration_12h_geom.pkl",
    RESEARCH_DIR / "results" / "fastflood_lsg_v3_c4_12h.pkl",
    RESEARCH_DIR / "results" / "fastflood_webapp_depth_12h_c4.pkl",
    RESEARCH_DIR / "results" / "fastflood_webapp_duration_12h_c4.pkl",
    RESEARCH_DIR / "spatial_data" / "dem_bare_30m.tif",
    RESEARCH_DIR / "spatial_data" / "dem_S0_1993_baseline.tif",
    RESEARCH_DIR / "spatial_data" / "manning_n_30m.tif",
    RESEARCH_DIR / "spatial_data" / "expressway_mask.tif",
    RESEARCH_DIR / "spatial_data" / "ql1a_mask.tif",
    RESEARCH_DIR / "spatial_data" / "bridge_culvert_mask.tif",
    RESEARCH_DIR / "spatial_data" / "sar_rtc" / "flood_20201111.tif",
    RESEARCH_DIR / "spatial_data" / "sar_rtc" / "flood_20211130.tif",
    RESEARCH_DIR / "spatial_data" / "sar_rtc" / "flood_20251115.tif",
    RESEARCH_DIR / "spatial_data" / "sar_rtc" / "flood_20251116.tif",
    RESEARCH_DIR / "spatial_data" / "sar_rtc" / "flood_20251121.tif",
    RESEARCH_DIR / "spatial_data" / "sar_rtc" / "flood_20251128.tif",
]

LIGHT_WATCHED_FILES = [
    RESEARCH_DIR / "results" / "branch1_sar_shap_results.json",
    RESEARCH_DIR / "results" / "nov2025_sar_did_shap_results.json",
    RESEARCH_DIR / "results" / "five_gaps_upgraded_results.json",
    RESEARCH_DIR / "results" / "corrected_observation_audit.json",
    RESEARCH_DIR / "results" / "ct01_separation_audit_results.json",
    RESEARCH_DIR / "results" / "csi_landcover_vpmc_audit_results.json",
    RESEARCH_DIR / "results" / "culvert_12h_and_warmstart_results.json",
    RESEARCH_DIR / "results" / "lsg_v3_wse_12h_results.json",
    RESEARCH_DIR / "results" / "integrated_5in1_pilot_results.json",
    RESEARCH_DIR / "results" / "paper2_multistorm_pareto_results.json",
    RESEARCH_DIR / "results" / "paper2_firo_uncertainty_results.json",
    RESEARCH_DIR / "results" / "paper2_economic_cba_results.json",
    RESEARCH_DIR / "spatial_data" / "hydro_meteo_2020_2025_2026.json",
    RESEARCH_DIR / "spatial_data" / "osm_infrastructure.geojson",
    RESEARCH_DIR / "spatial_data" / "priority_CT01_survey_checkpoints.geojson",
    RESEARCH_DIR / "spatial_data" / "hoa_thinh_2025_boundary.geojson",
    RESEARCH_DIR / "templates" / "field_survey_CT01_culverts_and_Nov2025_HWM.csv",
]


def _snapshot_files() -> Dict[Path, Tuple[int, int]]:
    snap: Dict[Path, Tuple[int, int]] = {}
    for p in HEAVY_WATCHED_FILES + LIGHT_WATCHED_FILES:
        if p.exists():
            st = p.stat()
            snap[p] = (st.st_mtime_ns, st.st_size)
    return snap


def _snapshot_local_files() -> Dict[Path, Tuple[int, int]]:
    snap: Dict[Path, Tuple[int, int]] = {}
    for p in (SAR_CATALOG_PATH, SPATIAL_DIR / "research_metrics.json"):
        if p.exists():
            st = p.stat()
            snap[p] = (st.st_mtime_ns, st.st_size)
    return snap


class ResearchSyncManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._fingerprints = _snapshot_files()
        self._local_fingerprints = _snapshot_local_files()
        self.data_version: int = 1
        self.last_synced_at: str = datetime.now(timezone.utc).isoformat()
        self.is_rebuilding: bool = False
        self.last_changed_files: List[str] = []
        self.last_sync_mode: str = "initial" if self._fingerprints else "standalone_bundle"

    def get_status(self) -> dict:
        return {
            "data_version": self.data_version,
            "last_synced_at": self.last_synced_at,
            "is_rebuilding": self.is_rebuilding,
            "watched_files_count": len(self._fingerprints) + len(self._local_fingerprints),
            "last_changed_files": self.last_changed_files,
            "last_sync_mode": self.last_sync_mode,
        }

    def bump_version(self, reason: str) -> dict:
        with self._lock:
            self._local_fingerprints = _snapshot_local_files()
            self.data_version += 1
            self.last_synced_at = datetime.now(timezone.utc).isoformat()
            self.last_changed_files = [reason]
            self.last_sync_mode = "hot_catalog"
            return self.get_status()

    def check_and_sync(self, force_sync: bool = False, force_full: bool = False, allow_heavy: bool = True) -> dict:
        with self._lock:
            current_local = _snapshot_local_files()
            changed_local = [p.name for p in current_local if current_local.get(p) != self._local_fingerprints.get(p)]
            if changed_local and not force_sync and not force_full:
                self._local_fingerprints = current_local
                self.data_version += 1
                self.last_synced_at = datetime.now(timezone.utc).isoformat()
                self.last_changed_files = changed_local
                self.last_sync_mode = "hot_catalog"
                return {"updated": True, **self.get_status()}

            if not bundler.has_external_research_sources():
                if force_sync:
                    reload_engine()
                    self._local_fingerprints = _snapshot_local_files()
                    self.data_version += 1
                    self.last_synced_at = datetime.now(timezone.utc).isoformat()
                    self.last_changed_files = ["standalone_reload"]
                    self.last_sync_mode = "standalone_bundle"
                    return {"updated": True, **self.get_status()}
                return {"updated": False, **self.get_status()}

            current = _snapshot_files()
            changed_heavy = [p.name for p in HEAVY_WATCHED_FILES if current.get(p) != self._fingerprints.get(p)] if allow_heavy else []
            changed_light = [p.name for p in LIGHT_WATCHED_FILES if current.get(p) != self._fingerprints.get(p)]
            if not force_sync and not force_full and not changed_heavy and not changed_light:
                return {"updated": False, **self.get_status()}

            self.is_rebuilding = True
            try:
                if force_full or changed_heavy:
                    res = bundler.rebuild_full_bundle()
                else:
                    res = bundler.sync_lightweight_assets()
                reload_engine()
                self._fingerprints = _snapshot_files()
                self._local_fingerprints = _snapshot_local_files()
                self.data_version += 1
                self.last_synced_at = datetime.now(timezone.utc).isoformat()
                changed_all = changed_heavy + changed_light
                self.last_changed_files = changed_all if changed_all else ["manual_reload"]
                self.last_sync_mode = str(res.get("mode", "lightweight"))
            finally:
                self.is_rebuilding = False
            return {"updated": True, **self.get_status()}


sync_manager = ResearchSyncManager()


async def watch_research_files_loop(stop_event: asyncio.Event, interval_s: float = 3.0) -> None:
    if not (ENABLE_AUTO_SYNC or ENABLE_LIGHT_AUTO_SYNC):
        await stop_event.wait()
        return
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval_s)
        except asyncio.TimeoutError:
            await asyncio.to_thread(sync_manager.check_and_sync, False, False, ENABLE_AUTO_SYNC)
