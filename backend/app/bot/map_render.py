"""Smooth Pillow flood-depth map renderer for Telegram photo & Mini App overlays."""

import base64
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import io
import json
import logging
import math
import threading
from typing import Any, Dict, Optional, Tuple

import httpx
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from pyproj import Transformer
from scipy import ndimage
from shapely.geometry import LineString, box

from app.core import config
from app.services.live_weather import _strip_vi_accents

_SIZE = (1280, 960)
_TOPO_DPI = 154
_WIDTH_M = 6000
ZOOM_WIDTHS_M = (6000, 3000, 1500)
_TOPO_EXPORT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/export"
_ESRI_XYZ = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"
_OSM_XYZ = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
_MERCATOR_HALF = 20037508.342789244
_LOGGER = logging.getLogger(__name__)

_BASEMAP_CACHE_LOCK = threading.Lock()
_BASEMAP_CACHE: "OrderedDict[Tuple[int, int, int, int], Image.Image]" = OrderedDict()

# Continuous flood depth colormap stops (in metres above ground)
_DEPTH_STOPS = np.array([0.08, 0.15, 0.35, 0.85, 1.50, 2.50], dtype=np.float32)
_RED_STOPS = np.array([56.0, 56.0, 37.0, 115.0, 220.0, 175.0], dtype=np.float32)
_GREEN_STOPS = np.array([189.0, 189.0, 99.0, 52.0, 38.0, 20.0], dtype=np.float32)
_BLUE_STOPS = np.array([248.0, 248.0, 235.0, 212.0, 68.0, 45.0], dtype=np.float32)
_ALPHA_STOPS = np.array([0.0, 110.0, 142.0, 165.0, 184.0, 204.0], dtype=np.float32)

_FONT_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/segoeui.ttf",
    "arial.ttf",
)

_FONT_BOLD_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
    "arialbd.ttf",
)


def _load_fonts() -> Tuple[ImageFont.ImageFont, ImageFont.ImageFont, ImageFont.ImageFont, bool]:
    for reg_path, bold_path in zip(_FONT_CANDIDATES, _FONT_BOLD_CANDIDATES):
        try:
            f_title = ImageFont.truetype(bold_path, 34)
            f_sub = ImageFont.truetype(reg_path, 24)
            f_legend = ImageFont.truetype(reg_path, 21)
            return f_title, f_sub, f_legend, True
        except OSError:
            continue
    for reg_path in _FONT_CANDIDATES:
        try:
            f_title = ImageFont.truetype(reg_path, 24)
            f_sub = ImageFont.truetype(reg_path, 19)
            f_legend = ImageFont.truetype(reg_path, 17)
            return f_title, f_sub, f_legend, True
        except OSError:
            continue
    default_font = ImageFont.load_default()
    return default_font, default_font, default_font, False


def _safe_text(text: str, unicode_ok: bool, max_len: int = 68) -> str:
    clean = " ".join(str(text or "").split())
    if len(clean) > max_len:
        clean = clean[: max_len - 1] + "…"
    return clean if unicode_ok else _strip_vi_accents(clean)


@lru_cache(maxsize=1)
def _utm_to_wgs() -> Transformer:
    return Transformer.from_crs(32649, 4326, always_xy=True)


@lru_cache(maxsize=1)
def _utm_to_3857() -> Transformer:
    return Transformer.from_crs(32649, 3857, always_xy=True)


def _fetch_xyz_tile_grid(
    url_template: str,
    z: int,
    tx0: int,
    tx1: int,
    ty0: int,
    ty1: int,
) -> Optional[Image.Image]:
    n_tiles = 1 << z
    coords = [
        (tx, ty)
        for ty in range(ty0, ty1 + 1)
        for tx in range(tx0, tx1 + 1)
        if 0 <= tx < n_tiles and 0 <= ty < n_tiles
    ]
    if not coords or len(coords) > 64:
        return None

    headers = {"User-Agent": "BaHa-FloodGuard/3.1 (Flood Monitoring DSS)"}
    tiles: Dict[Tuple[int, int], Image.Image] = {}

    with httpx.Client(timeout=httpx.Timeout(8.0, connect=4.0), headers=headers) as client:
        def _get_one(xy: Tuple[int, int]) -> Tuple[Tuple[int, int], Optional[Image.Image]]:
            tx, ty = xy
            url = url_template.format(z=z, x=tx, y=ty)
            try:
                resp = client.get(url)
                resp.raise_for_status()
                with Image.open(io.BytesIO(resp.content)) as im:
                    return xy, im.convert("RGB")
            except (httpx.HTTPError, OSError, ValueError):
                return xy, None

        with ThreadPoolExecutor(max_workers=min(8, len(coords))) as pool:
            for xy, im in pool.map(_get_one, coords):
                if im is not None:
                    tiles[xy] = im

    if len(tiles) < max(1, math.ceil(0.75 * len(coords))):
        return None

    mosaic_w = (tx1 - tx0 + 1) * 256
    mosaic_h = (ty1 - ty0 + 1) * 256
    mosaic = Image.new("RGB", (mosaic_w, mosaic_h), "#f5f1e9")
    for (tx, ty), im in tiles.items():
        if im.size != (256, 256):
            im = im.resize((256, 256), Image.Resampling.BILINEAR)
        mosaic.paste(im, ((tx - tx0) * 256, (ty - ty0) * 256))
    return mosaic


def _stitch_xyz_basemap(bounds: Tuple[float, float, float, float]) -> Optional[Image.Image]:
    """Fetch and warp Web Mercator XYZ tiles to match the exact UTM 49N bounding box."""
    xmin, ymin, xmax, ymax = bounds
    width_m = max(1.0, xmax - xmin)
    z = 14 if width_m >= 4500 else (15 if width_m >= 2200 else 16)
    n_tiles = 1 << z
    span = 2.0 * _MERCATOR_HALF

    t3857 = _utm_to_3857()
    # Target corners in order: Top-Left, Bottom-Left, Bottom-Right, Top-Right
    utm_corners = [(xmin, ymax), (xmin, ymin), (xmax, ymin), (xmax, ymax)]
    merc_corners = [t3857.transform(ux, uy) for ux, uy in utm_corners]
    frac_corners = [
        (((mx + _MERCATOR_HALF) / span) * n_tiles, ((_MERCATOR_HALF - my) / span) * n_tiles)
        for mx, my in merc_corners
    ]
    tx0 = int(math.floor(min(fc[0] for fc in frac_corners)))
    tx1 = int(math.floor(max(fc[0] for fc in frac_corners)))
    ty0 = int(math.floor(min(fc[1] for fc in frac_corners)))
    ty1 = int(math.floor(max(fc[1] for fc in frac_corners)))

    mosaic = _fetch_xyz_tile_grid(_ESRI_XYZ, z, tx0, tx1, ty0, ty1)
    if mosaic is None:
        mosaic = _fetch_xyz_tile_grid(_OSM_XYZ, z, tx0, tx1, ty0, ty1)
    if mosaic is None:
        return None

    quad_pts: list[float] = []
    for fx, fy in frac_corners:
        quad_pts.append((fx - tx0) * 256.0)
        quad_pts.append((fy - ty0) * 256.0)
    return mosaic.transform(
        _SIZE,
        Image.Transform.QUAD,
        tuple(quad_pts),
        resample=Image.Resampling.BICUBIC,
    )


def _topographic_map(bounds: Tuple[float, float, float, float]) -> Optional[Image.Image]:
    key = tuple(int(round(v)) for v in bounds)
    with _BASEMAP_CACHE_LOCK:
        cached = _BASEMAP_CACHE.get(key)
        if cached is not None:
            _BASEMAP_CACHE.move_to_end(key)
            return cached.copy()

    # Prefer fast CDN-cached XYZ tile stitching; fall back to Esri MapServer export
    img = _stitch_xyz_basemap(bounds)
    if img is None:
        try:
            response = httpx.get(
                _TOPO_EXPORT,
                params={
                    "bbox": ",".join(f"{v:.3f}" for v in bounds),
                    "bboxSR": 32649,
                    "imageSR": 32649,
                    "size": f"{_SIZE[0]},{_SIZE[1]}",
                    "dpi": _TOPO_DPI,
                    "format": "png32",
                    "f": "image",
                },
                timeout=httpx.Timeout(18.0, connect=5.0),
            )
            response.raise_for_status()
            with Image.open(io.BytesIO(response.content)) as source:
                if source.size == _SIZE and source.format == "PNG":
                    img = source.convert("RGB")
        except (httpx.HTTPError, OSError, ValueError) as exc:
            _LOGGER.info("Topographic basemap unavailable (%s)", type(exc).__name__)

    if img is not None:
        with _BASEMAP_CACHE_LOCK:
            _BASEMAP_CACHE[key] = img.copy()
            _BASEMAP_CACHE.move_to_end(key)
            while len(_BASEMAP_CACHE) > 32:
                _BASEMAP_CACHE.popitem(last=False)
    return img


@lru_cache(maxsize=1)
def _local_corridors():
    transform = Transformer.from_crs(4326, 32649, always_xy=True)
    with (config.SPATIAL_DIR / "corridors.geojson").open(encoding="utf-8") as source:
        features = json.load(source)["features"]
    corridors = []
    for feature in features:
        geometry = feature["geometry"]
        if geometry["type"] != "LineString" or len(geometry["coordinates"]) < 2:
            continue
        lon, lat = zip(*geometry["coordinates"])
        line = LineString(list(zip(*transform.transform(lon, lat))))
        props = feature["properties"]
        corridors.append((line, props["category"], props.get("name") or props.get("ref")))
    return corridors


def _draw_local_geography(image, bounds, font, unicode_ok, draw_lines, width_m: int = _WIDTH_M):
    """Anchor names to the visible portion of the actual road or river geometry."""
    xmin, _, _, ymax = bounds
    mpp = width_m / image.width
    min_len = max(20.0, width_m * 0.015)
    view = box(*bounds)
    draw = ImageDraw.Draw(image)
    colors = {"river": "#3887ac", "railway": "#77716b", "ql1a": "#be8437", "expressway": "#ba722c"}
    labels = []
    try:
        corridors = _local_corridors()
    except (OSError, ValueError, KeyError):
        return
    for line, kind, name in corridors:
        if not line.intersects(view):
            continue
        visible = line.intersection(view)
        pieces = getattr(visible, "geoms", (visible,))
        for part in pieces:
            if part.geom_type != "LineString" or part.length == 0:
                continue
            if draw_lines:
                points = [((x - xmin) / mpp, (ymax - y) / mpp) for x, y in part.coords]
                draw.line(points, fill=colors.get(kind, "#888888"), width=6 if kind == "river" else 3)
            if name and part.length > min_len:
                mid = part.interpolate(.5, normalized=True)
                labels.append((name, kind, part.length, (mid.x - xmin) / mpp, (ymax - mid.y) / mpp))
    taken = [box(image.width / 2 - 28, image.height / 2 - 50, image.width / 2 + 28, image.height / 2 + 10)]
    used = set()
    for name, kind, _, x, y in sorted(labels, key=lambda item: (item[1] == "river", item[2]), reverse=True):
        label = _safe_text(name, unicode_ok, 35)
        if name in used:
            continue
        rect = box(*draw.textbbox((x, y), label, font=font, anchor="mm", stroke_width=4))
        if not box(10, 10, image.width - 10, image.height - 10).covers(rect) or any(rect.intersects(r) for r in taken):
            continue
        draw.text((x, y), label, font=font, anchor="mm", fill=colors["river"] if kind == "river" else "#303a40",
                  stroke_fill="white", stroke_width=3)
        taken.append(rect.buffer(12))
        used.add(name)
        if len(used) == 6:
            break


def _resample_smooth_depth(
    eng,
    h_grid: np.ndarray,
    lat: float,
    lon: float,
    width_m: int,
    target_size: Tuple[int, int],
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, Tuple[float, float, float, float], float]:
    """Smoothly resample continuous flood depth and domain mask onto a local UTM box."""
    fp = np.asarray(getattr(eng, "flood_display_mask", eng.active_fp), dtype=bool)
    h = np.asarray(h_grid, dtype=np.float32)
    fp = fp & np.isfinite(h)
    h_valid = np.where(fp, np.maximum(h, 0.0), 0.0).astype(np.float32)
    fp_f = fp.astype(np.float32)

    target_w, target_h = target_size
    metres_per_pixel = width_m / target_w
    cells_per_pixel = metres_per_pixel / eng.dx
    x_utm, y_utm = eng._wgs_to_utm.transform(float(lon), float(lat))
    col = (x_utm - eng.mesh_xmin) / eng.dx
    row = (eng.mesh_ymax - y_utm) / eng.dx
    left = col - target_w * cells_per_pixel / 2
    top = row - target_h * cells_per_pixel / 2
    affine_params = (cells_per_pixel, 0, left, 0, cells_per_pixel, top)

    max_h = float(h_valid.max()) if h_valid.size else 0.0
    depth_resample = Image.Resampling.BICUBIC if max_h > 0.0 else Image.Resampling.BILINEAR
    h_num = np.asarray(
        Image.fromarray(h_valid, mode="F").transform(
            (target_w, target_h), Image.Transform.AFFINE, affine_params,
            resample=depth_resample, fillcolor=0.0,
        ),
        dtype=np.float32,
    )
    if max_h > 0.0:
        h_num = np.clip(h_num, 0.0, max_h)
    fp_img = np.asarray(
        Image.fromarray(fp_f, mode="F").transform(
            (target_w, target_h), Image.Transform.AFFINE, affine_params,
            resample=Image.Resampling.BILINEAR, fillcolor=0.0,
        ),
        dtype=np.float32,
    )
    valid_px = fp_img >= 0.5
    h_img = np.where(valid_px, h_num / np.maximum(fp_img, 1e-6), 0.0)
    if max_h > 0.0:
        h_img = np.clip(h_img, 0.0, max_h)
    bounds = (
        x_utm - width_m / 2,
        y_utm - target_h * metres_per_pixel / 2,
        x_utm + width_m / 2,
        y_utm + target_h * metres_per_pixel / 2,
    )
    return h_img, valid_px, fp_img, bounds, metres_per_pixel


@lru_cache(maxsize=1)
def _permanent_water_30m_image() -> Optional[Image.Image]:
    path = config.TILES_DIR / "permanent_water_30m.png"
    try:
        with Image.open(path) as img:
            return img.convert("RGBA").copy()
    except OSError:
        return None


def _resample_permanent_water_rgba(
    eng,
    lat: float,
    lon: float,
    width_m: int,
    target_size: Tuple[int, int],
) -> np.ndarray:
    """Resample permanent inland water cleanly from 30 m tile (or feathered 150 m fallback)."""
    wc80 = getattr(eng, "wc80_frac", None)
    osm_r = getattr(eng, "osm_river_frac", None)
    ocean = getattr(eng, "ocean_mask", None)
    target_w, target_h = target_size
    if wc80 is None or osm_r is None or ocean is None:
        return np.zeros((target_h, target_w, 4), dtype=np.uint8)

    metres_per_pixel = width_m / target_w
    x_utm, y_utm = eng._wgs_to_utm.transform(float(lon), float(lat))

    pw_tile = _permanent_water_30m_image()
    grid_h, grid_w = eng.active_fp.shape
    if pw_tile is not None and pw_tile.size[0] >= grid_w * 2 and pw_tile.size[1] >= grid_h * 2:
        tile_w, tile_h = pw_tile.size
        px_per_m_x = tile_w / (grid_w * eng.dx)
        px_per_m_y = tile_h / (grid_h * eng.dx)
        col_pw = (x_utm - eng.mesh_xmin) * px_per_m_x
        row_pw = (eng.mesh_ymax - y_utm) * px_per_m_y
        step_x = metres_per_pixel * px_per_m_x
        step_y = metres_per_pixel * px_per_m_y
        affine_pw = (
            step_x, 0.0, col_pw - target_w * step_x / 2.0,
            0.0, step_y, row_pw - target_h * step_y / 2.0,
        )
        sampled = np.asarray(
            pw_tile.transform(
                (target_w, target_h), Image.Transform.AFFINE, affine_pw,
                resample=Image.Resampling.BILINEAR, fillcolor=(15, 98, 168, 0),
            ),
            dtype=np.uint8,
        ).copy()
        sampled[..., 3] = np.clip(sampled[..., 3].astype(np.float32) * (185.0 / 215.0), 0.0, 185.0).astype(np.uint8)
        return sampled

    pw_mask = (((wc80 + osm_r) >= 0.5) & (~ocean)).astype(np.float32)
    cells_per_pixel = metres_per_pixel / eng.dx
    col = (x_utm - eng.mesh_xmin) / eng.dx
    row = (eng.mesh_ymax - y_utm) / eng.dx
    left = col - target_w * cells_per_pixel / 2
    top = row - target_h * cells_per_pixel / 2
    affine_params = (cells_per_pixel, 0, left, 0, cells_per_pixel, top)
    pw_img = np.asarray(
        Image.fromarray(pw_mask, mode="F").transform(
            (target_w, target_h), Image.Transform.AFFINE, affine_params,
            resample=Image.Resampling.BILINEAR, fillcolor=0.0,
        ),
        dtype=np.float32,
    )
    feathered = np.clip((pw_img - 0.30) / 0.30, 0.0, 1.0)
    feathered = feathered * feathered * (3.0 - 2.0 * feathered)
    rgba = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    vis = feathered > 0.01
    rgba[vis, 0] = 15
    rgba[vis, 1] = 98
    rgba[vis, 2] = 168
    rgba[vis, 3] = np.clip(feathered[vis] * 185.0, 0.0, 185.0).astype(np.uint8)
    return rgba


def _smooth_domain_weight(fp_img: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian-feather the 150 m domain boundary while keeping interior centers exact."""
    smoothed = ndimage.gaussian_filter(fp_img.astype(np.float32), sigma=sigma, mode="nearest")
    smoothed = np.where(smoothed >= 0.996, 1.0, np.where(smoothed <= 0.004, 0.0, smoothed))
    return np.clip(smoothed, 0.0, 1.0).astype(np.float32)


def _colorize_smooth_flood_rgba(
    h_img: np.ndarray,
    valid_weight: np.ndarray,
    nodata_weight: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Render continuous multi-stop flood gradient with feathered edges and optional soft no-data veil."""
    h_clip = np.clip(h_img, 0.0, float(_DEPTH_STOPS[-1])).astype(np.float32)
    r = np.interp(h_clip, _DEPTH_STOPS, _RED_STOPS)
    g = np.interp(h_clip, _DEPTH_STOPS, _GREEN_STOPS)
    b = np.interp(h_clip, _DEPTH_STOPS, _BLUE_STOPS)
    flood_a = np.interp(h_clip, _DEPTH_STOPS, _ALPHA_STOPS) * np.clip(valid_weight, 0.0, 1.0)

    if nodata_weight is not None:
        nd_w = np.clip(nodata_weight, 0.0, 1.0)
        nd_a = 38.0 * nd_w
        total_a = flood_a + nd_a * (1.0 - flood_a / 255.0)
        safe_a = np.maximum(total_a, 1e-6)
        r = (r * flood_a + 100.0 * nd_a * (1.0 - flood_a / 255.0)) / safe_a
        g = (g * flood_a + 112.0 * nd_a * (1.0 - flood_a / 255.0)) / safe_a
        b = (b * flood_a + 128.0 * nd_a * (1.0 - flood_a / 255.0)) / safe_a
        out_a = total_a
    else:
        out_a = flood_a

    rgba = np.zeros((*h_img.shape, 4), dtype=np.uint8)
    rgba[..., 0] = np.clip(r, 0.0, 255.0).astype(np.uint8)
    rgba[..., 1] = np.clip(g, 0.0, 255.0).astype(np.uint8)
    rgba[..., 2] = np.clip(b, 0.0, 255.0).astype(np.uint8)
    rgba[..., 3] = np.clip(out_a, 0.0, 255.0).astype(np.uint8)
    return rgba


def render_point_flood_map_png(
    eng,
    h_grid: np.ndarray,
    lat: float,
    lon: float,
    location_name: str,
    scenario_label: str,
    width_m: int = _WIDTH_M,
) -> bytes:
    """Render a smooth local flood map centred on the requested WGS84 point (bounded within 1.5–6 km)."""
    width_m = max(1500, min(6000, int(width_m)))
    target_w, target_h = _SIZE
    h_img, valid_px, fp_img, bounds, metres_per_pixel = _resample_smooth_depth(
        eng, h_grid, lat, lon, width_m, _SIZE
    )

    fp_smooth = _smooth_domain_weight(fp_img, sigma=7.0)
    rgba_hi = _colorize_smooth_flood_rgba(h_img, valid_weight=fp_smooth, nodata_weight=1.0 - fp_smooth)
    pw_rgba = _resample_permanent_water_rgba(eng, lat, lon, width_m, _SIZE)
    overlay = Image.alpha_composite(
        Image.fromarray(rgba_hi, mode="RGBA"),
        Image.fromarray(pw_rgba, mode="RGBA"),
    )

    basemap = _topographic_map(bounds)
    offline = basemap is None
    if offline:
        basemap = Image.new("RGB", _SIZE, "#f5f1e9")
    f_title, f_sub, f_legend, unicode_ok = _load_fonts()
    map_img = Image.alpha_composite(basemap.convert("RGBA"), overlay).convert("RGB")
    _draw_local_geography(map_img, bounds, f_legend, unicode_ok, draw_lines=offline, width_m=width_m)

    header_h = 104
    legend_h = 132
    canvas = Image.new("RGB", (target_w, target_h + header_h + legend_h), (15, 23, 42))
    canvas.paste(map_img, (0, header_h))

    draw = ImageDraw.Draw(canvas)

    # Header text
    title = _safe_text(location_name, unicode_ok, max_len=58)
    subtitle = _safe_text(scenario_label, unicode_ok, max_len=78)
    draw.text((20, 10), title, fill=(248, 250, 252), font=f_title)
    draw.text((20, 58), subtitle, fill=(216, 224, 235), font=f_sub)

    has_flood_in_view = bool((valid_px & (h_img >= 0.15)).any())
    if valid_px.any() and not has_flood_in_view:
        badge_txt = _safe_text("Hiện không ngập (< 0,15 m)", unicode_ok, 40)
        bw = int(draw.textlength(badge_txt, font=f_sub)) + 28
        draw.rounded_rectangle((20, header_h + 18, 20 + bw, header_h + 58), radius=10, fill=(6, 95, 70), outline=(52, 211, 153), width=2)
        draw.text((34, header_h + 25), badge_txt, fill=(236, 253, 245), font=f_sub)

    px = target_w // 2
    py = header_h + target_h // 2
    draw.line([(px - 22, py), (px + 22, py)], fill="white", width=3)
    draw.line([(px, py - 22), (px, py + 22)], fill="white", width=3)
    draw.ellipse((px - 13, py - 13, px + 13, py + 13), fill="white", outline=(15, 23, 42))
    draw.ellipse((px - 8, py - 8, px + 8, py + 8), fill=(239, 68, 68))

    # Bottom legend bar with smooth continuous flood gradient swatch
    ly = target_h + header_h + 16
    x_cur = 20
    draw.rectangle((x_cur, ly + 2, x_cur + 19, ly + 21), fill=(245, 241, 233))
    x_cur += 25
    dry_lbl = "<0,15 m"
    draw.text((x_cur, ly), dry_lbl, fill=(226, 232, 240), font=f_legend)
    x_cur += int(draw.textlength(dry_lbl, font=f_legend)) + 24

    grad_w = 180
    grad_h = 19
    grad_vals = np.broadcast_to(np.linspace(0.15, 2.50, grad_w, dtype=np.float32), (grad_h, grad_w))
    grad_rgba = _colorize_smooth_flood_rgba(grad_vals, np.ones_like(grad_vals))
    grad_bg = Image.new("RGBA", (grad_w, grad_h), (245, 241, 233, 255))
    grad_bar = Image.alpha_composite(grad_bg, Image.fromarray(grad_rgba, mode="RGBA")).convert("RGB")
    canvas.paste(grad_bar, (x_cur, ly + 2))
    draw.rectangle((x_cur, ly + 2, x_cur + grad_w, ly + 2 + grad_h), outline=(148, 163, 184), width=1)
    x_cur += grad_w + 10
    grad_lbl = _safe_text("0,15 → 0,5 → 1,2 → ≥2,5 m" if unicode_ok else "0,15 -> 0,5 -> 1,2 -> >=2,5 m", unicode_ok, 38)
    draw.text((x_cur, ly), grad_lbl, fill=(226, 232, 240), font=f_legend)
    x_cur += int(draw.textlength(grad_lbl, font=f_legend)) + 24

    draw.rectangle((x_cur, ly + 2, x_cur + 19, ly + 21), fill=(15, 98, 168))
    pw_lbl = _safe_text("Sông, hồ", unicode_ok)
    draw.text((x_cur + 25, ly), pw_lbl, fill=(226, 232, 240), font=f_legend)
    x_cur += 25 + int(draw.textlength(pw_lbl, font=f_legend)) + 20

    draw.rectangle((x_cur, ly + 2, x_cur + 19, ly + 21), fill=(210, 212, 214))
    draw.text((x_cur + 25, ly), _safe_text("Vùng mờ: ngoài lưới 150 m", unicode_ok), fill=(226, 232, 240), font=f_legend)

    scale_y = ly + 44
    if width_m >= 4000:
        scale_m, scale_lbl = 1000, "1 km"
    elif width_m >= 2000:
        scale_m, scale_lbl = 500, "500 m"
    else:
        scale_m, scale_lbl = 250, "250 m"
    end_x = 20 + round(scale_m / metres_per_pixel)
    draw.line([(20, scale_y - 6), (20, scale_y), (end_x, scale_y), (end_x, scale_y - 6)], fill="white", width=3)
    draw.text((end_x + 12, scale_y - 12), scale_lbl, fill="white", font=f_sub)
    width_km_str = f"{width_m / 1000:g}".replace(".", ",")
    grid_label = _safe_text(f"Khung {width_km_str} km • Lưới {eng.dx:g} m (tự làm mịn)", unicode_ok)
    draw.text((target_w - 20, scale_y), grid_label, anchor="rm", fill="white", font=f_sub)
    credit = "Nền đường, sông cục bộ • © OpenStreetMap contributors" if offline else "Nền Esri World Topographic Map / OpenStreetMap"
    draw.text((20, scale_y + 22), _safe_text(credit, unicode_ok, 120), fill=(185, 199, 215), font=f_legend)

    buf = io.BytesIO()
    canvas.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def render_local_smooth_overlay_png(
    eng,
    h_grid: np.ndarray,
    lat: float,
    lon: float,
    width_m: int = _WIDTH_M,
    size_px: int = 1024,
) -> Dict[str, Any]:
    """Generate a high-res smooth RGBA flood overlay & WGS84 bounds strictly locked to the sender's local box."""
    width_m = max(1500, min(6000, int(width_m)))
    h_img, valid_px, fp_img, bounds, _ = _resample_smooth_depth(
        eng, h_grid, lat, lon, width_m, (size_px, size_px)
    )
    fp_smooth = _smooth_domain_weight(fp_img, sigma=6.0)
    rgba = _colorize_smooth_flood_rgba(h_img, valid_weight=fp_smooth, nodata_weight=None)
    pw_rgba = _resample_permanent_water_rgba(eng, lat, lon, width_m, (size_px, size_px))
    merged = Image.alpha_composite(
        Image.fromarray(rgba, mode="RGBA"),
        Image.fromarray(pw_rgba, mode="RGBA"),
    )

    buf = io.BytesIO()
    merged.save(buf, format="PNG", optimize=False)
    data_url = f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"

    xmin, ymin, xmax, ymax = bounds
    wgs = _utm_to_wgs()
    tl = [round(v, 6) for v in wgs.transform(xmin, ymax)]
    tr = [round(v, 6) for v in wgs.transform(xmax, ymax)]
    br = [round(v, 6) for v in wgs.transform(xmax, ymin)]
    bl = [round(v, 6) for v in wgs.transform(xmin, ymin)]
    corners = [tl, tr, br, bl]
    bounds_sw = [min(c[0] for c in corners), min(c[1] for c in corners)]
    bounds_ne = [max(c[0] for c in corners), max(c[1] for c in corners)]

    wet_box = valid_px & (h_img >= 0.15)
    max_depth_box = round(float(h_img[valid_px].max()), 2) if valid_px.any() else 0.0
    return {
        "overlay_data_url": data_url,
        "overlay_corners_lonlat": corners,
        "bounds_sw": bounds_sw,
        "bounds_ne": bounds_ne,
        "width_m": width_m,
        "max_depth_in_box_m": max_depth_box,
        "is_flooded_in_box": bool(wet_box.any()),
    }
