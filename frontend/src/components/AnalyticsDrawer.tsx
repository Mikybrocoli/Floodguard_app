import { useCallback, useEffect, useState } from "react";
import { BarChart3, Brain, Cpu, Loader2, Maximize2, Minimize2, Route, TrendingUp, X } from "lucide-react";
import { UI_TEXT, type UiLang } from "../i18n";
import { getPaper2Predictability, postForecastEnvelope } from "../services/api";
import type {
  ForecastEnvelopeResponse,
  InfraState,
  LiveConditionsResponse,
  MetadataResponse,
  Paper2PredictabilitySummary,
  PredictFloodResponse,
  ShapExplainResponse,
} from "../types/flood";

interface Props {
  uiLang: UiLang;
  open: boolean;
  prediction: PredictFloodResponse | null;
  metadata: MetadataResponse | null;
  shap: ShapExplainResponse | null;
  liveConditions?: LiveConditionsResponse | null;
  dischargeRate?: number;
  rainfall24h?: number;
  tideLevel?: number;
  infraState?: InfraState;
  culvertAlpha?: number;
  activeRetrofitDesign: string | null;
  onApplyParetoDesign: (designId: string) => void;
  onApplyForecastQ?: (qBalance24h: number) => void;
  onClose: () => void;
}

type TabId = "transect" | "forecast_p2" | "shap_did" | "roads_pareto" | "validation_gaps";

export function AnalyticsDrawer({
  uiLang,
  open,
  prediction,
  metadata,
  shap,
  liveConditions = null,
  dischargeRate = 2525.6,
  rainfall24h = 155,
  tideLevel = 1.5,
  infraState = "S2",
  culvertAlpha = 0.06,
  activeRetrofitDesign,
  onApplyParetoDesign,
  onApplyForecastQ,
  onClose,
}: Props) {
  const [tab, setTab] = useState<TabId>("transect");
  const [shapEra, setShapEra] = useState<"2025" | "2021">("2025");
  const [drawerSize, setDrawerSize] = useState<"normal" | "expanded">("normal");

  if (!open) return null;

  const t = UI_TEXT[uiLang].analytics;
  const heightClass =
    drawerSize === "expanded" ? "expanded" : "normal";

  return (
    <section
      className={`no-print analytics ${heightClass}`}
      aria-label={UI_TEXT[uiLang].dock.analytics}
    >
      <div className="analytics-head">
        <select
          className="min-w-0 rounded-md border border-[var(--line)] bg-[var(--subtle)] p-2 text-xs lg:hidden"
          aria-label={UI_TEXT[uiLang].dock.analytics}
          value={tab}
          onChange={(event) => setTab(event.target.value as TabId)}
        >
          <option value="transect">{t.tabTransect}</option>
          <option value="forecast_p2">{t.tabForecast}</option>
          <option value="shap_did">{t.tabShapDid}</option>
          <option value="roads_pareto">{t.tabRoadsPareto}</option>
          <option value="validation_gaps">{t.tabValidation}</option>
        </select>
        <div className="hidden gap-1 lg:flex">
          <TabBtn
            active={tab === "transect"}
            onClick={() => setTab("transect")}
            icon={<BarChart3 className="h-3.5 w-3.5" />}
          >
            {t.tabTransect}
          </TabBtn>
          <TabBtn
            active={tab === "forecast_p2"}
            onClick={() => setTab("forecast_p2")}
            icon={<TrendingUp className="h-3.5 w-3.5" />}
          >
            {t.tabForecast}
          </TabBtn>
          <TabBtn
            active={tab === "shap_did"}
            onClick={() => setTab("shap_did")}
            icon={<Brain className="h-3.5 w-3.5" />}
          >
            {t.tabShapDid}
          </TabBtn>
          <TabBtn
            active={tab === "roads_pareto"}
            onClick={() => setTab("roads_pareto")}
            icon={<Route className="h-3.5 w-3.5" />}
          >
            {t.tabRoadsPareto}
          </TabBtn>
          <TabBtn
            active={tab === "validation_gaps"}
            onClick={() => setTab("validation_gaps")}
            icon={<Cpu className="h-3.5 w-3.5" />}
          >
            {t.tabValidation}
          </TabBtn>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {tab === "shap_did" && (
            <div className="flex rounded-md border border-zinc-200 bg-zinc-100 p-0.5 text-xs dark:border-white/[0.08] dark:bg-[#14161a]">
              <button
                type="button"
                onClick={() => setShapEra("2025")}
                className={`rounded px-2 py-0.5 font-medium ${
                  shapEra === "2025"
                    ? "bg-white text-zinc-900 ring-1 ring-zinc-200 dark:bg-[#232730] dark:text-[#ededef] dark:ring-0"
                    : "text-zinc-600 dark:text-[#a5afbc]"
                }`}
              >
                <span className="hidden sm:inline">{t.era2025}</span><span className="sm:hidden">2025</span>
              </button>
              <button
                type="button"
                onClick={() => setShapEra("2021")}
                className={`rounded px-2 py-0.5 font-medium ${
                  shapEra === "2021"
                    ? "bg-white text-zinc-900 ring-1 ring-zinc-200 dark:bg-[#232730] dark:text-[#ededef] dark:ring-0"
                    : "text-zinc-600 dark:text-[#a5afbc]"
                }`}
              >
                <span className="hidden sm:inline">{t.era2021}</span><span className="sm:hidden">2021</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setDrawerSize((s) => (s === "expanded" ? "normal" : "expanded"))}
            title={drawerSize === "expanded" ? t.restoreTitle : t.expandTitle}
            aria-label={drawerSize === "expanded" ? t.restoreTitle : t.expandTitle}
            className="rounded-md border border-zinc-200/80 bg-white/80 p-1 text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-white/[0.08] dark:bg-[#14161a] dark:text-[#a1a5b0] dark:hover:bg-[#232730] dark:hover:text-[#ededef]"
          >
            {drawerSize === "expanded" ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title={t.closeTitle}
            aria-label={t.closeTitle}
            className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-[#a1a5b0] dark:hover:bg-[#232730] dark:hover:text-[#ededef]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div key={tab} className="min-h-0 flex-1 overflow-auto px-3 py-2 sm:px-5">
        {tab === "transect" && (
          <div className="h-full min-h-[232px]">
            <TransectChart uiLang={uiLang} prediction={prediction} />
          </div>
        )}
        {tab === "forecast_p2" && (
          <ForecastEnvelopeView
            uiLang={uiLang}
            liveConditions={liveConditions}
            dischargeRate={dischargeRate}
            rainfall24h={rainfall24h}
            tideLevel={tideLevel}
            infraState={infraState}
            culvertAlpha={culvertAlpha}
            onApplyForecastQ={onApplyForecastQ}
          />
        )}
        {tab === "shap_did" && <ShapAndDidView uiLang={uiLang} shap={shap} metadata={metadata} era={shapEra} />}
        {tab === "roads_pareto" && (
          <RoadsAndParetoView
            uiLang={uiLang}
            prediction={prediction}
            metadata={metadata}
            activeRetrofitDesign={activeRetrofitDesign}
            onApplyParetoDesign={onApplyParetoDesign}
          />
        )}
        {tab === "validation_gaps" && <ValidationAndGapsView uiLang={uiLang} metadata={metadata} />}
      </div>
    </section>
  );
}

function TabBtn({
  active,
  onClick,
  icon,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="tool-btn"
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

function TransectChart({
  uiLang,
  prediction,
}: {
  uiLang: UiLang;
  prediction: PredictFloodResponse | null;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const t = UI_TEXT[uiLang].analytics;
  const [{ width: W, height: H }, setPlotSize] = useState({ width: 640, height: 180 });
  // Match the SVG coordinates to CSS pixels to keep axis text legible in both drawer sizes.
  const measurePlot = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setPlotSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (!prediction || prediction.cross_section.points.length < 2) {
    return (
      <div className="flex h-full items-center justify-center rounded border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-[#1E293B] dark:bg-[#070D19] dark:text-slate-400">
        {t.transectLoading}
      </div>
    );
  }
  const pts = prediction.cross_section.points;
  const padL = 52;
  const padR = 14;
  const padT = 14;
  const padB = 28;

  const ys = pts.flatMap((p) => [p.ground_m, p.stage_active_m, p.stage_base_m]);
  const yMin = Math.floor(Math.min(...ys));
  const yMax = Math.ceil(Math.max(...ys, yMin + 4));

  const xScale = (i: number) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const yScale = (v: number) => H - padB - ((v - yMin) / Math.max(yMax - yMin, 1)) * (H - padT - padB);

  const groundArea = [
    `M ${xScale(0)} ${H - padB}`,
    ...pts.map((p, i) => `L ${xScale(i).toFixed(1)} ${yScale(p.ground_m).toFixed(1)}`),
    `L ${xScale(pts.length - 1)} ${H - padB} Z`,
  ].join(" ");

  const backwaterBand = [
    ...pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xScale(i).toFixed(1)} ${yScale(Math.max(p.stage_active_m, p.stage_base_m)).toFixed(1)}`),
    ...pts
      .slice()
      .reverse()
      .map((p, revIdx) => {
        const i = pts.length - 1 - revIdx;
        return `L ${xScale(i).toFixed(1)} ${yScale(p.stage_base_m).toFixed(1)}`;
      }),
    "Z",
  ].join(" ");

  const lineBase = pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xScale(i).toFixed(1)} ${yScale(p.stage_base_m).toFixed(1)}`)
    .join(" ");
  const lineActive = pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xScale(i).toFixed(1)} ${yScale(p.stage_active_m).toFixed(1)}`)
    .join(" ");

  const ctIdx = pts.findIndex((p) => p.is_ct01);
  const qlIdx = pts.findIndex((p) => p.is_ql1a);
  const hp = hoverIdx !== null && pts[hoverIdx] ? pts[hoverIdx] : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
        <span className="font-medium">
          {t.transectTitle} · A–A′
          <span className="ml-2 font-mono text-[var(--muted)]">{prediction.cross_section.latitude_deg.toFixed(4)}°N</span>
        </span>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="w-5 border-t-2 border-dashed border-[var(--chart-base)]" />
            {t.baselineLegend} {prediction.compare_baseline}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-5 border-t-2 border-[var(--chart-scenario)]" />
            {t.scenarioLegend} {prediction.infra_state}
          </span>
        </div>
        <span className="font-medium text-[var(--chart-scenario)]">
          {t.peakDeltaH} {prediction.cross_section.max_delta_h_m >= 0 ? "+" : ""}{prediction.cross_section.max_delta_h_m.toFixed(3)} m
        </span>
      </div>

      <div ref={measurePlot} className="relative min-h-0 flex-1">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${t.transectTitle} · ${prediction.infra_state} / ${prediction.compare_baseline}`}
          onPointerLeave={() => setHoverIdx(null)}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * W;
            const norm = Math.min(1, Math.max(0, (relX - padL) / (W - padL - padR)));
            setHoverIdx(Math.round(norm * (pts.length - 1)));
          }}
          className="absolute inset-0 h-full w-full cursor-crosshair"
        >
          {[0, 0.33, 0.66, 1].map((tVal) => {
            const val = yMin + tVal * (yMax - yMin);
            const y = yScale(val);
            return (
              <g key={tVal}>
                <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <text x={padL - 5} y={y + 3} textAnchor="end" fill="var(--chart-text)" fontSize="12">
                  {val.toFixed(1)}m
                </text>
              </g>
            );
          })}

          <path d={backwaterBand} fill="var(--chart-scenario)" opacity={0.18} />
          <path d={groundArea} fill="var(--chart-ground)" opacity={0.55} />
          <path d={lineBase} fill="none" stroke="var(--chart-base)" strokeWidth="2" strokeDasharray="5 3" />
          <path d={lineActive} fill="none" stroke="var(--chart-scenario)" strokeWidth="2" />

          {ctIdx >= 0 && (
            <g>
              <line
                x1={xScale(ctIdx)}
                x2={xScale(ctIdx)}
                y1={padT}
                y2={H - padB}
                stroke="#ef4444"
                strokeWidth="1.6"
                strokeDasharray="2 2"
              />
              <text x={xScale(ctIdx) + 4} y={padT + 10} fill="#ef4444" fontSize="12" fontWeight="500">
                CT.01
              </text>
            </g>
          )}
          {qlIdx >= 0 && (
            <g>
              <line
                x1={xScale(qlIdx)}
                x2={xScale(qlIdx)}
                y1={padT}
                y2={H - padB}
                stroke="#d97706"
                strokeWidth="1.3"
                strokeDasharray="2 2"
              />
              <text x={xScale(qlIdx) + 4} y={padT + 22} fill="#d97706" fontSize="12" fontWeight="500">
                QL.1A
              </text>
            </g>
          )}

          {hoverIdx !== null && hp && (
            <g>
              <line x1={xScale(hoverIdx)} x2={xScale(hoverIdx)} y1={padT} y2={H - padB} stroke="#06b6d4" strokeWidth="1" />
              <circle cx={xScale(hoverIdx)} cy={yScale(hp.stage_active_m)} r="3.5" fill="var(--chart-scenario)" stroke="#fff" strokeWidth="1" />
            </g>
          )}

          <text x={padL + 4} y={H - 6} fill="var(--chart-text)" fontSize="12">
            {W > 520 ? t.westAxis : uiLang === "vi" ? "← Tây" : "← West"}
          </text>
          <text x={W - padR} y={H - 6} textAnchor="end" fill="var(--chart-text)" fontSize="12">
            {W > 520 ? t.eastAxis : uiLang === "vi" ? "Đông →" : "East →"}
          </text>
        </svg>

        {hp && (
          <div className="pointer-events-none absolute right-2 top-2 max-w-[95%] rounded border border-slate-300 bg-white/95 px-2 py-1 font-mono text-xs text-slate-800 shadow-md dark:border-slate-700 dark:bg-slate-950/90 dark:text-slate-200">
            <b>{hp.lon.toFixed(4)}°E</b> ({hp.signed_dist_km >= 0 ? `${t.westDist} ${hp.signed_dist_km.toFixed(2)}` : `${t.eastDist} ${Math.abs(hp.signed_dist_km).toFixed(2)}`}km) • {t.groundLabel} {hp.ground_m}m • {prediction.infra_state} {hp.stage_active_m}m • ΔH{" "}
            <b className="text-rose-600 dark:text-rose-300">
              {hp.delta_h_m >= 0 ? "+" : ""}
              {hp.delta_h_m.toFixed(3)}m
            </b>
          </div>
        )}
      </div>
    </div>
  );
}

function ForecastEnvelopeView({
  uiLang,
  liveConditions,
  dischargeRate,
  rainfall24h,
  tideLevel,
  infraState,
  culvertAlpha,
  onApplyForecastQ,
}: {
  uiLang: UiLang;
  liveConditions: LiveConditionsResponse | null;
  dischargeRate: number;
  rainfall24h: number;
  tideLevel: number;
  infraState: InfraState;
  culvertAlpha: number;
  onApplyForecastQ?: (qBalance24h: number) => void;
}) {
  const [summary, setSummary] = useState<Paper2PredictabilitySummary | null>(null);
  const [envelope, setEnvelope] = useState<ForecastEnvelopeResponse | null>(null);
  const [metric, setMetric] = useState<"q" | "area">("q");
  const [trend, setTrend] = useState<number>(0);
  const [scadaLag, setScadaLag] = useState<number>(1);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    getPaper2Predictability(ctrl.signal).then(setSummary).catch(() => {});
    return () => ctrl.abort();
  }, []);

  const evn = liveConditions?.evn_scada;
  const sbhRel = evn?.available && evn.sbh?.sum_qx_m3s != null ? evn.sbh.sum_qx_m3s : Math.round(dischargeRate * 0.85);
  const shRel = evn?.available && evn.song_hinh?.sum_qx_m3s != null ? evn.song_hinh.sum_qx_m3s : Math.round(dischargeRate * 0.15);
  const sbhIn = evn?.available && evn.sbh?.qve_m3s != null ? evn.sbh.qve_m3s : sbhRel;
  const shIn = evn?.available && evn.song_hinh?.qve_m3s != null ? evn.song_hinh.qve_m3s : shRel;

  const runForecast = useCallback(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setErr(null);
    postForecastEnvelope(
      {
        sbh_release_m3s: sbhRel,
        sh_release_m3s: shRel,
        sbh_inflow_m3s: sbhIn,
        sh_inflow_m3s: shIn,
        inflow_trend_m3s_per_h: trend,
        rainfall_24h: rainfall24h,
        tide_level: tideLevel,
        infra_state: infraState,
        culvert_alpha: culvertAlpha,
        scada_lag_h: scadaLag,
      },
      ctrl.signal
    )
      .then(setEnvelope)
      .catch((e: Error) => {
        if (e.name !== "AbortError") setErr(e.message);
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [sbhRel, shRel, sbhIn, shIn, trend, rainfall24h, tideLevel, infraState, culvertAlpha, scadaLag]);

  useEffect(() => {
    return runForecast();
  }, [runForecast]);

  const pts = envelope?.horizons ?? [];
  const W = 540;
  const H = 175;
  const padL = 52;
  const padR = 18;
  const padT = 16;
  const padB = 26;
  const vals = pts.flatMap((p) =>
    metric === "q"
      ? [p.hold_q_m3s, p.trend_q_m3s, p.balance_q_m3s]
      : [p.hold_area_km2, p.trend_area_km2, p.balance_area_km2]
  );
  const vMin = vals.length ? Math.max(0, Math.min(...vals) * 0.85) : 0;
  const vMax = vals.length ? Math.max(vMin + 10, Math.max(...vals) * 1.12) : 100;
  const xS = (lead: number) => padL + ((lead - 1) / 23) * (W - padL - padR);
  const yS = (v: number) => H - padB - ((v - vMin) / Math.max(vMax - vMin, 1e-6)) * (H - padT - padB);
  const buildPath = (fn: (p: (typeof pts)[number]) => number) =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xS(p.lead_h).toFixed(1)} ${yS(fn(p)).toFixed(1)}`).join(" ");
  const bandPath =
    pts.length >= 2
      ? [
          ...pts.map((p, i) =>
            `${i === 0 ? "M" : "L"} ${xS(p.lead_h).toFixed(1)} ${yS(Math.max(metric === "q" ? p.hold_q_m3s : p.hold_area_km2, metric === "q" ? p.balance_q_m3s : p.balance_area_km2)).toFixed(1)}`
          ),
          ...pts
            .slice()
            .reverse()
            .map((p) =>
              `L ${xS(p.lead_h).toFixed(1)} ${yS(Math.min(metric === "q" ? p.hold_q_m3s : p.hold_area_km2, metric === "q" ? p.balance_q_m3s : p.balance_area_km2)).toFixed(1)}`
            ),
          "Z",
        ].join(" ")
      : "";
  const bal24Q = pts.length ? pts[pts.length - 1].balance_q_m3s : null;
  const subzones = (liveConditions?.subzones_8 ?? []).slice().sort((a, b) => b.rain_last_24h_mm - a.rain_last_24h_mm);

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      <div className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold">
            {uiLang === "vi" ? "Dải dự báo 1–24 giờ (Hold / Trend / Balance)" : "1–24h Forecast Envelope (Hold / Trend / Balance)"}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={scadaLag}
              onChange={(e) => setScadaLag(Number(e.target.value))}
              aria-label="SCADA lag"
              className="rounded border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5 font-mono text-[11px]"
            >
              {[0, 1, 2, 3].map((l) => (
                <option key={l} value={l}>
                  lag {l}h
                </option>
              ))}
            </select>
            <select
              value={trend}
              onChange={(e) => setTrend(Number(e.target.value))}
              aria-label="Inflow trend"
              className="rounded border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5 font-mono text-[11px]"
            >
              <option value={-250}>−250 m³/s/h</option>
              <option value={0}>0 m³/s/h</option>
              <option value={250}>+250 m³/s/h</option>
              <option value={600}>+600 m³/s/h</option>
            </select>
            <div className="flex rounded border border-[var(--line)] bg-[var(--panel)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMetric("q")}
                className={`rounded px-1.5 py-0.5 ${metric === "q" ? "bg-sky-600 text-white" : ""}`}
              >
                Q (m³/s)
              </button>
              <button
                type="button"
                onClick={() => setMetric("area")}
                className={`rounded px-1.5 py-0.5 ${metric === "area" ? "bg-sky-600 text-white" : ""}`}
              >
                km²
              </button>
            </div>
          </div>
        </div>

        {loading && !envelope ? (
          <div className="flex h-40 items-center justify-center gap-2 text-xs text-[var(--muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{uiLang === "vi" ? "Đang tính dải dự báo 1–24h..." : "Computing 1–24h envelope..."}</span>
          </div>
        ) : err ? (
          <div className="rounded border border-rose-300 bg-rose-50 p-2 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">{err}</div>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full">
            <rect x={xS(1)} y={padT} width={Math.max(1, xS(2) - xS(1))} height={H - padT - padB} fill="#10b981" opacity={0.08} />
            <rect x={xS(2)} y={padT} width={xS(12) - xS(2)} height={H - padT - padB} fill="#0ea5e9" opacity={0.07} />
            <rect x={xS(12)} y={padT} width={xS(24) - xS(12)} height={H - padT - padB} fill="#f59e0b" opacity={0.07} />
            {[0, 0.5, 1].map((f) => {
              const v = vMin + f * (vMax - vMin);
              const y = yS(v);
              return (
                <g key={f}>
                  <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                  <text x={padL - 5} y={y + 3} textAnchor="end" fill="var(--chart-text)" fontSize="10">
                    {metric === "q" ? Math.round(v) : v.toFixed(1)}
                  </text>
                </g>
              );
            })}
            {bandPath && <path d={bandPath} fill="#0ea5e9" opacity={0.18} />}
            <path d={buildPath((p) => (metric === "q" ? p.hold_q_m3s : p.hold_area_km2))} fill="none" stroke="#64748b" strokeWidth="1.8" strokeDasharray="4 3" />
            <path d={buildPath((p) => (metric === "q" ? p.trend_q_m3s : p.trend_area_km2))} fill="none" stroke="#f59e0b" strokeWidth="2" />
            <path d={buildPath((p) => (metric === "q" ? p.balance_q_m3s : p.balance_area_km2))} fill="none" stroke="#0ea5e9" strokeWidth="2.2" />
            {pts.map((p) => (
              <g key={p.lead_h}>
                <circle cx={xS(p.lead_h)} cy={yS(metric === "q" ? p.balance_q_m3s : p.balance_area_km2)} r="3" fill="#0ea5e9" />
                <text x={xS(p.lead_h)} y={H - 8} textAnchor="middle" fill="var(--chart-text)" fontSize="10">
                  +{p.lead_h}h
                </text>
              </g>
            ))}
          </svg>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-3">
            <span className="text-slate-500">--- Hold</span>
            <span className="text-amber-600 dark:text-amber-300">— Trend</span>
            <span className="text-sky-600 dark:text-sky-300">— Balance</span>
          </div>
          {bal24Q != null && onApplyForecastQ && (
            <button
              type="button"
              onClick={() => onApplyForecastQ(bal24Q)}
              className="rounded border border-sky-500/50 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-100 dark:bg-sky-500/15 dark:text-sky-200"
            >
              {uiLang === "vi" ? `Áp dụng Balance 24h (${Math.round(bal24Q)} m³/s)` : `Apply 24h Balance (${Math.round(bal24Q)} m³/s)`}
            </button>
          )}
        </div>

        {envelope && (
          <div className="rounded border border-amber-300/70 bg-amber-50/80 px-2 py-1.5 text-[11px] text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
            {envelope.nwp_latency_warning_vi}
          </div>
        )}
      </div>

      <div className="space-y-2 lg:col-span-5">
        {summary && (
          <div className="rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 text-[11px]">
            <div className="mb-1 flex items-center justify-between font-semibold">
              <span>{uiLang === "vi" ? "3 chặng dự báo (Bài 2)" : "3 Predictability Regimes (Paper 2)"}</span>
              <span className="font-mono text-amber-600 dark:text-amber-300">
                ECMWF {summary.s3_nwp_latency.w6_lag48_median_h.toFixed(1)}–{summary.s3_nwp_latency.w7_lag48_median_h.toFixed(1)}h (max {summary.s3_nwp_latency.w7_lag48_max_h.toFixed(1)}h)
              </span>
            </div>
            <div className="space-y-1 text-[var(--muted)]">
              {summary.regimes.map((r) => (
                <div key={r.id}>
                  <b className="text-[var(--popup-text)]">{r.horizon_h}:</b> {r.summary_vi}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2 text-[11px]">
          <div className="mb-1 font-semibold">
            {uiLang === "vi" ? "Mưa 8 tiểu vùng (4 thượng nguồn · 4 hạ du)" : "8 Rainfall Subzones (4 Upstream · 4 Downstream)"}
          </div>
          {subzones.length === 0 ? (
            <div className="text-[var(--muted)]">{uiLang === "vi" ? "Chưa có dữ liệu mưa 8 vùng." : "No 8-zone data yet."}</div>
          ) : (
            <table className="w-full text-left">
              <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                <tr>
                  <th className="py-0.5">{uiLang === "vi" ? "Vùng" : "Subzone"}</th>
                  <th className="text-right">{uiLang === "vi" ? "24h qua" : "Past 24h"}</th>
                  <th className="text-right">{uiLang === "vi" ? "24h tới" : "Next 24h"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {subzones.map((sz) => (
                  <tr key={sz.id}>
                    <td className="py-0.5">
                      {sz.name}{" "}
                      <span className="text-[10px] text-[var(--muted)]">
                        ({sz.zone_group === "upstream" ? (uiLang === "vi" ? "TN" : "US") : (uiLang === "vi" ? "HD" : "DS")})
                      </span>
                    </td>
                    <td className="text-right font-mono tabular-nums">{sz.rain_last_24h_mm.toFixed(1)}</td>
                    <td className="text-right font-mono tabular-nums">{sz.rain_next_24h_mm.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function ParetoDesignTable({
  uiLang,
  metadata,
  activeRetrofitDesign,
  currentInfraState,
  onApplyParetoDesign,
}: {
  uiLang: UiLang;
  metadata: MetadataResponse | null;
  activeRetrofitDesign: string | null;
  currentInfraState: string;
  onApplyParetoDesign: (designId: string) => void;
}) {
  const t = UI_TEXT[uiLang].analytics;

  if (!metadata) {
    return (
      <div className="flex h-full items-center justify-center rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500 dark:border-[#1E293B] dark:bg-[#070D19] dark:text-slate-400">
        {t.paretoLoading}
      </div>
    );
  }

  const c12 = metadata.culvert_12h_warmstart?.part1_12h_q18133 ?? [];
  const c125 = metadata.culvert_12h_warmstart?.part2_125h_warmstart_verification ?? [];
  const c125Map = new Map(c125.map((r) => [r.design, r]));

  if (c12.length > 0) {
    return (
      <div className="flex h-full min-h-0 flex-col rounded-lg border border-zinc-200/90 bg-zinc-50/70 p-2.5 dark:border-white/[0.08] dark:bg-[#0f1114]">
        <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2 text-xs">
          <span className="truncate font-medium text-zinc-900 dark:text-[#ededef]">
            {uiLang === "vi" ? "Sàng lọc cống đồng bộ 12h & 125,61h (4 vùng)" : "Harmonized 12h & 125.61h Culvert Screening (4 Domains)"}
          </span>
          <span className="shrink-0 font-mono text-[11px] text-[var(--muted)]">
            Q=18.133 m³/s
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-zinc-200 bg-zinc-100/95 text-zinc-600 dark:border-white/[0.08] dark:bg-[#14161a] dark:text-[#a5afbc]">
              <tr>
                <th className="py-1 pr-1.5 font-medium">{t.paretoColDesign}</th>
                <th className="py-1 pr-1.5 text-right font-medium">+m</th>
                <th className="py-1 pr-1.5 text-right font-medium">{uiLang === "vi" ? "Tây 5km" : "West 5km"}</th>
                <th className="py-1 pr-1.5 text-right font-medium">{uiLang === "vi" ? "Dải Nam" : "South Strip"}</th>
                <th className="py-1 pr-1.5 text-right font-medium">{uiLang === "vi" ? "D8 Tây" : "D8 West"}</th>
                <th className="py-1 pr-1.5 text-right font-medium">{uiLang === "vi" ? "Xã HT" : "HT Comm."}</th>
                <th className="py-1 text-right font-medium">{t.paretoColAction}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200/80 dark:divide-white/[0.06]">
              {c12.map((p) => {
                const isUniform = p.design.startsWith("uniform_");
                const isDefaultBaselineActive =
                  p.design === "P-01" && activeRetrofitDesign === null && currentInfraState === "S2";
                const isExplicitActive = activeRetrofitDesign === p.design;
                const isActive = isExplicitActive || isDefaultBaselineActive;
                const w125 = c125Map.get(p.design);
                const westCm = p.zones.west_5km?.p95_dh_cm ?? 0;
                const west125 = w125?.zones.west_5km?.peak_inst_p95_dh_cm;
                return (
                  <tr key={p.design} className={isActive ? "bg-sky-50/70 dark:bg-sky-500/10" : isUniform ? "opacity-80" : ""}>
                    <td className="py-1 pr-1.5 font-medium text-zinc-900 dark:text-[#ededef]">
                      <span className="font-mono">{p.design.replace("uniform_", "Uni ")}</span>
                      {p.design === "P-02" && (
                        <span className="ml-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">· ~2×</span>
                      )}
                      {p.design === "P-04" && (
                        <span className="ml-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                          {uiLang === "vi" ? "· Nam" : "· South"}
                        </span>
                      )}
                    </td>
                    <td className="py-1 pr-1.5 text-right font-mono tabular-nums text-[var(--muted)]">
                      {p.added_span_m.toFixed(0)}
                    </td>
                    <td className="py-1 pr-1.5 text-right font-mono tabular-nums">
                      {westCm.toFixed(1)}cm{west125 != null ? <span className="text-[10px] text-[var(--muted)]"> ({west125.toFixed(1)})</span> : null}
                    </td>
                    <td className="py-1 pr-1.5 text-right font-mono tabular-nums">
                      {(p.zones.southern_west_strip?.p95_dh_cm ?? 0).toFixed(1)}cm
                    </td>
                    <td className="py-1 pr-1.5 text-right font-mono tabular-nums">
                      {(p.zones.d8_connected_W?.p95_dh_cm ?? 0).toFixed(1)}cm
                    </td>
                    <td className="py-1 pr-1.5 text-right font-mono tabular-nums text-[var(--muted)]">
                      {(p.zones.hoa_thinh_commune?.p95_dh_cm ?? 0).toFixed(2)}cm
                    </td>
                    <td className="py-1 text-right">
                      <button
                        type="button"
                        onClick={() => onApplyParetoDesign(p.design)}
                        className={`rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                          isActive
                            ? "bg-zinc-900 text-white dark:bg-[#ededef] dark:text-zinc-950"
                            : "border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#1a1d23] dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
                        }`}
                      >
                        {isExplicitActive ? t.paretoActive : isDefaultBaselineActive ? t.paretoBaseline : t.paretoApply}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const allDesigns = metadata.gap_e_pareto_front.all_verified_150m_designs;
  const paretoIds = new Set(metadata.gap_e_pareto_front.pareto_optimal_150m_front.map((x) => x.design_id));

  return (
    <div className="flex h-full min-h-0 flex-col rounded-lg border border-zinc-200/90 bg-zinc-50/70 p-2.5 dark:border-white/[0.08] dark:bg-[#0f1114]">
      <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2 text-xs">
        <span className="truncate font-medium text-zinc-900 dark:text-[#ededef]">
          {t.paretoTitle}
        </span>
        <span className="shrink-0 font-mono text-xs tabular-nums text-zinc-500 dark:text-[#a1a5b0]">
          30m: +{metadata.gap_c_nested_30m.max_delta_H_CT01_30m_m} m
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 border-b border-zinc-200 bg-zinc-100/95 text-zinc-600 dark:border-white/[0.08] dark:bg-[#14161a] dark:text-[#a5afbc]">
            <tr>
              <th className="py-1 pr-2 font-medium">{t.paretoColDesign}</th>
              <th className="py-1 pr-2 font-medium">{t.paretoColSegments}</th>
              <th className="py-1 pr-2 text-right font-medium">{t.paretoColOpening}</th>
              <th className="py-1 pr-2 text-right font-medium">{t.paretoColDeltaH}</th>
              <th className="py-1 text-right font-medium">{t.paretoColAction}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200/80 dark:divide-white/[0.06]">
            {allDesigns.map((p) => {
              const isPareto = paretoIds.has(p.design_id);
              const isDefaultBaselineActive =
                p.design_id === "P-01" && activeRetrofitDesign === null && currentInfraState === "S2";
              const isExplicitActive = activeRetrofitDesign === p.design_id;
              const isActive = isExplicitActive || isDefaultBaselineActive;

              return (
                <tr key={p.design_id} className={isActive ? "bg-sky-50/70 dark:bg-sky-500/10" : ""}>
                  <td className="py-1 pr-2 font-medium text-zinc-900 dark:text-[#ededef]">
                    <span className="font-mono">{p.design_id}</span>
                    {p.design_id === "P-03" ? (
                      <span className="ml-1.5 text-xs font-normal text-sky-700 dark:text-sky-300">
                        {uiLang === "vi" ? "· Dải Tây Nam" : "· South Strip"}
                      </span>
                    ) : isPareto ? (
                      <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-[#a5afbc]">
                        · Pareto
                      </span>
                    ) : null}
                  </td>
                  <td className="py-1 pr-2 font-mono tabular-nums text-zinc-700 dark:text-[#a1a5b0]">
                    {p.seg_alphas.map((a) => `${(a * 100).toFixed(1)}%`).join(" / ")}
                  </td>
                  <td className="py-1 pr-2 text-right font-mono tabular-nums text-zinc-700 dark:text-[#a1a5b0]">
                    +{p.equivalent_added_opening_m.toFixed(0)} m
                  </td>
                  <td className="py-1 pr-2 text-right font-mono font-medium tabular-nums text-zinc-900 dark:text-[#ededef]">
                    +{p.west_p95_delta_H_CT01_m.toFixed(3)} m
                  </td>
                  <td className="py-1 text-right">
                    <button
                      type="button"
                      onClick={() => onApplyParetoDesign(p.design_id)}
                      className={`rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                        isActive
                          ? "bg-zinc-900 text-white dark:bg-[#ededef] dark:text-zinc-950"
                          : "border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-[#1a1d23] dark:text-[#a1a5b0] dark:hover:bg-[#232730]"
                      }`}
                    >
                      {isExplicitActive ? t.paretoActive : isDefaultBaselineActive ? t.paretoBaseline : t.paretoApply}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ShapAndDidView({
  uiLang,
  shap,
  metadata,
  era,
}: {
  uiLang: UiLang;
  shap: ShapExplainResponse | null;
  metadata: MetadataResponse | null;
  era: "2025" | "2021";
}) {
  const t = UI_TEXT[uiLang].analytics;

  if (!shap || !metadata) {
    return <div className="text-xs text-slate-500 dark:text-slate-400">{t.shapLoading}</div>;
  }
  const eraObj = era === "2025" ? shap.era_2025_post_ct01 : shap.era_2021_pre_ct01;
  const infraSet = new Set(["West_Expressway_Shadow", "West_QL1A_Shadow", "Culvert_Bridge_Density"]);
  const didRows = metadata.did_stratification.filter((r) => r.elevation_band_m !== "15.0-20.0");

  const rtcDid = metadata.corrected_rtc_audit?.did_valid ?? [];
  const sep = metadata.ct01_separation_audit;
  const olsM2 = sep?.linear_redundancy_ols?.m2_terrain_plus_pre_infra_12;
  const m3MinusM2 = sep?.within_2025_contrasts?.M3_minus_M2;
  const physZ = sep?.physics_2d_3zone_all_fp;

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            {era === "2025" ? t.shapTitle2025 : t.shapTitle2021}
          </span>
          <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-xs font-bold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
            {t.shapInfraShare} {eraObj.grouped_pct.transport_infrastructure_and_culverts_pct.toFixed(2)}%
          </span>
        </div>
        <div className="space-y-1">
          {eraObj.ranking.slice(0, 7).map((r) => {
            const isInfra = infraSet.has(r.feature);
            return (
              <div key={r.feature} className="flex items-center gap-2 text-xs">
                <span
                  className={`w-40 truncate ${
                    isInfra ? "font-bold text-rose-700 dark:text-rose-300" : "text-slate-700 dark:text-slate-300"
                  }`}
                >
                  {r.feature}
                </span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className={`h-full rounded-full ${isInfra ? "bg-rose-500" : "bg-sky-500"}`}
                    style={{ width: `${Math.min(100, r.importance_pct * 4)}%` }}
                  />
                </div>
                <span className="w-11 text-right font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                  {r.importance_pct.toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
        {sep && (
          <div className="mt-2.5 rounded border border-amber-300/70 bg-amber-50/70 p-2 text-[11px] text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <b>{uiLang === "vi" ? "Kiểm toán tách biệt CT.01 vs QL.1A (Bài 1):" : "CT.01 vs QL.1A Separability Audit (Paper 1):"}</b>{" "}
            {olsM2
              ? uiLang === "vi"
                ? `R²=${(olsM2.r2_linear * 100).toFixed(1)}% (VIF=${olsM2.vif.toFixed(2)}) trùng địa hình/hạ tầng cũ; `
                : `R²=${(olsM2.r2_linear * 100).toFixed(1)}% (VIF=${olsM2.vif.toFixed(2)}) collinear with terrain/pre-infra; `
              : ""}
            {m3MinusM2?.delta_auc
              ? uiLang === "vi"
                ? `trong năm 2025 ΔAUC=+${m3MinusM2.delta_auc.point.toFixed(4)} (p=${m3MinusM2.delta_auc.p_value.toFixed(3)}). `
                : `within 2025 ΔAUC=+${m3MinusM2.delta_auc.point.toFixed(4)} (p=${m3MinusM2.delta_auc.p_value.toFixed(3)}). `
              : ""}
            {physZ?.Zone_M?.ql1a_S1_minus_S0_12h && physZ?.Zone_W?.ct01_S2_minus_S1_12h
              ? uiLang === "vi"
                ? `Vật lý 2D 12h: Zone M QL.1A p95=+${physZ.Zone_M.ql1a_S1_minus_S0_12h.p95_dh_m?.toFixed(3)} m · Zone W CT.01 p95=+${physZ.Zone_W.ct01_S2_minus_S1_12h.p95_dh_m?.toFixed(3)} m.`
                : `2D Physics 12h: Zone M QL.1A p95=+${physZ.Zone_M.ql1a_S1_minus_S0_12h.p95_dh_m?.toFixed(3)} m · Zone W CT.01 p95=+${physZ.Zone_W.ct01_S2_minus_S1_12h.p95_dh_m?.toFixed(3)} m.`
              : ""}
          </div>
        )}
      </div>

      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            {rtcDid.length > 0
              ? uiLang === "vi" ? "Kiểm toán DiD RTC (có giả dược 2021−2020)" : "RTC DiD Audit (incl. 2021−2020 Placebo)"
              : t.didTitle}
          </span>
          <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            CT.01: +{(metadata.corrected_rtc_audit?.dry_season?.net_db ?? metadata.ct01_radar_construction.net_embankment_backscatter_shift_db).toFixed(2)} dB
          </span>
        </div>
        {rtcDid.length > 0 ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
              <tr>
                <th className="py-1">{t.didColBand}</th>
                <th className="text-right">{uiLang === "vi" ? "Giả dược 21−20" : "Placebo 21−20"}</th>
                <th className="text-right">2025 vs 2021</th>
                <th className="text-right">{uiLang === "vi" ? "2025 vs 5 trận" : "2025 vs 5 events"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
              {rtcDid.map((d) => (
                <tr key={d.band_label}>
                  <td className="py-1 font-medium">{d.band_label}</td>
                  <td className="text-right font-mono tabular-nums text-amber-700 dark:text-amber-300">
                    {d.placebo ? `${d.placebo.point_pp >= 0 ? "+" : ""}${d.placebo.point_pp.toFixed(2)} pp` : "—"}
                  </td>
                  <td className="text-right font-mono tabular-nums">
                    {d.vs_2021 ? `${d.vs_2021.point_pp >= 0 ? "+" : ""}${d.vs_2021.point_pp.toFixed(2)} pp` : "—"}
                  </td>
                  <td className="text-right font-mono tabular-nums">
                    {d.vs_five ? `${d.vs_five.point_pp >= 0 ? "+" : ""}${d.vs_five.point_pp.toFixed(2)} pp` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
              <tr>
                <th className="py-1">{t.didColBand}</th>
                <th>{t.didColPre}</th>
                <th>{t.didColPost}</th>
                <th className="text-right">{t.didColCausal}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
              {didRows.map((d) => (
                <tr key={d.elevation_band_m}>
                  <td className="py-1 font-medium text-slate-800 dark:text-slate-200">{d.elevation_band_m} m</td>
                  <td className="font-mono tabular-nums text-slate-700 dark:text-slate-300">+{d.gap_pre_pp.toFixed(2)} pp</td>
                  <td className="font-mono tabular-nums text-slate-700 dark:text-slate-300">+{d.gap_post2025_pp.toFixed(2)} pp</td>
                  <td
                    className={`text-right font-mono font-bold tabular-nums ${
                      d.did_pp > 0.5 ? "text-rose-600 dark:text-rose-400" : "text-slate-500 dark:text-slate-400"
                    }`}
                  >
                    {d.did_pp >= 0 ? "+" : ""}
                    {d.did_pp.toFixed(2)} pp {d.did_p_value < 1e-6 ? "***" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function RoadsAndParetoView({
  uiLang,
  prediction,
  metadata,
  activeRetrofitDesign,
  onApplyParetoDesign,
}: {
  uiLang: UiLang;
  prediction: PredictFloodResponse | null;
  metadata: MetadataResponse | null;
  activeRetrofitDesign: string | null;
  onApplyParetoDesign: (designId: string) => void;
}) {
  if (!prediction || !metadata) return null;
  const t = UI_TEXT[uiLang].analytics;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.roadsTitle}
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
            <tr>
              <th className="py-1">{t.roadsColSeg}</th>
              <th>{t.roadsColStatus}</th>
              <th className="text-right">{t.roadsColDepth}</th>
              <th className="text-right">{t.roadsColCutoff}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
            {prediction.cut_off_segments.map((s) => (
              <tr key={s.segment_name}>
                <td className="py-1 text-slate-800 dark:text-slate-200">{s.segment_name}</td>
                <td>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-xs font-bold ${
                      s.status === "IMPASSABLE"
                        ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                        : s.status === "CAUTION"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                    }`}
                  >
                    {s.status}
                  </span>
                </td>
                <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {s.max_depth_m.toFixed(2)} m
                </td>
                <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-200">
                  {s.impassable_pct.toFixed(1)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ParetoDesignTable
        uiLang={uiLang}
        metadata={metadata}
        activeRetrofitDesign={activeRetrofitDesign}
        currentInfraState={prediction.infra_state}
        onApplyParetoDesign={onApplyParetoDesign}
      />
    </div>
  );
}

function ValidationAndGapsView({
  uiLang,
  metadata,
}: {
  uiLang: UiLang;
  metadata: MetadataResponse | null;
}) {
  if (!metadata) return null;
  const t = UI_TEXT[uiLang].analytics;
  const bench = metadata.surrogate_benchmark;
  const models = Object.keys(bench);
  const gapA = metadata.gap_a_culvert_sensitivity;
  const sarSeq = metadata.nov2025_multitemporal_sar;

  const lsgV3 = metadata.lsg_v3_benchmark;
  const wcAgg = metadata.worldcover_vpmc_audit?.worldcover_aggregated_breakdown;
  const rtcTimeline = metadata.corrected_rtc_audit?.timeline;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {lsgV3?.regime_a_unseen36_12h
            ? uiLang === "vi" ? "LSG-v3 (300 m nạo vét, 12h) — Regime A–D" : "LSG-v3 (carved 300 m, 12h) — Regimes A–D"
            : t.valBenchTitle}
        </div>
        {lsgV3?.regime_d_strict_zero_s2_ood_12h ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
              <tr>
                <th className="py-1">{uiLang === "vi" ? "Chế độ / Mô hình" : "Regime / Model"}</th>
                <th className="text-right">NSE</th>
                <th className="text-right">CSI</th>
                <th className="text-right">ΔH%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
              {[
                { label: "A: Unseen 36 (LSG-v3)", m: lsgV3.regime_a_unseen36_12h?.LSG_v3_Carved300_LightGBM },
                { label: "B: Q>9500 OOD (LSG-v3)", m: lsgV3.regime_b_discharge_ood_gt9500_12h?.LSG_v3_Carved300_LightGBM },
                { label: "C: Nov 2025 18.133", m: lsgV3.regime_c_exact_nov2025_18133_12h?.LSG_v3_Carved300_LightGBM },
                { label: "D: Zero-S2 (LSG-v3)", m: lsgV3.regime_d_strict_zero_s2_ood_12h?.LSG_v3_Carved300_LightGBM },
                { label: "D: Zero-S2 (Pure_Code)", m: lsgV3.regime_d_strict_zero_s2_ood_12h?.Pure_Code_LightGBM },
                { label: "D: Zero-S2 (Pure_Geom)", m: lsgV3.regime_d_strict_zero_s2_ood_12h?.Pure_Geometry_LightGBM },
              ].map((row) =>
                row.m ? (
                  <tr key={row.label} className={row.label.includes("Zero-S2 (LSG-v3)") ? "bg-emerald-50/60 font-semibold dark:bg-emerald-500/10" : ""}>
                    <td className="py-1">{row.label}</td>
                    <td className="text-right font-mono tabular-nums">{row.m.nse_all.toFixed(4)}</td>
                    <td className="text-right font-mono tabular-nums">{row.m.csi_015m.toFixed(3)}</td>
                    <td className="text-right font-mono tabular-nums">
                      {row.m.s2_minus_s1_recovery_pct != null ? `${row.m.s2_minus_s1_recovery_pct.toFixed(1)}%` : "—"}
                    </td>
                  </tr>
                ) : null
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
              <tr>
                <th className="py-1">{t.valColModel}</th>
                <th className="text-right">MAE</th>
                <th className="text-right">NSE</th>
                <th className="text-right">CSI</th>
                <th className="text-right">{t.valColLatency}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
              {models.map((m) => (
                <tr key={m}>
                  <td className="py-1 font-medium text-slate-800 dark:text-slate-200">{m.replace("_Physics_Guided_", " ")}</td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{bench[m].mae_m?.toFixed(4)}m</td>
                  <td className="text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-300">{bench[m].nse?.toFixed(3)}</td>
                  <td className="text-right font-mono tabular-nums text-sky-700 dark:text-sky-300">{bench[m].csi_015m?.toFixed(3)}</td>
                  <td className="text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">{bench[m].total_latency_ms?.toFixed(0)}ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {lsgV3?.metadata?.coarse_grid_ablation_nov2025 && (
          <div className="mt-2 rounded border border-violet-300 bg-violet-50 p-1.5 text-[11px] text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200">
            {uiLang === "vi" ? "600 m cũ" : "Legacy 600 m"}: NSE={lsgV3.metadata.coarse_grid_ablation_nov2025.legacy_600m_uncarved?.nse} (ΔH {lsgV3.metadata.coarse_grid_ablation_nov2025.legacy_600m_uncarved?.recovery_pct}%) →{" "}
            <b>
              {uiLang === "vi" ? "300 m nạo vét" : "Carved 300 m"}: NSE={lsgV3.metadata.coarse_grid_ablation_nov2025.carved_300m_continuity?.nse} ({lsgV3.metadata.coarse_grid_ablation_nov2025.carved_300m_continuity?.recovery_pct}%)
            </b>
          </div>
        )}
      </div>

      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {wcAgg
            ? uiLang === "vi" ? "Phân tầng CSI theo lớp phủ WorldCover" : "CSI Stratified by WorldCover Class"
            : t.valGapATitle}
        </div>
        {wcAgg ? (
          <>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
                <tr>
                  <th className="py-1">{uiLang === "vi" ? "Lớp phủ" : "Land Cover"}</th>
                  <th className="text-right">CSI</th>
                  <th className="text-right">POD</th>
                  <th className="text-right">{uiLang === "vi" ? "Tỷ trọng FP" : "FP Share"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
                {[
                  ["All_Valid_RTC", uiLang === "vi" ? "Toàn miền RTC" : "All Valid RTC"],
                  ["Open_SAR_30_40_60", "Open-SAR (30/40/60)"],
                  ["Cropland_Only_40", uiLang === "vi" ? "Đất trồng (40)" : "Cropland (40)"],
                  ["Occluded_Canopy_Urban_10_50", uiLang === "vi" ? "Che khuất (10+50)" : "Occluded (10+50)"],
                ].map(([k, lbl]) => {
                  const row = wcAgg[k];
                  return row ? (
                    <tr key={k}>
                      <td className="py-1">{lbl}</td>
                      <td className="text-right font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-300">{row.csi.toFixed(4)}</td>
                      <td className="text-right font-mono tabular-nums">{row.pod.toFixed(3)}</td>
                      <td className="text-right font-mono tabular-nums">{row.share_of_total_fp_pct.toFixed(1)}%</td>
                    </tr>
                  ) : null;
                })}
              </tbody>
            </table>
            <div className="mt-2 rounded border border-sky-300/70 bg-sky-50/70 p-1.5 text-[11px] text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
              {uiLang === "vi" ? (
                <>
                  Vùng tán cây &amp; đô thị che khuất radar tạo ra <b>{(wcAgg.Occluded_Canopy_Urban_10_50?.share_of_total_fp_pct ?? 44.74).toFixed(2).replace(".", ",")}%</b> báo động giả; trên đất trống <b>Open-SAR</b> CSI tăng lên <b>{(wcAgg.Open_SAR_30_40_60?.csi ?? 0.4132).toFixed(4).replace(".", ",")}</b>.
                </>
              ) : (
                <>
                  Canopy &amp; urban radar occlusion accounts for <b>{(wcAgg.Occluded_Canopy_Urban_10_50?.share_of_total_fp_pct ?? 44.74).toFixed(2)}%</b> of false positives; on open <b>Open-SAR</b> surfaces CSI rises to <b>{(wcAgg.Open_SAR_30_40_60?.csi ?? 0.4132).toFixed(4)}</b>.
                </>
              )}
            </div>
          </>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
              <tr>
                <th className="py-1">{t.valColRegime}</th>
                <th className="text-right">{t.valColWest}</th>
                <th className="text-right">{t.valColHoaThinh}</th>
                <th className="text-right">{t.valColExtraStag}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
              {gapA.map((r) => (
                <tr key={r.culvert_alpha}>
                  <td className="py-1 text-slate-800 dark:text-slate-200">{r.regime_label}</td>
                  <td className="text-right font-mono tabular-nums text-rose-700 dark:text-rose-300">+{r.west_p95_delta_H_CT01_m.toFixed(3)}m</td>
                  <td className="text-right font-mono tabular-nums text-amber-700 dark:text-amber-300">+{r.hoa_thinh_p95_delta_H_CT01_m.toFixed(3)}m</td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">+{r.west_p95_extra_stagnation_h.toFixed(2)}h</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {rtcTimeline
            ? uiLang === "vi" ? "Chuỗi Sentinel-1 RTC hiệu chuẩn 11/2025" : "Calibrated Nov 2025 Sentinel-1 RTC Series"
            : t.valSarTitle}
        </div>
        {rtcTimeline ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
              <tr>
                <th className="py-1">{uiLang === "vi" ? "Ngày" : "Date"}</th>
                <th className="text-right">{uiLang === "vi" ? "Toàn cảnh RTC" : "Full RTC"}</th>
                <th className="text-right">{uiLang === "vi" ? "Xã Hòa Thịnh" : "Hoa Thinh Comm."}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
              {Object.entries(rtcTimeline).map(([dKey, val]) => (
                <tr key={dKey}>
                  <td className="py-1 font-mono">{dKey.slice(6, 8)}/{dKey.slice(4, 6)}/{dKey.slice(0, 4)}</td>
                  <td className="text-right font-mono font-semibold tabular-nums text-cyan-700 dark:text-cyan-300">{val.observed_km2.toFixed(2)} km²</td>
                  <td className="text-right font-mono tabular-nums">{val.commune_observed_km2.toFixed(2)} km²</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
              <tr>
                <th className="py-1">{t.valColDate}</th>
                <th className="text-right">{t.valColTotal}</th>
                <th className="text-right">{t.valColWestEast}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
              {sarSeq.map((s) => (
                <tr key={s.date_ict}>
                  <td className="py-1 font-mono text-slate-800 dark:text-slate-200">{s.date_ict.slice(0, 16)}</td>
                  <td className="text-right font-mono font-bold tabular-nums text-cyan-700 dark:text-cyan-300">{s.flooded_area_km2.toFixed(2)} km²</td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{s.west_ct01_0_4km_flooded_km2.toFixed(1)} / {s.east_ct01_0_4km_flooded_km2.toFixed(1)} km²</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="mt-2 rounded border border-orange-300 bg-orange-50 p-1.5 text-[11px] text-orange-900 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-200">
          {metadata.corrected_rtc_audit?.shared_wet_21_and_28_km2 != null
            ? uiLang === "vi"
              ? `Ngập chung cả 21/11 & 28/11: ${metadata.corrected_rtc_audit.shared_wet_21_and_28_km2.toFixed(2)} km² · `
              : `Persistent wet on both 21 & 28 Nov: ${metadata.corrected_rtc_audit.shared_wet_21_and_28_km2.toFixed(2)} km² · `
            : ""}
          {t.val30mNote} max = <b className="font-mono">+{metadata.gap_c_nested_30m.max_delta_H_CT01_30m_m}m</b>
        </div>
      </div>
    </div>
  );
}
