import { useCallback, useEffect, useRef, useState } from "react";
import { AnalyticsDrawer } from "./components/AnalyticsDrawer";
import { KpiHeaderBar } from "./components/KpiHeaderBar";
import { MapView } from "./components/MapView";
import { OpsCenterModal } from "./components/OpsCenterModal";
import { ReportExportModal } from "./components/ReportExportModal";
import { ScenarioControlPanel } from "./components/ScenarioControlPanel";
import {
  getBulletins,
  getCrossSection,
  getFieldSurveys,
  getIncidents,
  getLiveConditions,
  getMetadata,
  getOpsSummary,
  getShapExplain,
  getSpatialLayer,
  getSyncStatus,
  inspectPoint,
  predictFlood,
  triggerManualSync,
} from "./services/api";
import type {
  BasemapMode,
  BaselineState,
  EngineMode,
  FieldSurveyRecord,
  FloodIncident,
  InfraState,
  KeyLocation,
  LiveConditionsResponse,
  MetadataResponse,
  OperationalBulletin,
  OpsSummary,
  OverlayMode,
  PointInspectResponse,
  PredictFloodResponse,
  PresetScenario,
  ShapExplainResponse,
  SyncStatus,
} from "./types/flood";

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
    hasUrlParams: sp.toString().length > 0,
    q: num("q", 16100, 1000, 17000),
    r: num("r", 260, 0, 500),
    t: num("t", 1.9, 0.5, 2.5),
    s: (s === "S0" || s === "S1" || s === "S2" ? s : "S2") as InfraState,
    b: (b === "S0" || b === "S1" ? b : "S1") as BaselineState,
    m: (m === "fast_lgbm" || m === "lsg_hybrid" ? m : "fast_lgbm") as EngineMode,
    a: num("a", 0.06, 0.02, 0.30),
    p: sp.get("p") || null,
    lat: num("lat", 13.0004, 12.895, 13.165),
  };
}

export function App() {
  const initRef = useRef(parseInitialParams());
  const init = initRef.current;

  const [metadata, setMetadata] = useState<MetadataResponse | null>(null);
  const [shap, setShap] = useState<ShapExplainResponse | null>(null);
  const [corridors, setCorridors] = useState<GeoJSON.FeatureCollection | null>(null);
  const [bridgesCulverts, setBridgesCulverts] = useState<GeoJSON.FeatureCollection | null>(null);
  const [checkpoints, setCheckpoints] = useState<GeoJSON.FeatureCollection | null>(null);
  const [prediction, setPrediction] = useState<PredictFloodResponse | null>(null);

  const [activePresetId, setActivePresetId] = useState<string | null>(init.hasUrlParams ? null : "nov2025_superflood");
  const [dischargeRate, setDischargeRate] = useState<number>(init.q);
  const [rainfall24h, setRainfall24h] = useState<number>(init.r);
  const [tideLevel, setTideLevel] = useState<number>(init.t);
  const [infraState, setInfraState] = useState<InfraState>(init.s);
  const [compareBaseline, setCompareBaseline] = useState<BaselineState>(init.b);
  const [engineMode, setEngineMode] = useState<EngineMode>(init.m);
  const [culvertAlpha, setCulvertAlpha] = useState<number>(init.a);
  const [retrofitDesignId, setRetrofitDesignId] = useState<string | null>(init.p);
  const [crossSectionLat, setCrossSectionLat] = useState<number>(init.lat);

  const [overlayMode, setOverlayMode] = useState<OverlayMode>("depth");
  const [basemapMode, setBasemapMode] = useState<BasemapMode>("dark");
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.85);
  const [showCheckpoints, setShowCheckpoints] = useState<boolean>(true);
  const [showCulverts, setShowCulverts] = useState<boolean>(false);
  const [showRoadStatus, setShowRoadStatus] = useState<boolean>(true);
  const [showIncidents, setShowIncidents] = useState<boolean>(true);

  const [loading, setLoading] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [liveConditions, setLiveConditions] = useState<LiveConditionsResponse | null>(null);
  const [opsSummary, setOpsSummary] = useState<OpsSummary | null>(null);
  const [fieldSurveys, setFieldSurveys] = useState<FieldSurveyRecord[]>([]);
  const [incidents, setIncidents] = useState<FloodIncident[]>([]);
  const [bulletins, setBulletins] = useState<OperationalBulletin[]>([]);

  const [opsOpen, setOpsOpen] = useState(false);
  const [opsInitialTab, setOpsInitialTab] = useState<"bulletins" | "incidents" | "surveys">("bulletins");
  const [reportLatLon, setReportLatLon] = useState<{ lat: number; lon: number } | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [copiedToast, setCopiedToast] = useState(false);

  const [flyToTarget, setFlyToTarget] = useState<{ lat: number; lon: number; zoom: number; seq: number } | null>(null);
  const [inspectedPoint, setInspectedPoint] = useState<PointInspectResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const debounceRef = useRef<number | null>(null);
  const predictAbortRef = useRef<AbortController | null>(null);
  const knownVersionRef = useRef<number | null>(null);

  const loadStaticData = useCallback(() => {
    return Promise.all([
      getMetadata(),
      getShapExplain(),
      getSpatialLayer("corridors"),
      getSpatialLayer("bridges_culverts"),
      getSpatialLayer("survey_checkpoints"),
    ])
      .then(([m, s, c, bc, cp]) => {
        setMetadata(m);
        setShap(s);
        setCorridors(c);
        setBridgesCulverts(bc);
        setCheckpoints(cp);
      })
      .catch((err: Error) => setErrorMsg(`Không thể kết nối Backend FastAPI: ${err.message}`));
  }, []);

  const refreshOpsData = useCallback(() => {
    return Promise.all([getOpsSummary(), getFieldSurveys(), getIncidents(), getBulletins()])
      .then(([sum, sv, inc, bul]) => {
        setOpsSummary(sum);
        setFieldSurveys(sv.items);
        setIncidents(inc.items);
        setBulletins(bul.items);
      })
      .catch(() => {});
  }, []);

  const refreshLive = useCallback((force = false) => {
    return getLiveConditions(force)
      .then((res) => setLiveConditions(res))
      .catch(() => {});
  }, []);

  const runPrediction = useCallback(() => {
    if (predictAbortRef.current) {
      predictAbortRef.current.abort();
    }
    const ctrl = new AbortController();
    predictAbortRef.current = ctrl;
    setLoading(true);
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
      },
      ctrl.signal
    )
      .then((res) => {
        setPrediction(res);
        setErrorMsg(null);
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError") {
          setErrorMsg(err.message);
        }
      })
      .finally(() => setLoading(false));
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

  // Sync URL query parameters cleanly for sharing scenarios
  useEffect(() => {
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
    window.history.replaceState(null, "", `?${q.toString()}`);
  }, [dischargeRate, rainfall24h, tideLevel, infraState, compareBaseline, engineMode, culvertAlpha, retrofitDesignId, crossSectionLat]);

  useEffect(() => {
    const id = window.setInterval(() => {
      getSyncStatus()
        .then((st) => {
          setSyncStatus(st);
          if (knownVersionRef.current !== null && st.data_version > knownVersionRef.current) {
            knownVersionRef.current = st.data_version;
            loadStaticData();
            runPrediction();
          } else if (knownVersionRef.current === null) {
            knownVersionRef.current = st.data_version;
          }
        })
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(id);
  }, [loadStaticData, runPrediction]);

  const handleManualSync = () => {
    setSyncing(true);
    triggerManualSync(false)
      .then((st) => {
        knownVersionRef.current = st.data_version;
        setSyncStatus(st);
        return Promise.all([loadStaticData(), runPrediction(), refreshOpsData()]);
      })
      .catch((err: Error) => setErrorMsg(`Đồng bộ thất bại: ${err.message}`))
      .finally(() => setSyncing(false));
  };

  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      runPrediction();
    }, 100);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [dischargeRate, rainfall24h, tideLevel, infraState, compareBaseline, engineMode, culvertAlpha, retrofitDesignId]);

  const handleSelectPreset = (p: PresetScenario) => {
    setActivePresetId(p.id);
    setDischargeRate(p.discharge_rate);
    setRainfall24h(p.rainfall_24h);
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
    setActivePresetId(null);
    if (next.dischargeRate !== undefined) setDischargeRate(next.dischargeRate);
    if (next.rainfall24h !== undefined) setRainfall24h(next.rainfall24h);
    if (next.tideLevel !== undefined) setTideLevel(next.tideLevel);
    if (next.infraState !== undefined) setInfraState(next.infraState);
    if (next.compareBaseline !== undefined) setCompareBaseline(next.compareBaseline);
    if (next.engineMode !== undefined) setEngineMode(next.engineMode);
    if (next.culvertAlpha !== undefined) setCulvertAlpha(next.culvertAlpha);
    if (next.retrofitDesignId !== undefined) setRetrofitDesignId(next.retrofitDesignId);
  };

  const handleApplyLiveConditions = () => {
    if (!liveConditions) return;
    setActivePresetId(null);
    setDischargeRate(liveConditions.suggested_inputs.discharge_rate);
    setRainfall24h(liveConditions.suggested_inputs.rainfall_24h);
    setTideLevel(liveConditions.suggested_inputs.tide_level);
    setInfraState("S2");
    setCompareBaseline("S1");
  };

  const handleSelectCrossSectionLat = (lat: number) => {
    setCrossSectionLat(lat);
    getCrossSection(lat, {
      discharge_rate: dischargeRate,
      rainfall_24h: rainfall24h,
      tide_level: tideLevel,
      infra_state: infraState,
      compare_baseline: compareBaseline,
      engine_mode: engineMode,
      culvert_alpha: culvertAlpha,
      retrofit_design_id: retrofitDesignId,
    })
      .then((xs) => {
        setPrediction((prev) => (prev ? { ...prev, cross_section: xs } : prev));
      })
      .catch(() => {});
  };

  const handleInspectPoint = (lat: number, lon: number) => {
    setInspectLoading(true);
    inspectPoint(lat, lon, {
      discharge_rate: dischargeRate,
      rainfall_24h: rainfall24h,
      tide_level: tideLevel,
      infra_state: infraState,
      compare_baseline: compareBaseline,
      engine_mode: engineMode,
      culvert_alpha: culvertAlpha,
      retrofit_design_id: retrofitDesignId,
    })
      .then((res) => setInspectedPoint(res))
      .catch(() => {})
      .finally(() => setInspectLoading(false));
  };

  const handleCopyShareLink = () => {
    navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopiedToast(true);
      window.setTimeout(() => setCopiedToast(false), 2000);
    }).catch(() => {});
  };

  const handleApplyParetoDesign = (designId: string) => {
    setActivePresetId(null);
    setInfraState("S2");
    setCompareBaseline("S1");
    setEngineMode("lsg_hybrid");
    setCulvertAlpha(0.06);
    setRetrofitDesignId(designId === "P-01" ? null : designId);
    setOverlayMode("delta_h");
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <KpiHeaderBar
        prediction={prediction}
        loading={loading}
        syncStatus={syncStatus}
        syncing={syncing}
        opsSummary={opsSummary}
        liveConditions={liveConditions}
        copiedToast={copiedToast}
        onManualSync={handleManualSync}
        onOpenOps={() => {
          setOpsInitialTab("bulletins");
          setOpsOpen(true);
        }}
        onOpenReport={() => setReportOpen(true)}
        onCopyShareLink={handleCopyShareLink}
        onRefreshLive={() => refreshLive(true)}
      />

      {errorMsg && (
        <div className="no-print border-b border-rose-500/40 bg-rose-500/15 px-4 py-1.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <ScenarioControlPanel
          presets={metadata?.presets ?? []}
          sarOverlays={metadata?.sar_overlays ?? []}
          hotspot30mMeta={metadata?.hotspot_30m_meta}
          keyLocations={metadata?.key_locations ?? []}
          liveConditions={liveConditions}
          activePresetId={activePresetId}
          dischargeRate={dischargeRate}
          rainfall24h={rainfall24h}
          tideLevel={tideLevel}
          infraState={infraState}
          compareBaseline={compareBaseline}
          engineMode={engineMode}
          culvertAlpha={culvertAlpha}
          retrofitDesignId={retrofitDesignId}
          lsgAvailable={Boolean(metadata?.lsg_available)}
          overlayMode={overlayMode}
          basemapMode={basemapMode}
          overlayOpacity={overlayOpacity}
          showCheckpoints={showCheckpoints}
          showCulverts={showCulverts}
          showRoadStatus={showRoadStatus}
          showIncidents={showIncidents}
          onSelectPreset={handleSelectPreset}
          onApplyLiveConditions={handleApplyLiveConditions}
          onJumpLocation={(loc: KeyLocation) =>
            setFlyToTarget((prev) => ({ lat: loc.lat, lon: loc.lon, zoom: loc.zoom, seq: (prev?.seq ?? 0) + 1 }))
          }
          onChangeParams={handleChangeParams}
          onChangeOverlay={setOverlayMode}
          onChangeBasemap={setBasemapMode}
          onChangeOpacity={setOverlayOpacity}
          onToggleCheckpoints={() => setShowCheckpoints((v) => !v)}
          onToggleCulverts={() => setShowCulverts((v) => !v)}
          onToggleRoadStatus={() => setShowRoadStatus((v) => !v)}
          onToggleIncidents={() => setShowIncidents((v) => !v)}
        />

        <main className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-[340px] flex-1">
            <MapView
              metadata={metadata}
              prediction={prediction}
              corridors={corridors}
              bridgesCulverts={bridgesCulverts}
              checkpoints={checkpoints}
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
              flyToTarget={flyToTarget}
              inspectedPoint={inspectedPoint}
              inspectLoading={inspectLoading}
              onSelectCrossSectionLat={handleSelectCrossSectionLat}
              onInspectPoint={handleInspectPoint}
              onClearInspectedPoint={() => setInspectedPoint(null)}
              onReportIncidentAtPoint={(lat, lon) => {
                setReportLatLon({ lat, lon });
                setOpsInitialTab("incidents");
                setOpsOpen(true);
              }}
            />
          </div>
          <AnalyticsDrawer
            prediction={prediction}
            metadata={metadata}
            shap={shap}
            activeRetrofitDesign={retrofitDesignId}
            onApplyParetoDesign={handleApplyParetoDesign}
          />
        </main>
      </div>

      <OpsCenterModal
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
        onClose={() => setOpsOpen(false)}
        onRefreshOps={refreshOpsData}
      />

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
        onClose={() => setReportOpen(false)}
      />
    </div>
  );
}

export default App;
