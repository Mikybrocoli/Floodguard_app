"""Dynamic Sentinel-1 SAR catalog management and Planetary Computer STAC on-demand/CLI ingestion."""

import argparse
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import urllib.parse
from typing import Any, Dict, List, Optional, Tuple

import httpx
import numpy as np
from PIL import Image
import rasterio
from rasterio.windows import Window
from rasterio.enums import Resampling
from scipy import ndimage
from scipy.interpolate import LinearNDInterpolator
from shapely import contains_xy
from shapely.geometry import shape

from app.core.config import SAR_CATALOG_PATH, SAR_OVERLAY_META, SPATIAL_DIR, TILES_DIR

ITEM_ID_RE = re.compile(r"^[A-Za-z0-9._-]{6,120}$")
PC_STAC_SEARCH_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
PC_STAC_ITEM_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/collections/sentinel-1-grd/items/{item_id}"
PC_SAS_SIGN_URL = "https://planetarycomputer.microsoft.com/api/sas/v1/sign?href={href}"
BBOX_WGS84 = [108.95, 12.88, 109.42, 13.18]


def _validate_item_id(item_id: str) -> str:
    cleaned = item_id.strip()
    if not ITEM_ID_RE.match(cleaned):
        raise ValueError("Invalid STAC item_id")
    return cleaned


def _validate_blob_url(url: str) -> str:
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not host.endswith(".blob.core.windows.net"):
        raise ValueError("Unexpected STAC asset host; expected *.blob.core.windows.net")
    return url


def _dedupe_catalog(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen: set[str] = set()
    out: List[Dict[str, Any]] = []
    for item in items:
        item_id = str(item.get("id", "")).strip()
        if not item_id or item_id in seen:
            continue
        seen.add(item_id)
        out.append(item)
    return out


def load_sar_catalog() -> List[Dict[str, Any]]:
    """Return dynamic SAR overlays, always refreshing the 6 baseline overlays from SAR_OVERLAY_META."""
    baseline = [dict(x) for x in SAR_OVERLAY_META]
    baseline_ids = {str(x["id"]).strip() for x in baseline}
    dynamic_entries: List[Dict[str, Any]] = []
    if SAR_CATALOG_PATH.exists():
        try:
            raw = json.loads(SAR_CATALOG_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                dynamic_entries = [
                    dict(x)
                    for x in raw
                    if isinstance(x, dict) and x.get("id") and str(x.get("id")).strip() not in baseline_ids
                ]
        except Exception:
            dynamic_entries = []
    return _dedupe_catalog(dynamic_entries + baseline)


def save_sar_catalog(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    merged = _dedupe_catalog(items + [dict(x) for x in SAR_OVERLAY_META])
    SAR_CATALOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = SAR_CATALOG_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, SAR_CATALOG_PATH)
    return merged


def register_local_sar_tile(entry: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Register a dynamic SAR tile entry at the top of sar_catalog.json."""
    current = load_sar_catalog()
    filtered = [x for x in current if x.get("id") != entry.get("id")]
    return save_sar_catalog([dict(entry)] + filtered)


def _lee_filter(img: np.ndarray, size: int = 5) -> np.ndarray:
    arr = np.asarray(img, dtype=np.float32)
    valid = arr > 0
    clean = np.where(valid, arr, np.float32(1.0))
    mean = ndimage.uniform_filter(clean, size=size)
    sq_mean = ndimage.uniform_filter(clean * clean, size=size)
    var = np.maximum(sq_mean - mean * mean, np.float32(0.0))
    noise_var = np.float32(np.median(var[valid])) if valid.any() else np.float32(1.0)
    k = np.clip(
        np.float32(1.0) - noise_var / np.maximum(var, np.float32(1e-6)),
        np.float32(0.0),
        np.float32(1.0),
    )
    out = mean + k * (clean - mean)
    return np.where(valid, np.maximum(out, np.float32(1.0)), np.float32(np.nan))


def _otsu_threshold(values: np.ndarray, nbins: int = 256) -> float:
    vals = values[np.isfinite(values)]
    if len(vals) < 16:
        return -15.5
    hist, bin_edges = np.histogram(vals, bins=nbins)
    centers = 0.5 * (bin_edges[:-1] + bin_edges[1:])
    w1 = np.cumsum(hist)
    w2 = np.cumsum(hist[::-1])[::-1]
    m1 = np.cumsum(hist * centers) / np.maximum(w1, 1e-12)
    m2 = (np.cumsum((hist * centers)[::-1]) / np.maximum(w2[::-1], 1e-12))[::-1]
    var_between = w1[:-1] * w2[1:] * (m1[:-1] - m2[1:]) ** 2
    return float(centers[int(np.argmax(var_between))])


def _water_threshold(values: np.ndarray, neg_cap: float, proxy_drop_db: float = 5.5) -> float:
    vals = values[np.isfinite(values)]
    otsu = _otsu_threshold(vals)
    if len(vals) < 16:
        return min(neg_cap, otsu)
    p75 = float(np.percentile(vals, 75))
    if p75 > 0.0:
        return min(otsu, p75 - proxy_drop_db)
    return min(neg_cap, otsu)


@lru_cache(maxsize=1)
def _load_active_fp_coords() -> Optional[Tuple[np.ndarray, np.ndarray]]:
    grid_path = SPATIAL_DIR / "webapp_grid_150m.npz"
    if not grid_path.exists():
        return None
    with np.load(grid_path) as grid:
        active_fp = grid["active_fp"].astype(bool)
        lons = grid["lon_grid"][active_fp].astype(np.float64)
        lats = grid["lat_grid"][active_fp].astype(np.float64)
    if lons.size == 0:
        return None
    return lons, lats


def _scene_covers_active_fp(geometry: Optional[Dict[str, Any]], min_coverage: float = 0.05) -> bool:
    coords = _load_active_fp_coords()
    if coords is None:
        return True
    if not geometry:
        return False
    try:
        geom = shape(geometry)
        cov = float(contains_xy(geom, coords[0], coords[1]).mean())
        return cov >= min_coverage
    except Exception:
        return False


def search_sentinel1_stac(days_back: int = 45, limit: int = 8) -> Dict[str, Any]:
    """Query Microsoft Planetary Computer STAC API for recent Sentinel-1 GRD scenes over Song Ba Ha."""
    now = datetime.now(timezone.utc)
    start = now - timedelta(days=max(1, min(365, int(days_back))))
    target_limit = max(1, min(20, int(limit)))
    fetch_limit = min(50, max(target_limit * 2, target_limit + 4))
    body = {
        "collections": ["sentinel-1-grd"],
        "bbox": BBOX_WGS84,
        "datetime": f"{start.strftime('%Y-%m-%dT%H:%M:%SZ')}/{now.strftime('%Y-%m-%dT%H:%M:%SZ')}",
        "limit": fetch_limit,
    }
    with httpx.Client(timeout=10.0) as client:
        resp = client.post(PC_STAC_SEARCH_URL, json=body)
        resp.raise_for_status()
        data = resp.json()

    existing_stac_ids = {
        str(x.get("stac_item_id"))
        for x in load_sar_catalog()
        if x.get("stac_item_id")
    }
    scenes: List[Dict[str, Any]] = []
    for feat in data.get("features", []):
        if not _scene_covers_active_fp(feat.get("geometry")):
            continue
        props = feat.get("properties", {})
        assets = feat.get("assets", {})
        iid = str(feat.get("id", ""))
        scenes.append({
            "item_id": iid,
            "datetime": str(props.get("datetime", "")),
            "platform": str(props.get("platform", "sentinel-1")),
            "orbit_state": str(props.get("sat:orbit_state", "")),
            "relative_orbit": props.get("sat:relative_orbit"),
            "has_vv_vh": ("vv" in assets and "vh" in assets),
            "already_ingested": iid in existing_stac_ids,
        })
        if len(scenes) >= target_limit:
            break
    return {
        "provider": "Microsoft Planetary Computer STAC (sentinel-1-grd)",
        "bbox": BBOX_WGS84,
        "days_back": days_back,
        "count": len(scenes),
        "scenes": scenes,
    }


def _read_cog_on_grid(signed_url: str, lon_grid: np.ndarray, lat_grid: np.ndarray) -> np.ndarray:
    h, w = lon_grid.shape
    out = np.full((h, w), np.nan, dtype=np.float32)
    with rasterio.open(signed_url) as src:
        gcps, _ = src.gcps
        if not gcps:
            return out
        pts = np.array([[g.x, g.y] for g in gcps])
        rc = np.array([[g.row, g.col] for g in gcps])
        interp_r = LinearNDInterpolator(pts, rc[:, 0])
        interp_c = LinearNDInterpolator(pts, rc[:, 1])
        target_r = interp_r(lon_grid, lat_grid)
        target_c = interp_c(lon_grid, lat_grid)
        in_swath = (
            np.isfinite(target_r)
            & np.isfinite(target_c)
            & (target_r >= 0)
            & (target_r < src.height - 1)
            & (target_c >= 0)
            & (target_c < src.width - 1)
        )
        if not in_swath.any():
            return out
        r0 = max(0, int(np.floor(target_r[in_swath].min())) - 16)
        r1 = min(src.height, int(np.ceil(target_r[in_swath].max())) + 16)
        c0 = max(0, int(np.floor(target_c[in_swath].min())) - 16)
        c1 = min(src.width, int(np.ceil(target_c[in_swath].max())) + 16)
        win_h = r1 - r0
        win_w = c1 - c0
        scale = 8 if min(win_h, win_w) >= 256 else 1
        out_h = max(1, win_h // scale)
        out_w = max(1, win_w // scale)
        patch = src.read(
            1,
            window=Window(c0, r0, win_w, win_h),
            out_shape=(out_h, out_w),
            resampling=Resampling.average,
        ).astype(np.float32)
        intensity = np.where(patch > 0, patch * patch, np.float32(0.0))
        lee_int = _lee_filter(intensity, size=3 if scale > 1 else 5)
        db_patch = np.float32(10.0) * np.log10(np.maximum(lee_int, np.float32(1.0)))
        db_patch[~np.isfinite(lee_int)] = np.nan
        scale_r = out_h / float(win_h)
        scale_c = out_w / float(win_w)
        rr_local = np.where(in_swath, (target_r - r0) * scale_r, -1.0)
        cc_local = np.where(in_swath, (target_c - c0) * scale_c, -1.0)
        sampled = ndimage.map_coordinates(
            np.nan_to_num(db_patch, nan=-9999.0),
            [rr_local, cc_local],
            order=1,
            mode="constant",
            cval=-9999.0,
        )
        valid = in_swath & (sampled > -100.0)
        out[valid] = sampled[valid].astype(np.float32)
    return out


def ingest_sentinel1_scene(item_id: str) -> Dict[str, Any]:
    """Fetch a Sentinel-1 GRD scene from Planetary Computer, segment water via Lee+Otsu, and register PNG tile."""
    clean_id = _validate_item_id(item_id)
    with httpx.Client(timeout=15.0) as client:
        item_resp = client.get(PC_STAC_ITEM_URL.format(item_id=urllib.parse.quote(clean_id, safe="")))
        item_resp.raise_for_status()
        item = item_resp.json()
        assets = item.get("assets", {})
        if "vv" not in assets:
            raise ValueError(f"STAC item {clean_id} does not expose VV asset")
        vv_href = _validate_blob_url(str(assets["vv"]["href"]))
        vv_sign_resp = client.get(PC_SAS_SIGN_URL.format(href=urllib.parse.quote(vv_href, safe="")))
        vv_sign_resp.raise_for_status()
        vv_signed = _validate_blob_url(str(vv_sign_resp.json()["href"]))

        vh_signed: Optional[str] = None
        if "vh" in assets:
            vh_href = _validate_blob_url(str(assets["vh"]["href"]))
            vh_sign_resp = client.get(PC_SAS_SIGN_URL.format(href=urllib.parse.quote(vh_href, safe="")))
            vh_sign_resp.raise_for_status()
            vh_signed = _validate_blob_url(str(vh_sign_resp.json()["href"]))

    with np.load(SPATIAL_DIR / "webapp_grid_150m.npz") as grid:
        dx = float(grid["dx"][0])
        active_fp = grid["active_fp"].astype(bool)
        lat_grid = grid["lat_grid"].astype(np.float32)
        lon_grid = grid["lon_grid"].astype(np.float32)
        mesh_corners_lonlat = grid["mesh_corners_lonlat"].tolist()

    vv_db = _read_cog_on_grid(vv_signed, lon_grid, lat_grid)
    vh_db = _read_cog_on_grid(vh_signed, lon_grid, lat_grid) if vh_signed else None

    valid_mask = active_fp & np.isfinite(vv_db)
    if not valid_mask.any():
        raise ValueError(f"Scene {clean_id} does not cover Song Ba Ha active floodplain")

    otsu_vv = _water_threshold(vv_db[valid_mask], neg_cap=-13.5, proxy_drop_db=5.5)
    flood_mask = valid_mask & (vv_db < otsu_vv)
    if vh_db is not None:
        valid_vh = valid_mask & np.isfinite(vh_db)
        if valid_vh.any():
            otsu_vh = _water_threshold(vh_db[valid_vh], neg_cap=-18.0, proxy_drop_db=5.5)
            flood_mask = flood_mask | (valid_vh & (vh_db < otsu_vh) & (vv_db < otsu_vv + 1.5))

    flood_mask = ndimage.binary_opening(flood_mask, structure=np.ones((2, 2)))
    area_km2 = round(float(flood_mask.sum() * (dx * dx) / 1e6), 2)

    h, w = flood_mask.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[flood_mask] = [14, 165, 233, 220]

    props = item.get("properties", {})
    dt_raw = str(props.get("datetime", ""))
    try:
        dt_utc = datetime.fromisoformat(dt_raw.replace("Z", "+00:00"))
        dt_ict = dt_utc.astimezone(timezone(timedelta(hours=7)))
        date_compact = dt_ict.strftime("%Y%m%d")
        date_display = dt_ict.strftime("%d/%m/%Y")
        date_ict_str = dt_ict.strftime("%Y-%m-%d %H:%M ICT")
    except Exception:
        date_compact = datetime.now(timezone.utc).strftime("%Y%m%d")
        date_display = date_compact
        date_ict_str = dt_raw

    short_hash = hashlib.sha1(clean_id.encode("utf-8")).hexdigest()[:6]
    overlay_id = f"sar_{date_compact}_{short_hash}"
    TILES_DIR.mkdir(parents=True, exist_ok=True)
    dst_png = TILES_DIR / f"{overlay_id}.png"
    tmp_png = dst_png.with_name(dst_png.stem + ".tmp.png")
    Image.fromarray(rgba, mode="RGBA").resize((w * 2, h * 2), resample=Image.Resampling.NEAREST).save(
        tmp_png, format="PNG", optimize=True
    )
    os.replace(tmp_png, dst_png)

    platform = str(props.get("platform", "Sentinel-1")).upper()
    entry = {
        "id": overlay_id,
        "label": f"{platform} STAC {date_display} ({area_km2:.2f} km² — Nạp động)",
        "url": f"/static/tiles/{overlay_id}.png",
        "date_ict": date_ict_str,
        "area_km2": area_km2,
        "stac_item_id": clean_id,
        "corners_lonlat": mesh_corners_lonlat,
    }
    register_local_sar_tile(entry)
    return entry


def main() -> None:
    parser = argparse.ArgumentParser(description="Sentinel-1 STAC search & ingest CLI for BaHa-FloodGuard")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_search = sub.add_parser("search", help="Search recent Sentinel-1 GRD scenes over Song Ba Ha")
    p_search.add_argument("--days", type=int, default=45)
    p_search.add_argument("--limit", type=int, default=8)
    p_ingest = sub.add_parser("ingest", help="Ingest a Sentinel-1 GRD STAC item_id into WebGIS tiles")
    p_ingest.add_argument("item_id", type=str)
    args = parser.parse_args()
    if args.cmd == "search":
        print(json.dumps(search_sentinel1_stac(args.days, args.limit), ensure_ascii=False, indent=2))
    elif args.cmd == "ingest":
        print(json.dumps(ingest_sentinel1_scene(args.item_id), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
