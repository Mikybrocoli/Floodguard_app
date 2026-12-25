"""Self-contained interactive MapLibre GL Telegram Mini App viewer locked to the sender's local area."""


def render_tg_map_html() -> str:
    return """<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>BaHa-FloodGuard • Bản đồ Khu vực</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <script src="https://telegram.org/js/telegram-web-app.js"></script>
  <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" />
  <script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #0f172a; color: #f8fafc; }
    #map { position: absolute; inset: 0; width: 100%; height: 100%; }
    .hud-top {
      position: absolute; top: 10px; left: 10px; right: 56px; z-index: 10;
      background: rgba(15, 23, 42, 0.9); backdrop-filter: blur(8px);
      border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 12px; padding: 10px 12px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }
    .title-row { display: flex; align-items: center; justify-content: flex-start; gap: 8px; }
    .tg-logo { flex: none; }
    .loc-name { font-size: 14px; font-weight: 700; color: #f8fafc; line-height: 1.25; }
    .badge {
      display: inline-block; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 999px;
      white-space: nowrap; margin-top: 5px;
    }
    .badge-safe { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; border: 1px solid rgba(52, 211, 153, 0.45); }
    .badge-caution { background: rgba(245, 158, 11, 0.22); color: #fde68a; border: 1px solid rgba(251, 191, 36, 0.45); }
    .badge-high { background: rgba(249, 115, 22, 0.24); color: #fed7aa; border: 1px solid rgba(251, 146, 60, 0.5); }
    .badge-extreme { background: rgba(239, 68, 68, 0.25); color: #fecaca; border: 1px solid rgba(248, 113, 113, 0.55); }
    .badge-out { background: rgba(148, 163, 184, 0.2); color: #e2e8f0; border: 1px solid rgba(148, 163, 184, 0.4); }
    .meta-line { font-size: 11.5px; color: #cbd5e1; margin-top: 5px; line-height: 1.35; }
    .controls-bar {
      position: absolute; bottom: 28px; left: 10px; right: 10px; z-index: 10;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      background: rgba(15, 23, 42, 0.9); backdrop-filter: blur(8px);
      border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 10px; padding: 7px 10px;
    }
    .legend { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 10.5px; color: #e2e8f0; }
    .sw { display: inline-flex; align-items: center; gap: 4px; }
    .dot { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
    .btn-group { display: flex; gap: 6px; }
    .btn {
      border: 1px solid rgba(148, 163, 184, 0.35); background: #1e293b; color: #f8fafc;
      border-radius: 7px; padding: 4px 9px; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .btn.active { background: #0284c7; border-color: #38bdf8; }
    .pin-marker {
      width: 18px; height: 18px; border-radius: 50%; background: #ef4444;
      border: 3px solid #ffffff; box-shadow: 0 0 0 4px rgba(239, 68, 68, 0.35);
    }
    .loading-banner {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      background: rgba(15, 23, 42, 0.88); z-index: 20; font-size: 13px; color: #e2e8f0;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div id="loading" class="loading-banner">Đang tải bản đồ khu vực hiện tại...</div>

  <div class="hud-top">
    <div class="title-row">
      <svg class="tg-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="24" height="24" fill="none" aria-hidden="true">
        <defs>
          <radialGradient id="tg-geo-amber" cx="38%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#fef08a" />
            <stop offset="45%" stop-color="#f59e0b" />
            <stop offset="100%" stop-color="#d97706" />
          </radialGradient>
          <linearGradient id="tg-geo-bot" x1="10" y1="34" x2="54" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#0c3b5e" />
            <stop offset="100%" stop-color="#071729" />
          </linearGradient>
          <linearGradient id="tg-geo-mid" x1="10" y1="22" x2="54" y2="43" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#0369a1" />
            <stop offset="55%" stop-color="#0ea5e9" />
            <stop offset="100%" stop-color="#22d3ee" />
          </linearGradient>
          <linearGradient id="tg-geo-top" x1="12" y1="10" x2="52" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#7dd3fc" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#0284c7" stop-opacity="0.08" />
          </linearGradient>
          <linearGradient id="tg-geo-rim" x1="10" y1="8" x2="54" y2="32" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#7dd3fc" />
            <stop offset="100%" stop-color="#0284c7" />
          </linearGradient>
          <clipPath id="tg-geo-clip">
            <path d="M30.2 21.4 Q32 20.5 33.8 21.4 L54.2 31.6 Q56 32.5 54.2 33.4 L33.8 43.6 Q32 44.5 30.2 43.6 L9.8 33.4 Q8 32.5 9.8 31.6 Z" />
          </clipPath>
        </defs>
        <path d="M30.2 33.4 Q32 32.5 33.8 33.4 L54.2 43.6 Q56 44.5 54.2 45.4 L33.8 55.6 Q32 56.5 30.2 55.6 L9.8 45.4 Q8 44.5 9.8 43.6 Z" fill="url(#tg-geo-bot)" stroke="#0ea5e9" stroke-opacity="0.7" stroke-width="1.5" />
        <path d="M22 49.5 L42 39.5" stroke="#38bdf8" stroke-opacity="0.38" stroke-width="1.5" stroke-dasharray="3 2.5" stroke-linecap="round" />
        <path d="M30.2 21.4 Q32 20.5 33.8 21.4 L54.2 31.6 Q56 32.5 54.2 33.4 L33.8 43.6 Q32 44.5 30.2 43.6 L9.8 33.4 Q8 32.5 9.8 31.6 Z" fill="url(#tg-geo-mid)" fill-opacity="0.95" />
        <g clip-path="url(#tg-geo-clip)">
          <path d="M13 36.5 C20 38 25 34.5 31 32 C37 29.5 42 32.5 51 28.5" stroke="#0369a1" stroke-opacity="0.38" stroke-width="6.2" stroke-linecap="round" fill="none" />
          <path d="M13 36.5 C20 38 25 34.5 31 32 C37 29.5 42 32.5 51 28.5" stroke="#e0f2fe" stroke-width="3.6" stroke-linecap="round" fill="none" />
        </g>
        <path d="M30.2 21.4 Q32 20.5 33.8 21.4 L54.2 31.6 Q56 32.5 54.2 33.4 L33.8 43.6 Q32 44.5 30.2 43.6 L9.8 33.4 Q8 32.5 9.8 31.6 Z" fill="none" stroke="#bae6fd" stroke-opacity="0.85" stroke-width="1.5" />
        <path d="M30.2 9.4 Q32 8.5 33.8 9.4 L54.2 19.6 Q56 20.5 54.2 21.4 L33.8 31.6 Q32 32.5 30.2 31.6 L9.8 21.4 Q8 20.5 9.8 19.6 Z" fill="url(#tg-geo-top)" stroke="url(#tg-geo-rim)" stroke-width="1.8" />
        <path d="M21.5 15.2 L42.5 25.8 M42.5 15.2 L21.5 25.8" stroke="#7dd3fc" stroke-opacity="0.4" stroke-width="1.15" stroke-linecap="round" />
        <path d="M32 22.5 V31.2" stroke="#fbbf24" stroke-width="1.4" stroke-dasharray="2 2" stroke-linecap="round" />
        <circle cx="32" cy="18.5" r="6.4" fill="#f59e0b" fill-opacity="0.25" />
        <circle cx="32" cy="18.5" r="3.4" fill="url(#tg-geo-amber)" />
        <circle cx="31.0" cy="17.5" r="0.9" fill="#fef9c3" />
      </svg>
      <div id="loc-name" class="loc-name">Đang xác định vị trí...</div>
    </div>
    <div id="risk-badge" class="badge badge-out">Đang kiểm tra</div>
    <div id="meta-line" class="meta-line">Khung giới hạn 6 km quanh vị trí của bạn • Tự làm mịn khi zoom</div>
  </div>

  <div class="controls-bar">
    <div class="legend">
      <span class="sw"><span class="dot" style="background:#e2e8f0"></span>&lt;0,15 m</span>
      <span class="sw"><span class="dot" style="background:#00a0e5"></span>0,15–0,3 m</span>
      <span class="sw"><span class="dot" style="background:#1a4fdf"></span>0,3–1,2 m</span>
      <span class="sw"><span class="dot" style="background:#ce2739"></span>&ge;1,2 m</span>
    </div>
    <div class="btn-group">
      <button id="btn-topo" class="btn active" type="button">Bản đồ</button>
      <button id="btn-sat" class="btn" type="button">Vệ tinh</button>
      <button id="btn-center" class="btn" type="button">Về tâm</button>
    </div>
  </div>

  <script>
    (function () {
      const tg = window.Telegram && window.Telegram.WebApp;
      if (tg) {
        try { tg.ready(); tg.expand(); } catch (_) {}
      }

      const params = new URLSearchParams(window.location.search);
      const lat = Number(params.get("lat") || "12.978");
      const lon = Number(params.get("lon") || "109.245");
      const label = params.get("label") || "";

      const loadingEl = document.getElementById("loading");
      const locEl = document.getElementById("loc-name");
      const badgeEl = document.getElementById("risk-badge");
      const metaEl = document.getElementById("meta-line");

      const TIER_CLASS = {
        SAFE: "badge badge-safe",
        CAUTION: "badge badge-caution",
        HIGH: "badge badge-high",
        EXTREME: "badge badge-extreme",
        PERMANENT_WATER: "badge badge-out",
        OUT_OF_DOMAIN: "badge badge-out",
        NO_DATA: "badge badge-out",
      };

      const BASEMAPS = {
        topo: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
        sat: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      };

      const qs = new URLSearchParams({ lat: String(lat), lon: String(lon), label: label });
      fetch("/api/bot/current-map?" + qs.toString())
        .then((res) => {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then((data) => {
          locEl.textContent = data.location_name || label || "Vị trí của bạn";
          badgeEl.className = TIER_CLASS[data.risk_tier] || "badge badge-out";
          badgeEl.textContent = data.status_label_vi || "Đã cập nhật";
          metaEl.textContent = data.summary_vi || "";

          const map = new maplibregl.Map({
            container: "map",
            style: {
              version: 8,
              sources: {
                basemap: { type: "raster", tiles: [BASEMAPS.topo], tileSize: 256 },
              },
              layers: [{ id: "basemap-layer", type: "raster", source: "basemap" }],
            },
            center: [data.lon, data.lat],
            zoom: 13.5,
            minZoom: 12.6,
            maxZoom: 17.5,
            maxBounds: [data.bounds_sw, data.bounds_ne],
          });

          map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
          map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

          const pinEl = document.createElement("div");
          pinEl.className = "pin-marker";
          new maplibregl.Marker({ element: pinEl }).setLngLat([data.lon, data.lat]).addTo(map);

          map.on("load", () => {
            if (data.in_baha_domain && data.overlay_data_url && Array.isArray(data.overlay_corners_lonlat) && data.overlay_corners_lonlat.length === 4) {
              map.addSource("flood-local", {
                type: "image",
                url: data.overlay_data_url,
                coordinates: data.overlay_corners_lonlat,
              });
              map.addLayer({
                id: "flood-local-layer",
                type: "raster",
                source: "flood-local",
                paint: { "raster-opacity": 0.86, "raster-resampling": "linear" },
              });
            }
            loadingEl.style.display = "none";
          });

          const btnTopo = document.getElementById("btn-topo");
          const btnSat = document.getElementById("btn-sat");
          const btnCenter = document.getElementById("btn-center");

          function setBase(kind) {
            btnTopo.classList.toggle("active", kind === "topo");
            btnSat.classList.toggle("active", kind === "sat");
            const beforeId = map.getLayer("flood-local-layer") ? "flood-local-layer" : undefined;
            if (map.getLayer("basemap-layer")) map.removeLayer("basemap-layer");
            if (map.getSource("basemap")) map.removeSource("basemap");
            map.addSource("basemap", { type: "raster", tiles: [BASEMAPS[kind]], tileSize: 256 });
            map.addLayer({ id: "basemap-layer", type: "raster", source: "basemap" }, beforeId);
          }

          btnTopo.addEventListener("click", () => setBase("topo"));
          btnSat.addEventListener("click", () => setBase("sat"));
          btnCenter.addEventListener("click", () => {
            map.flyTo({ center: [data.lon, data.lat], zoom: 13.5, duration: 500 });
          });
        })
        .catch((err) => {
          locEl.textContent = label || "Không tải được bản đồ";
          badgeEl.className = "badge badge-out";
          badgeEl.textContent = "Lỗi kết nối";
          metaEl.textContent = String(err && err.message ? err.message : err);
          loadingEl.style.display = "none";
        });
    })();
  </script>
</body>
</html>
"""
