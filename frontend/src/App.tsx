import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Layers, Loader2, Waves, Wrench, X } from "lucide-react";
import { AnalyticsDrawer } from "./components/AnalyticsDrawer";
import { CitizenView } from "./components/CitizenView";
import { KpiHeaderBar } from "./components/KpiHeaderBar";
import { MapView } from "./components/MapView";
import { ScenarioControlPanel, type FloatingControlGroup } from "./components/ScenarioControlPanel";
import { StationChartModal } from "./components/StationChartModal";
import { UI_TEXT, readInitialLang, type UiLang } from "./i18n";
import {
  getBulletins,
  getFieldSurveys,
  getIncidents,
  getLiveConditions,
  getMetadata,
  getMonitoringStations,
  getOpsSummary,
  getShapExplain,
  getSpatialLayer,
  getSyncStatus,
  inspectPoint,
  predictFlood,
  triggerManualSync,
  willUsePhysicsEngine,
  type RetryInfo,
} from "./services/api";
import type {
  BasemapMode,
  BaselineState,
  CustomBarrierSpec,
  DailyHistoryDay,
  EngineMode,
  FieldSurveyRecord,
  FloodIncident,
  InfraState,
  KeyLocation,
  LiveConditionsResponse,
  MetadataResponse,
  MonitoringStationsResponse,
  OperationalBulletin,
  OpsSummary,
  OverlayMode,
  PointInspectResponse,
  PredictFloodResponse,
  PresetScenario,
  SelectedMonitoringStation,
  ShapExplainResponse,
  SyncStatus,
  UiTheme,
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

function liveScenarioInputs(live: LiveConditionsResponse | null, ops: OpsSummary | null) {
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
  const validEvn = evn?.available && [evn.sbh, evn.song_hinh].every(
    (dam) => dam?.sum_qx_m3s != null && recent(dam.obs_datetime_iso, 6 * 3600_000)
  );
  const q = active?.discharge_rate ?? (weather?.discharge_source === "evn_scada" && validEvn
    ? weather.effective_discharge_m3s : weather?.discharge_source === "glofas" ? weather.glofas_cung_son_m3s : null);
  // MET Norway supplies a forecast only. Its 0 mm for the past day is a placeholder.
  const station = weather?.provider.includes("Open-Meteo")
    ? weather.stations.find((item) => item.id === "Hoa_Thinh") : null;
  const rain = active?.rainfall_24h ?? station?.rain_last_24h_mm;
  const marine = weather?.tide_source === "open_meteo_marine" || weather?.tide_source === "open_meteo_marine_browser";
  const tide = active?.tide_level ?? (marine ? weather?.suggested_inputs?.tide_level : null);
  if (!live && !active) return null;
  const source = active ? "dispatch" : weather?.discharge_source;
  const rainRef = active?.rainfall_24h != null ? active.source_ref : null;
  const key = JSON.stringify([source, active?.id, rainRef, weather?.valid_at,
    source === "evn_scada" ? [evn?.sbh?.obs_datetime_iso, evn?.song_hinh?.obs_datetime_iso] : null, q, rain, tide]);
  return { key, q, rain, tide, rainRef };
}

function readInitialTheme(): UiTheme {
  let theme: UiTheme = "dark";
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
  return {
    hasUrlParams: ["q", "r", "t", "s", "b", "m", "a", "p", "lat"].some((key) => sp.has(key)),
    q: num("q", 290, 0, 20000),
    r: num("r", 0, 0, 500),
    t: num("t", 1.4, 0.5, 2.5),
    s: (s === "S0" || s === "S1" || s === "S2" ? s : "S2") as InfraState,
    b: (b === "S0" || b === "S1" || b === "S2" ? b : "S1") as BaselineState,
    m: (m === "fast_lgbm" || m === "lsg_hybrid" ? m : "fast_lgbm") as EngineMode,
    a: num("a", 0.06, 0.02, 0.30),
    p: sp.get("p") || null,
    lat: num("lat", 13.0004, 12.895, 13.165),
  };
}

interface DssWorkspaceProps {
  uiTheme: UiTheme;
  uiLang: UiLang;
  basemapMode: BasemapMode;
  onChangeTheme: (theme: UiTheme) => void;
  onChangeLang: (lang: UiLang) => void;
  onChangeBasemap: (mode: BasemapMode) => void;
  onSwitchToCitizen: () => void;
}

function DssWorkspace({
  uiTheme,
  uiLang,
  basemapMode,
  onChangeTheme,
  onChangeLang,
  onChangeBasemap,
  onSwitchToCitizen,
}: DssWorkspaceProps) {
  const initRef = useRef(parseInitialParams());
  const init = initRef.current;
  const [autoLiveMode, setAutoLiveMode] = useState<boolean>(() => !init.hasUrlParams);
  const [appliedLiveKey, setAppliedLiveKey] = useState<string | null>(null);

  const [metadata, setMetadata] = useState<MetadataResponse | null>(null);
  const [shap, setShap] = useState<ShapExplainResponse | null>(null);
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
  const [engineMode, setEngineMode] = useState<EngineMode>(init.m);
  const [culvertAlpha, setCulvertAlpha] = useState<number>(init.a);
  const [retrofitDesignId, setRetrofitDesignId] = useState<string | null>(init.p);
  const [crossSectionLat, setCrossSectionLat] = useState<number>(init.lat);
  const [use4ZoneRain, setUse4ZoneRain] = useState<boolean>(false);
  const [customBarriers, setCustomBarriers] = useState<CustomBarrierSpec[]>([]);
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
  const [opsInitialTab, setOpsInitialTab] = useState<"telemetry" | "bulletins" | "incidents" | "surveys">("telemetry");
  const [reportLatLon, setReportLatLon] = useState<{ lat: number; lon: number } | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copiedToast, setCopiedToast] = useState(false);
  const [dismissedIncidentId, setDismissedIncidentId] = useState<number | null>(null);

  const [flyToTarget, setFlyToTarget] = useState<{ lat: number; lon: number; zoom: number; seq: number } | null>(null);
  const [pointSnapshot, setPointSnapshot] = useState<{ key: string; data: PointInspectResponse } | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const downstreamRain4ZonesMm = useMemo(() => {
    if (!use4ZoneRain) return null;
    const liveLast4 = liveConditions?.downstream_rain_4zones_last24h_mm;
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
  }, [autoLiveMode, use4ZoneRain, liveConditions, rainfall24h]);

  const liveInputs = autoLiveMode ? liveScenarioInputs(liveConditions, opsSummary) : null;
  const liveReady = !!liveInputs && appliedLiveKey === liveInputs.key &&
    [liveInputs.q, liveInputs.rain, liveInputs.tide].every(Number.isFinite);
  const effectiveMode: EngineMode = willUsePhysicsEngine({
    engine_mode: engineMode,
    infra_state: infraState,
    culvert_alpha: culvertAlpha,
    retrofit_design_id: retrofitDesignId,
    downstream_rain_4zones_mm: downstreamRain4ZonesMm,
    custom_barriers: customBarriers,
  }) && metadata?.lsg_available ? "lsg_hybrid" : "fast_lgbm";
  const scenarioKey = JSON.stringify([
    autoLiveMode ? liveInputs?.key ?? "waiting" : "manual",
    dischargeRate,
    rainfall24h,
    tideLevel,
    infraState,
    compareBaseline,
    engineMode,
    culvertAlpha,
    retrofitDesignId,
    crossSectionLat,
    downstreamRain4ZonesMm,
    customBarriers,
    syncStatus?.data_version ?? 1,
  ]);
  const currentScenarioRef = useRef(scenarioKey);
  useEffect(() => {
    currentScenarioRef.current = scenarioKey;
  }, [scenarioKey]);
  const prediction = predictionSnapshot?.key === scenarioKey ? predictionSnapshot.data : null;
  const inspectedPoint = pointSnapshot?.key === scenarioKey ? pointSnapshot.data : null;

  const predictAbortRef = useRef<AbortController | null>(null);
  const inspectAbortRef = useRef<AbortController | null>(null);
  const knownVersionRef = useRef<number | null>(null);
  const durationEmaRef = useRef<{ fast_lgbm: number; lsg_hybrid: number }>({
    fast_lgbm: 6,
    lsg_hybrid: 15,
  });
  const completedKeysRef = useRef<Set<string>>(new Set());

  const loadStaticData = useCallback(() => {
    return Promise.all([
      getMetadata(),
      getShapExplain(),
      getSpatialLayer("corridors"),
      getSpatialLayer("bridges_culverts"),
      getSpatialLayer("survey_checkpoints"),
      getSpatialLayer("admin_boundaries"),
    ])
      .then(([m, s, c, bc, cp, adm]) => {
        setMetadata(m);
        setShap(s);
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
        culvert_alpha: culvertAlpha,
        retrofit_design_id: retrofitDesignId,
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
    culvertAlpha,
    retrofitDesignId,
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
    setEngineMode("fast_lgbm");
    setCulvertAlpha(0.06);
    setRetrofitDesignId(null);
    setUse4ZoneRain(false);
    setCustomBarriers((prev) => prev.length ? [] : prev);
    const missingVi = [], missingEn = [];
    for (const [value, vi, en] of [[liveInputs.q, "lưu lượng", "discharge"], [liveInputs.tide, "triều", "tide"]] as const) {
      if (!Number.isFinite(value)) { missingVi.push(vi); missingEn.push(en); }
    }
    const rainLabel = liveInputs.rainRef
      ? { vi: `Công điện · ${liveInputs.rainRef}`, en: `Dispatch · ${liveInputs.rainRef}` }
      : Number.isFinite(liveInputs.rain)
        ? { vi: "Open-Meteo · Hòa Thịnh (24h qua)", en: "Open-Meteo · Hòa Thịnh (past 24h)" }
        : { vi: "Chưa có số liệu mưa 24h", en: "Past 24h rainfall unavailable" };
    setRainfallReferenceName({
      vi: rainLabel.vi + (missingVi.length ? ` · Thiếu số liệu ${missingVi.join(", ")}` : ""),
      en: rainLabel.en + (missingEn.length ? ` · Missing ${missingEn.join(", ")}` : ""),
    });
  }, [appliedLiveKey, liveInputs]);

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
    if (retrofitDesignId) q.set("p", retrofitDesignId);
    window.history.replaceState(null, "", `/dss?${q.toString()}`);
  }, [autoLiveMode, dischargeRate, rainfall24h, tideLevel, infraState, compareBaseline, engineMode, culvertAlpha, retrofitDesignId, crossSectionLat]);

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
    setAutoLiveMode(false);
    setActivePresetId(p.id);
    setDischargeRate(p.discharge_rate);
    setRainfall24h(p.rainfall_24h);
    setRainfallReferenceName({ vi: "Kịch bản hiện tại", en: "Current scenario" });
    setTideLevel(p.tide_level);
    setInfraState(p.infra_state);
    setCompareBaseline(p.compare_baseline);
    setCulvertAlpha(0.06);
    setRetrofitDesignId(null);
  };

  const handleChangeParams = (next: {
    dischargeRate?: number;
    rainfall24h?: number;
    tideLevel?: number;
    infraState?: InfraState;
    compareBaseline?: BaselineState;
    engineMode?: EngineMode;
    culvertAlpha?: number;
    retrofitDesignId?: string | null;
  }) => {
    setAutoLiveMode(false);
    setActivePresetId(null);
    if (next.dischargeRate !== undefined) setDischargeRate(next.dischargeRate);
    if (next.rainfall24h !== undefined) {
      setRainfall24h(next.rainfall24h);
      setRainfallReferenceName({ vi: "Tùy chỉnh", en: "Custom" });
    }
    if (next.tideLevel !== undefined) setTideLevel(next.tideLevel);
    if (next.infraState !== undefined) setInfraState(next.infraState);
    if (next.compareBaseline !== undefined) setCompareBaseline(next.compareBaseline);
    if (next.engineMode !== undefined) setEngineMode(next.engineMode);
    if (next.culvertAlpha !== undefined) setCulvertAlpha(next.culvertAlpha);
    if (next.retrofitDesignId !== undefined) setRetrofitDesignId(next.retrofitDesignId);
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
        culvert_alpha: culvertAlpha,
        retrofit_design_id: retrofitDesignId,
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

  const handleCopyShareLink = () => {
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
    if (retrofitDesignId) q.set("p", retrofitDesignId);
    const shareUrl = `${window.location.origin}/dss?${q.toString()}`;
    navigator.clipboard
      ?.writeText(shareUrl)
      .then(() => {
        setCopiedToast(true);
        window.setTimeout(() => setCopiedToast(false), 2000);
      })
      .catch(() => {});
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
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
  }, [reportOpen, historyOpen, opsOpen, drawingBarrierMode, inspectedPoint, activePanel]);

  const togglePanel = useCallback((panel: DockPanel) => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  }, []);

  const handleClearInspectedPoint = useCallback(() => {
    inspectAbortRef.current?.abort();
    setPointSnapshot(null);
    setInspectLoading(false);
  }, []);

  const handleReportIncidentAtPoint = useCallback((lat: number, lon: number) => {
    setReportLatLon({ lat, lon });
    setOpsInitialTab("incidents");
    setOpsOpen(true);
  }, []);

  const handleApplyParetoDesign = (designId: string) => {
    setAutoLiveMode(false);
    setActivePresetId(null);
    setInfraState("S2");
    setCompareBaseline("S1");
    setEngineMode("lsg_hybrid");
    setCulvertAlpha(0.06);
    setRetrofitDesignId(designId === "P-01" ? null : designId);
    setOverlayMode("delta_h");
  };

  const applyAddedBarrierEffects = useCallback(() => {
    setAutoLiveMode(false);
    setActivePresetId(null);
    setEngineMode("lsg_hybrid");
    if (infraState === "S2") {
      setCompareBaseline("S2");
    }
    setOverlayMode("delta_h");
  }, [infraState]);

  const handleToggleDrawBarrier = (crestRiseM: number, culvertAlphaNew: number) => {
    setDraftBarrierStyle({ crestRiseM, culvertAlpha: culvertAlphaNew });
    setBarrierDraftStart(null);
    setDrawingBarrierMode((prev) => !prev);
  };

  const handleBarrierMapClick = useCallback(
    (lat: number, lon: number) => {
      const clampedLat = Number(Math.min(13.18, Math.max(12.88, lat)).toFixed(5));
      const clampedLon = Number(Math.min(109.42, Math.max(108.95, lon)).toFixed(5));
      if (!barrierDraftStart) {
        setBarrierDraftStart({ lat: clampedLat, lon: clampedLon });
        return;
      }
      const dist = Math.hypot(clampedLat - barrierDraftStart.lat, clampedLon - barrierDraftStart.lon);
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
          lat_end: clampedLat,
          lon_end: clampedLon,
          crest_rise_m: draftBarrierStyle.crestRiseM,
          culvert_alpha: draftBarrierStyle.culvertAlpha,
        },
      ]);
      setDrawingBarrierMode(false);
      setBarrierDraftStart(null);
      setErrorMsg(null);
      applyAddedBarrierEffects();
    },
    [barrierDraftStart, draftBarrierStyle, applyAddedBarrierEffects]
  );

  const handleAddTemplateBarrier = (barrier: CustomBarrierSpec) => {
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
      if (next.length === 0 && compareBaseline === "S2") {
        setCompareBaseline(infraState === "S2" ? "S1" : "S0");
      }
      return next;
    });
  };

  const handleClearBarriers = () => {
    setAutoLiveMode(false);
    setCustomBarriers([]);
    setDrawingBarrierMode(false);
    setBarrierDraftStart(null);
    if (compareBaseline === "S2") {
      setCompareBaseline(infraState === "S2" ? "S1" : "S0");
    }
  };

  const latestOpenIncident = incidents.find((inc) => inc.status === "OPEN") ?? null;
  const hasCustomInfra =
    infraState !== "S2" ||
    compareBaseline !== "S1" ||
    retrofitDesignId !== null ||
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
          prediction={prediction}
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
        copiedToast={copiedToast}
        uiTheme={uiTheme}
        uiLang={uiLang}
        latestOpenIncident={latestOpenIncident}
        dismissedIncidentId={dismissedIncidentId}
        onChangeTheme={onChangeTheme}
        onChangeLang={onChangeLang}
        onToggleAutoLive={handleToggleAutoLive}
        onManualSync={handleManualSync}
        onOpenOps={() => {
          setOpsInitialTab("telemetry");
          setOpsOpen(true);
        }}
        onOpenReport={() => setReportOpen(true)}
        onCopyShareLink={handleCopyShareLink}
        onRefreshLive={() => refreshLive(true)}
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
              if (liveReady) runPrediction();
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
        uiLang={uiLang}
        activeGroup={activePanel === "analytics" ? null : activePanel}
        presets={metadata?.presets ?? []}
        sarOverlays={metadata?.sar_overlays ?? []}
        hotspot30mMeta={metadata?.hotspot_30m_meta}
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
        retrofitDesignId={retrofitDesignId}
        lsgAvailable={Boolean(metadata?.lsg_available)}
        crossSectionLat={crossSectionLat}
        inferenceTimeMs={prediction?.inference_time_ms}
        use4ZoneRain={use4ZoneRain}
        customBarriers={customBarriers}
        customBarrierSummary={prediction?.custom_barrier_summary}
        drawingBarrierMode={drawingBarrierMode}
        barrierDraftStart={barrierDraftStart}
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
        onOpenHistory={() => setHistoryOpen(true)}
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
        onChangeOverlay={setOverlayMode}
        onChangeOpacity={setOverlayOpacity}
        onToggleCheckpoints={() => setShowCheckpoints((v) => !v)}
        onToggleCulverts={() => setShowCulverts((v) => !v)}
        onToggleRoadStatus={() => setShowRoadStatus((v) => !v)}
        onToggleIncidents={() => setShowIncidents((v) => !v)}
        onToggleStations={() => setShowStations((v) => !v)}
        onToggleAdminBoundary={() => setShowAdminBoundary((v) => !v)}
        onTogglePermanentWater={() => setShowPermanentWater((v) => !v)}
      />

      <AnalyticsDrawer
        uiLang={uiLang}
        open={activePanel === "analytics"}
        prediction={prediction}
        metadata={metadata}
        shap={shap}
        liveConditions={liveConditions}
        dischargeRate={dischargeRate}
        rainfall24h={rainfall24h}
        tideLevel={tideLevel}
        infraState={infraState}
        culvertAlpha={culvertAlpha}
        activeRetrofitDesign={retrofitDesignId}
        onApplyParetoDesign={handleApplyParetoDesign}
        onApplyForecastQ={(qBal) => {
          setAutoLiveMode(false);
          setActivePresetId(null);
          setDischargeRate(Math.round(qBal));
          setInfraState("S2");
          setOverlayMode("depth");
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
            fieldSurveys={fieldSurveys}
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
            retrofitDesignId={retrofitDesignId}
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
              setAutoLiveMode(false);
              setActivePresetId(null);
              setDischargeRate(day.discharge_rate_m3s);
              setRainfall24h(day.rainfall_24h_mm);
              setTideLevel(day.tide_level_m);
              setInfraState(day.infra_state);
              setCompareBaseline(day.infra_state === "S2" ? "S1" : "S0");
              setRetrofitDesignId(null);
              setCulvertAlpha(0.06);
              setRainfallReferenceName({
                vi: `Lịch sử ${day.date} (${day.discharge_source})`,
                en: `History ${day.date} (${day.discharge_source})`,
              });
              setOverlayMode("depth");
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
    </div>
  );
}

type AppRoute = "citizen" | "dss";

function readInitialRoute(): AppRoute {
  if (typeof window === "undefined") return "citizen";
  if (window.location.pathname.startsWith("/dss")) return "dss";
  if (window.location.search.length > 0) return "dss";
  return "citizen";
}

export function App() {
  const [route, setRoute] = useState<AppRoute>(readInitialRoute);
  const [uiTheme, setUiTheme] = useState<UiTheme>(readInitialTheme);
  const [uiLang, setUiLang] = useState<UiLang>(readInitialLang);
  const [basemapMode, setBasemapMode] = useState<BasemapMode>(() => (uiTheme === "light" ? "topo" : "dark"));
  const basemapManualRef = useRef<boolean>(false);

  useEffect(() => {
    const onPopState = () => setRoute(readInitialRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    const target = next === "dss" ? "/dss" : "/";
    if (window.location.pathname !== target || (next === "citizen" && window.location.search)) {
      window.history.pushState(null, "", target);
    }
    setRoute(next);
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

  if (route === "citizen") {
    return (
      <CitizenView
        uiTheme={uiTheme}
        uiLang={uiLang}
        basemapMode={basemapMode}
        onChangeTheme={handleChangeTheme}
        onChangeLang={setUiLang}
        onChangeBasemap={handleChangeBasemap}
        onSwitchToDss={() => navigate("dss")}
      />
    );
  }

  return (
    <DssWorkspace
      uiTheme={uiTheme}
      uiLang={uiLang}
      basemapMode={basemapMode}
      onChangeTheme={handleChangeTheme}
      onChangeLang={setUiLang}
      onChangeBasemap={handleChangeBasemap}
      onSwitchToCitizen={() => navigate("citizen")}
    />
  );
}

export default App;
