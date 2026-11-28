import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { AlertCircle, Crosshair, RotateCcw, Ruler, X } from "lucide-react";
import type {
  BasemapMode,
  FieldSurveyRecord,
  FloodIncident,
  MetadataResponse,
  OverlayMode,
  PointInspectResponse,
  PredictFloodResponse,
} from "../types/flood";

interface Props {
  metadata: MetadataResponse | null;
  prediction: PredictFloodResponse | null;
  corridors: GeoJSON.FeatureCollection | null;
  bridgesCulverts: GeoJSON.FeatureCollection | null;
  checkpoints: GeoJSON.FeatureCollection | null;
  fieldSurveys: FieldSurveyRecord[];
  incidents: FloodIncident[];
  overlayMode: OverlayMode;
  basemapMode: BasemapMode;
  overlayOpacity: number;
  crossSectionLat: number;
  showCheckpoints: boolean;
  showCulverts: boolean;
  showRoadStatus: boolean;
  showIncidents: boolean;
  flyToTarget: { lat: number; lon: number; zoom: number; seq: number } | null;
  inspectedPoint: PointInspectResponse | null;
  inspectLoading: boolean;
  onSelectCrossSectionLat: (lat: number) => void;
  onInspectPoint: (lat: number, lon: number) => void;
  onClearInspectedPoint: () => void;
  onReportIncidentAtPoint: (lat: number, lon: number) => void;
}

const BASEMAP_URLS: Record<BasemapMode, string[]> = {
  dark: ["https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"],
  satellite: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
  topo: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
};

export function MapView({
  metadata,
  prediction,
  corridors,
  bridgesCulverts,
  checkpoints,
  fieldSurveys,
  incidents,
  overlayMode,
  basemapMode,
  overlayOpacity,
  crossSectionLat,
  showCheckpoints,
  showCulverts,
  showRoadStatus,
  showIncidents,
  flyToTarget,
  inspectedPoint,
  inspectLoading,
  onSelectCrossSectionLat,
  onInspectPoint,
  onClearInspectedPoint,
  onReportIncidentAtPoint,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef(false);
  const [clickMode, setClickMode] = useState<"inspect" | "transect">("inspect");
  const clickModeRef = useRef(clickMode);
  clickModeRef.current = clickMode;

  const onSelectLatRef = useRef(onSelectCrossSectionLat);
  onSelectLatRef.current = onSelectCrossSectionLat;
  const onInspectRef = useRef(onInspectPoint);
  onInspectRef.current = onInspectPoint;
  const surveysRef = useRef(fieldSurveys);
  surveysRef.current = fieldSurveys;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          basemap: {
            type: "raster",
            tiles: BASEMAP_URLS[basemapMode],
            tileSize: 256,
          },
        },
        layers: [
          {
            id: "basemap-layer",
            type: "raster",
            source: "basemap",
          },
        ],
      },
      center: [109.23, 13.025],
      zoom: 10.6,
      minZoom: 9,
      maxZoom: 16,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

    map.on("load", () => {
      loadedRef.current = true;
      map.addSource("flood-raster", {
        type: "image",
        url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=",
        coordinates: [
          [108.95, 13.18],
          [109.42, 13.18],
          [109.42, 12.88],
          [108.95, 12.88],
        ],
      });
      map.addLayer({
        id: "flood-raster-layer",
        type: "raster",
        source: "flood-raster",
        paint: { "raster-opacity": 0.85, "raster-resampling": "linear" },
      });

      map.addSource("corridors", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "rivers-layer",
        type: "line",
        source: "corridors",
        filter: ["==", ["get", "category"], "river"],
        paint: { "line-color": "#38bdf8", "line-width": 1.6, "line-opacity": 0.65 },
      });
      map.addLayer({
        id: "railway-layer",
        type: "line",
        source: "corridors",
        filter: ["==", ["get", "category"], "railway"],
        paint: { "line-color": "#cbd5e1", "line-width": 1.4, "line-dasharray": [3, 2], "line-opacity": 0.7 },
      });
      map.addLayer({
        id: "ql1a-layer",
        type: "line",
        source: "corridors",
        filter: ["==", ["get", "category"], "ql1a"],
        paint: { "line-color": "#f59e0b", "line-width": 2.4, "line-opacity": 0.9 },
      });
      map.addLayer({
        id: "ct01-layer",
        type: "line",
        source: "corridors",
        filter: ["==", ["get", "category"], "expressway"],
        paint: { "line-color": "#ef4444", "line-width": 3.0, "line-opacity": 0.95 },
      });

      map.addSource("bridges-culverts", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "bridges-culverts-layer",
        type: "circle",
        source: "bridges-culverts",
        paint: {
          "circle-radius": ["match", ["get", "kind"], "culvert", 3.6, 2.4],
          "circle-color": ["match", ["get", "kind"], "culvert", "#22d3ee", "#94a3b8"],
          "circle-opacity": 0.75,
        },
      });

      map.addSource("flooded-roads", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "flooded-roads-layer",
        type: "circle",
        source: "flooded-roads",
        paint: {
          "circle-radius": ["match", ["get", "severity"], "IMPASSABLE", 4.2, 3.0],
          "circle-color": ["match", ["get", "severity"], "IMPASSABLE", "#dc2626", "#facc15"],
          "circle-stroke-color": "#020617",
          "circle-stroke-width": 0.8,
          "circle-opacity": 0.9,
        },
      });

      map.addSource("transect-line", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "transect-line-layer",
        type: "line",
        source: "transect-line",
        paint: { "line-color": "#22d3ee", "line-width": 2.0, "line-dasharray": [4, 3] },
      });

      map.addSource("checkpoints", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "checkpoints-layer",
        type: "circle",
        source: "checkpoints",
        paint: {
          "circle-radius": 6.5,
          "circle-color": "#fbbf24",
          "circle-stroke-color": "#0f172a",
          "circle-stroke-width": 1.8,
        },
      });

      map.addSource("incidents", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "incidents-layer",
        type: "circle",
        source: "incidents",
        paint: {
          "circle-radius": 7.0,
          "circle-color": ["match", ["get", "severity"], "CRITICAL", "#e11d48", "WARNING", "#f97316", "#38bdf8"],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.6,
        },
      });

      map.addSource("inspect-marker", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "inspect-marker-layer",
        type: "circle",
        source: "inspect-marker",
        paint: {
          "circle-radius": 7.5,
          "circle-color": "#22d3ee",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2.2,
        },
      });

      map.on("click", "checkpoints-layer", (e) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const coords = feat.geometry.coordinates as [number, number];
        const props = feat.properties || {};
        const cid = String(props.checkpoint_id ?? "");
        const sv = surveysRef.current.find((s) => s.checkpoint_id === cid);
        const hwmHtml =
          sv && sv.observed_delta_h_m !== null
            ? `<div class="mt-1 rounded bg-emerald-950/70 px-1.5 py-1 text-emerald-300">Thực đo HWM: <b>${sv.observed_delta_h_m >= 0 ? "+" : ""}${sv.observed_delta_h_m} m</b> (${sv.structure_type || "Đã khảo sát"})</div>`
            : `<div class="mt-1 text-slate-400">Chưa nhập số đo thực địa HWM (Mở Trung tâm Hiện trường để cập nhật)</div>`;

        new maplibregl.Popup({ closeButton: true, maxWidth: "295px" })
          .setLngLat(coords)
          .setHTML(
            `<div class="text-xs">
              <div class="font-bold text-amber-300">${cid} (${props.corridor_zone ?? ""})</div>
              <div class="mt-1 text-slate-300">Tọa độ: ${coords[1].toFixed(5)}°N, ${coords[0].toFixed(5)}°E</div>
              <div class="text-slate-300">Cao độ nền: <b>${props.dem_elev_m ?? ""} m MSL</b></div>
              <div class="text-rose-300">Dềnh mô phỏng (16.100 m³/s): <b>+${props.modeled_ct01_backwater_Q16100_m ?? ""} m</b></div>
              <div class="text-orange-300">Kéo dài ngâm: <b>+${props.modeled_extra_stagnation_h ?? ""} giờ</b></div>
              ${hwmHtml}
            </div>`
          )
          .addTo(map);
      });

      map.on("click", "incidents-layer", (e) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const coords = feat.geometry.coordinates as [number, number];
        const p = feat.properties || {};
        new maplibregl.Popup({ closeButton: true, maxWidth: "295px" })
          .setLngLat(coords)
          .setHTML(
            `<div class="text-xs">
              <div class="font-bold text-rose-300">${p.location_name ?? ""}</div>
              <div class="mt-0.5 text-[10px] text-slate-400">${p.category ?? ""} • ${p.severity ?? ""} • Trạng thái: ${p.status ?? ""}</div>
              <p class="mt-1 text-slate-200">${p.description ?? ""}</p>
              <div class="mt-1 text-[10px] text-slate-400">Nguồn: ${p.reporter_name ?? ""}</div>
            </div>`
          )
          .addTo(map);
      });

      for (const lyr of ["checkpoints-layer", "incidents-layer"]) {
        map.on("mouseenter", lyr, () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", lyr, () => {
          map.getCanvas().style.cursor = "";
        });
      }

      map.on("click", (e) => {
        const hits = map.queryRenderedFeatures(e.point, { layers: ["checkpoints-layer", "incidents-layer"] });
        if (hits.length > 0) return;
        const lat = Number(Math.min(13.28, Math.max(12.82, e.lngLat.lat)).toFixed(5));
        const lon = Number(Math.min(109.48, Math.max(108.90, e.lngLat.lng)).toFixed(5));
        if (clickModeRef.current === "transect") {
          const clampedLat = Math.min(13.165, Math.max(12.895, lat));
          onSelectLatRef.current(Number(clampedLat.toFixed(4)));
        } else {
          onInspectRef.current(lat, lon);
        }
      });
    });

    mapRef.current = map;
    return () => {
      loadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !flyToTarget) return;
    map.flyTo({ center: [flyToTarget.lon, flyToTarget.lat], zoom: flyToTarget.zoom, duration: 900 });
  }, [flyToTarget]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const src = map.getSource("basemap") as maplibregl.RasterTileSource | undefined;
    if (src) src.setTiles(BASEMAP_URLS[basemapMode]);
  }, [basemapMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const imgSrc = map.getSource("flood-raster") as maplibregl.ImageSource | undefined;
    if (!imgSrc) return;

    if (overlayMode === "nested_30m_hotspot" && metadata?.hotspot_30m_meta && metadata.patch30_corners_lonlat.length === 4) {
      imgSrc.updateImage({
        url: metadata.hotspot_30m_meta.url,
        coordinates: metadata.patch30_corners_lonlat as [[number, number], [number, number], [number, number], [number, number]],
      });
    } else if (overlayMode.startsWith("sar_") && metadata) {
      const sarItem = metadata.sar_overlays.find((s) => s.id === overlayMode);
      if (sarItem && metadata.sar_corners_lonlat.length === 4) {
        imgSrc.updateImage({
          url: sarItem.url,
          coordinates: metadata.sar_corners_lonlat as [[number, number], [number, number], [number, number], [number, number]],
        });
      }
    } else if (prediction && prediction.mesh_corners_lonlat.length === 4) {
      const url =
        overlayMode === "delta_h"
          ? prediction.delta_h_overlay_data_url
          : overlayMode === "duration"
            ? prediction.duration_overlay_data_url
            : prediction.depth_overlay_data_url;
      imgSrc.updateImage({
        url,
        coordinates: prediction.mesh_corners_lonlat as [[number, number], [number, number], [number, number], [number, number]],
      });
    }
    map.setPaintProperty("flood-raster-layer", "raster-opacity", overlayOpacity);
  }, [overlayMode, overlayOpacity, prediction, metadata]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !corridors) return;
    const src = map.getSource("corridors") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(corridors);
  }, [corridors]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !bridgesCulverts) return;
    const src = map.getSource("bridges-culverts") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(bridgesCulverts);
    map.setLayoutProperty("bridges-culverts-layer", "visibility", showCulverts ? "visible" : "none");
  }, [bridgesCulverts, showCulverts]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !checkpoints) return;
    const src = map.getSource("checkpoints") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(checkpoints);
    map.setLayoutProperty("checkpoints-layer", "visibility", showCheckpoints ? "visible" : "none");
  }, [checkpoints, showCheckpoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const src = map.getSource("incidents") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: incidents.map((inc) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [inc.longitude_deg, inc.latitude_deg] },
          properties: { ...inc },
        })),
      });
    }
    map.setLayoutProperty("incidents-layer", "visibility", showIncidents ? "visible" : "none");
  }, [incidents, showIncidents]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !prediction) return;
    const src = map.getSource("flooded-roads") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(prediction.flooded_road_geojson);
    map.setLayoutProperty("flooded-roads-layer", "visibility", showRoadStatus ? "visible" : "none");
  }, [prediction, showRoadStatus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const src = map.getSource("transect-line") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: [
                [109.02, crossSectionLat],
                [109.40, crossSectionLat],
              ],
            },
            properties: {},
          },
        ],
      });
    }
  }, [crossSectionLat]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const src = map.getSource("inspect-marker") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: inspectedPoint
          ? [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [inspectedPoint.longitude_deg, inspectedPoint.latitude_deg] },
                properties: {},
              },
            ]
          : [],
      });
    }
  }, [inspectedPoint]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />

      {/* Top-left Map Interaction Toolbar */}
      <div className="no-print pointer-events-auto absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/90 p-1.5 text-[11px] shadow-xl backdrop-blur">
        <button
          type="button"
          onClick={() => setClickMode("inspect")}
          className={`flex items-center gap-1 rounded px-2 py-1 font-semibold transition ${
            clickMode === "inspect" ? "bg-cyan-500 text-slate-950" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          <Crosshair className="h-3.5 w-3.5" />
          Tra cứu Điểm ngập
        </button>
        <button
          type="button"
          onClick={() => setClickMode("transect")}
          className={`flex items-center gap-1 rounded px-2 py-1 font-semibold transition ${
            clickMode === "transect" ? "bg-sky-500 text-slate-950" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          <Ruler className="h-3.5 w-3.5" />
          Dời Mặt cắt ({crossSectionLat.toFixed(3)}°N)
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.flyTo({ center: [109.23, 13.025], zoom: 10.6, duration: 700 })}
          title="Thu phóng về toàn lưu vực"
          className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:bg-slate-800"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Point Flood Inspector Card */}
      {(inspectedPoint || inspectLoading) && (
        <div className="no-print pointer-events-auto absolute left-3 top-14 z-10 w-80 rounded-lg border border-cyan-500/50 bg-slate-950/95 p-3 text-xs shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-cyan-300">
              {inspectLoading ? "Đang trích xuất tọa độ..." : `Tra cứu Tọa độ (${inspectedPoint?.latitude_deg.toFixed(4)}°N, ${inspectedPoint?.longitude_deg.toFixed(4)}°E)`}
            </span>
            <button
              type="button"
              onClick={onClearInspectedPoint}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {inspectedPoint && (
            <div className="mt-2 space-y-1.5 text-[11px]">
              <div className="grid grid-cols-2 gap-1.5 rounded border border-slate-800 bg-slate-900/80 p-2">
                <div>
                  <div className="text-[10px] text-slate-400">Độ sâu ngập h</div>
                  <div className="text-sm font-bold text-sky-300 tabular-nums">{inspectedPoint.flood_depth_m.toFixed(2)} m</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Độ dềnh ΔH</div>
                  <div className="text-sm font-bold text-rose-300 tabular-nums">
                    {inspectedPoint.delta_h_m >= 0 ? "+" : ""}
                    {inspectedPoint.delta_h_m.toFixed(3)} m
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Mặt nước / Nền</div>
                  <div className="font-semibold text-slate-200 tabular-nums">
                    {inspectedPoint.water_surface_elev_m.toFixed(2)}m / {inspectedPoint.ground_elev_m.toFixed(2)}m
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Ngâm ≥0,3m</div>
                  <div className="font-semibold text-amber-300 tabular-nums">
                    {inspectedPoint.duration_hours.toFixed(1)}h (+{Math.max(0, inspectedPoint.extra_duration_hours).toFixed(1)}h)
                  </div>
                </div>
              </div>

              {inspectedPoint.nested_30m_available && inspectedPoint.nested_30m_delta_h_m != null && (
                <div className="rounded border border-orange-500/40 bg-orange-500/10 px-2 py-1 text-[10.5px] text-orange-200">
                  Lưới lồng 30m Hòa Thịnh: ΔH = <b>{inspectedPoint.nested_30m_delta_h_m >= 0 ? "+" : ""}{inspectedPoint.nested_30m_delta_h_m.toFixed(3)} m</b> (DEM 30m: {inspectedPoint.nested_30m_dem_m?.toFixed(2)} m)
                </div>
              )}

              <div className="text-[10.5px] leading-snug text-slate-300">{inspectedPoint.advisory_vi}</div>

              <div className="flex gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => onSelectCrossSectionLat(Math.min(13.165, Math.max(12.895, Number(inspectedPoint.latitude_deg.toFixed(4)))))}
                  className="flex-1 rounded bg-sky-500/20 px-2 py-1 text-[10.5px] font-semibold text-sky-200 ring-1 ring-sky-500/40 hover:bg-sky-500/30"
                >
                  Đặt mặt cắt ngang
                </button>
                <button
                  type="button"
                  onClick={() => onReportIncidentAtPoint(inspectedPoint.latitude_deg, inspectedPoint.longitude_deg)}
                  className="flex items-center gap-1 rounded bg-rose-500/20 px-2 py-1 text-[10.5px] font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/30"
                >
                  <AlertCircle className="h-3 w-3" />
                  Báo sự cố
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Dynamic Floating Legend */}
      <div className="no-print pointer-events-auto absolute bottom-3 right-3 z-10 w-64 rounded-lg border border-slate-700/80 bg-slate-950/90 p-2.5 text-[11px] shadow-xl backdrop-blur">
        <div className="mb-1.5 font-semibold text-slate-200">
          {overlayMode === "depth" && "Độ sâu ngập mô phỏng h(x,y)"}
          {overlayMode === "delta_h" && "Độ dềnh nước ΔH (Active − Baseline)"}
          {overlayMode === "duration" && "Thời gian ngâm ngập h ≥ 0,30 m"}
          {overlayMode === "nested_30m_hotspot" && "Lưới lồng 30m Hòa Thịnh (ΔH CT.01)"}
          {overlayMode.startsWith("sar_") && "Vệ tinh Sentinel-1 SAR (VV/VH Otsu)"}
        </div>

        {overlayMode === "depth" && (
          <div>
            <div className="h-2.5 w-full rounded bg-gradient-to-r from-[#38bdf8] via-[#0284c7] to-[#7c3aed]" />
            <div className="mt-1 flex justify-between text-[10px] text-slate-400">
              <span>0,12 m</span>
              <span>1,8 m</span>
              <span>≥ 3,6 m</span>
            </div>
          </div>
        )}
        {(overlayMode === "delta_h" || overlayMode === "nested_30m_hotspot") && (
          <div>
            <div className="h-2.5 w-full rounded bg-gradient-to-r from-[#38bdf8] via-slate-700 to-[#dc2626]" />
            <div className="mt-1 flex justify-between text-[10px] text-slate-400">
              <span>−0,35 m (Rút)</span>
              <span>0 m</span>
              <span>{overlayMode === "nested_30m_hotspot" ? "+0,87 m (30m)" : "+0,45 m (Dềnh)"}</span>
            </div>
          </div>
        )}
        {overlayMode === "duration" && (
          <div>
            <div className="h-2.5 w-full rounded bg-gradient-to-r from-[#facc15] via-[#ea580c] to-[#991b1b]" />
            <div className="mt-1 flex justify-between text-[10px] text-slate-400">
              <span>0,25 h</span>
              <span>4,0 h</span>
              <span>≥ 7,8 h</span>
            </div>
          </div>
        )}
        {overlayMode === "sar_20251121" && (
          <div className="flex flex-col gap-1 text-[10px] text-slate-300">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#0284c7]" /> Ngập lặp lại (2021 &amp; 2025)
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#00f5d4]" /> Mở rộng mới 21/11/2025
            </div>
          </div>
        )}
        {overlayMode === "sar_20251128" && (
          <div className="flex flex-col gap-1 text-[10px] text-slate-300">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#2563eb]" /> Ngâm 9 ngày (21 &amp; 28/11)
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#f59e0b]" /> Tồn dư 28/11/2025
            </div>
          </div>
        )}
        {(overlayMode === "sar_20251115" || overlayMode === "sar_20251116" || overlayMode === "sar_20211130" || overlayMode === "sar_20201111") && (
          <div className="flex items-center gap-2 text-[10px] text-slate-300">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#0ea5e9]" /> Diện ngập thực đo Sentinel-1
          </div>
        )}

        <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-slate-800 pt-1.5 text-[10px] text-slate-300">
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 bg-red-500" /> Cao tốc CT.01
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 bg-amber-500" /> Quốc lộ 1A
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-amber-400" /> 12 Điểm HWM
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-rose-500 ring-1 ring-white" /> Sự cố Hiện trường
          </div>
        </div>
      </div>
    </div>
  );
}
