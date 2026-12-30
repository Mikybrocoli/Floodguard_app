import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Layers, Loader2, Waves, Wrench, X } from "lucide-react";
import { AnalyticsDrawer, type AnalyticsTabId } from "./components/AnalyticsDrawer";
import { CitizenView } from "./components/CitizenView";
import { KpiHeaderBar } from "./components/KpiHeaderBar";
import { MapView } from "./components/MapView";
import { ProjectHomeView } from "./components/ProjectHomeView";
import { ScenarioControlPanel, type FloatingControlGroup } from "./components/ScenarioControlPanel";
import { StationChartModal } from "./components/StationChartModal";
import { TutorialChatbot } from "./components/TutorialChatbot";
import { TutorialSpotlight } from "./components/TutorialSpotlight";
import type { TutorialPanelAction } from "./tutorial/tutorialConfig";
import { useTutorialController } from "./tutorial/useTutorialController";
import { UI_TEXT, readInitialLang, type UiLang } from "./i18n";
import {
  DEFAULT_CHANNEL_PROFILE,
  IS_PAPER1_ONLY,
  getBulletins,
  getCrossSection,
  getFieldSurveys,
  getIncidents,
  getLiveConditions,
  getMetadata,
  getMonitoringStations,
  getOpsSummary,
  getSpatialLayer,
  getSyncStatus,
  getWarmStartStatus,
  inspectPoint,
  predictFlood,
  readPaper2ShareParams,
  triggerManualSync,
  willUsePhysicsEngine,
  type RetryInfo,
} from "./services/api";
import type {
  BasemapMode,
  BaselineState,
  ChannelProfile,
  CustomBarrierSpec,
  DailyHistoryDay,
  EngineMode,
  FieldSurveyRecord,
  FloodIncident,
  InfraState,
  KeyLocation,
  L1Tier,
  LiveConditionsResponse,
  MetadataResponse,
  MonitoringStationsResponse,
  OperationalBulletin,
  OpsSummary,
  OverlayMode,
  Paper2DefensePortfolioItem,
  PointInspectResponse,
  PredictFloodResponse,
  PresetScenario,
  SelectedMonitoringStation,
  SyncStatus,
  UiTheme,
  WarmStartSummary,
} from "./types/flood";

const OpsCenterModal = lazy(() =>
  import("./components/OpsCenterModal").then((m) => ({ default: m.OpsCenterModal }))
);
const ReportExportModal = lazy(() =>
  import("./components/ReportExportModal").then((m) => ({ default: m.ReportExportModal }))
);
const DailyFloodHistoryModal = lazy(() =>
  import("./components/DailyFloodHistoryModal").then((m) => ({ default: m.DailyFloodHistoryModal }))
);

type DockPanel = FloatingControlGroup | "analytics";

function liveScenarioInputs(live: LiveConditionsResponse | null, ops: OpsSummary | null, warm: boolean) {
  const now = Date.now();
  const recent = (iso: string | null | undefined, maxAgeMs: number) => {
    const age = now - Date.parse(iso ?? "");
    return age >= 0 && age <= maxAgeMs;
  };
  const dispatch = ops?.active_telemetry;
  const active = dispatch && Date.parse(dispatch.expires_at) > now ? dispatch : null;
  const weather = live?.source_mode === "live_open_meteo" && !live.is_stale &&
    recent(live.fetched_at, 20 * 60_000) && live.valid_at ? live : null;
  const evn = weather?.evn_scada;
  const validEvn = Boolean(
    evn?.available &&
      [evn.sbh, evn.song_hinh].some(
        (dam) => dam?.sum_qx_m3s != null && recent(dam.obs_datetime_iso, 24 * 3600_000)
      )
  );
  const q = active?.discharge_rate ?? (
    weather?.discharge_source === "evn_scada" && validEvn
      ? weather.effective_discharge_m3s
      : weather?.discharge_source === "glofas" || weather?.discharge_source === "evn_scada"
        ? weather.glofas_cung_son_m3s
        : null
  );
  // MET Norway supplies a forecast only. Its 0 mm for the past day is a placeholder.
  const station = weather?.provider.includes("Open-Meteo")
    ? weather.stations.find((item) => item.id === "Hoa_Thinh") : null;
  const rain = active?.rainfall_24h ?? (warm ? station?.rain_next_24h_mm : station?.rain_last_24h_mm);
  const marine = weather?.tide_source === "open_meteo_marine" || weather?.tide_source === "open_meteo_marine_browser";
  const tide = active?.tide_level ?? (marine ? weather?.suggested_inputs?.tide_level : null);
  if (!live && !active) return null;
  const source = active ? "dispatch" : weather?.discharge_source;
  const rainRef = active?.rainfall_24h != null ? active.source_ref : null;
  const fieldCalibration = ops?.field_calibration;
  const fieldCulvertAlphas = active?.use_field_verified_culverts && fieldCalibration?.ready_for_simulation
    ? fieldCalibration.seg_alphas : null;
  const key = JSON.stringify([source, active?.id, rainRef, weather?.valid_at,
    source === "evn_scada" ? [evn?.sbh?.obs_datetime_iso, evn?.song_hinh?.obs_datetime_iso] : null,
    q, rain, tide, fieldCulvertAlphas, warm]);
  return { key, q, rain, tide, rainRef, useFieldCulverts: fieldCulvertAlphas !== null };
}

function readInitialTheme(): UiTheme {
  let theme: UiTheme = "light";
  try {
    const saved = window.localStorage.getItem("baha_ui_theme");
    if (saved === "light" || saved === "dark") {
      theme = saved;
    }
  } catch {
    // Ignore storage access errors
  }
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
  }
  return theme;
}

const PAPER2_QUICK_HYDRATE: Record<string, { l1: L1Tier | null; sa: number[] | null; ra: number; qa: number; l3: boolean }> = {
  D01_P07_single: { l1: null, sa: [0.13, 0.242, 0.18, 0.244], ra: 0.06, qa: 0.06, l3: false },
  D02_L2_3029_50_20_30: { l1: null, sa: [0.10833, 0.26944, 0.15666, 0.0745], ra: 0.0906, qa: 0.08525, l3: false },
  D03_L2_3029_35_25_40: { l1: null, sa: [0.09383, 0.2066, 0.12766, 0.07015], ra: 0.09825, qa: 0.09366, l3: false },
  D04_L3_4km_080: { l1: null, sa: null, ra: 0.06, qa: 0.06, l3: true },
  D05_L1_low: { l1: "L1_low", sa: null, ra: 0.06, qa: 0.06, l3: false },
  D06_L1_med: { l1: "L1_med", sa: null, ra: 0.06, qa: 0.06, l3: false },
  D07_L1_high: { l1: "L1_high", sa: null, ra: 0.06, qa: 0.06, l3: false },
  D08_L1med_L2_1500: { l1: "L1_med", sa: [0.08393, 0.1637, 0.10786, 0.06718], ra: 0.07515, qa: 0.0725, l3: false },
  D09_L1med_L2_3029: { l1: "L1_med", sa: [0.10833, 0.26944, 0.15666, 0.0745], ra: 0.0906, qa: 0.08525, l3: false },
  D10_L1med_L2_3029_L3_4km: { l1: "L1_med", sa: [0.10833, 0.26944, 0.15666, 0.0745], ra: 0.0906, qa: 0.08525, l3: true },
  D11_L1high_L2_4500_L3_4km: { l1: "L1_high", sa: [0.13179, 0.3711, 0.20359, 0.08154], ra: 0.10545, qa: 0.0975, l3: true },
};

function parseInitialParams() {
  const sp = new URLSearchParams(window.location.search);
  const num = (k: string, def: number, min: number, max: number) => {
    const raw = sp.get(k);
    if (!raw) return def;
    const v = Number(raw);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  };
  const s = sp.get("s");
  const b = sp.get("b");
  const m = sp.get("m");
  const p2 = readPaper2ShareParams(sp);
  const rawP = sp.get("p") || null;
  const p = IS_PAPER1_ONLY && rawP && /^D\d\d_/.test(rawP) ? null : rawP;
  const hyd = !IS_PAPER1_ONLY && p ? PAPER2_QUICK_HYDRATE[p] : undefined;
  const urlKeys = IS_PAPER1_ONLY
    ? ["q", "r", "t", "s", "b", "m", "a", "p", "lat"]
    : ["q", "r", "t", "s", "b", "m", "a", "p", "lat", "ch", "l1", "ra", "qa", "l3", "sa"];
  return {
    hasUrlParams: sp.has("warm") || urlKeys.some((key) => sp.has(key)),
    warm: sp.get("warm") === "1",
    q: num("q", 290, 0, 20000),
    r: num("r", 0, 0, 500),
    t: num("t", 1.4, 0.5, 2.5),
    s: (s === "S0" || s === "S1" || s === "S2" ? s : "S2") as InfraState,
    b: (b === "S0" || b === "S1" || b === "S2" ? b : "S1") as BaselineState,
    m: (m === "fast_lgbm" || m === "lsg_hybrid" ? m : "fast_lgbm") as EngineMode,
    a: num("a", 0.06, 0.02, 0.40),
    p,
    lat: num("lat", 13.0004, 12.895, 13.165),
    ch: p2.channel_profile,
    l1: IS_PAPER1_ONLY ? p2.l1_tier : (sp.has("l1") ? p2.l1_tier : (hyd?.l1 ?? p2.l1_tier)),
    ra: IS_PAPER1_ONLY ? p2.rail_alpha : (sp.has("ra") ? p2.rail_alpha : (hyd?.ra ?? p2.rail_alpha)),
    qa: IS_PAPER1_ONLY ? p2.ql1a_alpha : (sp.has("qa") ? p2.ql1a_alpha : (hyd?.qa ?? p2.ql1a_alpha)),
    l3: IS_PAPER1_ONLY ? p2.l3_floodway : (sp.has("l3") ? p2.l3_floodway : (hyd?.l3 ?? p2.l3_floodway)),
    sa: IS_PAPER1_ONLY ? p2.seg_alphas : (sp.has("sa") ? p2.seg_alphas : (hyd?.sa ?? p2.seg_alphas)),
  };
}

interface DssWorkspaceProps {
  uiTheme: UiTheme;
  uiLang: UiLang;
  basemapMode: BasemapMode;
  onChangeTheme: (theme: UiTheme) => void;
  onChangeLang: (lang: UiLang) => void;
  onChangeBasemap: (mode: BasemapMode) => void;
  onSwitchToHome: () => void;
  onSwitchToCitizen: () => void;
}

function DssWorkspace({
  uiTheme,
  uiLang,
  basemapMode,
  onChangeTheme,
  onChangeLang,
  onChangeBasemap,
  onSwitchToHome,
  onSwitchToCitizen,
}: DssWorkspaceProps) {
  const initRef = useRef(parseInitialParams());
  const init = initRef.current;
  const [autoLiveMode, setAutoLiveMode] = useState<boolean>(() => !init.hasUrlParams);
  const [appliedLiveKey, setAppliedLiveKey] = useState<string | null>(null);

  const [metadata, setMetadata] = useState<MetadataResponse | null>(null);
  const [corridors, setCorridors] = useState<GeoJSON.FeatureCollection | null>(null);
  const [adminBoundaries, setAdminBoundaries] = useState<GeoJSON.FeatureCollection | null>(null);
  const [bridgesCulverts, setBridgesCulverts] = useState<GeoJSON.FeatureCollection | null>(null);
  const [checkpoints, setCheckpoints] = useState<GeoJSON.FeatureCollection | null>(null);
  const [monitoringStations, setMonitoringStations] = useState<MonitoringStationsResponse | null>(null);
  const [selectedStation, setSelectedStation] = useState<SelectedMonitoringStation | null>(null);
  const [predictionSnapshot, setPredictionSnapshot] = useState<{ key: string; data: PredictFloodResponse } | null>(null);

  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [dischargeRate, setDischargeRate] = useState<number>(init.q);
  const [rainfall24h, setRainfall24h] = useState<number>(init.r);
  const [rainfallReferenceName, setRainfallReferenceName] = useState(
    init.hasUrlParams ? { vi: "Tham số URL", en: "Shared link" } : { vi: "Đang đồng bộ…", en: "Updating…" }
  );
  const [tideLevel, setTideLevel] = useState<number>(init.t);
  const [infraState, setInfraState] = useState<InfraState>(init.s);
  const [compareBaseline, setCompareBaseline] = useState<BaselineState>(init.b);
  const [initStateMode, setInitStateMode] = useState<"cold" | "warm_live">(init.warm ? "warm_live" : "cold");
  const [liveWarmStatus, setLiveWarmStatus] = useState<WarmStartSummary | null>(null);
  const liveWarmVersion = liveWarmStatus?.version ?? null;
  useEffect(() => {
    if (initStateMode !== "warm_live") {
      setLiveWarmStatus(null);
      return;
    }
    const ctrl = new AbortController();
    const refresh = () => getWarmStartStatus(ctrl.signal)
      .then((status) => { if (!ctrl.signal.aborted) setLiveWarmStatus(status); })
      .catch(() => {});
    void refresh();
    if (!autoLiveMode) {
      return () => { ctrl.abort(); };
    }
    const timer = window.setInterval(refresh, 60_000);
    return () => { ctrl.abort(); window.clearInterval(timer); };
  }, [autoLiveMode, initStateMode]);
  const [engineMode, setEngineMode] = useState<EngineMode>(init.m);
  const [culvertAlpha, setCulvertAlpha] = useState<number>(init.a);
  const [segAlphas, setSegAlphas] = useState<number[] | null>(init.sa);
  const [retrofitDesignId, setRetrofitDesignId] = useState<string | null>(init.p);
  const [channelProfile, setChannelProfile] = useState<ChannelProfile>(init.ch);
  const [l1Tier, setL1Tier] = useState<L1Tier | null>(init.l1);
  const [railAlpha, setRailAlpha] = useState<number>(init.ra);
  const [ql1aAlpha, setQl1aAlpha] = useState<number>(init.qa);
  const [l3Floodway, setL3Floodway] = useState<boolean>(init.l3);
  const [crossSectionLat, setCrossSectionLat] = useState<number>(init.lat);
  const [use4ZoneRain, setUse4ZoneRain] = useState<boolean>(false);
  const [customBarriers, setCustomBarriers] = useState<CustomBarrierSpec[]>([]);
  const [autoRunNonce, setAutoRunNonce] = useState<number>(() => (init.hasUrlParams ? 1 : 0));
  const barrierSwitchedBaselineRef = useRef<BaselineState | null>(null);
  const [drawingBarrierMode, setDrawingBarrierMode] = useState<boolean>(false);
  const [barrierDraftStart, setBarrierDraftStart] = useState<{ lat: number; lon: number } | null>(null);
  const [draftBarrierStyle, setDraftBarrierStyle] = useState<{ crestRiseM: number; culvertAlpha: number }>({
    crestRiseM: 2.5,
    culvertAlpha: 0.05,
  });

  // Start with an unobstructed map on compact screens.
  const [activePanel, setActivePanel] = useState<DockPanel | null>(() =>
    window.matchMedia("(min-width: 960px)").matches ? "scenario" : null
  );
  const [overlayMode, setOverlayMode] = useState<OverlayMode>("depth");
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.85);
  const [showCheckpoints, setShowCheckpoints] = useState<boolean>(true);
  const [showCulverts, setShowCulverts] = useState<boolean>(false);
  const [showRoadStatus, setShowRoadStatus] = useState<boolean>(true);
  const [showIncidents, setShowIncidents] = useState<boolean>(true);
  const [showStations, setShowStations] = useState<boolean>(true);
  const [showAdminBoundary, setShowAdminBoundary] = useState<boolean>(true);
  const [showPermanentWater, setShowPermanentWater] = useState<boolean>(true);

  const [loading, setLoading] = useState<boolean>(false);
  const [pendingRun, setPendingRun] = useState<{
    startedAt: number;
    estimatedSec: number;
    effectiveMode: EngineMode;
    retryInfo: RetryInfo | null;
  } | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [operatorKey, setOperatorKey] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [liveConditions, setLiveConditions] = useState<LiveConditionsResponse | null>(null);
  const liveRequest = useRef(0);
  const opsRequest = useRef(0);
  const [liveRequestFailed, setLiveRequestFailed] = useState(false);
  const [opsSummary, setOpsSummary] = useState<OpsSummary | null>(null);
  const [fieldSurveys, setFieldSurveys] = useState<FieldSurveyRecord[]>([]);
  const [incidents, setIncidents] = useState<FloodIncident[]>([]);
  const [bulletins, setBulletins] = useState<OperationalBulletin[]>([]);

  const [opsOpen, setOpsOpen] = useState(false);
  const [opsInitialTab, setOpsInitialTab] = useState<"telemetry" | "bulletins" | "incidents">("telemetry");
  const [reportLatLon, setReportLatLon] = useState<{ lat: number; lon: number } | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const modalOpenerRef = useRef<HTMLElement | null>(null);
  const wasModalOpenRef = useRef(false);
  const captureOpener = useCallback(() => {
    modalOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);
  const [dismissedIncidentId, setDismissedIncidentId] = useState<number | null>(null);

  const [flyToTarget, setFlyToTarget] = useState<{ lat: number; lon: number; zoom: number; seq: number } | null>(null);
  const [pointSnapshot, setPointSnapshot] = useState<{ key: string; data: PointInspectResponse } | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [tourTargetRect, setTourTargetRect] = useState<DOMRect | null>(null);
  const [tutorialExpandSection, setTutorialExpandSection] = useState<{ section: string; seq: number } | null>(null);
  const [tutorialAnalyticsTab, setTutorialAnalyticsTab] = useState<{ tab: AnalyticsTabId; seq: number } | null>(null);

  const handleTutorialPanelAction = useCallback((action: TutorialPanelAction) => {
    const bumpExpand = (section: string) =>
      setTutorialExpandSection((prev) => ({ section, seq: (prev?.seq ?? 0) + 1 }));
    const bumpTab = (tab: AnalyticsTabId) =>
      setTutorialAnalyticsTab((prev) => ({ tab, seq: (prev?.seq ?? 0) + 1 }));

    switch (action) {
      case "dss_scenario":
        setActivePanel("scenario");
        break;
      case "dss_scenario_live":
        setActivePanel("scenario");
        bumpExpand("live_weather");
        break;
      case "dss_scenario_rain4":
        setActivePanel("scenario");
        bumpExpand("rain_4zone");
        break;
      case "dss_scenario_locations":
        setActivePanel("scenario");
        bumpExpand("locations_history");
        break;
      case "dss_infra":
        setActivePanel("infra");
        break;
      case "dss_infra_engine":
        setActivePanel("infra");
        bumpExpand("engine_baseline");
        break;
      case "dss_infra_culvert":
        setActivePanel("infra");
        bumpExpand("culvert_aperture");
        break;
      case "dss_infra_sandbox":
        setActivePanel("infra");
        bumpExpand("custom_barrier");
        break;
      case "dss_layers":
        setActivePanel("layers");
        break;
      case "dss_layers_sar":
        setActivePanel("layers");
        bumpExpand("sar_overlays");
        break;
      case "dss_analytics_transect":
        setActivePanel("analytics");
        bumpTab("transect");
        break;
      case "dss_analytics_forecast":
        setActivePanel("analytics");
        bumpTab("forecast_p2");
        break;
      case "dss_analytics_defense":
        setActivePanel("analytics");
        bumpTab("defense_p2");
        break;
      case "dss_analytics_roads":
        setActivePanel("analytics");
        bumpTab("roads");
        break;
      case "dss_none":
        setActivePanel(null);
        break;
    }
  }, []);
  const tutorial = useTutorialController("dss", handleTutorialPanelAction);

  const downstreamRain4ZonesMm = useMemo(() => {
    if (!use4ZoneRain) return null;
    const liveLast4 = initStateMode === "warm_live" ? liveConditions?.downstream_rain_4zones_next24h_mm
      : liveConditions?.downstream_rain_4zones_last24h_mm;
    if (autoLiveMode && liveLast4 && liveLast4.length === 4 && !liveConditions?.is_stale) {
      return liveLast4.map((v) => Number(v.toFixed(1)));
    }
    const live4 = liveConditions?.downstream_rain_4zones_next24h_mm;
    const liveMean =
      live4 && live4.length === 4 ? live4.reduce((a, b) => a + b, 0) / 4 : 0;
    if (live4 && live4.length === 4 && !liveConditions?.is_stale && liveMean > 1.0) {
      const factor = rainfall24h > 0 ? rainfall24h / liveMean : 0;
      return live4.map((v) => Number((v * factor).toFixed(1)));
    }
    return [
      Number((rainfall24h * 0.88).toFixed(1)),
      Number((rainfall24h * 0.96).toFixed(1)),
      Number((rainfall24h * 1.24).toFixed(1)),
      Number((rainfall24h * 0.92).toFixed(1)),
    ];
  }, [autoLiveMode, use4ZoneRain, liveConditions, rainfall24h, initStateMode]);

  const liveInputs = autoLiveMode ? liveScenarioInputs(liveConditions, opsSummary, initStateMode === "warm_live") : null;
  const liveReady = !!liveInputs && appliedLiveKey === liveInputs.key &&
    [liveInputs.q, liveInputs.rain, liveInputs.tide].every(Number.isFinite);
  const forecastScenario = useMemo(() => ({
    init_state_mode: initStateMode,
    rainfall_24h: rainfall24h,
    tide_level: tideLevel,
    compare_baseline: compareBaseline,
    engine_mode: engineMode,
    infra_state: infraState,
    culvert_alpha: culvertAlpha,
    seg_alphas: segAlphas,
    retrofit_design_id: retrofitDesignId,
    channel_profile: channelProfile,
    l1_tier: l1Tier,
    rail_alpha: railAlpha,
    ql1a_alpha: ql1aAlpha,
    l3_floodway: l3Floodway,
    downstream_rain_4zones_mm: downstreamRain4ZonesMm,
    custom_barriers: customBarriers,
  }), [
    rainfall24h, tideLevel, compareBaseline, engineMode, initStateMode, infraState, culvertAlpha, segAlphas,
    retrofitDesignId, channelProfile, l1Tier, railAlpha, ql1aAlpha, l3Floodway,
    downstreamRain4ZonesMm, customBarriers,
  ]);
  const effectiveMode: EngineMode = willUsePhysicsEngine(forecastScenario) && (metadata?.lsg_available || (initStateMode === "warm_live" && metadata?.warm_start_available))
    ? "lsg_hybrid" : "fast_lgbm";
  const scenarioKey = JSON.stringify([
    autoLiveMode ? liveInputs?.key ?? "waiting" : "manual",
    autoLiveMode && initStateMode === "warm_live" ? liveWarmVersion : null,
    dischargeRate,
    rainfall24h,
    tideLevel,
    infraState,
    compareBaseline,
    engineMode,
    initStateMode,
    culvertAlpha,
    segAlphas,
    retrofitDesignId,
    channelProfile,
    l1Tier,
    railAlpha,
    ql1aAlpha,
    l3Floodway,
    downstreamRain4ZonesMm,
    customBarriers,
    syncStatus?.data_version ?? 1,
  ]);
  const currentScenarioRef = useRef(scenarioKey);
  useEffect(() => {
    currentScenarioRef.current = scenarioKey;
  }, [scenarioKey]);
  const prediction = predictionSnapshot?.key === scenarioKey ? predictionSnapshot.data : null;
  const mapPrediction = errorMsg ? null : (prediction ?? predictionSnapshot?.data ?? null);
  const hasPendingChanges = !autoLiveMode && !loading && prediction === null;
  const inspectedPoint = pointSnapshot?.key === scenarioKey ? pointSnapshot.data : null;
  const anyModalOpen = opsOpen || historyOpen || (reportOpen && Boolean(prediction));
  useEffect(() => {
    if (wasModalOpenRef.current && !anyModalOpen) {
      const opener = modalOpenerRef.current;
      modalOpenerRef.current = null;
      if (opener?.isConnected) {
        requestAnimationFrame(() => opener.focus({ preventScroll: true }));
      }
    }
    wasModalOpenRef.current = anyModalOpen;
  }, [anyModalOpen]);

  const predictAbortRef = useRef<AbortController | null>(null);
  const inspectAbortRef = useRef<AbortController | null>(null);
  const lastCrossSectionRef = useRef<{ key: string; lat: number } | null>(null);
  const knownVersionRef = useRef<number | null>(null);
  const durationEmaRef = useRef<{ fast_lgbm: number; lsg_hybrid: number }>({
    fast_lgbm: 6,
    lsg_hybrid: 15,
  });
  const completedKeysRef = useRef<Set<string>>(new Set());

  const loadStaticData = useCallback(() => {
    return Promise.all([
      getMetadata(),
      getSpatialLayer("corridors"),
      getSpatialLayer("bridges_culverts"),
      getSpatialLayer("survey_checkpoints"),
      getSpatialLayer("admin_boundaries"),
    ])
      .then(([m, c, bc, cp, adm]) => {
        setMetadata(m);
        setCorridors(c);
        setBridgesCulverts(bc);
        setCheckpoints(cp);
        setAdminBoundaries(adm);
      })
      .catch((err: Error) => setErrorMsg(`Không thể kết nối Backend FastAPI: ${err.message}`));
  }, []);

  const refreshOpsData = useCallback(() => {
    const request = ++opsRequest.current;
    return Promise.all([
      getOpsSummary().then((sum) => { if (request === opsRequest.current) setOpsSummary(sum); }),
      getFieldSurveys().then((sv) => { if (request === opsRequest.current) setFieldSurveys(sv.items); }),
      getIncidents().then((inc) => { if (request === opsRequest.current) setIncidents(inc.items); }),
      getBulletins().then((bul) => { if (request === opsRequest.current) setBulletins(bul.items); }),
    ])
      .catch((err: Error) => {
        if (request !== opsRequest.current) return;
        setErrorMsg((prev) => prev ?? `Không thể đồng bộ dữ liệu điều hành (đang giữ bản gần nhất): ${err.message}`);
      });
  }, []);

  const refreshLive = useCallback((force = false) => {
    const request = ++liveRequest.current;
    return Promise.all([
      getLiveConditions(force).then((res) => {
        if (request !== liveRequest.current) return;
        setLiveConditions(res);
        setLiveRequestFailed(false);
      }).catch((err: Error) => {
        if (request !== liveRequest.current) return;
        setLiveRequestFailed(true);
        setErrorMsg((prev) => prev ?? `Không thể cập nhật khí tượng thực tế (giữ số liệu gần nhất): ${err.message}`);
      }),
      getMonitoringStations(72).then((mon) => {
        if (request === liveRequest.current) setMonitoringStations(mon);
      }).catch((err: Error) => {
        if (request === liveRequest.current) setErrorMsg((prev) => prev ?? `Không thể cập nhật danh sách trạm: ${err.message}`);
      }),
    ]);
  }, []);

  const runPrediction = useCallback(() => {
    if (predictAbortRef.current) {
      predictAbortRef.current.abort();
    }
    const ctrl = new AbortController();
    predictAbortRef.current = ctrl;
    const requestKey = scenarioKey;
    const isCachedKey = completedKeysRef.current.has(requestKey);
    const estimatedSec = isCachedKey ? 1.5 : Math.max(1, Math.round(durationEmaRef.current[effectiveMode]));
    const startedAt = performance.now();
    const requestLat = crossSectionLat;
    setLoading(true);
    setPendingRun({ startedAt, estimatedSec, effectiveMode, retryInfo: null });
    setElapsedSec(0);
    return predictFlood(
      {
        discharge_rate: dischargeRate,
        rainfall_24h: rainfall24h,
        tide_level: tideLevel,
        infra_state: infraState,
        compare_baseline: compareBaseline,
        cross_section_lat: crossSectionLat,
        engine_mode: engineMode,
        init_state_mode: initStateMode,
        culvert_alpha: culvertAlpha,
        seg_alphas: segAlphas,
        retrofit_design_id: retrofitDesignId,
        channel_profile: channelProfile,
        l1_tier: l1Tier,
        rail_alpha: railAlpha,
        ql1a_alpha: ql1aAlpha,
        l3_floodway: l3Floodway,
        downstream_rain_4zones_mm: downstreamRain4ZonesMm,
        custom_barriers: customBarriers,
      },
      ctrl.signal,
      (info) => {
        if (ctrl.signal.aborted || currentScenarioRef.current !== requestKey) return;
        setPendingRun((prev) =>
          prev
            ? {
                ...prev,
                retryInfo: info,
                estimatedSec: Math.max(
                  prev.estimatedSec,
                  Math.ceil(
                    (performance.now() - prev.startedAt) / 1000 +
                      info.waitMs / 1000 +
                      Math.round(durationEmaRef.current[effectiveMode] * 0.6)
                  )
                ),
              }
            : prev
        );
      }
    )
      .then((res) => {
        if (ctrl.signal.aborted || currentScenarioRef.current !== requestKey) return;
        if (knownVersionRef.current !== null && res.data_version !== knownVersionRef.current) {
          setErrorMsg("Dữ liệu đã thay đổi; đang cập nhật lại kịch bản.");
          getSyncStatus()
            .then((st) => {
              knownVersionRef.current = st.data_version;
              setSyncStatus(st);
            })
            .catch(() => {});
          return;
        }
        const actualSec = (performance.now() - startedAt) / 1000;
        if (!isCachedKey && actualSec >= 0.4) {
          durationEmaRef.current[effectiveMode] = Math.min(
            55,
            Math.max(1, durationEmaRef.current[effectiveMode] * 0.4 + actualSec * 0.6)
          );
        }
        completedKeysRef.current.add(requestKey);
        if (completedKeysRef.current.size > 64) {
          const oldest = completedKeysRef.current.values().next().value;
          if (oldest !== undefined) completedKeysRef.current.delete(oldest);
        }
        lastCrossSectionRef.current = { key: requestKey, lat: requestLat };
        setPredictionSnapshot({ key: requestKey, data: res });
        setErrorMsg(null);
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError" && currentScenarioRef.current === requestKey) {
          const stText = UI_TEXT[uiLang].status;
          if (err.name === "TimeoutError") {
            setErrorMsg(stText.timeoutError(effectiveMode === "lsg_hybrid" ? 65 : 35));
          } else if (err.message.startsWith("HTTP 429")) {
            setErrorMsg(stText.busyError);
          } else {
            setErrorMsg(err.message);
          }
        }
      })
      .finally(() => {
        if (predictAbortRef.current === ctrl) {
          setLoading(false);
          setPendingRun(null);
          setElapsedSec(0);
        }
      });
  }, [
    dischargeRate,
    rainfall24h,
    tideLevel,
    infraState,
    compareBaseline,
    crossSectionLat,
    engineMode,
    initStateMode,
    culvertAlpha,
    segAlphas,
    retrofitDesignId,
    channelProfile,
    l1Tier,
    railAlpha,
    ql1aAlpha,
    l3Floodway,
    downstreamRain4ZonesMm,
    customBarriers,
    scenarioKey,
    effectiveMode,
    uiLang,
  ]);

  useEffect(() => {
    loadStaticData();
    refreshOpsData();
    refreshLive(false);
    getSyncStatus()
      .then((st) => {
        knownVersionRef.current = st.data_version;
        setSyncStatus(st);
      })
      .catch(() => {});
  }, [loadStaticData, refreshOpsData, refreshLive]);

  useEffect(() => {
    const liveTimer = window.setInterval(() => {
      refreshLive(false);
      refreshOpsData();
    }, 60_000);
    const syncTimer = window.setInterval(() => {
      getSyncStatus()
        .then((st) => {
          if (knownVersionRef.current !== st.data_version) loadStaticData();
          knownVersionRef.current = st.data_version;
          setSyncStatus(st);
        })
        .catch(() => {});
    }, 15_000);
    const onStorage = (e: StorageEvent) => {
      if (e.key === "baha_incident_submitted") refreshOpsData();
    };
    const onVisibility = () => {
      if (!document.hidden) {
        refreshLive(false);
        refreshOpsData();
      }
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(liveTimer);
      window.clearInterval(syncTimer);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadStaticData, refreshLive, refreshOpsData]);

  useEffect(() => {
    if (!liveInputs) {
      setAppliedLiveKey(null);
      return;
    }
    if (appliedLiveKey === liveInputs.key) return;
    setAppliedLiveKey(liveInputs.key);
    setActivePresetId(null);
    if (liveInputs.q != null && Number.isFinite(liveInputs.q)) setDischargeRate(liveInputs.q);
    if (liveInputs.rain != null && Number.isFinite(liveInputs.rain)) setRainfall24h(liveInputs.rain);
    if (liveInputs.tide != null && Number.isFinite(liveInputs.tide)) setTideLevel(liveInputs.tide);
    setInfraState("S2");
    setCompareBaseline("S1");
    setEngineMode(liveInputs.useFieldCulverts ? "lsg_hybrid" : "fast_lgbm");
    setCulvertAlpha(0.06);
    setSegAlphas(null);
    setRetrofitDesignId(liveInputs.useFieldCulverts ? "FIELD_VERIFIED" : null);
    setChannelProfile(DEFAULT_CHANNEL_PROFILE);
    setL1Tier(null);
    setRailAlpha(0.06);
    setQl1aAlpha(0.06);
    setL3Floodway(false);
    setUse4ZoneRain(false);
    setCustomBarriers((prev) => prev.length ? [] : prev);
    barrierSwitchedBaselineRef.current = null;
    const missingVi = [], missingEn = [];
    for (const [value, vi, en] of [[liveInputs.q, "lưu lượng", "discharge"], [liveInputs.tide, "triều", "tide"]] as const) {
      if (!Number.isFinite(value)) { missingVi.push(vi); missingEn.push(en); }
    }
    const rainLabel = liveInputs.rainRef
      ? { vi: `Công điện · ${liveInputs.rainRef}`, en: `Dispatch · ${liveInputs.rainRef}` }
      : Number.isFinite(liveInputs.rain)
        ? (initStateMode === "warm_live"
            ? { vi: "Open-Meteo · Hòa Thịnh (24h tới)", en: "Open-Meteo · Hòa Thịnh (next 24h)" }
            : { vi: "Open-Meteo · Hòa Thịnh (24h qua)", en: "Open-Meteo · Hòa Thịnh (past 24h)" })
        : { vi: "Chưa có số liệu mưa 24h", en: "24h rainfall unavailable" };
    setRainfallReferenceName({
      vi: rainLabel.vi + (missingVi.length ? ` · Thiếu số liệu ${missingVi.join(", ")}` : ""),
      en: rainLabel.en + (missingEn.length ? ` · Missing ${missingEn.join(", ")}` : ""),
    });
  }, [appliedLiveKey, liveInputs, initStateMode]);

  // Keep /dss clean while in Auto-Live mode so F5 keeps auto-updating; write query params in Manual mode
  useEffect(() => {
    if (autoLiveMode) {
      if (window.location.search || window.location.pathname !== "/dss") {
        window.history.replaceState(null, "", "/dss");
      }
      return;
    }
    const q = new URLSearchParams({
      q: String(dischargeRate),
      r: String(rainfall24h),
      t: String(tideLevel),
      s: infraState,
      b: compareBaseline,
      m: engineMode,
      a: String(culvertAlpha),
      lat: String(crossSectionLat),
    });
    if (initStateMode === "warm_live") q.set("warm", "1");
    if (retrofitDesignId) q.set("p", retrofitDesignId);
    if (!IS_PAPER1_ONLY) {
      if (channelProfile !== "c4_d35_n025") q.set("ch", channelProfile);
      if (l1Tier) q.set("l1", l1Tier);
      if (Math.abs(railAlpha - 0.06) > 1e-4) q.set("ra", String(railAlpha));
      if (Math.abs(ql1aAlpha - 0.06) > 1e-4) q.set("qa", String(ql1aAlpha));
      if (l3Floodway) q.set("l3", "1");
      if (segAlphas && segAlphas.length === 4) q.set("sa", segAlphas.join(","));
    }
    window.history.replaceState(null, "", `/dss?${q.toString()}`);
  }, [autoLiveMode, dischargeRate, rainfall24h, tideLevel, infraState, compareBaseline, engineMode, initStateMode, culvertAlpha, segAlphas, retrofitDesignId, channelProfile, l1Tier, railAlpha, ql1aAlpha, l3Floodway, crossSectionLat]);

  const handleManualSync = () => {
    if (!operatorKey) {
      setErrorMsg("Nhập mã chỉ huy trong Trung tâm Điều hành, sau đó thực hiện đồng bộ.");
      setOpsOpen(true);
      return;
    }
    setSyncing(true);
    setPredictionSnapshot(null);
    predictAbortRef.current?.abort();
    triggerManualSync(operatorKey, false)
      .then((st) => {
        knownVersionRef.current = st.data_version;
        setSyncStatus(st);
        return Promise.all([loadStaticData(), refreshOpsData()]);
      })
      .catch((err: Error) => setErrorMsg(`Đồng bộ thất bại: ${err.message}`))
      .finally(() => setSyncing(false));
  };

  useEffect(() => {
    if (!pendingRun) return;
    const id = window.setInterval(() => {
      setElapsedSec((performance.now() - pendingRun.startedAt) / 1000);
    }, 250);
    return () => window.clearInterval(id);
  }, [pendingRun]);

  useEffect(() => {
    setPointSnapshot(null);
    setInspectLoading(false);
    return () => {
      predictAbortRef.current?.abort();
      inspectAbortRef.current?.abort();
    };
  }, [scenarioKey]);

  const runPredictionRef = useRef(runPrediction);
  useEffect(() => { runPredictionRef.current = runPrediction; }, [runPrediction]);
  const autoRunKey = liveReady ? scenarioKey : null;
  useEffect(() => {
    if (!autoRunKey) return;
    const timer = window.setTimeout(() => runPredictionRef.current(), 0);
    return () => window.clearTimeout(timer);
  }, [autoRunKey]);

  useEffect(() => {
    if (autoRunNonce === 0 || autoLiveMode) return;
    const timer = window.setTimeout(() => runPredictionRef.current(), 0);
    return () => window.clearTimeout(timer);
  }, [autoRunNonce, autoLiveMode]);

  useEffect(() => {
    if (!predictionSnapshot || predictionSnapshot.key !== scenarioKey) return;
    const prev = lastCrossSectionRef.current;
    if (prev && prev.key === scenarioKey && Math.abs(prev.lat - crossSectionLat) <= 1e-4) return;
    const ctrl = new AbortController();
    const requestKey = scenarioKey;
    const requestLat = crossSectionLat;
    const timer = window.setTimeout(() => {
      lastCrossSectionRef.current = { key: requestKey, lat: requestLat };
      getCrossSection(
        requestLat,
        {
          discharge_rate: dischargeRate,
          rainfall_24h: rainfall24h,
          tide_level: tideLevel,
          infra_state: infraState,
          compare_baseline: compareBaseline,
          engine_mode: engineMode,
          init_state_mode: initStateMode,
          warm_start_version: predictionSnapshot.data.warm_start_info?.version,
          culvert_alpha: culvertAlpha,
          seg_alphas: segAlphas,
          retrofit_design_id: retrofitDesignId,
          channel_profile: channelProfile,
          l1_tier: l1Tier,
          rail_alpha: railAlpha,
          ql1a_alpha: ql1aAlpha,
          l3_floodway: l3Floodway,
          downstream_rain_4zones_mm: downstreamRain4ZonesMm,
          custom_barriers: customBarriers,
        },
        ctrl.signal
      )
        .then((cs) => {
          if (ctrl.signal.aborted || currentScenarioRef.current !== requestKey) return;
          setPredictionSnapshot((snap) =>
            snap && snap.key === requestKey
              ? { ...snap, data: { ...snap.data, cross_section: cs } }
              : snap
          );
        })
        .catch((err: Error) => {
          if (
            lastCrossSectionRef.current?.key === requestKey &&
            lastCrossSectionRef.current?.lat === requestLat
          ) {
            lastCrossSectionRef.current = null;
          }
          if (err.name !== "AbortError") {
            setErrorMsg(err.message);
          }
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [
    crossSectionLat,
    scenarioKey,
    predictionSnapshot,
    dischargeRate,
    rainfall24h,
    tideLevel,
    infraState,
    compareBaseline,
    engineMode,
    initStateMode,
    culvertAlpha,
    segAlphas,
    retrofitDesignId,
    channelProfile,
    l1Tier,
    railAlpha,
    ql1aAlpha,
    l3Floodway,
    downstreamRain4ZonesMm,
    customBarriers,
  ]);

  const handleToggleAutoLive = useCallback(() => {
    if (autoLiveMode) {
      setAutoLiveMode(false);
    } else {
      setAppliedLiveKey(null);
      setAutoLiveMode(true);
      refreshLive(true);
      refreshOpsData();
    }
  }, [autoLiveMode, refreshLive, refreshOpsData]);

  const handleSelectPreset = (p: PresetScenario) => {
    setInitStateMode("cold");
    setAutoLiveMode(false);
    setActivePresetId(p.id);
    setDischargeRate(p.discharge_rate);
    setRainfall24h(p.rainfall_24h);
    setRainfallReferenceName({ vi: "Kịch bản hiện tại", en: "Current scenario" });
    setTideLevel(p.tide_level);
    setInfraState(p.infra_state);
    setCompareBaseline(p.compare_baseline);
    setCulvertAlpha(0.06);
    setSegAlphas(null);
    setRetrofitDesignId(null);
    setChannelProfile(DEFAULT_CHANNEL_PROFILE);
    setL1Tier(null);
    setRailAlpha(0.06);
    setQl1aAlpha(0.06);
    setL3Floodway(false);
    setCustomBarriers([]);
    setDrawingBarrierMode(false);
    setBarrierDraftStart(null);
    barrierSwitchedBaselineRef.current = null;
    setAutoRunNonce((n) => n + 1);
  };

  const handleChangeParams = (next: {
    dischargeRate?: number;
    rainfall24h?: number;
    tideLevel?: number;
    infraState?: InfraState;
    compareBaseline?: BaselineState;
    engineMode?: EngineMode;
    initStateMode?: "cold" | "warm_live";
    culvertAlpha?: number;
    segAlphas?: number[] | null;
    retrofitDesignId?: string | null;
    channelProfile?: ChannelProfile;
    l1Tier?: L1Tier | null;
    railAlpha?: number;
    ql1aAlpha?: number;
    l3Floodway?: boolean;
  }) => {
    setAutoLiveMode(false);
    setActivePresetId(null);
    if (next.dischargeRate !== undefined) setDischargeRate(next.dischargeRate);
    if (next.rainfall24h !== undefined) {
      setRainfall24h(next.rainfall24h);
      setRainfallReferenceName({ vi: "Tùy chỉnh", en: "Custom" });
    }
    if (next.tideLevel !== undefined) setTideLevel(next.tideLevel);
    if (next.infraState !== undefined) {
      const prevState = infraState;
      setInfraState(next.infraState);
      if (next.infraState !== prevState) {
        if (next.infraState === "S0") {
          if (next.culvertAlpha === undefined) setCulvertAlpha(0.06);
          if (next.segAlphas === undefined) setSegAlphas(null);
          if (next.retrofitDesignId === undefined) setRetrofitDesignId(null);
          if (next.railAlpha === undefined) setRailAlpha(0.06);
          if (next.ql1aAlpha === undefined) setQl1aAlpha(0.06);
          if (next.l3Floodway === undefined) setL3Floodway(false);
          if (next.compareBaseline === undefined) setCompareBaseline("S0");
          barrierSwitchedBaselineRef.current = null;
        } else if (next.infraState === "S1") {
          if (next.culvertAlpha === undefined) setCulvertAlpha(0.06);
          if (next.segAlphas === undefined) setSegAlphas(null);
          if (next.retrofitDesignId === undefined) setRetrofitDesignId(null);
          if (next.l3Floodway === undefined) setL3Floodway(false);
          if (next.compareBaseline === undefined) setCompareBaseline("S0");
          barrierSwitchedBaselineRef.current = null;
        } else if (next.infraState === "S2" && next.compareBaseline === undefined && customBarriers.length === 0 && !next.retrofitDesignId) {
          setCompareBaseline("S1");
          barrierSwitchedBaselineRef.current = null;
        }
      }
    }
    if (next.compareBaseline !== undefined) {
      setCompareBaseline(next.compareBaseline);
      barrierSwitchedBaselineRef.current = null;
    }
    if (next.initStateMode !== undefined) setInitStateMode(next.initStateMode);
    if (next.engineMode !== undefined) setEngineMode(next.engineMode);
    if (next.culvertAlpha !== undefined) setCulvertAlpha(next.culvertAlpha);
    if (next.segAlphas !== undefined) setSegAlphas(next.segAlphas);
    if (next.retrofitDesignId !== undefined) setRetrofitDesignId(next.retrofitDesignId);
    if (next.channelProfile !== undefined) setChannelProfile(next.channelProfile);
    if (next.l1Tier !== undefined) setL1Tier(next.l1Tier);
    if (next.railAlpha !== undefined) setRailAlpha(next.railAlpha);
    if (next.ql1aAlpha !== undefined) setQl1aAlpha(next.ql1aAlpha);
    if (next.l3Floodway !== undefined) setL3Floodway(next.l3Floodway);
  };

  const handleApplyLiveConditions = (stationId: string) => {
    if (
      !liveConditions?.suggested_inputs ||
      liveConditions.is_stale ||
      Date.now() - Date.parse(liveConditions.fetched_at) > 20 * 60_000
    ) {
      setErrorMsg("Dữ liệu khí tượng không còn mới hoặc chỉ là tham chiếu lịch sử. Hãy tải lại trước khi áp dụng.");
      return;
    }
    const station = liveConditions.stations.find((item) => item.id === stationId);
    if (!station || !Number.isFinite(station.rain_next_24h_mm)) {
      setErrorMsg("Không có dự báo mưa hợp lệ cho khu vực đã chọn.");
      return;
    }
    setAutoLiveMode(false);
    setActivePresetId(null);
    setDischargeRate(liveConditions.suggested_inputs.discharge_rate);
    setRainfall24h(station.rain_next_24h_mm);
    setRainfallReferenceName({ vi: station.name, en: station.name });
    setInfraState("S2");
    setCompareBaseline("S1");
    setCulvertAlpha(0.06);
    setSegAlphas(null);
    setRetrofitDesignId(null);
    setChannelProfile(DEFAULT_CHANNEL_PROFILE);
    setL1Tier(null);
    setRailAlpha(0.06);
    setQl1aAlpha(0.06);
    setL3Floodway(false);
    setCustomBarriers([]);
    setDrawingBarrierMode(false);
    setBarrierDraftStart(null);
    barrierSwitchedBaselineRef.current = null;
    setAutoRunNonce((n) => n + 1);
  };

  const handleSelectCrossSectionLat = (lat: number) => {
    setAutoLiveMode(false);
    setCrossSectionLat(lat);
  };

  const handleInspectPoint = (lat: number, lon: number) => {
    if (!prediction) return;
    if (window.matchMedia("(max-width: 959px)").matches) setActivePanel(null);
    inspectAbortRef.current?.abort();
    const ctrl = new AbortController();
    inspectAbortRef.current = ctrl;
    const requestKey = scenarioKey;
    setPointSnapshot(null);
    setInspectLoading(true);
    inspectPoint(
      lat,
      lon,
      {
        discharge_rate: dischargeRate,
        rainfall_24h: rainfall24h,
        tide_level: tideLevel,
        infra_state: infraState,
        compare_baseline: compareBaseline,
        engine_mode: engineMode,
        init_state_mode: initStateMode,
        warm_start_version: prediction.warm_start_info?.version,
        culvert_alpha: culvertAlpha,
        seg_alphas: segAlphas,
        retrofit_design_id: retrofitDesignId,
        channel_profile: channelProfile,
        l1_tier: l1Tier,
        rail_alpha: railAlpha,
        ql1a_alpha: ql1aAlpha,
        l3_floodway: l3Floodway,
        downstream_rain_4zones_mm: downstreamRain4ZonesMm,
        custom_barriers: customBarriers,
      },
      ctrl.signal
    )
      .then((res) => {
        if (!ctrl.signal.aborted && currentScenarioRef.current === requestKey) {
          setPointSnapshot({ key: requestKey, data: res });
        }
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError") setErrorMsg(`Tra cứu thất bại: ${err.message}`);
      })
      .finally(() => {
        if (inspectAbortRef.current === ctrl) setInspectLoading(false);
      });
  };

  const buildShareLink = () => {
    const q = new URLSearchParams({
      q: String(dischargeRate),
      r: String(rainfall24h),
      t: String(tideLevel),
      s: infraState,
      b: compareBaseline,
      m: engineMode,
      a: String(culvertAlpha),
      lat: String(crossSectionLat),
    });
    if (initStateMode === "warm_live") q.set("warm", "1");
    if (retrofitDesignId) q.set("p", retrofitDesignId);
    if (!IS_PAPER1_ONLY) {
      if (channelProfile !== "c4_d35_n025") q.set("ch", channelProfile);
      if (l1Tier) q.set("l1", l1Tier);
      if (Math.abs(railAlpha - 0.06) > 1e-4) q.set("ra", String(railAlpha));
      if (Math.abs(ql1aAlpha - 0.06) > 1e-4) q.set("qa", String(ql1aAlpha));
      if (l3Floodway) q.set("l3", "1");
      if (segAlphas && segAlphas.length === 4) q.set("sa", segAlphas.join(","));
    }
    return `${window.location.origin}/dss?${q.toString()}`;
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || selectedStation) return;
      if (e.key === "Escape") {
        if (reportOpen) {
          setReportOpen(false);
        } else if (historyOpen) {
          setHistoryOpen(false);
        } else if (opsOpen) {
          setOpsOpen(false);
        } else if (drawingBarrierMode) {
          setDrawingBarrierMode(false);
          setBarrierDraftStart(null);
        } else if (inspectedPoint) {
          inspectAbortRef.current?.abort();
          setPointSnapshot(null);
          setInspectLoading(false);
        } else if (activePanel !== null) {
          setActivePanel(null);
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "[" && !historyOpen && !reportOpen && !opsOpen) {
        setActivePanel((prev) => (prev === null ? "scenario" : null));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reportOpen, historyOpen, opsOpen, selectedStation, drawingBarrierMode, inspectedPoint, activePanel]);

  const togglePanel = useCallback((panel: DockPanel) => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  }, []);

  const handleClearInspectedPoint = useCallback(() => {
    inspectAbortRef.current?.abort();
    setPointSnapshot(null);
    setInspectLoading(false);
  }, []);

  const handleReportIncidentAtPoint = useCallback((lat: number, lon: number) => {
    captureOpener();
    setReportLatLon({ lat, lon });
    setOpsInitialTab("incidents");
    setOpsOpen(true);
  }, [captureOpener]);

  const handleApplyPaper2Portfolio = (item: Paper2DefensePortfolioItem) => {
    setAutoLiveMode(false);
    setActivePresetId(null);
    setCustomBarriers([]);
    setDrawingBarrierMode(false);
    setBarrierDraftStart(null);
    barrierSwitchedBaselineRef.current = null;
    setChannelProfile("c4_d35_n025");
    setInfraState("S2");
    setCulvertAlpha(0.06);
    if (item.design_id === "D00_B0") {
      setCompareBaseline("S1");
      setEngineMode("fast_lgbm");
      setRetrofitDesignId(null);
      setSegAlphas(null);
      setL1Tier(null);
      setRailAlpha(0.06);
      setQl1aAlpha(0.06);
      setL3Floodway(false);
      setOverlayMode("depth");
    } else {
      setCompareBaseline("S2");
      setEngineMode("lsg_hybrid");
      setRetrofitDesignId(item.design_id);
      setSegAlphas(
        Array.isArray(item.ct01_alphas) && item.ct01_alphas.length === 4
          ? item.ct01_alphas.map((v) => Number(v.toFixed(5)))
          : null
      );
      setL1Tier(item.l1_tier ?? null);
      setRailAlpha(item.rail_alpha ?? 0.06);
      setQl1aAlpha(item.ql1a_alpha ?? 0.06);
      setL3Floodway(Boolean(item.l3_floodway));
      setOverlayMode("delta_h");
      if (dischargeRate < 5000) {
        setDischargeRate(18133.43);
        setRainfall24h(260);
        setTideLevel(1.9);
        setRainfallReferenceName({
          vi: "Storm_H · Đại hồng thủy 11/2025",
          en: "Storm_H · Nov 2025 superflood",
        });
      }
    }
    setAutoRunNonce((n) => n + 1);
  };

  const applyAddedBarrierEffects = useCallback(() => {
    setAutoLiveMode(false);
    setActivePresetId(null);
    setEngineMode("lsg_hybrid");
    if (compareBaseline !== infraState) {
      barrierSwitchedBaselineRef.current = compareBaseline;
      setCompareBaseline(infraState);
    }
    setOverlayMode("delta_h");
    setAutoRunNonce((n) => n + 1);
  }, [compareBaseline, infraState]);

  const handleToggleDrawBarrier = () => {
    setBarrierDraftStart(null);
    setDrawingBarrierMode((prev) => !prev);
  };

  const handleBarrierMapClick = useCallback(
    (lat: number, lon: number) => {
      if (lat < 12.88 || lat > 13.18 || lon < 108.95 || lon > 109.42) {
        setErrorMsg("Điểm chọn nằm ngoài vùng lưới mô phỏng (12.88–13.18°N, 108.95–109.42°E).");
        return;
      }
      if (customBarriers.length >= 5) {
        setErrorMsg("Tối đa 5 tuyến công trình tự vẽ cùng lúc.");
        setDrawingBarrierMode(false);
        setBarrierDraftStart(null);
        return;
      }
      const snappedLat = Number(lat.toFixed(5));
      const snappedLon = Number(lon.toFixed(5));
      if (!barrierDraftStart) {
        setBarrierDraftStart({ lat: snappedLat, lon: snappedLon });
        return;
      }
      const dist = Math.hypot(snappedLat - barrierDraftStart.lat, snappedLon - barrierDraftStart.lon);
      if (dist < 0.002) {
        setErrorMsg("Hai điểm tuyến công trình mới quá gần nhau (< 200 m); hãy chọn điểm cuối cách xa hơn.");
        return;
      }
      setCustomBarriers((prev) => [
        ...prev,
        {
          name: `Công trình mới #${prev.length + 1}`,
          lat_start: barrierDraftStart.lat,
          lon_start: barrierDraftStart.lon,
          lat_end: snappedLat,
          lon_end: snappedLon,
          crest_rise_m: draftBarrierStyle.crestRiseM,
          culvert_alpha: draftBarrierStyle.culvertAlpha,
        },
      ]);
      setDrawingBarrierMode(false);
      setBarrierDraftStart(null);
      setErrorMsg(null);
      applyAddedBarrierEffects();
    },
    [barrierDraftStart, customBarriers.length, draftBarrierStyle, applyAddedBarrierEffects]
  );

  const handleAddTemplateBarrier = (barrier: CustomBarrierSpec) => {
    if (customBarriers.length >= 5) {
      setErrorMsg("Tối đa 5 tuyến công trình tự vẽ cùng lúc.");
      return;
    }
    const isDup = customBarriers.some(
      (b) =>
        Math.abs(b.lat_start - barrier.lat_start) < 1e-4 &&
        Math.abs(b.lon_start - barrier.lon_start) < 1e-4 &&
        Math.abs(b.lat_end - barrier.lat_end) < 1e-4 &&
        Math.abs(b.lon_end - barrier.lon_end) < 1e-4
    );
    if (isDup) {
      setErrorMsg("Tuyến công trình mẫu này đã có trong danh sách.");
      return;
    }
    setCustomBarriers((prev) => [...prev, barrier]);
    setDrawingBarrierMode(false);
    setBarrierDraftStart(null);
    setErrorMsg(null);
    applyAddedBarrierEffects();
  };

  const handleRemoveBarrier = (idx: number) => {
    setAutoLiveMode(false);
    setCustomBarriers((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length === 0 && barrierSwitchedBaselineRef.current !== null) {
        setCompareBaseline(barrierSwitchedBaselineRef.current);
        barrierSwitchedBaselineRef.current = null;
      }
      return next;
    });
    setAutoRunNonce((n) => n + 1);
  };

  const handleClearBarriers = () => {
    setAutoLiveMode(false);
    setCustomBarriers([]);
    setDrawingBarrierMode(false);
    setBarrierDraftStart(null);
    if (barrierSwitchedBaselineRef.current !== null) {
      setCompareBaseline(barrierSwitchedBaselineRef.current);
      barrierSwitchedBaselineRef.current = null;
    }
    setAutoRunNonce((n) => n + 1);
  };

  const isD00BaselineActive =
    infraState === "S2" &&
    channelProfile === DEFAULT_CHANNEL_PROFILE &&
    retrofitDesignId === null &&
    segAlphas === null &&
    l1Tier === null &&
    Math.abs(culvertAlpha - 0.06) <= 1e-4 &&
    Math.abs(railAlpha - 0.06) <= 1e-4 &&
    Math.abs(ql1aAlpha - 0.06) <= 1e-4 &&
    !l3Floodway &&
    customBarriers.length === 0;

  const latestOpenIncident = incidents.find((inc) => inc.status === "OPEN") ?? null;
  const hasCustomInfra =
    infraState !== "S2" ||
    compareBaseline !== "S1" ||
    retrofitDesignId !== null ||
    segAlphas !== null ||
    channelProfile !== DEFAULT_CHANNEL_PROFILE ||
    l1Tier !== null ||
    Math.abs(railAlpha - 0.06) > 0.005 ||
    Math.abs(ql1aAlpha - 0.06) > 0.005 ||
    l3Floodway ||
    customBarriers.length > 0 ||
    Math.abs(culvertAlpha - 0.06) > 0.005;
  const hasCustomOverlay = overlayMode !== "depth";

  const tStatus = UI_TEXT[uiLang].status;
  const showWaitBanner = Boolean(loading && pendingRun && (elapsedSec >= 0.35 || pendingRun.retryInfo !== null));
  const isOvertime = Boolean(pendingRun && elapsedSec > pendingRun.estimatedSec);
  const remainingSec = pendingRun ? Math.max(1, Math.ceil(pendingRun.estimatedSec - elapsedSec)) : 0;
  const elapsedRounded = Math.max(1, Math.floor(elapsedSec));
  const progressPct = pendingRun
    ? elapsedSec <= pendingRun.estimatedSec
      ? Math.min(92, Math.max(8, (elapsedSec / Math.max(pendingRun.estimatedSec, 1)) * 92))
      : Math.min(98, 92 + ((elapsedSec - pendingRun.estimatedSec) / 20) * 6)
    : 0;
  const waitHint =
    showWaitBanner && pendingRun
      ? tStatus.headerWaitShort(isOvertime ? elapsedRounded : remainingSec, isOvertime)
      : null;

  const tDock = UI_TEXT[uiLang].dock;
  const dockItems: Array<{
    id: DockPanel;
    label: string;
    icon: typeof Waves;
    dotColor?: string;
  }> = [
    { id: "scenario", label: tDock.scenario, icon: Waves },
    {
      id: "infra",
      label: tDock.infra,
      icon: Wrench,
      dotColor: hasCustomInfra ? "bg-amber-500" : undefined,
    },
    {
      id: "layers",
      label: tDock.layers,
      icon: Layers,
      dotColor: hasCustomOverlay ? "bg-sky-500" : undefined,
    },
    { id: "analytics", label: tDock.analytics, icon: BarChart3 },
  ];

  return (
    <div className="workspace">
      <div className="contents" inert={opsOpen || historyOpen || (reportOpen && Boolean(prediction))}>
      <main className="map-stage no-print">
        <MapView
          uiLang={uiLang}
          metadata={metadata}
          prediction={mapPrediction}
          corridors={corridors}
          adminBoundaries={adminBoundaries}
          bridgesCulverts={bridgesCulverts}
          checkpoints={checkpoints}
          monitoringStations={monitoringStations}
          fieldSurveys={fieldSurveys}
          incidents={incidents}
          overlayMode={overlayMode}
          basemapMode={basemapMode}
          overlayOpacity={overlayOpacity}
          crossSectionLat={crossSectionLat}
          showCheckpoints={showCheckpoints}
          showCulverts={showCulverts}
          showRoadStatus={showRoadStatus}
          showIncidents={showIncidents}
          showAdminBoundary={showAdminBoundary}
          showStations={showStations}
          showPermanentWater={showPermanentWater}
          flyToTarget={flyToTarget}
          inspectedPoint={inspectedPoint}
          inspectLoading={inspectLoading}
          customBarriers={customBarriers}
          drawingBarrierMode={drawingBarrierMode}
          barrierDraftStart={barrierDraftStart}
          onChangeBasemap={onChangeBasemap}
          onSelectCrossSectionLat={handleSelectCrossSectionLat}
          onInspectPoint={handleInspectPoint}
          onClearInspectedPoint={handleClearInspectedPoint}
          onReportIncidentAtPoint={handleReportIncidentAtPoint}
          onSelectStation={(st) => setSelectedStation(st)}
          onBarrierMapClick={handleBarrierMapClick}
        />
      </main>
      <KpiHeaderBar
        prediction={prediction}
        loading={loading}
        waitHint={waitHint}
        syncStatus={syncStatus}
        syncing={syncing}
        opsSummary={opsSummary}
        liveConditions={liveConditions}
        monitoringStations={monitoringStations}
        autoLiveMode={autoLiveMode}
        uiTheme={uiTheme}
        uiLang={uiLang}
        latestOpenIncident={latestOpenIncident}
        dismissedIncidentId={dismissedIncidentId}
        onChangeTheme={onChangeTheme}
        onChangeLang={onChangeLang}
        onToggleAutoLive={handleToggleAutoLive}
        onManualSync={handleManualSync}
        onOpenOps={() => {
          captureOpener();
          setOpsInitialTab("telemetry");
          setOpsOpen(true);
        }}
        onOpenReport={() => {
          captureOpener();
          setReportOpen(true);
        }}
        buildShareLink={buildShareLink}
        shareAvailable={!use4ZoneRain && customBarriers.length === 0}
        onRefreshLive={() => refreshLive(true)}
        onSwitchToHome={onSwitchToHome}
        onSwitchToCitizen={onSwitchToCitizen}
        onDismissIncident={(id) => setDismissedIncidentId(id)}
        onFlyToIncident={(inc) => {
          setShowIncidents(true);
          setFlyToTarget((prev) => ({
            lat: inc.latitude_deg,
            lon: inc.longitude_deg,
            zoom: 14,
            seq: (prev?.seq ?? 0) + 1,
          }));
        }}
        onOpenIncidentsTab={() => {
          captureOpener();
          setOpsInitialTab("incidents");
          setOpsOpen(true);
        }}
      />

      {/* Adaptive Wait-Time Status Banner */}
      {showWaitBanner && pendingRun && (
        <div
          role="status"
          aria-live="polite"
          className="no-print workspace-loading map-surface px-3 py-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-500" aria-hidden="true" />
            <span className="font-medium text-zinc-900 dark:text-[#ededef]">
              {pendingRun.effectiveMode === "lsg_hybrid" ? tStatus.computingLsg : tStatus.computingFast}
            </span>
            <span className="ml-auto font-mono text-[11px] tabular-nums text-[var(--muted)]">
              {waitHint}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--muted)]">
            {pendingRun.retryInfo
              ? tStatus.retryingBusy(
                  pendingRun.retryInfo.attempt,
                  pendingRun.retryInfo.maxAttempts,
                  Math.max(1, Math.round(pendingRun.retryInfo.waitMs / 1000))
                )
              : isOvertime
                ? tStatus.etaOvertime(elapsedRounded)
                : tStatus.etaRemaining(remainingSec, elapsedRounded, pendingRun.estimatedSec)}
          </p>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-sky-500 transition-[width] duration-200 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Dismissible Floating Error Toast */}
      {errorMsg && (
        <div role="alert" className="no-print workspace-error flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-950 dark:text-rose-200">
          <span className="flex-1">{errorMsg}</span>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              if (!autoLiveMode || liveReady) runPrediction();
              else {
                refreshLive(true);
                refreshOpsData();
              }
            }}
            className="shrink-0 rounded border border-rose-300 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-900/50 dark:text-rose-100 dark:hover:bg-rose-800/60"
          >
            {tStatus.retryBtn}
          </button>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Đóng thông báo lỗi"
            className="rounded p-0.5 hover:bg-rose-200/60 dark:hover:bg-rose-500/20"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <ScenarioControlPanel
        initStateMode={initStateMode}
        warmStartAvailable={Boolean(metadata?.warm_start_available)}
        onInitStateModeChange={setInitStateMode}
        warmInfo={prediction?.warm_start_info ?? (initStateMode === "warm_live" ? liveWarmStatus : null)}
        uiLang={uiLang}
        activeGroup={activePanel === "analytics" ? null : activePanel}
        presets={metadata?.presets ?? []}
        sarOverlays={metadata?.sar_overlays ?? []}
        keyLocations={metadata?.key_locations ?? []}
        liveConditions={liveConditions}
        autoLiveMode={autoLiveMode}
        fieldCalibration={opsSummary?.field_calibration ?? metadata?.field_calibration ?? null}
        activePresetId={activePresetId}
        dischargeRate={dischargeRate}
        rainfall24h={rainfall24h}
        rainfallReferenceName={autoLiveMode && liveRequestFailed && !liveInputs
          ? (uiLang === "vi" ? "Chưa kết nối được nguồn mưa" : "Rainfall source unavailable")
          : rainfallReferenceName[uiLang]}
        tideLevel={tideLevel}
        infraState={infraState}
        compareBaseline={compareBaseline}
        engineMode={engineMode}
        culvertAlpha={culvertAlpha}
        segAlphas={segAlphas}
        isD00BaselineActive={isD00BaselineActive}
        retrofitDesignId={retrofitDesignId}
        channelProfile={channelProfile}
        l1Tier={l1Tier}
        railAlpha={railAlpha}
        ql1aAlpha={ql1aAlpha}
        l3Floodway={l3Floodway}
        l3StatusNote={prediction?.l3_status_note_vi ?? null}
        c4Available={Boolean(metadata?.c4_available)}
        effectivePeakDischarge={prediction?.effective_peak_discharge_m3s ?? null}
        operationalEnvelopeOk={prediction?.operational_envelope_ok}
        operationalEnvelopeWarning={prediction?.operational_envelope_warning_vi ?? null}
        lsgAvailable={Boolean(metadata?.lsg_available)}
        crossSectionLat={crossSectionLat}
        inferenceTimeMs={prediction?.inference_time_ms}
        use4ZoneRain={use4ZoneRain}
        customBarriers={customBarriers}
        customBarrierSummary={prediction?.custom_barrier_summary}
        drawingBarrierMode={drawingBarrierMode}
        barrierDraftStart={barrierDraftStart}
        draftBarrierStyle={draftBarrierStyle}
        onChangeDraftBarrierStyle={setDraftBarrierStyle}
        hasPendingChanges={hasPendingChanges}
        overlayMode={overlayMode}
        overlayOpacity={overlayOpacity}
        showCheckpoints={showCheckpoints}
        showCulverts={showCulverts}
        showRoadStatus={showRoadStatus}
        showIncidents={showIncidents}
        showStations={showStations}
        showAdminBoundary={showAdminBoundary}
        showPermanentWater={showPermanentWater}
        onClose={() => setActivePanel(null)}
        onOpenHistory={() => {
          captureOpener();
          setHistoryOpen(true);
        }}
        onSelectPreset={handleSelectPreset}
        onApplyLiveConditions={handleApplyLiveConditions}
        onRunModel={runPrediction}
        effectiveMode={effectiveMode}
        running={loading}
        onToggleAutoLive={handleToggleAutoLive}
        onRefreshLive={() => refreshLive(true)}
        onJumpLocation={(loc: KeyLocation) =>
          setFlyToTarget((prev) => ({ lat: loc.lat, lon: loc.lon, zoom: loc.zoom, seq: (prev?.seq ?? 0) + 1 }))
        }
        onToggle4ZoneRain={() => {
          setAutoLiveMode(false);
          setUse4ZoneRain((v) => !v);
        }}
        onToggleDrawBarrier={handleToggleDrawBarrier}
        onAddTemplateBarrier={handleAddTemplateBarrier}
        onRemoveBarrier={handleRemoveBarrier}
        onClearBarriers={handleClearBarriers}
        onChangeParams={handleChangeParams}
        onApplyPaper2Portfolio={handleApplyPaper2Portfolio}
        onChangeOverlay={setOverlayMode}
        onChangeOpacity={setOverlayOpacity}
        onToggleCheckpoints={() => setShowCheckpoints((v) => !v)}
        onToggleCulverts={() => setShowCulverts((v) => !v)}
        onToggleRoadStatus={() => setShowRoadStatus((v) => !v)}
        onToggleIncidents={() => setShowIncidents((v) => !v)}
        onToggleStations={() => setShowStations((v) => !v)}
        onToggleAdminBoundary={() => setShowAdminBoundary((v) => !v)}
        onTogglePermanentWater={() => setShowPermanentWater((v) => !v)}
        tutorialExpandSection={tutorialExpandSection}
      />

      <AnalyticsDrawer
        uiLang={uiLang}
        open={activePanel === "analytics"}
        prediction={prediction}
        liveConditions={liveConditions}
        dischargeRate={dischargeRate}
        forecastScenario={forecastScenario}
        isD00BaselineActive={isD00BaselineActive}
        activeRetrofitDesign={retrofitDesignId}
        requestedTab={tutorialAnalyticsTab}
        tutorialTargetId={tutorial.phase === "active" && !tutorial.hubOpen ? (tutorial.currentStep?.targetId ?? null) : null}
        onApplyPaper2Portfolio={handleApplyPaper2Portfolio}
        onApplyForecastQ={(qBal) => {
          setAutoLiveMode(false);
          setActivePresetId(null);
          setDischargeRate(Math.round(qBal));
          setAutoRunNonce((n) => n + 1);
        }}
        onClose={() => setActivePanel(null)}
      />

      <nav aria-label={tDock.navAria} className="workspace-nav no-print">
        <span className="nav-meta">
          {uiLang === "vi" ? "So sánh" : "Compare"} <strong>{infraState} − {compareBaseline}</strong>
        </span>
        {dockItems.map((item) => {
          const Icon = item.icon;
          const active = activePanel === item.id;
          return (
            <button
              key={item.id}
              data-tour-id={`dss-dock-${item.id}`}
              type="button"
              aria-pressed={active}
              onClick={() => togglePanel(item.id)}
              className="nav-tab"
            >
              <Icon aria-hidden="true" />
              <span>{item.label}</span>
              {item.dotColor && (
                <span className={`absolute right-1 top-2 size-1.5 rounded-full ${item.dotColor}`} />
              )}
            </button>
          );
        })}
        <span className="nav-meta">
          {uiLang === "vi" ? "Lưu lượng" : "Inflow"} <strong>{dischargeRate.toLocaleString(uiLang === "vi" ? "vi-VN" : "en-US")} m³/s</strong>
        </span>
      </nav>

      </div>

      <Suspense fallback={null}>
        {opsOpen && (
          <OpsCenterModal
            apiKey={operatorKey}
            onApiKeyChange={setOperatorKey}
            open={opsOpen}
            initialTab={opsInitialTab}
            prefillLatLon={reportLatLon}
            prediction={prediction}
            dischargeRate={dischargeRate}
            rainfall24h={rainfall24h}
            tideLevel={tideLevel}
            infraState={infraState}
            culvertAlpha={culvertAlpha}
            incidents={incidents}
            bulletins={bulletins}
            fieldCalibration={opsSummary?.field_calibration ?? metadata?.field_calibration ?? null}
            onClose={() => setOpsOpen(false)}
            onRefreshOps={refreshOpsData}
            onRefreshMetadata={loadStaticData}
          />
        )}
        {reportOpen && (
          <ReportExportModal
            open={reportOpen}
            prediction={prediction}
            dischargeRate={dischargeRate}
            rainfall24h={rainfall24h}
            tideLevel={tideLevel}
            infraState={infraState}
            compareBaseline={compareBaseline}
            engineMode={engineMode}
            culvertAlpha={culvertAlpha}
            segAlphas={segAlphas}
            retrofitDesignId={retrofitDesignId}
            channelProfile={channelProfile}
            l1Tier={l1Tier}
            railAlpha={railAlpha}
            ql1aAlpha={ql1aAlpha}
            l3Floodway={l3Floodway}
            downstreamRain4ZonesMm={downstreamRain4ZonesMm}
            customBarriers={customBarriers}
            onClose={() => setReportOpen(false)}
          />
        )}
        {historyOpen && (
          <DailyFloodHistoryModal
            open={historyOpen}
            lsgAvailable={Boolean(metadata?.lsg_available)}
            onClose={() => setHistoryOpen(false)}
            onApplyReplay={(day: DailyHistoryDay) => {
              setInitStateMode("cold");
              setAutoLiveMode(false);
              setActivePresetId(null);
              setDischargeRate(day.discharge_rate_m3s);
              setRainfall24h(day.rainfall_24h_mm);
              setTideLevel(day.tide_level_m);
              setInfraState(day.infra_state);
              setCompareBaseline(day.infra_state === "S2" ? "S1" : "S0");
              setRetrofitDesignId(null);
              setCulvertAlpha(0.06);
              setSegAlphas(null);
              setChannelProfile(DEFAULT_CHANNEL_PROFILE);
              setL1Tier(null);
              setRailAlpha(0.06);
              setQl1aAlpha(0.06);
              setL3Floodway(false);
              setCustomBarriers([]);
              setDrawingBarrierMode(false);
              setBarrierDraftStart(null);
              barrierSwitchedBaselineRef.current = null;
              setRainfallReferenceName({
                vi: `Lịch sử ${day.date} (${day.discharge_source})`,
                en: `History ${day.date} (${day.discharge_source})`,
              });
              setOverlayMode("depth");
              setAutoRunNonce((n) => n + 1);
            }}
          />
        )}
      </Suspense>

      <StationChartModal
        uiLang={uiLang}
        station={selectedStation}
        allRainSubzones={monitoringStations?.rain_subzones ?? []}
        onClose={() => setSelectedStation(null)}
      />

      <TutorialSpotlight
        active={tutorial.phase === "active" && !tutorial.hubOpen}
        suppressed={anyModalOpen || Boolean(selectedStation)}
        targetId={tutorial.currentStep?.targetId}
        fallbackTargetId={tutorial.currentStep?.fallbackTargetId}
        onTargetRectChange={setTourTargetRect}
      />

      <TutorialChatbot
        portal="dss"
        uiLang={uiLang}
        controller={tutorial}
        targetRect={tourTargetRect}
        suppressed={anyModalOpen || Boolean(selectedStation)}
        hasBottomDock={true}
        avoidBottomDrawer={activePanel === "analytics"}
        liveModeLabel={autoLiveMode ? "AUTO_LIVE" : "MANUAL"}
        uiContextSummary={`activePanel=${activePanel ?? "none"}, infra=${infraState}, baseline=${compareBaseline}, overlay=${overlayMode}, Q=${Math.round(dischargeRate)}`}
      />
    </div>
  );
}

type AppRoute = "home" | "citizen" | "dss";

const LEGACY_DSS_QUERY_KEYS = ["q", "r", "t", "s", "b", "m", "a", "p", "lat", "warm", "ch", "l1", "ra", "qa", "l3", "sa"];

function readInitialRoute(): AppRoute {
  if (typeof window === "undefined") return "home";
  const path = window.location.pathname;
  if (path === "/dss" || path.startsWith("/dss/")) return "dss";
  if (path === "/citizen" || path.startsWith("/citizen/")) return "citizen";
  if (window.location.search.length > 1) {
    const sp = new URLSearchParams(window.location.search);
    if (LEGACY_DSS_QUERY_KEYS.some((k) => sp.has(k))) return "dss";
  }
  return "home";
}

export function App() {
  const [route, setRoute] = useState<AppRoute>(readInitialRoute);
  const [dssNavNonce, setDssNavNonce] = useState<number>(0);
  const [uiTheme, setUiTheme] = useState<UiTheme>(readInitialTheme);
  const [uiLang, setUiLang] = useState<UiLang>(readInitialLang);
  const [basemapMode, setBasemapMode] = useState<BasemapMode>(() => (uiTheme === "light" ? "topo" : "dark"));
  const basemapManualRef = useRef<boolean>(false);

  useEffect(() => {
    const onPopState = () => {
      const next = readInitialRoute();
      setRoute(next);
      if (next === "dss") setDssNavNonce((n) => n + 1);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((next: AppRoute, presetQuery?: string) => {
    const target =
      next === "dss"
        ? presetQuery
          ? `/dss?${presetQuery}`
          : "/dss"
        : next === "citizen"
          ? "/citizen"
          : "/";
    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull !== target) {
      window.history.pushState(null, "", target);
    }
    setRoute(next);
    if (next === "dss") setDssNavNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = uiTheme;
    try {
      window.localStorage.setItem("baha_ui_theme", uiTheme);
    } catch {
      // Ignore storage access errors
    }
  }, [uiTheme]);

  useEffect(() => {
    document.documentElement.lang = uiLang;
    try {
      window.localStorage.setItem("baha_ui_lang", uiLang);
    } catch {
      // Ignore storage access errors
    }
  }, [uiLang]);

  const handleChangeBasemap = useCallback((next: BasemapMode) => {
    basemapManualRef.current = true;
    setBasemapMode(next);
  }, []);

  const handleChangeTheme = useCallback(
    (next: UiTheme) => {
      setUiTheme(next);
      if (!basemapManualRef.current && basemapMode !== "satellite") {
        setBasemapMode(next === "light" ? "topo" : "dark");
      }
    },
    [basemapMode]
  );

  if (route === "home") {
    return (
      <ProjectHomeView
        uiTheme={uiTheme}
        uiLang={uiLang}
        onChangeTheme={handleChangeTheme}
        onChangeLang={setUiLang}
        onSwitchToCitizen={() => navigate("citizen")}
        onSwitchToDss={(presetQuery) => navigate("dss", presetQuery)}
      />
    );
  }

  if (route === "citizen") {
    return (
      <CitizenView
        uiTheme={uiTheme}
        uiLang={uiLang}
        basemapMode={basemapMode}
        onChangeTheme={handleChangeTheme}
        onChangeLang={setUiLang}
        onChangeBasemap={handleChangeBasemap}
        onSwitchToHome={() => navigate("home")}
        onSwitchToDss={() => navigate("dss")}
      />
    );
  }

  return (
    <DssWorkspace
      key={dssNavNonce}
      uiTheme={uiTheme}
      uiLang={uiLang}
      basemapMode={basemapMode}
      onChangeTheme={handleChangeTheme}
      onChangeLang={setUiLang}
      onChangeBasemap={handleChangeBasemap}
      onSwitchToHome={() => navigate("home")}
      onSwitchToCitizen={() => navigate("citizen")}
    />
  );
}

export default App;
