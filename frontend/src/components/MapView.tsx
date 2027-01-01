import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { formatHazardEverydayHint, popupContent } from "./popupContent";
import { AlertCircle, ChevronDown, ChevronUp, Crosshair, LocateFixed, Minus, Plus, RotateCcw, Ruler, X } from "lucide-react";
import { UI_TEXT, type UiLang } from "../i18n";
import type {
  BasemapMode,
  CustomBarrierSpec,
  FieldSurveyRecord,
  FloodIncident,
  HazardTier,
  MetadataResponse,
  MonitoringStationsResponse,
  OverlayMode,
  PointInspectResponse,
  PredictFloodResponse,
  SelectedMonitoringStation,
} from "../types/flood";

interface Props {
  uiLang: UiLang;
  metadata: MetadataResponse | null;
  prediction: PredictFloodResponse | null;
  corridors: GeoJSON.FeatureCollection | null;
  adminBoundaries?: GeoJSON.FeatureCollection | null;
  bridgesCulverts: GeoJSON.FeatureCollection | null;
  checkpoints: GeoJSON.FeatureCollection | null;
  monitoringStations?: MonitoringStationsResponse | null;
  fieldSurveys: FieldSurveyRecord[];
  incidents: FloodIncident[];
  overlayMode: OverlayMode;
  basemapMode: BasemapMode;
  overlayOpacity: number;
  crossSectionLat?: number;
  showCheckpoints: boolean;
  showCulverts: boolean;
  showRoadStatus: boolean;
  showIncidents: boolean;
  showAdminBoundary?: boolean;
  showStations?: boolean;
  showPermanentWater?: boolean;
  permanentWaterFallbackCorners?: number[][];
  userLocation?: { lat: number; lon: number; accuracy?: number } | null;
  locatingUser?: boolean;
  flyToTarget: { lat: number; lon: number; zoom: number; seq: number } | null;
  inspectedPoint: PointInspectResponse | null;
  selectedLocation?: { lat: number; lon: number } | null;
  inspectLoading: boolean;
  pickingLocationMode?: boolean;
  pickedLocation?: { lat: number; lon: number } | null;
  customBarriers?: CustomBarrierSpec[];
  drawingBarrierMode?: boolean;
  barrierDraftStart?: { lat: number; lon: number } | null;
  onChangeBasemap: (mode: BasemapMode) => void;
  onSelectCrossSectionLat?: (lat: number) => void;
  onInspectPoint: (lat: number, lon: number) => void;
  onClearInspectedPoint: () => void;
  onReportIncidentAtPoint: (lat: number, lon: number) => void;
  onSelectStation?: (station: SelectedMonitoringStation) => void;
  onPickLocation?: (lat: number, lon: number) => void;
  onBarrierMapClick?: (lat: number, lon: number) => void;
  onLocateUser?: () => void;
}

const TRANSECT_ENDS = [109.02, 109.4] as const;

const BASEMAP_URLS: Record<BasemapMode, string[]> = {
  dark: ["https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"],
  satellite: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
  topo: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"],
};

// Native Esri tile availability in rural Phu Yen; capping source maxzoom lets MapLibre overzoom cleanly instead of showing gray unavailable tiles.
const BASEMAP_MAXZOOM: Record<BasemapMode, number> = {
  dark: 16,
  satellite: 17,
  topo: 17,
};

const RISK_TIER_BADGE: Record<PointInspectResponse["risk_tier"], string> = {
  PERMANENT_WATER: "bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-500/20 dark:text-sky-200 dark:border-sky-500/40",
  NO_DATA: "bg-slate-100 text-slate-700 border-slate-300",
  OUT_OF_DOMAIN: "bg-slate-100 text-slate-700 border-slate-300",
  EXTREME: "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/20 dark:text-rose-200 dark:border-rose-500/40",
  HIGH: "bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-500/20 dark:text-orange-200 dark:border-orange-500/40",
  CAUTION: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/40",
  SAFE: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/40",
};

const HAZARD_TIER_BADGE: Record<HazardTier, string> = {
  SAFE: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/40",
  CAUTION_VEHICLES: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/40",
  DANGER_PEDESTRIANS: "bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-500/20 dark:text-orange-200 dark:border-orange-500/40",
  EXTREME_STRUCTURAL: "bg-purple-100 text-purple-900 border-purple-300 dark:bg-purple-500/20 dark:text-purple-200 dark:border-purple-500/40",
};

const TRANSPARENT_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

// Fit the floodplain on first load and reset without overriding pans on resize.
function overviewZoom(container: HTMLElement) {
  return Math.min(10.6, 10.6 + Math.log2(Math.min(container.clientWidth / 840, container.clientHeight / 720) || 1));
}

export function MapView({
  uiLang,
  metadata,
  prediction,
  corridors,
  adminBoundaries = null,
  bridgesCulverts,
  checkpoints,
  monitoringStations = null,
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
  showAdminBoundary = true,
  showStations = true,
  showPermanentWater = true,
  permanentWaterFallbackCorners,
  userLocation = null,
  locatingUser = false,
  flyToTarget,
  inspectedPoint,
  selectedLocation,
  inspectLoading,
  pickingLocationMode = false,
  pickedLocation = null,
  customBarriers = [],
  drawingBarrierMode = false,
  barrierDraftStart = null,
  onChangeBasemap,
  onSelectCrossSectionLat,
  onInspectPoint,
  onClearInspectedPoint,
  onReportIncidentAtPoint,
  onSelectStation,
  onPickLocation,
  onBarrierMapClick,
  onLocateUser,
}: Props) {
  const t = UI_TEXT[uiLang].map;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const crossingPopupRef = useRef<maplibregl.Popup | null>(null);
  const operationalPopupRef = useRef<maplibregl.Popup | null>(null);
  const uiLangRef = useRef(uiLang);
  uiLangRef.current = uiLang;
  const [mapLoaded, setMapLoaded] = useState(false);
  const [clickMode, setClickMode] = useState<"inspect" | "transect">("inspect");
  const [legendOpen, setLegendOpen] = useState(() =>
    window.matchMedia("(min-width: 1140px) and (min-height: 700px)").matches
  );
  const isHotspot = overlayMode === "nested_30m_hotspot";
  const antecedentHours = prediction?.warm_start_info?.antecedent_hours ?? 0;
  const effectiveCrossLat = prediction?.cross_section?.latitude_deg ?? crossSectionLat;
  const csPoints = prediction?.cross_section?.points;
  const transectStartLon = csPoints && csPoints.length >= 2 ? csPoints[0].lon : TRANSECT_ENDS[0];
  const transectEndLon = csPoints && csPoints.length >= 2 ? csPoints[csPoints.length - 1].lon : TRANSECT_ENDS[1];
  const decimal = (value: number) => value.toLocaleString(uiLang === "vi" ? "vi-VN" : "en-US");
  const legendName = overlayMode === "depth" ? t.legendDepth
    : overlayMode === "duration" ? t.legendDuration
    : overlayMode === "delta_h" ? t.legendDeltaH
    : overlayMode === "hazard" ? t.legendHazard
    : overlayMode === "arrival" ? t.legendArrival
    : isHotspot ? t.legendHotspot30m : t.legendSar;
  const clickModeRef = useRef(clickMode);
  clickModeRef.current = clickMode;
  const pickingModeRef = useRef(pickingLocationMode);
  pickingModeRef.current = pickingLocationMode;
  const onPickLocationRef = useRef(onPickLocation);
  onPickLocationRef.current = onPickLocation;
  const drawingBarrierRef = useRef(drawingBarrierMode);
  drawingBarrierRef.current = drawingBarrierMode;
  const onBarrierMapClickRef = useRef(onBarrierMapClick);
  onBarrierMapClickRef.current = onBarrierMapClick;

  const onSelectLatRef = useRef(onSelectCrossSectionLat);
  onSelectLatRef.current = onSelectCrossSectionLat;
  const onInspectRef = useRef(onInspectPoint);
  onInspectRef.current = onInspectPoint;
  const surveysRef = useRef(fieldSurveys);
  surveysRef.current = fieldSurveys;
  const stationMapRef = useRef<Record<string, SelectedMonitoringStation>>({});
  const onSelectStationRef = useRef(onSelectStation);
  onSelectStationRef.current = onSelectStation;
  const appliedBasemapRef = useRef<BasemapMode>(basemapMode);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialBasemap = basemapMode;
    appliedBasemapRef.current = initialBasemap;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          basemap: {
            type: "raster",
            attribution: "Esri",
            tiles: BASEMAP_URLS[initialBasemap],
            tileSize: 256,
            maxzoom: BASEMAP_MAXZOOM[initialBasemap],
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
      zoom: overviewZoom(containerRef.current),
      minZoom: 0,
      maxZoom: 20,
    });

    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

    map.on("load", () => {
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

      map.addSource("permanent-water", {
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
        id: "permanent-water-layer",
        type: "raster",
        source: "permanent-water",
        paint: { "raster-opacity": 0.82, "raster-resampling": "linear" },
      });

      map.addSource("admin-boundaries", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "admin-boundaries-fill",
        type: "fill",
        source: "admin-boundaries",
        paint: { "fill-color": "#14b8a6", "fill-opacity": 0.08 },
      });
      map.addLayer({
        id: "admin-boundaries-line",
        type: "line",
        source: "admin-boundaries",
        paint: {
          "line-color": "#0d9488",
          "line-width": 2.0,
          "line-dasharray": [4, 2],
          "line-opacity": 0.9,
        },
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
        layout: { visibility: "none" },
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
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 1.4, 11, 2.8, 14, 5],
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
        paint: { "line-color": "#22d3ee", "line-width": 1.5, "line-dasharray": [5, 4] },
      });

      map.addSource("checkpoints", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "checkpoints-layer",
        type: "circle",
        source: "checkpoints",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3, 11, 5, 14, 7],
          "circle-color": "#fbbf24",
          "circle-stroke-color": "#0f172a",
          "circle-stroke-width": 1.2,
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

      map.addSource("monitoring-stations", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "monitoring-stations-halo",
        type: "circle",
        source: "monitoring-stations",
        paint: {
          "circle-radius": ["match", ["get", "station_type"], "reservoir", 13, 10],
          "circle-color": [
            "case",
            ["in", ["get", "status"], ["literal", ["ALERT", "BD3"]]],
            "#ef4444",
            ["in", ["get", "status"], ["literal", ["WATCH", "BD2"]]],
            "#f59e0b",
            ["match", ["get", "station_type"], "reservoir", "#0284c7", "river_gauge", "#8b5cf6", "#10b981"],
          ],
          "circle-opacity": 0.22,
        },
      });
      map.addLayer({
        id: "monitoring-stations-layer",
        type: "circle",
        source: "monitoring-stations",
        paint: {
          "circle-radius": ["match", ["get", "station_type"], "reservoir", 8.5, "river_gauge", 6.5, 5.5],
          "circle-color": [
            "case",
            ["in", ["get", "status"], ["literal", ["ALERT", "BD3"]]],
            "#ef4444",
            ["==", ["get", "status"], "BD2"],
            "#f97316",
            ["==", ["get", "status"], "WATCH"],
            "#f59e0b",
            ["match", ["get", "station_type"], "reservoir", "#0284c7", "river_gauge", "#8b5cf6", "#10b981"],
          ],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2.0,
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

      map.addSource("user-location", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "user-location-halo",
        type: "circle",
        source: "user-location",
        paint: {
          "circle-radius": 16,
          "circle-color": "#38bdf8",
          "circle-opacity": 0.25,
        },
      });
      map.addLayer({
        id: "user-location-dot",
        type: "circle",
        source: "user-location",
        paint: {
          "circle-radius": 7,
          "circle-color": "#0284c7",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2.5,
        },
      });

      map.addSource("picked-location", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "picked-location-halo",
        type: "circle",
        source: "picked-location",
        paint: {
          "circle-radius": 15,
          "circle-color": "#f59e0b",
          "circle-opacity": 0.25,
        },
      });
      map.addLayer({
        id: "picked-location-dot",
        type: "circle",
        source: "picked-location",
        paint: {
          "circle-radius": 7,
          "circle-color": "#f59e0b",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2.5,
        },
      });

      map.addSource("custom-barriers", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "custom-barriers-line",
        type: "line",
        source: "custom-barriers",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#d946ef",
          "line-width": 4.2,
          "line-dasharray": [2, 1.5],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "custom-barriers-pts",
        type: "circle",
        source: "custom-barriers",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 5.5,
          "circle-color": "#f59e0b",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.8,
        },
      });

      map.addSource("custom-barrier-draft", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "custom-barrier-draft-pt",
        type: "circle",
        source: "custom-barrier-draft",
        paint: {
          "circle-radius": 7,
          "circle-color": "#d946ef",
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
        const hwmText =
          sv && sv.observed_delta_h_m !== null
            ? `Vết lũ đã nhập (${sv.survey_status}): ${sv.observed_delta_h_m} m (${sv.structure_type || "Đã khảo sát"})`
            : "Chưa nhập số đo thực tế tại mốc này (Mở Trung tâm Hiện trường để cập nhật)";

        operationalPopupRef.current?.remove();
        operationalPopupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: "295px" })
          .setLngLat(coords)
          .setDOMContent(popupContent([
            { text: `${cid} (${props.corridor_zone ?? ""})`, className: "baha-popup-title-amber" },
            { text: `Tọa độ: ${coords[1].toFixed(5)}°N, ${coords[0].toFixed(5)}°E` },
            { text: `Cao độ nền: ${props.dem_elev_m ?? ""} m MSL` },
            { text: `Dềnh mô phỏng (18.133 m³/s hợp lưu): +${props.modeled_ct01_backwater_Q16100_m ?? ""} m` },
            { text: `Kéo dài ngâm: +${props.modeled_extra_stagnation_h ?? ""} giờ` },
            { text: hwmText },
          ]))
          .addTo(map);
      });

      map.on("click", "incidents-layer", (e) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const coords = feat.geometry.coordinates as [number, number];
        const p = feat.properties || {};
        operationalPopupRef.current?.remove();
        operationalPopupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: "295px" })
          .setLngLat(coords)
          .setDOMContent(popupContent([
            { text: String(p.location_name ?? ""), className: "baha-popup-title-rose" },
            { text: `${p.category ?? ""} • ${p.severity ?? ""} • Trạng thái: ${p.status ?? ""}` },
            { text: String(p.description ?? "") },
            { text: `Nguồn: ${p.reporter_name ?? ""}` },
          ]))
          .addTo(map);
      });

      map.on("click", "monitoring-stations-layer", (e) => {
        const feat = e.features?.[0];
        if (!feat) return;
        const key = String(feat.properties?.station_key ?? "");
        const st = stationMapRef.current[key];
        if (st && onSelectStationRef.current) {
          onSelectStationRef.current(st);
        }
      });

      for (const lyr of ["checkpoints-layer", "incidents-layer", "monitoring-stations-layer", "bridges-culverts-layer"]) {
        map.on("mouseenter", lyr, () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", lyr, () => {
          map.getCanvas().style.cursor = "";
        });
      }

      map.on("click", (e) => {
        const lat = Number(e.lngLat.lat.toFixed(5));
        const lon = Number(e.lngLat.lng.toFixed(5));
        if (drawingBarrierRef.current && onBarrierMapClickRef.current) {
          onBarrierMapClickRef.current(lat, lon);
          return;
        }
        if (pickingModeRef.current && onPickLocationRef.current) {
          onPickLocationRef.current(lat, lon);
          return;
        }
        const hits = map.queryRenderedFeatures(e.point, {
          layers: ["checkpoints-layer", "incidents-layer", "monitoring-stations-layer"],
        });
        if (hits.length > 0) return;
        const [crossing] = map.queryRenderedFeatures(e.point, { layers: ["bridges-culverts-layer"] });
        if (crossing?.geometry.type === "Point") {
          const [lng, lat] = crossing.geometry.coordinates;
          const vi = uiLangRef.current === "vi";
          const kind = crossing.properties.kind === "culvert" ? (vi ? "Cống" : "Culvert") : (vi ? "Cầu" : "Bridge");
          const name = String(crossing.properties.name ?? "").trim();
          crossingPopupRef.current?.remove();
          crossingPopupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: "295px" })
            .setLngLat([lng, lat])
            .setDOMContent(popupContent([
              { text: name ? `${kind} · ${name}` : kind, className: "baha-popup-title-amber" },
              { text: `${vi ? "Tọa độ" : "Coordinates"} ${lat.toFixed(5)}°N, ${lng.toFixed(5)}°E` },
              { text: "OpenStreetMap" },
            ]))
            .addTo(map);
          return;
        }
        if (clickModeRef.current === "transect") {
          const clampedLat = Math.min(13.165, Math.max(12.895, lat));
          onSelectLatRef.current?.(Number(clampedLat.toFixed(4)));
        } else {
          onInspectRef.current(lat, lon);
        }
      });

      // Trigger reactive state updates so all layers paint even if API data arrived before map load
      setMapLoaded(true);
    });

    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      setMapLoaded(false);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !flyToTarget) return;
    map.flyTo({ center: [flyToTarget.lon, flyToTarget.lat], zoom: flyToTarget.zoom, duration: 900 });
  }, [flyToTarget, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || appliedBasemapRef.current === basemapMode) return;
    appliedBasemapRef.current = basemapMode;
    const beforeId = map.getLayer("flood-raster-layer") ? "flood-raster-layer" : undefined;
    if (map.getLayer("basemap-layer")) map.removeLayer("basemap-layer");
    if (map.getSource("basemap")) map.removeSource("basemap");
    map.addSource("basemap", {
      type: "raster",
      attribution: "Esri",
      tiles: BASEMAP_URLS[basemapMode],
      tileSize: 256,
      maxzoom: BASEMAP_MAXZOOM[basemapMode],
    });
    map.addLayer(
      {
        id: "basemap-layer",
        type: "raster",
        source: "basemap",
      },
      beforeId
    );
  }, [basemapMode, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const imgSrc = map.getSource("flood-raster") as maplibregl.ImageSource | undefined;
    if (!imgSrc) return;

    if (overlayMode === "nested_30m_hotspot" && metadata?.hotspot_30m_meta && metadata.patch30_corners_lonlat.length === 4) {
      imgSrc.updateImage({
        url: metadata.hotspot_30m_meta.url,
        coordinates: metadata.patch30_corners_lonlat as [[number, number], [number, number], [number, number], [number, number]],
      });
    } else if (overlayMode.startsWith("sar_") && metadata) {
      const sarItem = metadata.sar_overlays.find((s) => s.id === overlayMode);
      const corners = sarItem?.corners_lonlat?.length === 4 ? sarItem.corners_lonlat : metadata.sar_corners_lonlat;
      if (sarItem && corners.length === 4) {
        imgSrc.updateImage({
          url: sarItem.url,
          coordinates: corners as [[number, number], [number, number], [number, number], [number, number]],
        });
      }
    } else if (prediction && prediction.mesh_corners_lonlat.length === 4) {
      const url =
        overlayMode === "delta_h"
          ? prediction.delta_h_overlay_data_url
          : overlayMode === "duration"
            ? prediction.duration_overlay_data_url
            : overlayMode === "hazard"
              ? (prediction.hazard_overlay_data_url || TRANSPARENT_PNG)
              : overlayMode === "arrival"
                ? (prediction.arrival_overlay_data_url || TRANSPARENT_PNG)
                : prediction.depth_overlay_data_url;
      imgSrc.updateImage({
        url,
        coordinates: prediction.mesh_corners_lonlat as [[number, number], [number, number], [number, number], [number, number]],
      });
    }
    const referenceLayer = overlayMode.startsWith("sar_") || overlayMode === "nested_30m_hotspot";
    map.setPaintProperty("flood-raster-layer", "raster-opacity", referenceLayer || prediction ? overlayOpacity : 0);
  }, [overlayMode, overlayOpacity, prediction, metadata, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const pwSrc = map.getSource("permanent-water") as maplibregl.ImageSource | undefined;
    const corners =
      metadata?.permanent_water_meta?.corners_lonlat?.length === 4
        ? metadata.permanent_water_meta.corners_lonlat
        : permanentWaterFallbackCorners?.length === 4
          ? permanentWaterFallbackCorners
          : prediction?.mesh_corners_lonlat?.length === 4
            ? prediction.mesh_corners_lonlat
            : metadata?.mesh_corners_lonlat;
    const url = metadata?.permanent_water_meta?.url ?? "/static/tiles/permanent_water_30m.png";
    if (pwSrc && corners && corners.length === 4) {
      pwSrc.updateImage({
        url,
        coordinates: corners as [[number, number], [number, number], [number, number], [number, number]],
      });
    }
    if (map.getLayer("permanent-water-layer")) {
      const vis = showPermanentWater && corners && corners.length === 4 ? "visible" : "none";
      map.setLayoutProperty("permanent-water-layer", "visibility", vis);
    }
  }, [metadata, permanentWaterFallbackCorners, prediction?.mesh_corners_lonlat, showPermanentWater, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !corridors) return;
    const src = map.getSource("corridors") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(corridors);
  }, [corridors, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("admin-boundaries") as maplibregl.GeoJSONSource | undefined;
    if (src && adminBoundaries) src.setData(adminBoundaries);
    const vis = showAdminBoundary && adminBoundaries ? "visible" : "none";
    if (map.getLayer("admin-boundaries-fill")) map.setLayoutProperty("admin-boundaries-fill", "visibility", vis);
    if (map.getLayer("admin-boundaries-line")) map.setLayoutProperty("admin-boundaries-line", "visibility", vis);
  }, [adminBoundaries, showAdminBoundary, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("monitoring-stations") as maplibregl.GeoJSONSource | undefined;
    const lookup: Record<string, SelectedMonitoringStation> = {};
    const features: GeoJSON.Feature[] = [];
    if (monitoringStations) {
      for (const res of monitoringStations.reservoirs) {
        const key = `reservoir:${res.id}`;
        lookup[key] = res;
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [res.lon, res.lat] },
          properties: { station_key: key, station_type: "reservoir", status: res.status, name: res.name },
        });
      }
      for (const g of monitoringStations.river_gauges) {
        const key = `river_gauge:${g.id}`;
        lookup[key] = g;
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [g.lon, g.lat] },
          properties: { station_key: key, station_type: "river_gauge", status: g.status, name: g.name },
        });
      }
      for (const r of monitoringStations.rain_subzones) {
        const key = `rain_station:${r.id}`;
        lookup[key] = r;
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [r.lon, r.lat] },
          properties: { station_key: key, station_type: "rain_station", status: r.status, name: r.name },
        });
      }
    }
    stationMapRef.current = lookup;
    if (src) src.setData({ type: "FeatureCollection", features });
    const vis = showStations && features.length > 0 ? "visible" : "none";
    if (map.getLayer("monitoring-stations-halo")) map.setLayoutProperty("monitoring-stations-halo", "visibility", vis);
    if (map.getLayer("monitoring-stations-layer")) map.setLayoutProperty("monitoring-stations-layer", "visibility", vis);
  }, [monitoringStations, showStations, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("bridges-culverts") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(bridgesCulverts ?? { type: "FeatureCollection", features: [] });
    const visible = showCulverts && Boolean(bridgesCulverts?.features.length);
    map.setLayoutProperty("bridges-culverts-layer", "visibility", visible ? "visible" : "none");
    if (!visible) {
      crossingPopupRef.current?.remove();
      crossingPopupRef.current = null;
    }
  }, [bridgesCulverts, showCulverts, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !checkpoints) return;
    const src = map.getSource("checkpoints") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(checkpoints);
    map.setLayoutProperty("checkpoints-layer", "visibility", showCheckpoints ? "visible" : "none");
  }, [checkpoints, showCheckpoints, mapLoaded]);

  useEffect(() => {
    // Remove already-rendered private text when access or operational data changes.
    operationalPopupRef.current?.remove();
    operationalPopupRef.current = null;
  }, [fieldSurveys, incidents]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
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
  }, [incidents, showIncidents, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("flooded-roads") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(prediction?.flooded_road_geojson ?? { type: "FeatureCollection", features: [] });
    map.setLayoutProperty("flooded-roads-layer", "visibility", showRoadStatus && prediction ? "visible" : "none");
  }, [prediction, showRoadStatus, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("transect-line") as maplibregl.GeoJSONSource | undefined;
    map.setLayoutProperty("transect-line-layer", "visibility", effectiveCrossLat == null ? "none" : "visible");
    if (effectiveCrossLat == null) return;
    const ends: [number, number] = [transectStartLon, transectEndLon];
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: ends.map((lon) => [lon, effectiveCrossLat]),
            },
            properties: {},
          },
        ],
      });
    }
    const labels = ends.map((lon, index) => {
      const element = document.createElement("span");
      element.className = "section-end";
      element.textContent = index === 0 ? "A" : "A′";
      element.setAttribute("aria-hidden", "true");
      return new maplibregl.Marker({ element, anchor: index === 0 ? "left" : "right" })
        .setLngLat([lon, effectiveCrossLat])
        .addTo(map);
    });
    return () => labels.forEach((marker) => marker.remove());
  }, [effectiveCrossLat, transectStartLon, transectEndLon, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const point = selectedLocation ?? (inspectedPoint && { lat: inspectedPoint.latitude_deg, lon: inspectedPoint.longitude_deg });
    const src = map.getSource("inspect-marker") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: point
          ? [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [point.lon, point.lat] },
                properties: {},
              },
            ]
          : [],
      });
    }
  }, [inspectedPoint, selectedLocation, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("user-location") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: userLocation
          ? [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [userLocation.lon, userLocation.lat] },
                properties: {},
              },
            ]
          : [],
      });
    }
  }, [userLocation, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("picked-location") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: pickedLocation
          ? [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [pickedLocation.lon, pickedLocation.lat] },
                properties: {},
              },
            ]
          : [],
      });
    }
  }, [pickedLocation, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const src = map.getSource("custom-barriers") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      const features: GeoJSON.Feature[] = [];
      customBarriers.forEach((b, idx) => {
        features.push({
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [b.lon_start, b.lat_start],
              [b.lon_end, b.lat_end],
            ],
          },
          properties: { idx, name: b.name, crest_rise_m: b.crest_rise_m, culvert_alpha: b.culvert_alpha },
        });
        features.push(
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [b.lon_start, b.lat_start] },
            properties: { idx, kind: "start" },
          },
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [b.lon_end, b.lat_end] },
            properties: { idx, kind: "end" },
          }
        );
      });
      src.setData({ type: "FeatureCollection", features });
    }
    const draftSrc = map.getSource("custom-barrier-draft") as maplibregl.GeoJSONSource | undefined;
    if (draftSrc) {
      draftSrc.setData({
        type: "FeatureCollection",
        features: barrierDraftStart
          ? [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [barrierDraftStart.lon, barrierDraftStart.lat] },
                properties: {},
              },
            ]
          : [],
      });
    }
  }, [customBarriers, barrierDraftStart, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    map.getCanvas().style.cursor = pickingLocationMode || drawingBarrierMode ? "crosshair" : "";
  }, [pickingLocationMode, drawingBarrierMode, mapLoaded]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />

      {drawingBarrierMode && (
        <div className="map-surface map-hint">
          {barrierDraftStart
            ? t.drawingEnd(barrierDraftStart.lat.toFixed(4), barrierDraftStart.lon.toFixed(4))
            : t.drawingStart}
        </div>
      )}

      {pickingLocationMode && (
        <div className="map-surface map-hint">
          {t.pickingLocation}
        </div>
      )}

      {!drawingBarrierMode && !pickingLocationMode && crossSectionLat != null && effectiveCrossLat != null && clickMode === "transect" && (
        <div className="map-surface map-hint">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500" />
          <span className="tabular-nums">
            {t.transectHint(effectiveCrossLat.toFixed(4))}
          </span>
        </div>
      )}

      <div className="map-tools">
        <div className="map-surface">
          <button
            type="button"
            title={t.zoomIn}
            aria-label={t.zoomIn}
            onClick={() => mapRef.current?.zoomIn({ duration: 250 })}
            className="border-b border-zinc-200/80 p-1.5 text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:border-white/[0.08] dark:text-[#a1a5b0] dark:hover:bg-[#232730] dark:hover:text-[#ededef]"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            title={t.zoomOut}
            aria-label={t.zoomOut}
            onClick={() => mapRef.current?.zoomOut({ duration: 250 })}
            className="p-1.5 text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#a1a5b0] dark:hover:bg-[#232730] dark:hover:text-[#ededef]"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>

        {/* Inspect / Transect / Reset */}
        <div className="map-surface">
          <button
            type="button"
            aria-pressed={clickMode === "inspect"}
            onClick={() => setClickMode("inspect")}
            title={t.inspectMode}
            aria-label={t.inspectMode}
            className={`rounded-lg p-1.5 transition-colors ${
              clickMode === "inspect"
                ? "bg-sky-50 text-sky-700 ring-1 ring-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
            }`}
          >
            <Crosshair className="h-4 w-4" />
          </button>
          {onSelectCrossSectionLat && crossSectionLat != null && effectiveCrossLat != null && (
            <button
              type="button"
              aria-pressed={clickMode === "transect"}
              onClick={() => setClickMode("transect")}
              title={t.transectMode(effectiveCrossLat.toFixed(4))}
              aria-label={t.transectMode(effectiveCrossLat.toFixed(4))}
              className={`rounded-lg p-1.5 transition-colors ${
                clickMode === "transect"
                  ? "bg-sky-50 text-sky-700 ring-1 ring-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
              }`}
            >
              <Ruler className="h-4 w-4" />
            </button>
          )}
          {onLocateUser && (
            <button
              type="button"
              onClick={onLocateUser}
              disabled={locatingUser}
              title={t.locateUser}
              aria-label={t.locateUser}
              className={`rounded-lg p-1.5 transition-colors disabled:opacity-60 ${
                userLocation
                  ? "bg-sky-50 text-sky-700 ring-1 ring-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
              }`}
            >
              <LocateFixed className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const map = mapRef.current;
              if (map) map.flyTo({ center: [109.23, 13.025], zoom: overviewZoom(map.getContainer()), duration: 700 });
            }}
            title={t.resetView}
            aria-label={t.resetView}
            className="rounded-lg p-1.5 text-zinc-600 transition-colors hover:bg-zinc-100 dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!drawingBarrierMode && !pickingLocationMode && clickMode !== "transect" && (
        <div data-tour-id="map-basemaps" className="map-surface basemaps" role="group" aria-label={uiLang === "vi" ? "Bản đồ nền" : "Basemap"}>
          {(["dark", "satellite", "topo"] as const).map((bmId) => (
            <button
              key={bmId}
              type="button"
              aria-pressed={basemapMode === bmId}
              onClick={() => onChangeBasemap(bmId)}
            >
              {t.basemap[bmId]}
            </button>
          ))}
        </div>
      )}

      {/* Point Flood Inspector Card */}
      {(inspectedPoint || inspectLoading) && (
        <div className="map-surface point-info">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 pb-2 dark:border-white/[0.08]">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="h-2 w-2 shrink-0 rounded-full bg-sky-500 dark:bg-sky-400" />
              <span className="truncate font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                {inspectLoading
                  ? t.loadingCoords
                  : `${inspectedPoint?.latitude_deg.toFixed(4)}°N, ${inspectedPoint?.longitude_deg.toFixed(4)}°E`}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {inspectedPoint && (
                <span className={`rounded border px-1.5 py-0.5 font-mono text-xs font-semibold ${RISK_TIER_BADGE[inspectedPoint.risk_tier]}`}>
                  {inspectedPoint.risk_tier}
                </span>
              )}
              <button
                type="button"
                title={t.closeTitle}
                aria-label={t.closeTitle}
                onClick={onClearInspectedPoint}
                className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {inspectedPoint && (
            <div className="mt-2 space-y-2 text-xs">
              {inspectedPoint.surface_type &&
                (inspectedPoint.surface_type !== "LAND_FLOODPLAIN" || (inspectedPoint.permanent_water_pct ?? 0) > 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-1 rounded border border-sky-200 bg-sky-50/70 px-2 py-1 text-[11px] text-sky-900 dark:border-sky-500/30 dark:bg-sky-950/30 dark:text-sky-200">
                    <span className="font-semibold">
                      {t.surfaceLabels[inspectedPoint.surface_type]}
                    </span>
                    {(inspectedPoint.permanent_water_pct ?? 0) > 0 && (
                      <span className="font-mono tabular-nums">
                        {inspectedPoint.permanent_water_pct?.toFixed(0)}% {uiLang === "vi" ? "nước 30 m" : "water 30 m"}
                      </span>
                    )}
                  </div>
                )}
              {/* 3-Column Stitch V3 Metric Tiles */}
              {inspectedPoint.in_active_floodplain && <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t.depthLabel}</div>
                  <div className="font-mono text-[13px] font-semibold tabular-nums text-sky-700 dark:text-sky-300">
                    {inspectedPoint.flood_depth_m.toFixed(2)} m
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t.deltaHLabel}</div>
                  <div className="font-mono text-[13px] font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                    {inspectedPoint.delta_h_m >= 0 ? "+" : ""}
                    {inspectedPoint.delta_h_m.toFixed(3)} m
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t.durationLabel}</div>
                  <div className="font-mono text-[13px] font-semibold leading-tight tabular-nums text-amber-700 dark:text-amber-300">
                    {inspectedPoint.duration_hours.toFixed(1)}h
                  </div>
                  <div className={`font-mono text-xs tabular-nums ${
                    inspectedPoint.extra_duration_hours < -0.05
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-amber-600 dark:text-amber-300/80"
                  }`}>
                    ({inspectedPoint.extra_duration_hours >= 0 ? "+" : "−"}{Math.abs(inspectedPoint.extra_duration_hours).toFixed(1)}h)
                  </div>
                </div>
              </div>}

              {inspectedPoint.in_active_floodplain && (() => {
                const hazTier: HazardTier = inspectedPoint.hazard_tier ?? "SAFE";
                return (
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                      <div className="text-xs text-slate-500 dark:text-slate-400">{t.arrivalLabel}</div>
                      <div className="font-mono text-[13px] font-semibold tabular-nums text-sky-700 dark:text-sky-300">
                        {inspectedPoint.arrival_time_hours != null
                          ? `${inspectedPoint.arrival_time_hours.toFixed(1)}h`
                          : t.notFloodedShort}
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                      <div className="text-xs text-slate-500 dark:text-slate-400">{t.riseRateLabel}</div>
                      <div className="font-mono text-[13px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                        {inspectedPoint.rise_rate_m_per_h != null
                          ? `${inspectedPoint.rise_rate_m_per_h.toFixed(2)} m/h`
                          : "—"}
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                      <div className="text-xs text-slate-500 dark:text-slate-400">{t.flowHazardLabel}</div>
                      <div className="font-mono text-[13px] font-semibold leading-tight tabular-nums text-slate-900 dark:text-white">
                        {(inspectedPoint.flow_hazard_index ?? 0).toFixed(2)}
                      </div>
                      <span className={`mt-0.5 inline-block rounded border px-1 py-0.5 text-[10px] font-semibold leading-tight ${HAZARD_TIER_BADGE[hazTier]}`}>
                        {t.hazardTiers[hazTier]}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {inspectedPoint.in_active_floodplain && <div className="flex items-center justify-between border-t border-slate-200 pt-1.5 text-xs dark:border-slate-800/80">
                <span className="text-slate-500 dark:text-slate-400">{t.waterGroundLabel}</span>
                <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                  {inspectedPoint.water_surface_elev_m.toFixed(2)}m / {inspectedPoint.ground_elev_m.toFixed(2)}m
                </span>
              </div>}

              {inspectedPoint.nested_30m_available && inspectedPoint.nested_30m_delta_h_m != null && (
                <div className="rounded border border-orange-300 bg-orange-50 px-2 py-1 text-xs text-orange-900 dark:border-orange-500/40 dark:bg-orange-500/10 dark:text-orange-200">
                  {t.ref30mPrefix}{" "}
                  <b className="font-mono">
                    {inspectedPoint.nested_30m_delta_h_m >= 0 ? "+" : ""}
                    {inspectedPoint.nested_30m_delta_h_m.toFixed(3)} m
                  </b>{" "}
                  (Nền 30 m: {inspectedPoint.nested_30m_dem_m?.toFixed(2)} m)
                </div>
              )}

              <div className="text-xs leading-snug text-slate-700 dark:text-slate-300">
                {inspectedPoint.advisory_vi}
              </div>

              {inspectedPoint.in_active_floodplain && (inspectedPoint.hazard_advice_vi || inspectedPoint.hazard_advice_en) && (() => {
                const hazTier: HazardTier = inspectedPoint.hazard_tier ?? "SAFE";
                const hazText = uiLang === "vi" ? inspectedPoint.hazard_advice_vi : inspectedPoint.hazard_advice_en;
                return (
                  <div className={`rounded border px-2 py-1.5 text-[11px] leading-snug ${HAZARD_TIER_BADGE[hazTier]}`}>
                    <div className="font-semibold">{formatHazardEverydayHint(hazTier, uiLang)}</div>
                    {hazText && <div className="mt-0.5 opacity-95">{hazText}</div>}
                  </div>
                );
              })()}

              <div className="flex gap-1.5 pt-0.5">
                {onSelectCrossSectionLat && (
                  <button
                    type="button"
                    onClick={() =>
                      onSelectCrossSectionLat(
                        Math.min(13.165, Math.max(12.895, Number(inspectedPoint.latitude_deg.toFixed(4))))
                      )
                    }
                    className="flex-1 rounded bg-sky-600/15 px-2 py-1 text-xs font-semibold text-sky-800 ring-1 ring-sky-500/40 hover:bg-sky-600/25 dark:bg-sky-500/20 dark:text-sky-200 dark:hover:bg-sky-500/30"
                  >
                    {t.setTransectBtn}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onReportIncidentAtPoint(inspectedPoint.latitude_deg, inspectedPoint.longitude_deg)}
                  className="flex items-center gap-1 rounded bg-rose-600/15 px-2 py-1 text-xs font-semibold text-rose-800 ring-1 ring-rose-500/40 hover:bg-rose-600/25 dark:bg-rose-500/20 dark:text-rose-200 dark:hover:bg-rose-500/30"
                >
                  <AlertCircle className="h-3 w-3" />
                  {t.reportIncidentBtn}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="map-surface map-legend" data-expanded={legendOpen}>
        <button
          className="legend-toggle"
          type="button"
          onClick={() => setLegendOpen((v) => !v)}
          aria-expanded={legendOpen}
          aria-label={legendOpen ? t.closeLegendTitle : t.openLegendTitle}
        >
          <span>{legendOpen ? legendName : t.legendBtn}</span>
          {legendOpen ? <ChevronDown /> : <ChevronUp />}
        </button>

        {legendOpen && <div className="legend-body">
        {/* Match the continuous ramps used by the raster encoders. */}
        {overlayMode === "depth" && (
          <div className="legend-scale depth">
            <span>{decimal(0.12)}</span>
            <span>{decimal(1.87)}</span>
            <span>≥ {decimal(3.62)}</span>
          </div>
        )}
        {(overlayMode === "delta_h" || isHotspot) && (
          <div className={`legend-scale difference ${isHotspot ? "hotspot" : ""}`}>
            <span>≤ −{decimal(0.38)} m</span>
            <span>0</span>
            <span>≥ +{decimal(isHotspot ? 0.68 : 0.45)} m</span>
          </div>
        )}
        {isHotspot && metadata?.hotspot_30m_meta && (
          <p className="mt-1 text-[var(--muted)]">
            {uiLang === "vi" ? "Dâng cao nhất" : "Peak extra rise"} · {decimal(metadata.hotspot_30m_meta.max_delta_h_m)} m
          </p>
        )}
        {overlayMode === "duration" && (
          <div className="legend-scale duration">
            <span>{t.durMin}</span>
            <span>{antecedentHours ? decimal(6 + antecedentHours / 2) + " h" : t.durMid}</span>
            <span>{antecedentHours ? "≥ " + decimal(11.75 + antecedentHours) + " h" : t.durMax}</span>
          </div>
        )}
        {overlayMode === "hazard" && (
          <>
            <div className="legend-scale hazard">
              <span>{t.hazardLow}</span>
              <span>{t.hazardMid}</span>
              <span>{t.hazardHigh}</span>
            </div>
            {prediction?.high_hazard_area_km2 != null && (
              <p className="mt-1 text-[var(--muted)]">
                {uiLang === "vi" ? "Vùng cực nguy hiểm (≥ 1,25):" : "Extreme hazard (≥ 1.25):"}{" "}
                <span className="font-mono font-medium tabular-nums">{decimal(prediction.high_hazard_area_km2)} km²</span>
              </p>
            )}
          </>
        )}
        {overlayMode === "arrival" && (
          <div className="legend-scale arrival">
            <span>{t.arrivalUrgent}</span>
            <span>{t.arrivalMid}</span>
            <span>{t.arrivalLate}</span>
          </div>
        )}
        {overlayMode === "sar_20251121" && (
          <div className="flex flex-col gap-1 text-xs text-zinc-700 dark:text-[#a1a5b0]">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#0284c7]" /> {t.sar21Repeat}
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#00f5d4]" /> {t.sar21New}
            </div>
          </div>
        )}
        {overlayMode === "sar_20251128" && (
          <div className="flex flex-col gap-1 text-xs text-zinc-700 dark:text-[#a1a5b0]">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#2563eb]" /> {t.sar28Persist}
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#f59e0b]" /> {t.sar28Resid}
            </div>
          </div>
        )}
        {(overlayMode === "sar_20251115" ||
          overlayMode === "sar_20251116" ||
          overlayMode === "sar_20211130" ||
          overlayMode === "sar_20201111") && (
          <div className="flex items-center gap-2 text-xs text-zinc-700 dark:text-[#a1a5b0]">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{
              background: overlayMode === "sar_20211130" ? "#0ea5e9" : overlayMode === "sar_20251116" ? "#22d3ee" : "#38bdf8",
            }} /> {t.sarObserved}
          </div>
        )}

        <div className="legend-symbols">
          {showPermanentWater && <>
            <span title={t.vecPermanentWaterTitle}><i className="rounded-sm bg-[#0f62a8]" />{t.vecPermanentWater}</span>
            <span title={t.vecSandbarTitle}><i className="rounded-sm bg-[#94a3b8]" />{t.vecSandbar}</span>
          </>}
          <span><i className="rounded-sm bg-[#ef4444]" />{t.vecCt01}</span>
          <span><i className="bg-[#f59e0b]" />{t.vecQl1a}</span>
          {showAdminBoundary && adminBoundaries && (
            <span><i className="border-t-2 border-dashed border-[#0d9488]" />{uiLang === "vi" ? "Xã Hòa Thịnh" : "Hoa Thinh"}</span>
          )}
          {showStations && monitoringStations && (
            <span><i className="dot bg-[#0284c7] ring-1 ring-white" />{uiLang === "vi" ? "Trạm đo & Hồ" : "Gauges & Dams"}</span>
          )}
          {showCheckpoints && <span><i className="dot bg-[#fbbf24]" />{t.vecHwm(checkpoints?.features.length ?? 0)}</span>}
          {showIncidents && <span><i className="dot bg-[#e11d48] ring-1 ring-zinc-800 dark:ring-white" />{t.vecIncidents}</span>}
          {showRoadStatus && <>
            <span title={uiLang === "vi" ? "Đường bị chia cắt (≥ 0,3 m)" : "Impassable road (≥ 0.3 m)"}><i className="dot bg-[#dc2626]" />{uiLang === "vi" ? "Đường chia cắt" : "Impassable road"}</span>
            <span><i className="dot bg-[#facc15]" />{uiLang === "vi" ? "Đường cảnh báo" : "Road caution"}</span>
          </>}
          {showCulverts && <>
            <span><i className="dot bg-[#22d3ee]" />{uiLang === "vi" ? "Cống" : "Culvert"}</span>
            <span><i className="dot bg-[#94a3b8]" />{uiLang === "vi" ? "Cầu" : "Bridge"}</span>
          </>}
          {customBarriers.length > 0 && (
            <span><i className="border-t-2 border-dashed border-[#d946ef]" />{uiLang === "vi" ? "Công trình tự vẽ" : "Custom barrier"}</span>
          )}
        </div>
        </div>}
      </div>
    </div>
  );
}
