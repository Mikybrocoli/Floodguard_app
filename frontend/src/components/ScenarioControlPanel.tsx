import { useEffect, useState } from "react";
import {
  Calendar,
  ChevronDown,
  Compass,
  Info,
  Layers,
  MapPin,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  Waves,
  Wrench,
  X,
} from "lucide-react";
import {
  UI_TEXT,
  friendlyInfraLabel,
  friendlyL1Label,
  friendlyPortfolioLabel,
  type UiLang,
} from "../i18n";
import { IS_PAPER1_ONLY } from "../services/api";
import type {
  BaselineState,
  InitStateMode,
  WarmStartSummary,
  ChannelProfile,
  CustomBarrierImpactSummary,
  CustomBarrierSpec,
  EngineMode,
  FieldCalibrationProfile,
  InfraState,
  KeyLocation,
  L1Tier,
  LiveConditionsResponse,
  OverlayMode,
  Paper2DefensePortfolioItem,
  PresetScenario,
  SarOverlayMeta,
} from "../types/flood";

export type FloatingControlGroup = "scenario" | "infra" | "layers";

interface Props {
  uiLang: UiLang;
  activeGroup: FloatingControlGroup | null;
  presets: PresetScenario[];
  sarOverlays: SarOverlayMeta[];
  keyLocations: KeyLocation[];
  liveConditions: LiveConditionsResponse | null;
  autoLiveMode: boolean;
  fieldCalibration?: FieldCalibrationProfile | null;
  activePresetId: string | null;
  dischargeRate: number;
  rainfall24h: number;
  rainfallReferenceName: string;
  tideLevel: number;
  infraState: InfraState;
  compareBaseline: BaselineState;
  engineMode: EngineMode;
  initStateMode: InitStateMode;
  warmStartAvailable: boolean;
  onInitStateModeChange: (mode: InitStateMode) => void;
  warmInfo?: WarmStartSummary | null;
  culvertAlpha: number;
  segAlphas?: number[] | null;
  isD00BaselineActive?: boolean;
  retrofitDesignId: string | null;
  channelProfile?: ChannelProfile;
  l1Tier?: L1Tier | null;
  railAlpha?: number;
  ql1aAlpha?: number;
  l3Floodway?: boolean;
  l3StatusNote?: string | null;
  c4Available?: boolean;
  effectivePeakDischarge?: number | null;
  operationalEnvelopeOk?: boolean;
  operationalEnvelopeWarning?: string | null;
  lsgAvailable: boolean;
  crossSectionLat?: number;
  inferenceTimeMs?: number;
  use4ZoneRain: boolean;
  customBarriers: CustomBarrierSpec[];
  customBarrierSummary?: CustomBarrierImpactSummary | null;
  drawingBarrierMode: boolean;
  barrierDraftStart: { lat: number; lon: number } | null;
  draftBarrierStyle?: { crestRiseM: number; culvertAlpha: number };
  onChangeDraftBarrierStyle?: (next: { crestRiseM: number; culvertAlpha: number }) => void;
  hasPendingChanges?: boolean;
  overlayMode: OverlayMode;
  overlayOpacity: number;
  showCheckpoints: boolean;
  showCulverts: boolean;
  showRoadStatus: boolean;
  showIncidents: boolean;
  showStations?: boolean;
  showAdminBoundary?: boolean;
  showPermanentWater?: boolean;
  onClose: () => void;
  onOpenHistory: () => void;
  onSelectPreset: (p: PresetScenario) => void;
  onApplyLiveConditions: (stationId: string) => void;
  onToggleAutoLive: () => void;
  onRunModel: () => void;
  effectiveMode: EngineMode;
  running: boolean;
  onRefreshLive?: () => void;
  onJumpLocation: (loc: KeyLocation) => void;
  onToggle4ZoneRain: () => void;
  onToggleDrawBarrier: () => void;
  onAddTemplateBarrier: (barrier: CustomBarrierSpec) => void;
  onRemoveBarrier: (idx: number) => void;
  onClearBarriers: () => void;
  onChangeParams: (next: {
    dischargeRate?: number;
    rainfall24h?: number;
    tideLevel?: number;
    infraState?: InfraState;
    compareBaseline?: BaselineState;
    engineMode?: EngineMode;
    initStateMode?: InitStateMode;
    culvertAlpha?: number;
    segAlphas?: number[] | null;
    retrofitDesignId?: string | null;
    channelProfile?: ChannelProfile;
    l1Tier?: L1Tier | null;
    railAlpha?: number;
    ql1aAlpha?: number;
    l3Floodway?: boolean;
  }) => void;
  onApplyPaper2Portfolio?: (item: Paper2DefensePortfolioItem) => void;
  onChangeOverlay: (mode: OverlayMode) => void;
  onChangeOpacity: (v: number) => void;
  onToggleCheckpoints: () => void;
  onToggleCulverts: () => void;
  onToggleRoadStatus: () => void;
  onToggleIncidents: () => void;
  onToggleStations?: () => void;
  onToggleAdminBoundary?: () => void;
  onTogglePermanentWater?: () => void;
  tutorialExpandSection?: { section: string; seq: number } | null;
}

const GROUP_ICONS: Record<FloatingControlGroup, typeof Waves> = {
  scenario: Waves,
  infra: Wrench,
  layers: Layers,
};

export function ScenarioControlPanel({
  uiLang,
  activeGroup,
  presets,
  sarOverlays,
  keyLocations,
  liveConditions,
  autoLiveMode,
  fieldCalibration,
  activePresetId,
  dischargeRate,
  rainfall24h,
  rainfallReferenceName,
  tideLevel,
  infraState,
  compareBaseline,
  engineMode,
  initStateMode,
  warmStartAvailable,
  onInitStateModeChange,
  warmInfo,
  culvertAlpha,
  segAlphas = null,
  isD00BaselineActive = false,
  retrofitDesignId,
  l1Tier = null,
  railAlpha = 0.06,
  ql1aAlpha = 0.06,
  l3Floodway = false,
  l3StatusNote = null,
  c4Available = false,
  effectivePeakDischarge = null,
  operationalEnvelopeOk = true,
  operationalEnvelopeWarning = null,
  lsgAvailable,
  crossSectionLat = 13.0,
  inferenceTimeMs,
  use4ZoneRain,
  customBarriers,
  customBarrierSummary,
  drawingBarrierMode,
  barrierDraftStart,
  draftBarrierStyle,
  onChangeDraftBarrierStyle,
  hasPendingChanges = false,
  overlayMode,
  overlayOpacity,
  showCheckpoints,
  showCulverts,
  showRoadStatus,
  showIncidents,
  showStations = true,
  showAdminBoundary = true,
  showPermanentWater = true,
  onClose,
  onOpenHistory,
  onSelectPreset,
  onApplyLiveConditions,
  onToggleAutoLive,
  onRunModel,
  effectiveMode,
  running,
  onRefreshLive,
  onJumpLocation,
  onToggle4ZoneRain,
  onToggleDrawBarrier,
  onAddTemplateBarrier,
  onRemoveBarrier,
  onClearBarriers,
  onChangeParams,
  onApplyPaper2Portfolio,
  onChangeOverlay,
  onChangeOpacity,
  onToggleCheckpoints,
  onToggleCulverts,
  onToggleRoadStatus,
  onToggleIncidents,
  onToggleStations,
  onToggleAdminBoundary,
  onTogglePermanentWater,
  tutorialExpandSection = null,
}: Props) {
  const expandSeq = (section: string) =>
    tutorialExpandSection?.section === section ? tutorialExpandSection.seq : 0;
  const [selectedWeatherStationId, setSelectedWeatherStationId] = useState("Hoa_Thinh");
  const draftCrestRiseM = draftBarrierStyle?.crestRiseM ?? 2.5;
  const draftCulvertAlpha = draftBarrierStyle?.culvertAlpha ?? 0.05;
  const fieldCulvertReady = Boolean(fieldCalibration?.ready_for_simulation);
  const fieldCulvertSelected = retrofitDesignId === "FIELD_VERIFIED" && fieldCulvertReady && lsgAvailable;
  const maxBarriersReached = customBarriers.length >= 5;
  const L1_PEAK_FACTORS: Record<L1Tier, number> = { L1_low: 0.9022, L1_med: 0.8228, L1_high: 0.7751 };
  const previewPeakDischarge = l1Tier
    ? (effectivePeakDischarge ?? Math.round(dischargeRate * L1_PEAK_FACTORS[l1Tier]))
    : null;

  if (!activeGroup) return null;

  const t = UI_TEXT[uiLang].panel;
  const td = UI_TEXT[uiLang].defense;
  const locale = uiLang === "en" ? "en-US" : "vi-VN";
  const selectedWeatherStation = liveConditions?.stations.find((station) => station.id === selectedWeatherStationId);
  const activePreset = presets.find((item) => item.id === activePresetId);
  const isDispatchActive =
    rainfallReferenceName.startsWith("Công điện") || rainfallReferenceName.startsWith("Dispatch");
  const hasEvnScada = Boolean(liveConditions?.evn_scada?.available);
  const isGlofasFallback =
    !isDispatchActive && !hasEvnScada && liveConditions?.source_mode === "live_open_meteo";
  const formatEvnError = (code: string | null | undefined): string => {
    const raw = (code ?? "").trim();
    if (raw === "ConnectTimeout" || raw === "ReadTimeout" || raw === "TimeoutException") {
      return uiLang === "vi" ? "hết thời gian kết nối" : "connection timeout";
    }
    if (raw === "direct_fetch_disabled") {
      return uiLang === "vi" ? "chờ đồng bộ SCADA" : "awaiting SCADA sync";
    }
    if (raw === "disabled") {
      return uiLang === "vi" ? "đang tắt kết nối EVN" : "EVN feed disabled";
    }
    return raw || (uiLang === "vi" ? "mất kết nối" : "unavailable");
  };
  const HeaderIcon = GROUP_ICONS[activeGroup];
  const paper2Quick: Paper2DefensePortfolioItem[] = [
    {
      design_id: "D00_B0",
      label: friendlyPortfolioLabel("D00_B0", uiLang, true),
      l1_tier: null,
      l2_config: "none",
      l3_config: null,
      l3_floodway: false,
      rail_alpha: 0.06,
      ql1a_alpha: 0.06,
      operational_envelope: true,
      E_dose_red_pct: 0.0,
    },
    {
      design_id: "D06_L1_med",
      label: friendlyPortfolioLabel("D06_L1_med", uiLang, true),
      l1_tier: "L1_med",
      l2_config: "none",
      l3_config: null,
      l3_floodway: false,
      rail_alpha: 0.06,
      ql1a_alpha: 0.06,
      operational_envelope: true,
      E_dose_red_pct: 2.61,
    },
    {
      design_id: "D08_L1med_L2_1500",
      label: friendlyPortfolioLabel("D08_L1med_L2_1500", uiLang, true),
      l1_tier: "L1_med",
      l2_config: "l2_1500_50_20_30",
      l3_config: null,
      l3_floodway: false,
      ct01_alphas: [0.08393, 0.1637, 0.10786, 0.06718],
      rail_alpha: 0.07515,
      ql1a_alpha: 0.0725,
      operational_envelope: true,
      E_dose_red_pct: 2.74,
    },
    {
      design_id: "D10_L1med_L2_3029_L3_4km",
      label: friendlyPortfolioLabel("D10_L1med_L2_3029_L3_4km", uiLang, true),
      l1_tier: "L1_med",
      l2_config: "l2_3029_50_20_30",
      l3_config: "l3_4km_080",
      l3_floodway: true,
      ct01_alphas: [0.10833, 0.26944, 0.15666, 0.0745],
      rail_alpha: 0.0906,
      ql1a_alpha: 0.08525,
      operational_envelope: true,
      E_dose_red_pct: 2.82,
    },
  ];

  return (
    <aside data-tour-id={`dss-${activeGroup}-panel`} className="scenario-panel no-print" aria-label={t.groups[activeGroup]}>
      <div className="panel-heading">
        <HeaderIcon aria-hidden="true" />
        <h2>{t.groups[activeGroup]}</h2>
        {!autoLiveMode && activeGroup !== "layers" && (
          <button type="button" disabled={running} onClick={onRunModel}
            title={
              effectiveMode === "lsg_hybrid"
                ? (uiLang === "vi" ? "Chạy mô phỏng chi tiết" : "Run detailed simulation")
                : (uiLang === "vi" ? "Chạy chế độ nhanh (AI)" : "Run fast mode (AI)")
            }
            className={`shrink-0 whitespace-nowrap rounded px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50 ${
              hasPendingChanges
                ? "bg-amber-600 ring-2 ring-amber-400/80 hover:bg-amber-500"
                : "bg-sky-700 hover:bg-sky-600"
            }`}>
            {running ? (uiLang === "vi" ? "Đang chạy…" : "Running…") :
              effectiveMode === "lsg_hybrid"
                ? (uiLang === "vi" ? "Chạy chi tiết" : "Run detailed")
                : (uiLang === "vi" ? "Chạy nhanh" : "Run fast")}
          </button>
        )}
        <button type="button" onClick={onClose} title={t.closeTitle} aria-label={t.closeAria} className="tool-btn">
          <X />
        </button>
      </div>
      <div key={activeGroup} className="panel-body">
        {activeGroup === "scenario" && (
          <>
            {/* Compact Auto-Live Status Card */}
            <div className="mb-3 rounded-lg border border-zinc-200/90 bg-zinc-50/80 p-2.5 text-xs dark:border-white/[0.08] dark:bg-[#14161a]/90">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-zinc-900 dark:text-[#ededef]">
                  <span
                    className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                      autoLiveMode ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {t.autoLiveTitle}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    autoLiveMode
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                      : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200"
                  }`}
                >
                  {autoLiveMode ? t.autoLiveOnBadge : t.autoLiveOffBadge}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                <span>
                  {isDispatchActive
                    ? t.autoLiveSrcDispatch
                    : hasEvnScada
                      ? t.autoLiveSrcEvn
                      : liveConditions?.source_mode === "live_open_meteo"
                        ? t.autoLiveSrcGlofas
                        : t.autoLiveSrcFallback}
                </span>
                <button
                  type="button"
                  onClick={onToggleAutoLive}
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    autoLiveMode
                      ? "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.1] dark:bg-[#1e2229] dark:text-[#ededef]"
                      : "border-emerald-500/50 bg-emerald-600 text-white hover:bg-emerald-500"
                  }`}
                >
                  {autoLiveMode ? t.autoLivePauseBtn : t.autoLiveResumeBtn}
                </button>
              </div>
            </div>

            {/* Always-visible EVN SCADA Live Card or Explicit GloFAS Fallback Annotation */}
            {hasEvnScada && liveConditions?.evn_scada ? (
              <div className="mb-3 rounded-lg border border-emerald-200/90 bg-emerald-50/70 p-2.5 text-xs dark:border-emerald-500/30 dark:bg-emerald-500/10">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 font-medium text-emerald-900 dark:text-emerald-200">
                    <Radio className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">{t.evnScadaTitle}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
                      {t.evnConnectedBadge}
                    </span>
                    {onRefreshLive && (
                      <button
                        type="button"
                        onClick={onRefreshLive}
                        title={t.refresh}
                        aria-label={t.refresh}
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-emerald-300/70 bg-white/80 text-emerald-800 hover:bg-white dark:border-emerald-500/30 dark:bg-[#14161a] dark:text-emerald-200"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-1.5 space-y-1 text-[11px] text-zinc-700 dark:text-zinc-300">
                  {[liveConditions.evn_scada.sbh, liveConditions.evn_scada.song_hinh].map((res) =>
                    res ? (
                      <div key={res.reservoir_id} className="rounded bg-white/85 px-2 py-1.5 dark:bg-[#14161a]/85">
                        <div className="flex items-center justify-between gap-1 font-medium text-zinc-900 dark:text-[#ededef]">
                          <span>{res.reservoir_name}</span>
                          <span className="font-mono text-[10px] text-[var(--muted)]">
                            {t.evnUpdated}: {res.obs_time_raw}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 font-mono tabular-nums">
                          <span>
                            {t.evnLevel}: {res.htl_m ?? "—"}/{res.hdbt_m ?? "—"} m
                          </span>
                          <span>
                            {t.evnInflow}: {res.qve_m3s ?? "—"}
                          </span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                            {t.evnRelease}: {res.sum_qx_m3s ?? "—"} m³/s
                          </span>
                        </div>
                        {(res.qxt_m3s != null || res.qxm_m3s != null) && (
                          <div className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-[10px] tabular-nums text-[var(--muted)]">
                            <span>
                              {t.evnSpillLabel}: {res.qxt_m3s ?? 0} m³/s
                            </span>
                            <span>
                              {t.evnTurbineLabel}: {res.qxm_m3s ?? 0} m³/s
                            </span>
                          </div>
                        )}
                      </div>
                    ) : null
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 border-t border-emerald-200/70 pt-1.5 text-[11px] dark:border-emerald-500/20">
                  <span className="text-[var(--muted)]">
                    {t.evnTotalRelease}:{" "}
                    <b className="font-mono text-zinc-900 dark:text-[#ededef]">
                      {liveConditions.evn_scada.total_release_m3s?.toLocaleString(locale, { maximumFractionDigits: 1 }) ?? "—"} m³/s
                    </b>
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-800 dark:text-emerald-200">
                    {t.evnRoutedLabel}:{" "}
                    {liveConditions.evn_scada.routed_confluence_m3s?.toLocaleString(locale, { maximumFractionDigits: 1 }) ?? "—"} m³/s
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-[var(--muted)]">
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono font-semibold ${
                      liveConditions.evn_scada.routing_method === "vpmc_4reach"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200"
                    }`}
                  >
                    {liveConditions.evn_scada.routing_method === "vpmc_4reach"
                      ? uiLang === "vi" ? "Truyền lũ 4 đoạn" : "4-Reach Routing"
                      : uiLang === "vi" ? "Ước tính dự phòng (0,96×)" : "Fallback (0.96×)"}
                  </span>
                  {liveConditions.evn_scada.sync_info && <span>{liveConditions.evn_scada.sync_info}</span>}
                </div>
              </div>
            ) : isGlofasFallback && liveConditions ? (
              <div className="mb-3 rounded-lg border border-amber-300/90 bg-amber-50/85 p-2.5 text-xs dark:border-amber-500/35 dark:bg-amber-500/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
                    <Info className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.glofasFallbackBadge}</span>
                  </span>
                  {onRefreshLive && (
                    <button
                      type="button"
                      onClick={onRefreshLive}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-400/70 bg-white/85 px-2 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-white dark:border-amber-500/40 dark:bg-[#14161a] dark:text-amber-200"
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t.evnRetryBtn}
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-amber-950/85 dark:text-amber-100/85">
                  {t.glofasNoteDetail(
                    liveConditions.glofas_cung_son_m3s.toLocaleString(locale, { maximumFractionDigits: 1 }),
                    formatEvnError(liveConditions.evn_scada?.error)
                  )}
                </p>
              </div>
            ) : null}

            {/* Always visible: Preset Scenarios */}
            <div data-tour-id="dss-scenario-presets">
              <label htmlFor="scenario-preset" className="mb-2 block font-medium">{t.presetsLabel(presets.length)}</label>
              <div className="preset-picker">
                <span aria-hidden="true">{activePreset?.name ?? t.presetsPlaceholder}</span>
                <ChevronDown className="size-4 text-[var(--muted)]" aria-hidden="true" />
                <select
                  id="scenario-preset"
                  value={activePresetId ?? ""}
                  onChange={(e) => {
                    const p = presets.find((item) => item.id === e.target.value);
                    if (p) onSelectPreset(p);
                  }}
                >
                  <option value="" disabled>{t.presetsPlaceholder}</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      [{p.badge}] {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {activePreset && (
                <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">{activePreset.subtitle}</p>
              )}
            </div>

            {/* Always visible: 3 Core Hydrology Sliders */}
            <div data-tour-id="dss-scenario-sliders" className="hydro-fields">
              <SliderField
                label={t.qLabel}
                description={
                  autoLiveMode && isGlofasFallback
                    ? t.glofasSliderDesc
                    : autoLiveMode && hasEvnScada && !isDispatchActive
                      ? t.evnSliderDesc
                      : uiLang === "vi" ? "Ba Hạ + Sông Hinh" : "Ba Ha + Song Hinh"
                }
                valueText={`${dischargeRate.toLocaleString(locale)} m³/s`}
                min={0}
                max={20000}
                step={100}
                value={dischargeRate}
                accent="accent-sky-600 dark:accent-sky-400"
                minHint="0 m³/s"
                maxHint={t.qMaxHint}
                onChange={(v) => onChangeParams({ dischargeRate: v })}
              />
              {autoLiveMode && isGlofasFallback && (
                <p className="mt-1 rounded border border-amber-300/70 bg-amber-50/85 px-2 py-1 text-[11px] leading-snug text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
                  {t.glofasSliderPill}
                </p>
              )}
              <SliderField
                label={t.rLabel}
                description={uiLang === "vi" ? "Mốc lũ 2021 · 320 mm" : "2021 flood · 320 mm"}
                valueText={`${rainfall24h.toFixed(0)} mm`}
                min={0}
                max={500}
                step={10}
                value={rainfall24h}
                accent="accent-sky-600 dark:accent-sky-400"
                minHint="0 mm"
                maxHint={t.rMaxHint}
                onChange={(v) => onChangeParams({ rainfall24h: v })}
              />
              <p className="mt-1 text-xs text-[var(--muted)]">
                {t.rainSource} {rainfallReferenceName}
              </p>
              <SliderField
                label={t.tideLabel}
                valueText={`+${tideLevel.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`}
                min={0.5}
                max={2.5}
                step={0.1}
                value={tideLevel}
                accent="accent-sky-600 dark:accent-sky-400"
                minHint={t.tideMinHint}
                maxHint={t.tideMaxHint}
                onChange={(v) => onChangeParams({ tideLevel: v })}
              />
              {engineMode === "fast_lgbm" && dischargeRate > 9500 && lsgAvailable && (
                <p className="mt-1.5 text-[11px] leading-snug text-amber-700 dark:text-amber-300">
                  {t.fastOodHint}
                </p>
              )}
            </div>

            {/* Accordion 1: Live Hydro-Meteo Forecast & EVN SCADA */}
            {liveConditions && (
              <div data-tour-id="dss-scenario-live-weather">
              <AccordionSection
                title={t.liveTitle}
                forceOpenSignal={expandSeq("live_weather")}
                badge={
                  liveConditions.evn_scada?.available && liveConditions.effective_discharge_m3s != null
                    ? `EVN ${liveConditions.effective_discharge_m3s.toFixed(0)} m³/s`
                    : liveConditions.source_mode === "live_open_meteo"
                      ? `GloFAS ${liveConditions.glofas_cung_son_m3s.toFixed(0)} m³/s`
                      : UI_TEXT[uiLang].header.fallback
                }
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-zinc-800 dark:text-[#ededef]">
                    <Radio className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    {liveConditions.source_mode === "live_open_meteo" ? t.liveModel : t.liveHistorical}
                  </span>
                  {onRefreshLive && (
                    <button
                      type="button"
                      onClick={onRefreshLive}
                      title={t.refresh}
                      className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-white px-2 py-0.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#14161a] dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t.refresh}
                    </button>
                  )}
                </div>

                {liveConditions.subzones_8 && liveConditions.subzones_8.length > 0 ? (
                  <div className="mt-2 space-y-2 text-xs text-zinc-700 dark:text-[#a1a5b0]">
                    {(["upstream", "downstream"] as const).map((grp) => {
                      const items = liveConditions.subzones_8!.filter((z) => z.zone_group === grp);
                      if (items.length === 0) return null;
                      return (
                        <div key={grp}>
                          <div className="mb-1 text-[11px] font-medium text-[var(--muted)]">
                            {grp === "upstream"
                              ? uiLang === "vi" ? "4 tiểu vùng Thượng nguồn" : "4 Upstream Subzones"
                              : uiLang === "vi" ? "4 tiểu vùng Hạ du" : "4 Downstream Subzones"}
                          </div>
                          <div className="space-y-1">
                            {items.map((sz) => (
                              <div
                                key={sz.id}
                                className="flex items-center justify-between gap-2 rounded bg-white/80 px-2 py-1 dark:bg-[#14161a]/80"
                              >
                                <span>{sz.name}</span>
                                <span className="shrink-0 text-right font-mono tabular-nums">
                                  {t.rainPastNext(sz.rain_last_24h_mm, sz.rain_next_24h_mm)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-2 space-y-1 text-xs text-zinc-700 dark:text-[#a1a5b0]">
                    {liveConditions.stations.map((station) => (
                      <div
                        key={station.id}
                        className="flex items-center justify-between gap-2 rounded bg-white/80 px-2 py-1 dark:bg-[#14161a]/80"
                      >
                        <span>{station.name}</span>
                        <span className="shrink-0 text-right font-mono tabular-nums">
                          {t.rainPastNext(station.rain_last_24h_mm, station.rain_next_24h_mm)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-2 text-xs text-zinc-700 dark:text-[#a1a5b0]">
                  {t.suggestedQ}{" "}
                  <span className="font-mono font-medium text-zinc-900 dark:text-[#ededef]">
                    {liveConditions.suggested_inputs?.discharge_rate.toLocaleString(locale) ?? "—"} m³/s
                  </span>
                </div>
                <p className="mt-1 text-xs text-zinc-500 dark:text-[#a5afbc]">{liveConditions.source_note}</p>
                {liveConditions.valid_at && (
                  <p className="text-xs text-zinc-500 dark:text-[#a5afbc]">
                    {t.validAt} {new Date(liveConditions.valid_at).toLocaleString(locale)}
                  </p>
                )}

                <label className="mt-2 block text-xs font-medium text-zinc-700 dark:text-[#a1a5b0]">
                  {t.weatherStationLabel}
                  <select
                    aria-label={t.weatherStationAria}
                    value={selectedWeatherStationId}
                    onChange={(event) => setSelectedWeatherStationId(event.target.value)}
                    className="mt-1 w-full rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs dark:border-white/[0.08] dark:bg-[#0f1114]"
                  >
                    {liveConditions.stations.map((station) => (
                      <option key={station.id} value={station.id}>
                        {station.name}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={!liveConditions.suggested_inputs || liveConditions.is_stale || !selectedWeatherStation}
                  onClick={() => onApplyLiveConditions(selectedWeatherStationId)}
                  className="mt-2 w-full rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-white/[0.08] dark:bg-[#232730] dark:text-[#ededef] dark:hover:bg-[#2c313c]"
                >
                  {t.applyLiveBtn}
                </button>
              </AccordionSection>
              </div>
            )}

            {/* Accordion 2: 4-Zone IDW Rain */}
            <div data-tour-id="dss-scenario-4zone-rain">
            <AccordionSection title={t.idwTitle} forceOpenSignal={expandSeq("rain_4zone")} badge={use4ZoneRain ? t.idwActiveBadge : undefined}>
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span className="font-medium text-zinc-800 dark:text-[#ededef]">
                  {t.idwToggle}
                </span>
                <input
                  type="checkbox"
                  checked={use4ZoneRain}
                  onChange={onToggle4ZoneRain}
                  className="h-3.5 w-3.5 rounded accent-sky-600"
                />
              </label>
              <p className="mt-1.5 text-xs leading-snug text-zinc-500 dark:text-[#a1a5b0]">
                {t.idwDesc}
              </p>
              {use4ZoneRain && liveConditions?.downstream_rain_4zones_next24h_mm && (
                <div className="mt-1.5 font-mono text-xs text-sky-700 dark:text-sky-300">
                  Open-Meteo 24h: [{liveConditions.downstream_rain_4zones_next24h_mm.map((v) => v.toFixed(1)).join(", ")}] mm
                </div>
              )}
            </AccordionSection>
            </div>

            {/* Accordion 3: Key Locations & Daily Flood History */}
            <div data-tour-id="dss-scenario-locations">
            <AccordionSection title={t.locationsHistoryTitle} forceOpenSignal={expandSeq("locations_history")}>
              {keyLocations.length > 0 && (
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-[#a1a5b0]">
                    <Compass className="h-3.5 w-3.5 text-zinc-500 dark:text-[#a5afbc]" />
                    <span>{t.jumpLocationLabel}</span>
                  </label>
                  <select
                    aria-label={t.jumpLocationLabel}
                    value=""
                    onChange={(e) => {
                      const loc = keyLocations.find((l) => l.id === e.target.value);
                      if (loc) onJumpLocation(loc);
                    }}
                    className="w-full cursor-pointer rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-sky-500 dark:border-white/[0.08] dark:bg-[#0f1114] dark:text-[#ededef]"
                  >
                    <option value="" disabled>
                      {t.jumpLocationPlaceholder}
                    </option>
                    {keyLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="button"
                onClick={onOpenHistory}
                className={`${keyLocations.length > 0 ? "mt-2.5 " : ""}flex w-full items-center justify-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#232730] dark:text-[#ededef] dark:hover:bg-[#2c313c]`}
              >
                <Calendar className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <span>{t.openHistoryBtn}</span>
              </button>
            </AccordionSection>
            </div>
          </>
        )}

        {activeGroup === "infra" && (
          <>
            {/* Always visible: 3-State Infrastructure Toggle */}
            <div data-tour-id="dss-infra-states">
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-[#a1a5b0]">
                {t.infraTimelineLabel}
              </label>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-zinc-200/90 bg-zinc-100/80 p-0.5 text-[11px] dark:border-white/[0.08] dark:bg-[#0f1114]/80">
                {(["S0", "S1", "S2"] as const).map((sid) => (
                  <button
                    key={sid}
                    type="button"
                    aria-pressed={infraState === sid}
                    onClick={() => onChangeParams({ infraState: sid })}
                    className={`rounded-md py-1.5 text-center font-medium transition-colors ${
                      infraState === sid
                        ? "border border-sky-500/40 bg-sky-50 text-sky-800 dark:border-sky-400/40 dark:bg-sky-500/15 dark:text-sky-200"
                        : "text-zinc-600 hover:text-zinc-900 dark:text-[#a5afbc] dark:hover:text-[#ededef]"
                    }`}
                  >
                    {friendlyInfraLabel(sid, uiLang, true)}
                  </button>
                ))}
              </div>
            </div>

            {/* Calibrated C4 Channel & 3-Layer Defense (L1 / L2 / L3) */}
            {!IS_PAPER1_ONLY && (
            <div data-tour-id="dss-infra-defense" className="space-y-2.5 rounded-lg border border-zinc-200/90 bg-zinc-50/80 p-2.5 dark:border-white/[0.08] dark:bg-[#14161a]/90">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-900 dark:text-[#ededef]">{td.title}</span>
                {c4Available ? (
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
                    {td.base}
                  </span>
                ) : (
                  <span className="text-[11px] text-amber-700 dark:text-amber-300">{td.unavailable}</span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {paper2Quick.map((item) => {
                  const active = item.design_id === "D00_B0"
                    ? isD00BaselineActive
                    : retrofitDesignId === item.design_id && infraState === "S2";
                  return (
                    <button
                      key={item.design_id}
                      type="button"
                      aria-pressed={active}
                      disabled={!lsgAvailable || !c4Available || !onApplyPaper2Portfolio}
                      onClick={() => onApplyPaper2Portfolio?.(item)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                        active
                          ? "border-emerald-500/60 bg-emerald-50 text-emerald-800 dark:border-emerald-400/50 dark:bg-emerald-500/15 dark:text-emerald-200"
                          : "border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/[0.08] dark:bg-[#0f1114] dark:text-[#a1a5b0] dark:hover:text-[#ededef]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-zinc-700 dark:text-[#a1a5b0]">{td.l1}</span>
                  {l1Tier && previewPeakDischarge != null && (
                    <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                      {td.peak}: {Math.round(previewPeakDischarge).toLocaleString(locale)} m³/s
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-0.5 rounded-md border border-zinc-200 bg-white p-0.5 text-[11px] dark:border-white/[0.08] dark:bg-[#0f1114]">
                  {([null, "L1_low", "L1_med", "L1_high"] as const).map((tierId) => (
                    <button
                      key={tierId ?? "off"}
                      type="button"
                      aria-pressed={l1Tier === tierId}
                      disabled={!lsgAvailable && tierId !== null}
                      onClick={() =>
                        onChangeParams({
                          l1Tier: tierId,
                          retrofitDesignId: retrofitDesignId?.startsWith("D") ? null : retrofitDesignId,
                          engineMode: tierId ? "lsg_hybrid" : engineMode,
                        })
                      }
                      className={`truncate whitespace-nowrap rounded px-1 py-1 font-medium transition-colors disabled:opacity-40 ${
                        l1Tier === tierId
                          ? tierId === "L1_high"
                            ? "bg-amber-600 text-white"
                            : "bg-sky-700 text-white"
                          : "text-zinc-600 dark:text-[#a5afbc]"
                      }`}
                    >
                      {friendlyL1Label(tierId, uiLang)}
                    </button>
                  ))}
                </div>
                {(l1Tier === "L1_high" || operationalEnvelopeOk === false) && (
                  <p className="mt-1 rounded border border-amber-300/70 bg-amber-50 px-2 py-1 text-[11px] leading-snug text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
                    {operationalEnvelopeWarning || td.high}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 border-t border-zinc-200/80 pt-2 dark:border-white/[0.06]">
                <span className="block text-[11px] font-medium text-zinc-700 dark:text-[#a1a5b0]">{td.l2}</span>
                {segAlphas && segAlphas.length === 4 && (
                  <div className="flex items-center justify-between gap-1 rounded border border-emerald-300/70 bg-emerald-50/70 px-2 py-1 font-mono text-[11px] text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="truncate">
                      {uiLang === "vi" ? "Cống CT.01 (4 đoạn):" : "CT.01 Culverts (4 sec):"}{" "}
                      [{segAlphas.map((v) => `${(v * 100).toFixed(1)}%`).join(", ")}]
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeParams({
                          segAlphas: null,
                          retrofitDesignId: retrofitDesignId?.startsWith("D") ? null : retrofitDesignId,
                        })
                      }
                      className="shrink-0 rounded border border-emerald-400/50 px-1 py-0.5 font-sans text-[10px] hover:bg-emerald-100 dark:hover:bg-emerald-500/20"
                    >
                      {uiLang === "vi" ? "Đặt lại" : "Reset"}
                    </button>
                  </div>
                )}
                <div className={(!lsgAvailable || infraState === "S0") ? "pointer-events-none opacity-45" : ""}>
                  <SliderField
                    label={td.rail}
                    valueText={`${(railAlpha * 100).toFixed(1)}%`}
                    min={0.04}
                    max={0.30}
                    step={0.001}
                    value={railAlpha}
                    accent="accent-emerald-600 dark:accent-emerald-400"
                    minHint="4%"
                    maxHint="30%"
                    onChange={(v) =>
                      onChangeParams({
                        railAlpha: v,
                        engineMode: Math.abs(v - 0.06) > 1e-4 ? "lsg_hybrid" : engineMode,
                        retrofitDesignId: retrofitDesignId?.startsWith("D") ? null : retrofitDesignId,
                      })
                    }
                  />
                </div>
                <div className={(!lsgAvailable || infraState === "S0") ? "pointer-events-none opacity-45" : ""}>
                  <SliderField
                    label={td.road}
                    valueText={`${(ql1aAlpha * 100).toFixed(1)}%`}
                    min={0.04}
                    max={0.30}
                    step={0.001}
                    value={ql1aAlpha}
                    accent="accent-emerald-600 dark:accent-emerald-400"
                    minHint="4%"
                    maxHint="30%"
                    onChange={(v) =>
                      onChangeParams({
                        ql1aAlpha: v,
                        engineMode: Math.abs(v - 0.06) > 1e-4 ? "lsg_hybrid" : engineMode,
                        retrofitDesignId: retrofitDesignId?.startsWith("D") ? null : retrofitDesignId,
                      })
                    }
                  />
                </div>
                <p className="text-[11px] text-[var(--muted)]">{td.locked}</p>
              </div>

              <div className="border-t border-zinc-200/80 pt-2 dark:border-white/[0.06]">
                <label className="flex cursor-pointer items-start gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={l3Floodway}
                    disabled={!lsgAvailable || infraState !== "S2"}
                    onChange={(e) =>
                      onChangeParams({
                        l3Floodway: e.target.checked,
                        engineMode: e.target.checked ? "lsg_hybrid" : engineMode,
                        retrofitDesignId: retrofitDesignId?.startsWith("D") ? null : retrofitDesignId,
                      })
                    }
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-emerald-600 disabled:opacity-40"
                  />
                  <span className="leading-snug text-zinc-700 dark:text-[#ededef]">{td.l3}</span>
                </label>
                {l3Floodway && l3StatusNote && (
                  <p className="mt-1 rounded border border-sky-200/80 bg-sky-50/70 px-2 py-1 text-[11px] leading-snug text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
                    {l3StatusNote}
                  </p>
                )}
              </div>
            </div>
            )}

            {/* Accordion 1: AI Engine & Baseline ΔH */}
            <div data-tour-id="dss-infra-engine">
            <AccordionSection
              title={t.engineBaselineTitle}
              forceOpenSignal={expandSeq("engine_baseline")}
              badge={
                effectiveMode === "lsg_hybrid"
                  ? (uiLang === "vi" ? "Chi tiết" : "Detailed")
                  : (uiLang === "vi" ? "Nhanh" : "Fast")
              }
            >
              <div>
                <span className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-[#a1a5b0]">
                  {t.engineLabel}
                </span>
                <div className="grid grid-cols-2 gap-1 rounded-md border border-zinc-200 bg-white p-0.5 text-xs dark:border-white/[0.08] dark:bg-[#0f1114]">
                  <button
                    type="button"
                    aria-pressed={effectiveMode === "fast_lgbm"}
                    onClick={() => {
                      if (customBarriers.length > 0) onClearBarriers();
                      onChangeParams({
                        engineMode: "fast_lgbm",
                        initStateMode: "cold",
                        culvertAlpha: 0.06,
                        segAlphas: null,
                        retrofitDesignId: null,
                        l1Tier: null,
                        railAlpha: 0.06,
                        ql1aAlpha: 0.06,
                        l3Floodway: false,
                      });
                    }}
                    className={`rounded px-2 py-1 text-center font-medium transition-colors ${
                      effectiveMode === "fast_lgbm"
                        ? "bg-zinc-900 text-white dark:bg-[#232730] dark:text-[#ededef]"
                        : "text-zinc-600 hover:text-zinc-900 dark:text-[#a5afbc] dark:hover:text-[#ededef]"
                    }`}
                  >
                    {t.engineFast}
                  </button>
                  <button
                    type="button"
                    aria-pressed={effectiveMode === "lsg_hybrid"}
                    disabled={!lsgAvailable}
                    onClick={() => onChangeParams({ engineMode: "lsg_hybrid" })}
                    className={`rounded px-2 py-1 text-center font-medium transition-colors disabled:opacity-40 ${
                      effectiveMode === "lsg_hybrid"
                        ? "bg-zinc-900 text-white dark:bg-[#232730] dark:text-[#ededef]"
                        : "text-zinc-600 hover:text-zinc-900 dark:text-[#a5afbc] dark:hover:text-[#ededef]"
                    }`}
                  >
                    {t.engineLsg}
                  </button>
                </div>
                <label className="mt-3 block text-xs font-medium text-zinc-600 dark:text-[#a1a5b0]">
                  {t.initialWater}
                  <select
                    className="mt-1.5 block w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-xs font-medium text-zinc-900 focus:border-sky-500 focus:outline-none dark:border-white/[0.08] dark:bg-[#0f1114] dark:text-[#ededef]"
                    value={initStateMode}
                    onChange={(e) => onInitStateModeChange(e.target.value as InitStateMode)}
                  >
                    <option value="cold">{t.cold12}</option>
                    <option value="warm_live" disabled={!warmStartAvailable}>{t.warm12}</option>
                  </select>
                </label>
                {initStateMode === "warm_live" && warmInfo && (
                  <p
                    role="status"
                    className={`mt-1.5 rounded border px-2 py-1 text-[11px] leading-snug ${
                      warmInfo.status === "ready"
                        ? "border-emerald-200/80 bg-emerald-50/70 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                        : "border-amber-200/80 bg-amber-50/70 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                    }`}
                  >
                    {warmInfo.status === "ready"
                      ? t.warmHours.replace("{h}", warmInfo.antecedent_hours.toFixed(1))
                      : warmInfo.status === "auto_reset_dry" ? t.dryReset
                      : warmInfo.status === "auto_reset_stale" ? t.staleReset
                      : warmInfo.status === "manual_reset" ? t.manualReset : t.missingWarm}
                    {warmInfo.observed_until && " · " + new Date(warmInfo.observed_until).toLocaleString(uiLang === "vi" ? "vi-VN" : "en-GB")}
                  </p>
                )}
                {initStateMode === "cold" && engineMode === "fast_lgbm" && effectiveMode === "lsg_hybrid" && (
                  <p className="mt-1.5 text-[11px] leading-snug text-amber-700 dark:text-amber-300">
                    {uiLang === "vi"
                      ? `Tự động chuyển sang Chế độ Chi tiết vì bạn đang bật tùy chọn (${use4ZoneRain ? "mưa riêng 4 vùng / " : ""}giải pháp 3 lớp / cống / công trình tự vẽ).`
                      : `Auto-switched to Detailed Flow Mode because active options (${use4ZoneRain ? "4-area rain / " : ""}3-layer plan / culverts / custom barrier) require 2D flow simulation.`}
                  </p>
                )}
              </div>

              <div className="mt-2.5">
                <span className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-[#a1a5b0]">
                  {t.baselineLabel}
                </span>
                <div className="grid grid-cols-3 gap-0.5 rounded-md border border-zinc-200 bg-white p-0.5 dark:border-white/[0.08] dark:bg-[#0f1114]">
                  <button
                    type="button"
                    aria-pressed={compareBaseline === "S1"}
                    onClick={() => onChangeParams({ compareBaseline: "S1" })}
                    className={`rounded px-1.5 py-1 text-xs font-medium transition-colors ${
                      compareBaseline === "S1"
                        ? "bg-zinc-900 text-white dark:bg-[#232730] dark:text-[#ededef]"
                        : "text-zinc-500 dark:text-[#a5afbc]"
                    }`}
                  >
                    {t.baseS1}
                  </button>
                  <button
                    type="button"
                    aria-pressed={compareBaseline === "S0"}
                    onClick={() => onChangeParams({ compareBaseline: "S0" })}
                    className={`rounded px-1.5 py-1 text-xs font-medium transition-colors ${
                      compareBaseline === "S0"
                        ? "bg-zinc-900 text-white dark:bg-[#232730] dark:text-[#ededef]"
                        : "text-zinc-500 dark:text-[#a5afbc]"
                    }`}
                  >
                    {t.baseS0}
                  </button>
                  <button
                    type="button"
                    aria-pressed={compareBaseline === "S2"}
                    onClick={() => onChangeParams({ compareBaseline: "S2" })}
                    title={t.baseS2Title}
                    className={`rounded px-1.5 py-1 text-xs font-medium transition-colors ${
                      compareBaseline === "S2"
                        ? "bg-fuchsia-700 text-white dark:bg-fuchsia-600 dark:text-white"
                        : "text-zinc-500 dark:text-[#a5afbc]"
                    }`}
                  >
                    {t.baseS2}
                  </button>
                </div>
              </div>
            </AccordionSection>
            </div>

            {/* Accordion 2: Culvert Aperture & Field Calibration */}
            <div data-tour-id="dss-infra-culvert">
            <AccordionSection
              title={t.culvertTitle}
              forceOpenSignal={expandSeq("culvert_aperture")}
              badge={
                infraState !== "S2"
                  ? "—"
                  : retrofitDesignId === "FIELD_VERIFIED"
                    ? (fieldCulvertSelected ? t.culvertFieldBadge : "6%")
                    : segAlphas && segAlphas.length === 4
                      ? `${Math.round((segAlphas.reduce((a, b) => a + b, 0) / 4) * 100)}% (4 ${uiLang === "vi" ? "đoạn" : "sec"})`
                      : `${Math.round(culvertAlpha * 100)}%`
              }
            >
              {infraState === "S2" && lsgAvailable ? (
                <>
                  <div className="grid grid-cols-3 gap-1.5">
                    {t.culvertSteps.map((c) => {
                      const active = Math.abs(culvertAlpha - c.alpha) < 0.005 && !retrofitDesignId && !segAlphas;
                      return (
                        <button
                          key={c.alpha}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            onChangeParams({
                              engineMode: c.alpha === 0.06 ? engineMode : "lsg_hybrid",
                              culvertAlpha: c.alpha,
                              segAlphas: null,
                              retrofitDesignId: null,
                            })
                          }
                          className={`rounded-md border px-1.5 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? "border-sky-500/60 bg-sky-50 text-sky-800 dark:border-sky-400/50 dark:bg-sky-500/15 dark:text-sky-200"
                              : "border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/[0.08] dark:bg-[#0f1114] dark:text-[#a1a5b0] dark:hover:text-[#ededef]"
                          }`}
                        >
                          {c.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    aria-pressed={fieldCulvertSelected}
                    disabled={!fieldCulvertReady}
                    onClick={() =>
                      onChangeParams({
                        engineMode: "lsg_hybrid",
                        segAlphas: null,
                        retrofitDesignId: "FIELD_VERIFIED",
                      })
                    }
                    className={`mt-2 w-full rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors disabled:opacity-50 ${
                      fieldCulvertSelected
                        ? "border-sky-500/60 bg-sky-50 text-sky-900 dark:border-sky-400/50 dark:bg-sky-500/15 dark:text-sky-200"
                        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#0f1114] dark:text-[#a1a5b0]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span>{t.fieldVerified}</span>
                      <span className="font-mono text-xs">
                        {fieldCalibration && fieldCulvertReady
                          ? t.fieldPoints(fieldCalibration.n_verified_culverts)
                          : (uiLang === "vi" ? "Chưa có số đo cống" : "No verified culvert data")}
                      </span>
                    </div>
                    {fieldCalibration && fieldCulvertReady && (
                      <div className="mt-0.5 font-mono text-xs opacity-80">
                        {t.fieldSegAlphas} [{fieldCalibration.seg_alphas.map((value, index) =>
                          `${(value * 100).toFixed(1)}%${fieldCalibration.segment_sample_counts[index] ? "" : "*"}`
                        ).join(", ")}]
                        {fieldCalibration.segment_sample_counts.some((count) => count === 0) && (
                          <div>{uiLang === "vi" ? "* Mặc định tại đoạn thiếu số đo" : "* Default for unmeasured sections"}</div>
                        )}
                      </div>
                    )}
                  </button>
                </>
              ) : (
                <div className="flex items-start gap-2 text-xs text-zinc-700 dark:text-[#a1a5b0]">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500 dark:text-[#a5afbc]" />
                  <div>
                    <p className="leading-relaxed">
                      {!lsgAvailable ? t.lsgUnavailable : t.switchS2Hint}
                    </p>
                    {lsgAvailable && infraState !== "S2" && (
                      <button
                        type="button"
                        onClick={() => onChangeParams({ infraState: "S2", engineMode: "lsg_hybrid" })}
                        className="mt-2 rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-500 dark:bg-sky-500 dark:text-zinc-950"
                      >
                        {t.switchS2Btn}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </AccordionSection>
            </div>

            {/* Accordion 3: Custom New Construction Sandbox */}
            <div data-tour-id="dss-infra-sandbox">
            <AccordionSection
              title={t.sandboxTitle}
              forceOpenSignal={expandSeq("custom_barrier")}
              badge={customBarriers.length > 0 ? `${customBarriers.length}/5` : undefined}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-[#ededef]">
                  <MapPin className="h-3.5 w-3.5 text-fuchsia-600 dark:text-fuchsia-400" />
                  {t.sandboxSub} · {customBarriers.length}/5
                </span>
                {customBarriers.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearBarriers}
                    className="inline-flex items-center gap-1 rounded border border-rose-300 bg-white px-1.5 py-0.5 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-500/35 dark:bg-[#14161a] dark:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    {t.clearAll(customBarriers.length)}
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs leading-snug text-zinc-600 dark:text-[#a1a5b0]">
                {t.sandboxDesc}
              </p>

              <div className="mt-2 space-y-2">
                <div>
                  <div className="flex justify-between text-xs text-zinc-700 dark:text-zinc-300">
                    <span>{t.crestRise}</span>
                    <span className="font-mono font-semibold">+{draftCrestRiseM.toFixed(1)} m</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={6.0}
                    step={0.5}
                    aria-label={t.crestRise}
                    aria-valuetext={`+${draftCrestRiseM.toFixed(1)} m`}
                    style={{ "--fill": `${((draftCrestRiseM - 0.5) / 5.5) * 100}%` } as React.CSSProperties}
                    value={draftCrestRiseM}
                    onChange={(e) => onChangeDraftBarrierStyle?.({ crestRiseM: Number(e.target.value), culvertAlpha: draftCulvertAlpha })}
                    className="baha-range mt-1 w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs text-zinc-700 dark:text-zinc-300">
                    <span>{t.barrierAlpha}</span>
                    <span className="font-mono font-semibold">{Math.round(draftCulvertAlpha * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.01}
                    max={0.4}
                    step={0.01}
                    aria-label={t.barrierAlpha}
                    aria-valuetext={`${Math.round(draftCulvertAlpha * 100)}%`}
                    style={{ "--fill": `${((draftCulvertAlpha - 0.01) / 0.39) * 100}%` } as React.CSSProperties}
                    value={draftCulvertAlpha}
                    onChange={(e) => onChangeDraftBarrierStyle?.({ crestRiseM: draftCrestRiseM, culvertAlpha: Number(e.target.value) })}
                    className="baha-range mt-1 w-full"
                  />
                </div>
              </div>

              <div className="mt-2.5 grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  aria-pressed={drawingBarrierMode}
                  disabled={!drawingBarrierMode && maxBarriersReached}
                  onClick={onToggleDrawBarrier}
                  className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-45 ${
                    drawingBarrierMode
                      ? "border-fuchsia-500 bg-fuchsia-600 text-white hover:bg-fuchsia-500"
                      : "border-fuchsia-300 bg-white text-fuchsia-800 hover:bg-fuchsia-50 dark:border-fuchsia-500/40 dark:bg-[#14161a] dark:text-fuchsia-200 dark:hover:bg-fuchsia-950/40"
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  {drawingBarrierMode
                    ? barrierDraftStart
                      ? t.drawWaitEnd
                      : t.drawWaitStart
                    : t.drawStart}
                </button>
                <button
                  type="button"
                  disabled={maxBarriersReached}
                  onClick={() =>
                    onAddTemplateBarrier({
                      name: t.templateBarrierName,
                      lat_start: 12.982,
                      lon_start: 109.185,
                      lat_end: 12.995,
                      lon_end: 109.255,
                      crest_rise_m: draftCrestRiseM,
                      culvert_alpha: draftCulvertAlpha,
                    })
                  }
                  className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-45 dark:border-white/[0.08] dark:bg-[#14161a] dark:text-zinc-200 dark:hover:bg-[#232730]"
                >
                  {t.templateBarrierBtn}
                </button>
              </div>

              {customBarriers.length > 0 && (
                <div className="mt-2 space-y-1">
                  {customBarriers.map((b, idx) => (
                    <div
                      key={`${b.name}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded border border-fuchsia-200/80 bg-white px-2 py-1 text-xs dark:border-fuchsia-500/25 dark:bg-[#14161a]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-zinc-900 dark:text-[#ededef]">{b.name}</div>
                        <div className="font-mono text-xs text-zinc-500 dark:text-[#a1a5b0]">
                          +{b.crest_rise_m.toFixed(1)} m · {uiLang === "vi" ? "cống" : "culvert"} {Math.round(b.culvert_alpha * 100)}%
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveBarrier(idx)}
                        title={t.removeBarrierTitle}
                        className="shrink-0 rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {customBarrierSummary && (
                <div className="mt-2 rounded-md border border-fuchsia-300/80 bg-white p-2 text-xs dark:border-fuchsia-500/35 dark:bg-[#14161a]">
                  <div className="font-semibold text-fuchsia-800 dark:text-fuchsia-300">
                    {t.barrierImpactTitle(customBarrierSummary.barrier_count, customBarrierSummary.total_length_km.toFixed(2))}
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-1 font-mono text-xs text-zinc-700 dark:text-zinc-300">
                    <span>{t.barrierCells(customBarrierSummary.coarse_grid_m ?? 300)} {customBarrierSummary.rasterized_600m_cells}</span>
                    <span>{t.barrierArea} {customBarrierSummary.affected_area_km2.toFixed(2)} km²</span>
                    <span>{uiLang === "vi" ? "Dâng cao:" : "High rise:"} +{customBarrierSummary.p95_delta_h_m.toFixed(2)} m</span>
                    <span className="font-semibold text-rose-700 dark:text-rose-300">
                      {uiLang === "vi" ? "Cao nhất:" : "Peak:"} +{customBarrierSummary.max_delta_h_m.toFixed(2)} m
                    </span>
                  </div>
                </div>
              )}
            </AccordionSection>
            </div>
          </>
        )}

        {activeGroup === "layers" && (
          <>
            {/* Always visible: AI Flood Overlays + 30m Hotspot */}
            <div data-tour-id="dss-layers-overlays">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-[#ededef]">
                <Layers className="h-3.5 w-3.5 text-zinc-500 dark:text-[#a5afbc]" />
                <span>{t.aiOverlaysTitle}</span>
              </div>
              <div className="grid gap-1">
                {[
                  { id: "depth" as const, label: t.overlayDepth },
                  { id: "delta_h" as const, label: t.overlayDeltaH },
                  { id: "duration" as const, label: t.overlayDuration },
                  { id: "hazard" as const, label: t.overlayHazard },
                  { id: "arrival" as const, label: t.overlayArrival },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={overlayMode === item.id}
                    onClick={() => onChangeOverlay(item.id)}
                    className={`rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                      overlayMode === item.id
                        ? "border-sky-500/60 bg-sky-50 text-sky-900 dark:border-sky-400/50 dark:bg-sky-500/15 dark:text-sky-200"
                        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#0f1114] dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Opacity */}
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-xs text-zinc-600 dark:text-[#a1a5b0]">
                  <span>{t.opacityLabel}</span>
                  <span className="font-mono font-medium tabular-nums">{Math.round(overlayOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.0}
                  step={0.05}
                  aria-label={t.opacityLabel}
                  aria-valuetext={`${Math.round(overlayOpacity * 100)}%`}
                  style={{ "--fill": `${((overlayOpacity - 0.2) / 0.8) * 100}%` } as React.CSSProperties}
                  value={overlayOpacity}
                  onChange={(e) => onChangeOpacity(Number(e.target.value))}
                  className="baha-range w-full"
                />
              </div>

              {/* 4 Vector Overlays */}
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-zinc-200 pt-3 text-xs dark:border-white/[0.08]">
                <label className="flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-[#a1a5b0]">
                  <input
                    type="checkbox"
                    checked={showCheckpoints}
                    onChange={onToggleCheckpoints}
                    className="accent-sky-600 dark:accent-sky-400"
                  />
                  <MapPin className="h-3.5 w-3.5 text-zinc-500 dark:text-[#a5afbc]" />
                  {t.layerCheckpoints}
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-[#a1a5b0]">
                  <input
                    type="checkbox"
                    checked={showRoadStatus}
                    onChange={onToggleRoadStatus}
                    className="accent-sky-600 dark:accent-sky-400"
                  />
                  {t.layerRoads}
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-[#a1a5b0]">
                  <input
                    type="checkbox"
                    checked={showCulverts}
                    onChange={onToggleCulverts}
                    className="accent-sky-600 dark:accent-sky-400"
                  />
                  {t.layerCulverts}
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-[#a1a5b0]">
                  <input
                    type="checkbox"
                    checked={showIncidents}
                    onChange={onToggleIncidents}
                    className="accent-sky-600 dark:accent-sky-400"
                  />
                  {t.layerIncidents}
                </label>
                {onToggleStations && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-[#a1a5b0]">
                    <input
                      type="checkbox"
                      checked={showStations}
                      onChange={onToggleStations}
                      className="accent-sky-600 dark:accent-sky-400"
                    />
                    {t.layerStations}
                  </label>
                )}
                {onToggleAdminBoundary && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-[#a1a5b0]">
                    <input
                      type="checkbox"
                      checked={showAdminBoundary}
                      onChange={onToggleAdminBoundary}
                      className="accent-teal-600 dark:accent-teal-400"
                    />
                    {t.layerAdminBoundary}
                  </label>
                )}
                {onTogglePermanentWater && (
                  <label className="col-span-2 flex cursor-pointer items-center gap-1.5 text-zinc-700 dark:text-[#a1a5b0]">
                    <input
                      type="checkbox"
                      checked={showPermanentWater}
                      onChange={onTogglePermanentWater}
                      className="accent-sky-700 dark:accent-sky-500"
                    />
                    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm bg-[#0f62a8]" />
                    {t.layerPermanentWater}
                  </label>
                )}
              </div>
            </div>

            {/* Accordion: Sentinel-1 SAR Overlays */}
            <div data-tour-id="dss-layers-sar">
            <AccordionSection
              title={t.sarTitle}
              forceOpenSignal={expandSeq("sar_overlays")}
              badge={overlayMode.startsWith("sar_") ? t.sarActive : t.sarCount(sarOverlays.length)}
            >
              <div className="grid gap-1">
                {sarOverlays.map((sar) => (
                  <button
                    key={sar.id}
                    type="button"
                    aria-pressed={overlayMode === sar.id}
                    onClick={() => onChangeOverlay(sar.id)}
                    className={`rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                      overlayMode === sar.id
                        ? "border-sky-500/60 bg-sky-50 text-sky-900 dark:border-sky-400/50 dark:bg-sky-500/15 dark:text-sky-200"
                        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#0f1114] dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
                    }`}
                  >
                    {sar.label}
                  </button>
                ))}
              </div>
            </AccordionSection>
            </div>
          </>
        )}
      </div>

      <div className="panel-status">
        <span>EPSG:32649</span>
        <span>
          {inferenceTimeMs != null ? `${inferenceTimeMs.toFixed(0)} ms · ` : ""}
          {t.latLabel} {crossSectionLat.toFixed(4)}°N
        </span>
      </div>
    </aside>
  );
}

function AccordionSection({
  title,
  badge,
  forceOpenSignal = 0,
  children,
}: {
  title: string;
  badge?: string;
  forceOpenSignal?: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (forceOpenSignal > 0) setOpen(true);
  }, [forceOpenSignal]);

  return (
    <div className="disclosure">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="disclosure-title"
      >
        <span>{title}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {badge && (
            <span className="text-xs tabular-nums text-[var(--muted)]">
              {badge}
            </span>
          )}
          <ChevronDown className={`h-3.5 w-3.5 text-zinc-500 transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open && (
        <div className="disclosure-body pb-4">
          {children}
        </div>
      )}
    </div>
  );
}

interface SliderProps {
  label: string;
  description?: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  accent: string;
  minHint?: string;
  maxHint?: string;
  onChange: (v: number) => void;
}

function SliderField({
  label,
  description,
  valueText,
  min,
  max,
  step,
  value,
  accent,
  minHint,
  maxHint,
  onChange,
}: SliderProps) {
  return (
    <label className="slider-field">
      <span className="flex items-baseline justify-between gap-2">
        <span>{label}</span>
        <span className="slider-value">{valueText}</span>
      </span>
      {description && <span className="text-xs text-[var(--muted)]">{description}</span>}
      <input
        type="range"
        aria-label={label}
        aria-valuetext={valueText}
        style={{ "--fill": `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`baha-range w-full ${accent}`}
      />
      {(minHint || maxHint) && (
        <span className="flex justify-between text-xs text-[var(--muted)]">
          <span>{minHint}</span>
          <span>{maxHint}</span>
        </span>
      )}
    </label>
  );
}
