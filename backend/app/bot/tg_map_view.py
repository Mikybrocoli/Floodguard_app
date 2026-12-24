"""Self-contained interactive MapLibre GL Telegram Mini App viewer locked to the sender's local area."""


def render_tg_map_html() -> str:
    return """<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>BaHa-FloodGuard • Bản đồ Khu vực</title>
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
    .title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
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
