import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  BellRing,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  FileText,
  Gauge,
  Globe,
  Home,
  Layers,
  Link2,
  Loader2,
  Moon,
  MoreHorizontal,
  Radio,
  RefreshCw,
  Route,
  ShieldAlert,
  Sun,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BrandLogoMark, BrandWordmark } from "./BrandLogo";
import { UI_TEXT, type UiLang } from "../i18n";
import type {
  FloodIncident,
  LiveConditionsResponse,
  MonitoringStationsResponse,
  OpsSummary,
  PredictFloodResponse,
  SyncStatus,
  UiTheme,
} from "../types/flood";

function playAlertChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };
    playTone(880, now, 0.22);
    playTone(1175, now + 0.24, 0.3);
  } catch {
    // Ignore autoplay/Web Audio restrictions
  }
}

interface Props {
  prediction: PredictFloodResponse | null;
  loading: boolean;
  waitHint?: string | null;
  syncStatus: SyncStatus | null;
  syncing: boolean;
  opsSummary: OpsSummary | null;
  liveConditions: LiveConditionsResponse | null;
  monitoringStations?: MonitoringStationsResponse | null;
  autoLiveMode: boolean;
  liveDataReady: boolean;
  shareAvailable: boolean;
  uiTheme: UiTheme;
  uiLang: UiLang;
  latestOpenIncident?: FloodIncident | null;
  dismissedIncidentId?: number | null;
  onChangeTheme: (theme: UiTheme) => void;
  onChangeLang: (lang: UiLang) => void;
  onToggleAutoLive: () => void;
  onManualSync: () => void;
  onOpenOps: () => void;
  onOpenReport: () => void;
  buildShareLink: () => string;
  onRefreshLive: () => void;
  onSwitchToHome?: () => void;
  onSwitchToCitizen?: () => void;
  onDismissIncident?: (id: number) => void;
  onFlyToIncident?: (inc: FloodIncident) => void;
  onOpenIncidentsTab?: () => void;
}

const ALERT_BADGE_STYLES: Record<string, string> = {
  LEVEL_4_EMERGENCY:
    "text-rose-700 dark:text-rose-300",
  LEVEL_3_WARNING:
    "text-amber-800 dark:text-amber-300",
  LEVEL_2_WATCH:
    "text-sky-800 dark:text-sky-300",
  LEVEL_1_NORMAL:
    "text-emerald-800 dark:text-emerald-300",
};

export function KpiHeaderBar({
  prediction,
  loading,
  waitHint,
  syncStatus,
  syncing,
  opsSummary,
  liveConditions,
  monitoringStations = null,
  autoLiveMode,
  liveDataReady,
  shareAvailable,
  uiTheme,
  uiLang,
  latestOpenIncident,
  dismissedIncidentId,
  onChangeTheme,
  onChangeLang,
  onToggleAutoLive,
  onManualSync,
  onOpenOps,
  onOpenReport,
  buildShareLink,
  onRefreshLive,
  onSwitchToHome,
  onSwitchToCitizen,
  onDismissIncident,
  onFlyToIncident,
  onOpenIncidentsTab,
}: Props) {
  const [kpiExpanded, setKpiExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<"copied" | "manual" | null>(null);
  const shareInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!menuOpen) setShareFeedback(null);
    if (menuOpen && shareFeedback === "manual") {
      shareInput.current?.focus();
      shareInput.current?.select();
    }
  }, [menuOpen, shareFeedback]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("baha_alert_audio_enabled") === "1";
    } catch {
      return false;
    }
  });
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const alertsRef = useRef<HTMLDivElement | null>(null);
  const lastAlertSigRef = useRef<string>("");

  useEffect(() => {
    if (!menuOpen && !kpiExpanded && !alertsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!summaryRef.current?.contains(e.target as Node)) setKpiExpanded(false);
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (alertsRef.current && !alertsRef.current.contains(e.target as Node)) {
        setAlertsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target instanceof Element && e.target.closest("dialog"))) return;
      e.preventDefault();
      const trigger = (menuOpen ? menuRef : alertsOpen ? alertsRef : summaryRef).current?.querySelector<HTMLButtonElement>("button[aria-expanded]");
      trigger?.focus();
      setMenuOpen(false);
      setKpiExpanded(false);
      setAlertsOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuOpen, kpiExpanded, alertsOpen]);

  const t = UI_TEXT[uiLang].header;
  const locale = uiLang === "en" ? "en-US" : "vi-VN";
  const isBusy = syncing || Boolean(syncStatus?.is_rebuilding);
  const alertLevel = prediction?.alert_level ?? "LEVEL_2_WATCH";
  const alertStyle = ALERT_BADGE_STYLES[alertLevel] ?? ALERT_BADGE_STYLES.LEVEL_2_WATCH;
  const formatNumber = (value: number, digits: number) =>
    value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const alertLabel = prediction
    ? uiLang === "vi"
      ? prediction.alert_label_vi
      : UI_TEXT.en.alertLevel[prediction.alert_level]
    : "";

  const alertItems: Array<{ id: string; severity: string; title: string; detail: string }> = [];
  if (opsSummary?.active_telemetry) {
    alertItems.push({
      id: `tel-${opsSummary.active_telemetry.id}`,
      severity: "WARNING",
      title: uiLang === "vi" ? "Công điện xả đập đang bật" : "Active Dam Dispatch",
      detail: `Q = ${opsSummary.active_telemetry.discharge_rate.toLocaleString(locale)} m³/s · ${opsSummary.active_telemetry.source_ref}`,
    });
  }
  if (opsSummary?.active_bulletin) {
    alertItems.push({
      id: `bul-${opsSummary.active_bulletin.id}`,
      severity: "INFO",
      title: opsSummary.active_bulletin.title,
      detail: opsSummary.active_bulletin.message,
    });
  }
  if (latestOpenIncident && latestOpenIncident.severity === "CRITICAL") {
    alertItems.push({
      id: `inc-${latestOpenIncident.id}`,
      severity: "CRITICAL",
      title: `${t.incidentBadge}: ${latestOpenIncident.location_name}`,
      detail: latestOpenIncident.description,
    });
  }
  for (const sa of monitoringStations?.active_station_alerts ?? []) {
    alertItems.push({
      id: `st-${sa.station_id}-${sa.severity}`,
      severity: sa.severity,
      title: sa.name,
      detail: sa.message,
    });
  }

  const criticalSig = alertItems
    .filter((it) => it.severity === "CRITICAL" || it.severity === "WARNING")
    .map((it) => it.id)
    .sort()
    .join("|");

  useEffect(() => {
    if (!criticalSig) {
      lastAlertSigRef.current = "";
      return;
    }
    if (lastAlertSigRef.current && criticalSig !== lastAlertSigRef.current && audioEnabled) {
      playAlertChime();
    }
    lastAlertSigRef.current = criticalSig;
  }, [criticalSig, audioEnabled]);

  const toggleAudio = () => {
    setAudioEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("baha_alert_audio_enabled", next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      if (next) playAlertChime();
      return next;
    });
  };

  const backwaterHigh = Boolean(prediction && prediction.backwater_delta_H_p95_m >= 0.05);
  const thrustHigh = Boolean(prediction && prediction.lateral_thrust_p95_kn_m >= 2.0);
  const roadCritical = Boolean(prediction && prediction.road_impassable_pct >= 15);
  const westP05 = prediction?.delta_H_p05_m ?? 0;
  const eastP05 = prediction?.east_delta_H_p05_m ?? 0;
  const areaDelta = prediction?.inundated_area_delta_km2 ?? 0;
  const hasCustomBarriersActive = Boolean(prediction?.custom_barrier_summary && prediction.custom_barrier_summary.barrier_count > 0);
  const isMitigationMode = Boolean(
    prediction &&
    prediction.infra_state === prediction.compare_baseline &&
    !hasCustomBarriersActive &&
    (westP05 < -0.002 || eastP05 < -0.002 || areaDelta < -0.01)
  );
  const eastDominatesReduction = eastP05 < westP05 - 0.002;
  const primaryDeltaH = isMitigationMode
    ? (eastDominatesReduction ? eastP05 : westP05)
    : (prediction?.backwater_delta_H_p95_m ?? 0);
  const primaryDeltaHShortLabel = isMitigationMode
    ? (eastDominatesReduction ? (uiLang === "vi" ? "Giảm Đông" : "East Drop") : t.deltaHShort)
    : t.deltaHShort;
  const primaryDeltaHKpiLabel = isMitigationMode
    ? (eastDominatesReduction
      ? (uiLang === "vi" ? "Mức giảm ngập phía Đông" : "East Water Drop")
      : (uiLang === "vi" ? "Mức giảm ngập phía Tây" : "West Water Drop"))
    : t.kpiDeltaH;
  const formatSigned = (value: number, digits: number) =>
    `${value >= 0 ? "+" : "−"}${formatNumber(Math.abs(value), digits)}`;
  const stagDelta = isMitigationMode && (prediction?.extra_stagnation_p05_hours ?? 0) < -0.01
    ? (prediction?.extra_stagnation_p05_hours ?? 0)
    : (prediction?.extra_stagnation_p95_hours ?? 0);

  const opsTitle = opsSummary
    ? t.opsTitleSummary(opsSummary.open_incidents_count)
    : t.opsTitleDefault;

  const showIncidentChip = Boolean(latestOpenIncident && latestOpenIncident.id !== dismissedIncidentId);

  return (
    <header className="workspace-header no-print">
      {onSwitchToHome ? (
        <button
          type="button"
          onClick={onSwitchToHome}
          title={uiLang === "vi" ? "Quay về Trang chủ Công trình" : "Back to Project Home"}
          aria-label={uiLang === "vi" ? "BaHa-FloodGuard — Quay về Trang chủ" : "BaHa-FloodGuard — Back to Home"}
          className="brand brand-home-btn"
        >
          <BrandLogoMark size={36} />
          <div>
            <h1><BrandWordmark /></h1>
            <span>{uiLang === "vi" ? "Hạ du sông Ba" : "Lower Ba River"} · v3.1</span>
          </div>
        </button>
      ) : (
        <div className="brand">
          <BrandLogoMark size={36} />
          <div>
            <h1><BrandWordmark /></h1>
            <span>{uiLang === "vi" ? "Hạ du sông Ba" : "Lower Ba River"} · v3.1</span>
          </div>
        </div>
      )}

      <div data-tour-id="dss-kpi-summary" className="summary" ref={summaryRef}>
        <div className="summary-row">
          <div role="status" title={alertLabel} className="model-level">
            <span>
              {uiLang === "vi" ? "Mô phỏng tham khảo" : "Reference simulation"}
              {prediction && loading && waitHint && (
                <span className="ml-1 font-mono text-[11px] text-sky-600 dark:text-sky-400">
                  · {waitHint}
                </span>
              )}
            </span>
            {autoLiveMode && !liveDataReady ? (
              <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {uiLang === "vi" ? "Chưa đủ dữ liệu" : "Insufficient data"}
              </span>
            ) : prediction ? (
              <span className={`level-label ${alertStyle}`}>
                <AlertTriangle aria-hidden="true" />
                {uiLang === "vi" ? "Cấp" : "Level"} {alertLevel.split("_")[1]}
                <span className="level-name"> · {UI_TEXT[uiLang].alertLevel[alertLevel]}</span>
              </span>
            ) : loading ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>{UI_TEXT[uiLang].status.headerComputing}</span>
                {waitHint && <span className="font-mono tabular-nums opacity-80">· {waitHint}</span>}
              </span>
            ) : (
              <span className="text-xs text-[var(--muted)]">
                {autoLiveMode
                  ? (uiLang === "vi" ? "Chờ số liệu mới" : "Waiting for live data")
                  : (uiLang === "vi" ? "Chưa chạy kịch bản" : "Scenario not run")}
              </span>
            )}
          </div>
          <div className="core-metrics">
            <InlineKpi
              label={t.floodedShort}
              value={prediction ? `${formatNumber(prediction.inundated_area_km2, 1)} km²` : "—"}
              loading={loading}
            />
            <InlineKpi
              label={primaryDeltaHShortLabel}
              value={prediction ? `${formatSigned(primaryDeltaH, 3)} m` : "—"}
              tone={
                isMitigationMode
                  ? "text-emerald-700 dark:text-emerald-300"
                  : backwaterHigh
                    ? "text-amber-700 dark:text-amber-300"
                    : undefined
              }
              loading={loading}
            />
            <InlineKpi
              label={t.roadShort}
              value={prediction ? `${formatNumber(prediction.road_impassable_pct, 1)}%` : "—"}
              tone={roadCritical ? "text-rose-700 dark:text-rose-300" : undefined}
              loading={loading}
            />
          </div>

          <button
            type="button"
            onClick={() => setKpiExpanded((v) => !v)}
            aria-expanded={kpiExpanded}
            title={kpiExpanded ? t.collapseKpi : t.expandKpi}
            aria-label={kpiExpanded ? t.collapseKpi : t.expandKpi}
            className="tool-btn summary-toggle"
          >
            {kpiExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Expanded 6-KPI Telemetry Grid */}
        {kpiExpanded && (
          <div className="map-surface kpi-details grid grid-cols-2 sm:grid-cols-3">
            {alertLabel && <p className="col-span-full border-b border-[var(--line)] px-3 py-2 text-xs">{alertLabel}</p>}
            <KpiCell
              icon={<Layers className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a5afbc]" />}
              label={t.kpiArea}
              value={prediction ? formatNumber(prediction.inundated_area_km2, 1) : "—"}
              unit={prediction ? "km²" : undefined}
              sub={
                prediction
                  ? `${t.kpiAreaSub(
                      formatNumber(prediction.max_flood_depth_m, 2),
                      prediction.estimated_exposed_households.toLocaleString(locale)
                    )} · ${t.kpiWaterSep(
                      formatNumber(prediction.permanent_water_inland_km2 ?? 26.82, 2),
                      (prediction.riverbed_sandbar_wet_km2 ?? 0) > 0
                        ? formatNumber(prediction.riverbed_sandbar_wet_km2 ?? 0, 2)
                        : undefined
                    )}`
                  : undefined
              }
              tooltip={prediction?.area_accounting_note_vi}
              loading={loading}
            />
            <KpiCell
              icon={<Activity className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a5afbc]" />}
              label={primaryDeltaHKpiLabel}
              labelTone={
                isMitigationMode
                  ? "text-emerald-700 dark:text-emerald-300"
                  : backwaterHigh
                    ? "text-amber-700 dark:text-amber-300"
                    : undefined
              }
              valueTone={
                isMitigationMode
                  ? "text-emerald-700 dark:text-emerald-300"
                  : backwaterHigh
                    ? "text-amber-700 dark:text-amber-300"
                    : undefined
              }
              statusDot={
                isMitigationMode
                  ? "bg-emerald-500 dark:bg-emerald-400"
                  : backwaterHigh
                    ? "bg-amber-500 dark:bg-amber-400"
                    : undefined
              }
              value={prediction ? formatSigned(primaryDeltaH, 3) : "—"}
              unit={prediction ? "m" : undefined}
              tooltip={uiLang === "vi" ? "Δh mô phỏng theo giả định địa hình và công trình; chưa kiểm chứng độ chính xác đến cm. P95 theo không gian không phải độ tin cậy 95%." : "Simulated Δh depends on terrain and structure assumptions; centimetre accuracy is unverified. Spatial P95 is not 95% confidence."}
              sub={
                prediction
                  ? isMitigationMode
                    ? `${uiLang === "vi" ? "Tây p05" : "West p05"} ${formatSigned(westP05, 3)} · ${uiLang === "vi" ? "Đông p05" : "East p05"} ${formatSigned(eastP05, 3)} · ΔA ${formatSigned(areaDelta, 2)} km²`
                    : prediction.southern_west_strip_p95_delta_H_m != null &&
                      prediction.d8_connected_p95_delta_H_m != null &&
                      prediction.hoa_thinh_commune_p95_delta_H_m != null
                      ? t.kpiFourDomains(
                          `${prediction.southern_west_strip_p95_delta_H_m >= 0 ? "+" : ""}${formatNumber(prediction.southern_west_strip_p95_delta_H_m, 3)}`,
                          `${prediction.d8_connected_p95_delta_H_m >= 0 ? "+" : ""}${formatNumber(prediction.d8_connected_p95_delta_H_m, 3)}`,
                          `${prediction.hoa_thinh_commune_p95_delta_H_m >= 0 ? "+" : ""}${formatNumber(prediction.hoa_thinh_commune_p95_delta_H_m, 3)}`
                        )
                      : t.kpiHoaThinh(`${prediction.hoa_thinh_p95_delta_H_m >= 0 ? "+" : ""}${formatNumber(prediction.hoa_thinh_p95_delta_H_m, 3)}`)
                  : undefined
              }
              loading={loading}
            />
            <KpiCell
              icon={<Clock className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a5afbc]" />}
              label={t.kpiStagnation}
              value={prediction ? formatNumber(prediction.stagnation_p95_hours, 1) : "—"}
              unit={prediction ? t.hoursUnit : undefined}
              sub={
                prediction
                  ? t.kpiExtraStag(formatSigned(stagDelta, 2), prediction.compare_baseline)
                  : undefined
              }
              loading={loading}
            />
            <KpiCell
              icon={<ShieldAlert className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a5afbc]" />}
              label={t.kpiThrust}
              labelTone={thrustHigh ? "text-rose-700 dark:text-rose-300" : undefined}
              valueTone={thrustHigh ? "text-rose-700 dark:text-rose-300" : undefined}
              statusDot={thrustHigh ? "bg-rose-500 dark:bg-rose-400" : undefined}
              value={prediction ? formatNumber(prediction.lateral_thrust_p95_kn_m, 2) : "—"}
              unit={prediction ? "kN/m" : undefined}
              sub={
                prediction
                  ? `${uiLang === "vi" ? "Mở cống" : "Culvert"} ${(prediction.effective_culvert_alpha * 100).toFixed(0)}%`
                  : undefined
              }
              loading={loading}
            />
            <KpiCell
              icon={<Route className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a5afbc]" />}
              label={t.kpiRoad}
              labelTone={roadCritical ? "text-rose-700 dark:text-rose-300" : undefined}
              valueTone={roadCritical ? "text-rose-700 dark:text-rose-300" : undefined}
              statusDot={roadCritical ? "bg-rose-500 dark:bg-rose-400" : undefined}
              value={prediction ? formatNumber(prediction.road_impassable_pct, 1) : "—"}
              unit={prediction ? "%" : undefined}
              sub={prediction ? t.kpiCaution(formatNumber(prediction.road_caution_pct, 1)) : undefined}
              loading={loading}
            />
            <KpiCell
              icon={<Gauge className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a5afbc]" />}
              label={prediction?.engine_mode_used === "lsg_hybrid" ? t.kpiEngineLsg : t.kpiEngineFast}
              value={prediction ? prediction.inference_time_ms.toFixed(0) : "—"}
              unit={prediction ? "ms" : undefined}
              sub={prediction ? t.kpiSpeedup(prediction.speedup_vs_physics.toFixed(0)) : undefined}
              loading={loading}
            />
          </div>
        )}
      </div>

      {/* Top-Center: Compact Open Incident Chip on wide screens when an incident from Telegram/field is open */}
      {showIncidentChip && latestOpenIncident && (
        <div className="hidden min-w-0 max-w-sm items-center gap-2 text-xs min-[1680px]:flex">
          <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />
          <span
            title={`${t.incidentBadge} · ${latestOpenIncident.location_name}`}
            className="truncate font-medium text-zinc-900 dark:text-[#ededef]"
          >
            {t.incidentBadge} · {latestOpenIncident.location_name}
          </span>
          {onFlyToIncident && (
            <button
              type="button"
              onClick={() => onFlyToIncident(latestOpenIncident)}
              className="shrink-0 rounded-md border border-zinc-200 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#1a1d23] dark:text-[#ededef] dark:hover:bg-[#232730]"
            >
              {t.flyTo}
            </button>
          )}
          {onOpenIncidentsTab && (
            <button
              type="button"
              onClick={onOpenIncidentsTab}
              className="shrink-0 rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500"
            >
              {t.view}
            </button>
          )}
          {onDismissIncident && (
            <button
              type="button"
              onClick={() => onDismissIncident(latestOpenIncident.id)}
              title={t.hideNotice}
              aria-label={t.hideNotice}
              className="shrink-0 rounded p-0.5 text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-[#a1a5b0] dark:hover:bg-[#232730] dark:hover:text-[#ededef]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Top-Right: Auto-Live Toggle + Ops + Menu ⋯ + VI/EN + Light/Dark */}
      <div className="header-actions">
        {(() => {
          const activeTel = opsSummary?.active_telemetry;
          const hasEvn = Boolean(liveConditions?.evn_scada?.available);
          const isGlofas = !activeTel && !hasEvn && liveConditions?.source_mode === "live_open_meteo";
          const srcLabel = activeTel
            ? (uiLang === "vi" ? "Công điện" : "Dispatch")
            : hasEvn
              ? (uiLang === "vi" ? "Xả đập EVN" : "EVN Dams")
              : isGlofas
                ? (uiLang === "vi" ? "GloFAS (dự phòng mô phỏng sông)" : "GloFAS (fallback river model)")
                : t.fallback;
          const syncedTime = liveConditions?.fetched_at
            ? new Date(liveConditions.fetched_at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
            : "—";
          const btnTitle = `${autoLiveMode ? t.autoLiveTitleOn : t.autoLiveTitleOff} (${srcLabel} · ${syncedTime})`;
          return (
            <button
              data-tour-id="dss-autolive-btn"
              type="button"
              aria-pressed={autoLiveMode}
              onClick={onToggleAutoLive}
              title={btnTitle}
              aria-label={btnTitle}
              className={`tool-btn ops-btn text-xs ${
                autoLiveMode
                  ? isGlofas
                    ? "border-amber-500/45 bg-amber-50/75 text-amber-900 dark:border-amber-400/35 dark:bg-amber-500/10 dark:text-amber-200"
                    : "border-emerald-500/40 bg-emerald-50/70 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/10 dark:text-emerald-200"
                  : "text-zinc-600 dark:text-[#a1a5b0]"
              }`}
            >
              <span
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                  autoLiveMode ? (isGlofas ? "bg-amber-500" : "bg-emerald-500") : "bg-amber-500"
                }`}
              />
              <span className="hidden sm:inline">{autoLiveMode ? t.autoLiveOn : t.autoLivePaused}</span>
              {autoLiveMode && !activeTel && (hasEvn || isGlofas) && (
                <span
                  className={`hidden rounded px-1 py-0.5 font-mono text-[10px] font-semibold md:inline ${
                    hasEvn
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                      : "bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200"
                  }`}
                >
                  {hasEvn ? "EVN" : "GloFAS"}
                </span>
              )}
            </button>
          );
        })()}

        {onSwitchToHome && (
          <button
            type="button"
            onClick={onSwitchToHome}
            title={uiLang === "vi" ? "Quay về Trang chủ Công trình" : "Back to Project Home"}
            aria-label={uiLang === "vi" ? "Trang chủ" : "Home"}
            className="tool-btn ops-btn"
          >
            <Home className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
            <span className="hidden xl:inline">{uiLang === "vi" ? "Trang chủ" : "Home"}</span>
          </button>
        )}

        {onSwitchToCitizen && (
          <button
            data-tour-id="dss-citizen-btn"
            type="button"
            onClick={onSwitchToCitizen}
            title={t.citizenModeTitle}
            aria-label={t.citizenModeTitle}
            className="tool-btn ops-btn"
          >
            <Users className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
            <span className="hidden xl:inline">{t.citizenMode}</span>
          </button>
        )}

        <div data-tour-id="dss-alerts-btn" ref={alertsRef} className="relative">
          <button
            type="button"
            onClick={() => setAlertsOpen((v) => !v)}
            aria-expanded={alertsOpen}
            title={t.alertsTitle}
            aria-label={t.alertsTitle}
            className="tool-btn relative"
          >
            {alertItems.some((it) => it.severity === "CRITICAL") ? (
              <BellRing className="h-4 w-4 text-rose-500" />
            ) : (
              <Bell className="h-4 w-4" />
            )}
            {alertItems.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[10px] font-bold text-white">
                {alertItems.length}
              </span>
            )}
          </button>
          {alertsOpen && (
            <div className="map-surface absolute right-0 top-11 z-40 max-h-[calc(100dvh-72px)] w-80 max-w-[calc(100vw-24px)] overflow-y-auto p-2.5 text-xs">
              <div className="mb-2 flex items-center justify-between border-b border-[var(--line)] pb-1.5">
                <span className="font-semibold">{t.alertsTitle}</span>
                <button
                  type="button"
                  onClick={toggleAudio}
                  title={audioEnabled ? t.audioOn : t.audioOff}
                  aria-label={audioEnabled ? t.audioOn : t.audioOff}
                  className="inline-flex items-center gap-1 rounded border border-[var(--line)] px-1.5 py-0.5 text-[11px] hover:bg-[var(--subtle)]"
                >
                  {audioEnabled ? <Volume2 className="h-3.5 w-3.5 text-emerald-500" /> : <VolumeX className="h-3.5 w-3.5 text-[var(--muted)]" />}
                  <span>{audioEnabled ? "ON" : "OFF"}</span>
                </button>
              </div>
              {alertItems.length === 0 ? (
                <p className="py-3 text-center text-[var(--muted)]">{t.noAlerts}</p>
              ) : (
                <div className="space-y-1.5">
                  {alertItems.map((it) => (
                    <div
                      key={it.id}
                      className={`rounded-md border p-2 ${
                        it.severity === "CRITICAL"
                          ? "border-rose-300 bg-rose-50/70 dark:border-rose-500/40 dark:bg-rose-950/25"
                          : it.severity === "WARNING"
                            ? "border-amber-300 bg-amber-50/70 dark:border-amber-500/40 dark:bg-amber-950/25"
                            : "border-[var(--line)] bg-[var(--subtle)]"
                      }`}
                    >
                      <div className="font-semibold">{it.title}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-[var(--muted)]">{it.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          data-tour-id="dss-ops-btn"
          type="button"
          onClick={onOpenOps}
          title={opsTitle}
          aria-label={opsTitle}
          className="tool-btn ops-btn"
        >
          <ClipboardList className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a1a5b0]" />
          <span className="hidden sm:inline">{t.ops}</span>
          {opsSummary && opsSummary.open_incidents_count > 0 && (
            <span className="font-mono text-xs text-rose-700 dark:text-rose-300">
              {opsSummary.open_incidents_count}
            </span>
          )}
        </button>

        {/* System Menu (⋯): Report, Share, Sync, Live Refresh */}
        <div data-tour-id="dss-menu-btn" ref={menuRef} className="relative order-last">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            title={t.menuTitle}
            aria-label={t.menuTitle}
            className="tool-btn relative"
          >
            {isBusy ? (
              <RefreshCw className="h-4 w-4 animate-spin text-sky-500" />
            ) : (
              <MoreHorizontal className="h-4 w-4" />
            )}
          </button>

          {menuOpen && (
            <div className="map-surface absolute right-0 top-11 z-40 max-h-[calc(100dvh-72px)] w-72 max-w-[calc(100vw-24px)] overflow-y-auto p-1 text-[13px]">
              <button
                type="button"
                disabled={!prediction || loading}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenReport();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-zinc-800 transition-colors hover:bg-zinc-100 dark:text-[#ededef] dark:hover:bg-[#232730]"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a1a5b0]" />
                <span>{t.report}</span>
              </button>

              <button
                type="button"
                disabled={!shareAvailable}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(buildShareLink());
                    setShareFeedback("copied");
                  } catch {
                    setShareFeedback("manual");
                  }
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-zinc-800 transition-colors hover:bg-zinc-100 dark:text-[#ededef] dark:hover:bg-[#232730]"
              >
                <span className="flex items-center gap-2">
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a1a5b0]" />
                  <span>{t.share}</span>
                </span>
              </button>
              {!shareAvailable && <p className="px-2.5 pb-2 text-xs text-[var(--muted)]">{t.shareUnavailable}</p>}
              {shareAvailable && shareFeedback === "copied" && <p role="status" className="px-2.5 pb-2 text-xs">{t.copied}</p>}
              {shareAvailable && shareFeedback === "manual" && (
                <label className="block px-2.5 pb-2 text-xs">
                  {t.copyManually}
                  <input ref={shareInput} readOnly value={buildShareLink()} onFocus={(event) => event.target.select()}
                    className="mt-1 w-full rounded border border-[var(--line)] bg-[var(--subtle)] p-2" />
                </label>
              )}

              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setMenuOpen(false);
                  onManualSync();
                }}
                title={
                  syncStatus
                    ? `${t.sync} (${syncStatus.watched_files_count} files · ${syncStatus.last_sync_mode})`
                    : t.sync
                }
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-zinc-800 transition-colors hover:bg-zinc-100 disabled:opacity-60 dark:text-[#ededef] dark:hover:bg-[#232730]"
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className={`h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#a1a5b0] ${isBusy ? "animate-spin text-sky-500" : ""}`} />
                  <span>{isBusy ? t.syncing : t.sync}</span>
                </span>
                <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-zinc-600 dark:border-white/[0.08] dark:bg-[#1a1d23] dark:text-[#a1a5b0]">
                  v{syncStatus?.data_version ?? 1}
                </span>
              </button>

              <div className="my-1 border-t border-zinc-200/80 dark:border-white/[0.08]" />

              <button
                type="button"
                onClick={() => {
                  onRefreshLive();
                  setMenuOpen(false);
                }}
                title={
                  liveConditions
                    ? `${liveConditions.provider} | Cung Son: ${liveConditions.glofas_cung_son_m3s} m³/s`
                    : t.refreshGlofas
                }
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
              >
                <span className="flex items-center gap-2">
                  <Radio className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>{t.refreshGlofas}</span>
                </span>
                <span className="font-mono text-[11px] font-medium tabular-nums text-zinc-900 dark:text-[#ededef]">
                  {liveConditions?.source_mode === "live_open_meteo"
                    ? `${liveConditions.evn_scada?.available ? "EVN " : "GloFAS "}${(liveConditions.effective_discharge_m3s ?? liveConditions.glofas_cung_son_m3s).toFixed(0)} m³/s`
                    : t.fallback}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Standalone Language Toggle (VI / EN) */}
        <button
          type="button"
          onClick={() => onChangeLang(uiLang === "vi" ? "en" : "vi")}
          title={t.langTitle}
          aria-label={t.langTitle}
          className="tool-btn"
        >
          <Globe className="hidden sm:block" />
          <span className="font-mono text-[13px]">{t.langCode}</span>
        </button>

        {/* Standalone Light / Dark Theme Toggle */}
        <button
          type="button"
          onClick={() => onChangeTheme(uiTheme === "dark" ? "light" : "dark")}
          title={uiTheme === "dark" ? t.switchToLight : t.switchToDark}
          aria-label={uiTheme === "dark" ? t.switchToLight : t.switchToDark}
          className="tool-btn"
        >
          {uiTheme === "dark" ? <Sun /> : <Moon />}
        </button>
      </div>
    </header>
  );
}

function InlineKpi({
  label,
  value,
  tone,
  loading,
}: {
  label: string;
  value: string;
  tone?: string;
  loading?: boolean;
}) {
  return (
    <div className="metric">
      <span>{label}</span>
      <span
        className={`font-mono font-semibold tabular-nums ${
          loading ? "opacity-50" : tone ?? "text-zinc-900 dark:text-[#ededef]"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

interface KpiCellProps {
  icon: React.ReactNode;
  label: string;
  labelTone?: string;
  value: string;
  valueTone?: string;
  unit?: string;
  sub?: string;
  tooltip?: string;
  statusDot?: string;
  loading?: boolean;
}

function KpiCell({
  icon,
  label,
  labelTone,
  value,
  valueTone,
  unit,
  sub,
  tooltip,
  statusDot,
  loading,
}: KpiCellProps) {
  return (
    <div className="flex min-w-0 flex-col justify-between px-3 py-2 transition-colors">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {icon}
          <span
            className={`text-xs font-medium ${
              labelTone ?? "text-zinc-600 dark:text-[#a1a5b0]"
            }`}
          >
            {label}
          </span>
        </div>
        {statusDot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDot}`} />}
      </div>
      <div className="mt-1 flex min-w-0 flex-col gap-1">
        <span
          className={`shrink-0 font-mono text-sm font-semibold leading-tight tabular-nums ${
            loading ? "opacity-50" : valueTone ?? "text-zinc-900 dark:text-[#ededef]"
          }`}
        >
          {value}
          {unit && (
            <span className="ml-1 font-sans text-xs font-normal text-[var(--muted)]">{unit}</span>
          )}
        </span>
        {sub && (
          <span
            title={tooltip || sub}
            className="text-xs tabular-nums text-[var(--muted)]"
          >
            {sub}
          </span>
        )}
      </div>
    </div>
  );
}
