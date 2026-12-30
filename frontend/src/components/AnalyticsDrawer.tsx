import { useCallback, useEffect, useId, useState } from "react";
import { BarChart3, Loader2, Maximize2, Minimize2, Route, ShieldCheck, TrendingUp, X } from "lucide-react";
import {
  UI_TEXT,
  friendlyFiroStrategyLabel,
  friendlyLayerSummary,
  friendlyPortfolioLabel,
  friendlyRiskTransferKey,
  type UiLang,
} from "../i18n";
import { IS_PAPER1_ONLY, getPaper2DefensePortfolios, getPaper2Predictability, postForecastEnvelope } from "../services/api";
import type {
  ForecastEnvelopeResponse,
  LiveConditionsResponse,
  Paper2DefensePortfolioItem,
  Paper2DefensePortfolioSummary,
  Paper2PredictabilitySummary,
  PredictFloodRequest,
  PredictFloodResponse,
} from "../types/flood";

type ForecastScenario = Omit<PredictFloodRequest, "discharge_rate" | "cross_section_lat">;

interface Props {
  uiLang: UiLang;
  open: boolean;
  prediction: PredictFloodResponse | null;
  liveConditions?: LiveConditionsResponse | null;
  dischargeRate?: number;
  forecastScenario: ForecastScenario;
  isD00BaselineActive?: boolean;
  activeRetrofitDesign: string | null;
  onApplyPaper2Portfolio?: (item: Paper2DefensePortfolioItem) => void;
  onApplyForecastQ?: (qBalance24h: number) => void;
  requestedTab?: { tab: AnalyticsTabId; seq: number } | null;
  tutorialTargetId?: string | null;
  onClose: () => void;
}

export type AnalyticsTabId = "transect" | "forecast_p2" | "defense_p2" | "roads";

export function AnalyticsDrawer({
  uiLang,
  open,
  prediction,
  liveConditions = null,
  dischargeRate = 2525.6,
  forecastScenario,
  isD00BaselineActive = false,
  activeRetrofitDesign,
  onApplyPaper2Portfolio,
  onApplyForecastQ,
  requestedTab = null,
  tutorialTargetId = null,
  onClose,
}: Props) {
  const [tab, setTab] = useState<AnalyticsTabId>("transect");
  const [drawerSize, setDrawerSize] = useState<"normal" | "expanded">("normal");

  useEffect(() => {
    if (requestedTab) setTab(requestedTab.tab);
  }, [requestedTab]);

  if (!open) return null;

  const t = UI_TEXT[uiLang].analytics;
  const heightClass =
    drawerSize === "expanded" ? "expanded" : "normal";

  return (
    <section
      data-tour-id="dss-analytics-drawer"
      className={`no-print analytics ${heightClass}`}
      aria-label={UI_TEXT[uiLang].dock.analytics}
    >
      <div data-tour-id="dss-analytics-tabs" className="analytics-head">
        <select
          className="min-w-0 rounded-md border border-[var(--line)] bg-[var(--subtle)] p-2 text-xs lg:hidden"
          aria-label={UI_TEXT[uiLang].dock.analytics}
          value={tab}
          onChange={(event) => setTab(event.target.value as AnalyticsTabId)}
        >
          <option value="transect">{t.tabTransect}</option>
          {!IS_PAPER1_ONLY && (
            <>
              <option value="forecast_p2">{t.tabForecast}</option>
              <option value="defense_p2">{t.tabDefenseCba}</option>
            </>
          )}
          <option value="roads">{t.tabRoadsPareto}</option>
        </select>
        <div className="hidden gap-1 lg:flex">
          <TabBtn
            active={tab === "transect"}
            onClick={() => setTab("transect")}
            icon={<BarChart3 className="h-3.5 w-3.5" />}
          >
            {t.tabTransect}
          </TabBtn>
          {!IS_PAPER1_ONLY && (
            <>
              <TabBtn
                active={tab === "forecast_p2"}
                onClick={() => setTab("forecast_p2")}
                icon={<TrendingUp className="h-3.5 w-3.5" />}
              >
                {t.tabForecast}
              </TabBtn>
              <TabBtn
                active={tab === "defense_p2"}
                onClick={() => setTab("defense_p2")}
                icon={<ShieldCheck className="h-3.5 w-3.5" />}
              >
                {t.tabDefenseCba}
              </TabBtn>
            </>
          )}
          <TabBtn
            active={tab === "roads"}
            onClick={() => setTab("roads")}
            icon={<Route className="h-3.5 w-3.5" />}
          >
            {t.tabRoadsPareto}
          </TabBtn>
        </div>

        <div className="flex shrink-0 items-center gap-2">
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
          <div className="h-full min-h-[220px]">
            <TransectChart uiLang={uiLang} prediction={prediction} />
          </div>
        )}
        {!IS_PAPER1_ONLY && tab === "forecast_p2" && (
          <ForecastEnvelopeView
            uiLang={uiLang}
            liveConditions={liveConditions}
            dischargeRate={dischargeRate}
            forecastScenario={forecastScenario}
            onApplyForecastQ={onApplyForecastQ}
          />
        )}
        {!IS_PAPER1_ONLY && tab === "defense_p2" && (
          <Paper2DefenseCbaView
            uiLang={uiLang}
            activeRetrofitDesign={activeRetrofitDesign}
            isD00BaselineActive={isD00BaselineActive}
            tutorialTargetId={tutorialTargetId}
            onApplyPaper2Portfolio={onApplyPaper2Portfolio}
          />
        )}
        {tab === "roads" && (
          <RoadsSafetyView
            uiLang={uiLang}
            prediction={prediction}
          />
        )}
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
  const elevClipId = useId();
  const dhClipId = useId();
  const waterGradId = useId();
  const t = UI_TEXT[uiLang].analytics;
  const [{ width: W, height: H }, setPlotSize] = useState({ width: 640, height: 200 });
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
      <div className="flex h-full items-center justify-center rounded border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-400">
        {t.transectLoading}
      </div>
    );
  }

  const WET_EPS_M = 0.05;
  const rawPts = prediction.cross_section.points;
  const isValleyInterest = (p: (typeof rawPts)[number]) =>
    p.ground_m <= 15.0 ||
    p.is_ct01 ||
    p.is_ql1a ||
    (p.ground_m <= 18.0 && (p.stage_active_m > p.ground_m + WET_EPS_M || p.stage_base_m > p.ground_m + WET_EPS_M));
  const trimStart = rawPts.findIndex(isValleyInterest);
  let trimEnd = -1;
  for (let i = rawPts.length - 1; i >= 0; i--) {
    if (isValleyInterest(rawPts[i])) {
      trimEnd = i;
      break;
    }
  }
  const pts =
    trimStart >= 0 && trimEnd - trimStart >= 20
      ? rawPts.slice(Math.max(0, trimStart - 2), Math.min(rawPts.length, trimEnd + 3))
      : rawPts;

  const valleyPts = pts.filter((p) => p.ground_m <= 12.5 || ((p.is_ct01 || p.is_ql1a) && p.ground_m <= 15.0));
  const wetPts = pts.filter(
    (p) => (p.stage_active_m > p.ground_m + WET_EPS_M || p.stage_base_m > p.ground_m + WET_EPS_M) && p.ground_m <= 14.0
  );
  const ys = [
    ...(valleyPts.length >= 4 ? valleyPts : pts).map((p) => p.ground_m),
    ...wetPts.flatMap((p) => [p.stage_active_m, p.stage_base_m]),
  ];
  const rawMin = Math.min(...ys);
  const rawMax = Math.max(...ys);
  const yMin = rawMin < 0 ? Math.floor(rawMin - 0.5) : Math.max(0, Math.floor(rawMin - 0.5));
  const yMax = Math.ceil(Math.max(rawMax + 0.8, yMin + 4));
  const hasClippedHill = pts.some((p) => p.ground_m > yMax);

  const padL = 58;
  const padR = 14;
  const padT = 10;
  const padB = 22;
  const bandGap = 14;
  const innerH = Math.max(100, H - padT - padB - bandGap);
  const elevH = Math.round(innerH * 0.66);
  const dhH = innerH - elevH;
  const elevTop = padT;
  const elevBot = elevTop + elevH;
  const dhTop = elevBot + bandGap;
  const dhBot = dhTop + dhH;

  const xScale = (i: number) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const yElev = (v: number) => elevBot - ((v - yMin) / Math.max(yMax - yMin, 1)) * elevH;

  const isDisplayWet = (stage: number, ground: number) => stage > ground + WET_EPS_M && ground <= yMax - 0.3;
  const wetMask = pts.map((p) => isDisplayWet(p.stage_active_m, p.ground_m) || isDisplayWet(p.stage_base_m, p.ground_m));
  for (let i = 1; i < pts.length - 1; i++) {
    if (
      !wetMask[i] &&
      wetMask[i - 1] &&
      wetMask[i + 1] &&
      pts[i].stage_active_m > pts[i].ground_m + 0.01 &&
      pts[i].ground_m < Math.max(pts[i - 1].stage_active_m, pts[i + 1].stage_active_m)
    ) {
      wetMask[i] = true;
    }
  }

  const shoreAnchor = (wetIdx: number, dryIdx: number, stage: number): [number, number] | null => {
    if (dryIdx < 0 || dryIdx >= pts.length) return null;
    const gWet = pts[wetIdx].ground_m;
    const gDry = pts[dryIdx].ground_m;
    if (gDry <= stage) return null;
    const frac = Math.min(1, Math.max(0, (stage - gWet) / Math.max(gDry - gWet, 1e-4)));
    return [xScale(wetIdx + (dryIdx - wetIdx) * frac), yElev(stage)];
  };

  const groundLineCmds = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xScale(i).toFixed(1)} ${yElev(p.ground_m).toFixed(1)}`).join(" ");
  const groundArea = [
    `M ${xScale(0).toFixed(1)} ${elevBot}`,
    ...pts.map((p, i) => `L ${xScale(i).toFixed(1)} ${yElev(p.ground_m).toFixed(1)}`),
    `L ${xScale(pts.length - 1).toFixed(1)} ${elevBot} Z`,
  ].join(" ");

  const waterFillPolys: string[] = [];
  const backwaterPolys: string[] = [];
  const activeLineSegs: string[] = [];
  const baseLineSegs: string[] = [];

  let runStart = -1;
  const flushRun = (runEnd: number) => {
    if (runStart < 0) return;
    const leftAnchor = shoreAnchor(runStart, runStart - 1, pts[runStart].stage_active_m);
    const rightAnchor = shoreAnchor(runEnd, runEnd + 1, pts[runEnd].stage_active_m);
    const leftBaseAnchor = shoreAnchor(runStart, runStart - 1, pts[runStart].stage_base_m);
    const rightBaseAnchor = shoreAnchor(runEnd, runEnd + 1, pts[runEnd].stage_base_m);

    if (runStart === runEnd) {
      const x = xScale(runStart);
      const yA = yElev(pts[runStart].stage_active_m);
      const yB = yElev(pts[runStart].stage_base_m);
      activeLineSegs.push(`M ${(x - 1.8).toFixed(1)} ${yA.toFixed(1)} L ${(x + 1.8).toFixed(1)} ${yA.toFixed(1)}`);
      baseLineSegs.push(`M ${(x - 1.8).toFixed(1)} ${yB.toFixed(1)} L ${(x + 1.8).toFixed(1)} ${yB.toFixed(1)}`);
      runStart = -1;
      return;
    }

    const topWater: string[] = [];
    if (leftAnchor) topWater.push(`M ${leftAnchor[0].toFixed(1)} ${leftAnchor[1].toFixed(1)}`);
    for (let i = runStart; i <= runEnd; i++) {
      const cmd = topWater.length === 0 ? "M" : "L";
      topWater.push(`${cmd} ${xScale(i).toFixed(1)} ${yElev(pts[i].stage_active_m).toFixed(1)}`);
    }
    if (rightAnchor) topWater.push(`L ${rightAnchor[0].toFixed(1)} ${rightAnchor[1].toFixed(1)}`);
    activeLineSegs.push(topWater.join(" "));

    const botWater: string[] = [];
    for (let i = runEnd; i >= runStart; i--) {
      botWater.push(`L ${xScale(i).toFixed(1)} ${yElev(pts[i].ground_m).toFixed(1)}`);
    }
    waterFillPolys.push([...topWater, ...botWater, "Z"].join(" "));

    const baseCmds: string[] = [];
    if (leftBaseAnchor) baseCmds.push(`M ${leftBaseAnchor[0].toFixed(1)} ${leftBaseAnchor[1].toFixed(1)}`);
    for (let i = runStart; i <= runEnd; i++) {
      const cmd = baseCmds.length === 0 ? "M" : "L";
      baseCmds.push(`${cmd} ${xScale(i).toFixed(1)} ${yElev(pts[i].stage_base_m).toFixed(1)}`);
    }
    if (rightBaseAnchor) baseCmds.push(`L ${rightBaseAnchor[0].toFixed(1)} ${rightBaseAnchor[1].toFixed(1)}`);
    baseLineSegs.push(baseCmds.join(" "));

    const bwTop: string[] = [];
    const bwBot: string[] = [];
    for (let i = runStart; i <= runEnd; i++) {
      const p = pts[i];
      bwTop.push(`${i === runStart ? "M" : "L"} ${xScale(i).toFixed(1)} ${yElev(Math.max(p.stage_active_m, p.stage_base_m)).toFixed(1)}`);
    }
    for (let i = runEnd; i >= runStart; i--) {
      const p = pts[i];
      bwBot.push(`L ${xScale(i).toFixed(1)} ${yElev(Math.max(p.stage_base_m, p.ground_m)).toFixed(1)}`);
    }
    backwaterPolys.push([...bwTop, ...bwBot, "Z"].join(" "));
    runStart = -1;
  };
  wetMask.forEach((wet, i) => {
    if (wet) {
      if (runStart < 0) runStart = i;
    } else {
      flushRun(i - 1);
    }
  });
  flushRun(pts.length - 1);

  const dhCm = pts.map((p) => p.delta_h_m * 100);
  const maxPosCm = Math.max(0, ...dhCm);
  const minNegCm = Math.min(0, ...dhCm);
  const dhMaxCm = Math.max(5, Math.ceil((maxPosCm * 1.2) / 5) * 5);
  const dhMinCm = minNegCm < -0.5 ? -Math.max(2, Math.ceil((Math.abs(minNegCm) * 1.25) / 2) * 2) : -Math.max(1, Math.round(dhMaxCm * 0.2));
  const yDh = (cm: number) => dhBot - ((cm - dhMinCm) / Math.max(dhMaxCm - dhMinCm, 1)) * dhH;
  const yZero = yDh(0);
  const dhLinePath = dhCm.map((cm, i) => `${i === 0 ? "M" : "L"} ${xScale(i).toFixed(1)} ${yDh(cm).toFixed(1)}`).join(" ");
  const dhPosFill = [
    `M ${xScale(0).toFixed(1)} ${yZero.toFixed(1)}`,
    ...dhCm.map((cm, i) => `L ${xScale(i).toFixed(1)} ${Math.min(yZero, yDh(cm)).toFixed(1)}`),
    `L ${xScale(pts.length - 1).toFixed(1)} ${yZero.toFixed(1)} Z`,
  ].join(" ");
  const dhNegFill = [
    `M ${xScale(0).toFixed(1)} ${yZero.toFixed(1)}`,
    ...dhCm.map((cm, i) => `L ${xScale(i).toFixed(1)} ${Math.max(yZero, yDh(cm)).toFixed(1)}`),
    `L ${xScale(pts.length - 1).toFixed(1)} ${yZero.toFixed(1)} Z`,
  ].join(" ");
  const peakDhIdx = dhCm.reduce((best, val, idx) => (val > dhCm[best] ? idx : best), 0);
  const troughDhIdx = dhCm.reduce((best, val, idx) => (val < dhCm[best] ? idx : best), 0);
  const csMinDh = prediction.cross_section.min_delta_h_m ?? Math.min(0, ...rawPts.map((p) => p.delta_h_m));
  const showDrawdown = Math.abs(csMinDh) > Math.abs(prediction.cross_section.max_delta_h_m) + 0.005;

  const ctIdx = pts.findIndex((p) => p.is_ct01);
  const qlIdx = pts.findIndex((p) => p.is_ql1a);
  const ctX = ctIdx >= 0 ? xScale(ctIdx) : -1;
  const qlX = qlIdx >= 0 ? xScale(qlIdx) : -1;
  const safeHoverIdx = hoverIdx !== null ? Math.min(pts.length - 1, Math.max(0, hoverIdx)) : null;
  const hp = safeHoverIdx !== null ? pts[safeHoverIdx] : null;
  const hpCm = safeHoverIdx !== null ? dhCm[safeHoverIdx] : 0;

  return (
    <div data-tour-id="dss-transect-chart" className="flex h-full min-h-0 flex-col">
      <div className="mb-1 flex min-h-[22px] flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
        <span className="shrink-0 font-medium">
          {t.transectTitle} · A–A′
          <span className="ml-2 font-mono text-[var(--muted)]">{prediction.cross_section.latitude_deg.toFixed(4)}°N</span>
        </span>
        {hp ? (
          <span className="min-w-0 truncate font-mono text-[11px] text-slate-800 dark:text-slate-200">
            <b>{hp.lon.toFixed(4)}°E</b> ({hp.signed_dist_km >= 0 ? `${t.westDist} ${hp.signed_dist_km.toFixed(2)}` : `${t.eastDist} ${Math.abs(hp.signed_dist_km).toFixed(2)}`}km) · {t.groundLabel} {hp.ground_m.toFixed(2)}m · {t.depthShort} {Math.max(0, hp.stage_active_m - hp.ground_m).toFixed(2)}m · {prediction.compare_baseline} {hp.stage_base_m.toFixed(2)}m / {prediction.infra_state} {hp.stage_active_m.toFixed(2)}m · ΔH{" "}
            <b className={hpCm >= 0 ? "text-rose-600 dark:text-rose-300" : "text-sky-700 dark:text-sky-300"}>
              {hpCm >= 0 ? "+" : ""}{hpCm.toFixed(1)}cm
            </b>
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-3.5 rounded-sm bg-sky-400/50 ring-1 ring-sky-500/40" />
              {t.waterLegend}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-dashed border-[var(--chart-base)]" />
              {t.baselineLegend} {prediction.compare_baseline}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-[var(--chart-scenario)]" />
              {t.scenarioLegend} {prediction.infra_state}
            </span>
            <span className="hidden text-[var(--muted)] xl:inline">· {t.hoverPrompt}</span>
          </div>
        )}
        <span className={`shrink-0 font-medium ${showDrawdown ? "text-emerald-700 dark:text-emerald-300" : "text-[var(--chart-scenario)]"}`}>
          {showDrawdown
            ? `${uiLang === "vi" ? "Giảm sâu nhất" : "Max drawdown"} ${csMinDh.toFixed(3)} m`
            : `${t.peakDeltaH} ${prediction.cross_section.max_delta_h_m >= 0 ? "+" : ""}${prediction.cross_section.max_delta_h_m.toFixed(3)} m`}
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
          <defs>
            <linearGradient id={waterGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.42} />
              <stop offset="100%" stopColor="#0284c7" stopOpacity={0.20} />
            </linearGradient>
            <clipPath id={elevClipId}>
              <rect x={padL} y={elevTop} width={Math.max(0, W - padL - padR)} height={Math.max(0, elevH)} />
            </clipPath>
            <clipPath id={dhClipId}>
              <rect x={padL} y={dhTop} width={Math.max(0, W - padL - padR)} height={Math.max(0, dhH)} />
            </clipPath>
          </defs>

          {[0, 0.33, 0.66, 1].map((tVal) => {
            const val = yMin + tVal * (yMax - yMin);
            const y = yElev(val);
            return (
              <g key={tVal}>
                <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <text x={padL - 5} y={y + 3} textAnchor="end" fill="var(--chart-text)" fontSize="11">
                  {tVal === 1 && hasClippedHill ? `≥${val.toFixed(1)}m` : `${val.toFixed(1)}m`}
                </text>
              </g>
            );
          })}

          <g clipPath={`url(#${elevClipId})`}>
            {waterFillPolys.map((d, idx) => (
              <path key={`wf-${idx}`} d={d} fill={`url(#${waterGradId})`} />
            ))}
            {backwaterPolys.map((d, idx) => (
              <path key={`bw-${idx}`} d={d} fill="var(--chart-scenario)" opacity={0.42} />
            ))}
            <path d={groundArea} fill="var(--chart-ground)" opacity={0.65} />
            <path d={groundLineCmds} fill="none" stroke="var(--chart-text)" strokeOpacity={0.35} strokeWidth="1" />
            {activeLineSegs.map((d, idx) => (
              <path key={`la-${idx}`} d={d} fill="none" stroke="var(--chart-scenario)" strokeWidth="2" />
            ))}
            {baseLineSegs.map((d, idx) => (
              <path key={`lb-${idx}`} d={d} fill="none" stroke="var(--chart-base)" strokeWidth="1.6" strokeDasharray="4 4" />
            ))}
          </g>

          <rect
            x={padL}
            y={dhTop}
            width={Math.max(0, W - padL - padR)}
            height={Math.max(0, dhH)}
            fill="var(--subtle)"
            opacity={0.45}
          />
          <line x1={padL} x2={W - padR} y1={yZero} y2={yZero} stroke="var(--chart-text)" strokeOpacity={0.4} strokeWidth="1" />
          <text x={padL - 5} y={yZero + 3} textAnchor="end" fill="var(--chart-text)" fontSize="10">0</text>
          {Math.abs(yDh(dhMaxCm) - yZero) >= 10 && (
            <text x={padL - 5} y={yDh(dhMaxCm) + 7} textAnchor="end" fill="var(--chart-text)" fontSize="10">
              +{dhMaxCm}cm
            </text>
          )}
          {Math.abs(yDh(dhMinCm) - yZero) >= 10 && (
            <text x={padL - 5} y={yDh(dhMinCm) - 1} textAnchor="end" fill="var(--chart-text)" fontSize="10">
              {dhMinCm}cm
            </text>
          )}
          <text x={padL + 4} y={dhTop + 10} fill="var(--chart-text)" fontSize="10" fontWeight="500">
            ΔH ({prediction.infra_state}−{prediction.compare_baseline})
          </text>

          <g clipPath={`url(#${dhClipId})`}>
            <path d={dhPosFill} fill="var(--chart-scenario)" opacity={0.35} />
            <path d={dhNegFill} fill="var(--chart-base)" opacity={0.35} />
            <path d={dhLinePath} fill="none" stroke="var(--chart-scenario)" strokeWidth="1.6" />
          </g>

          {maxPosCm >= 1.0 && (() => {
            const px = xScale(peakDhIdx);
            const py = yDh(maxPosCm);
            const flipPeak = px + 56 > W - padR;
            return (
              <g>
                <circle cx={px} cy={py} r="2.8" fill="var(--chart-scenario)" stroke="#fff" strokeWidth="0.9" />
                <text
                  x={flipPeak ? px - 5 : px + 5}
                  y={Math.min(dhBot - 3, Math.max(dhTop + 10, py + 3))}
                  textAnchor={flipPeak ? "end" : "start"}
                  fill="var(--chart-scenario)"
                  fontSize="10"
                  fontWeight="600"
                  stroke="var(--panel)"
                  strokeWidth="2.5"
                  paintOrder="stroke"
                >
                  +{maxPosCm.toFixed(1)}cm
                </text>
              </g>
            );
          })()}

          {minNegCm <= -1.0 && (() => {
            const tx = xScale(troughDhIdx);
            const ty = yDh(minNegCm);
            const flipTrough = tx + 56 > W - padR;
            return (
              <g>
                <circle cx={tx} cy={ty} r="2.8" fill="var(--chart-base)" stroke="#fff" strokeWidth="0.9" />
                <text
                  x={flipTrough ? tx - 5 : tx + 5}
                  y={Math.min(dhBot - 3, Math.max(dhTop + 10, ty + 3))}
                  textAnchor={flipTrough ? "end" : "start"}
                  fill="var(--chart-base)"
                  fontSize="10"
                  fontWeight="600"
                  stroke="var(--panel)"
                  strokeWidth="2.5"
                  paintOrder="stroke"
                >
                  {minNegCm.toFixed(1)}cm
                </text>
              </g>
            );
          })()}

          {ctIdx >= 0 && (() => {
            const flip = ctX + 48 > W - padR;
            return (
              <g>
                <line
                  x1={ctX}
                  x2={ctX}
                  y1={elevTop}
                  y2={dhBot}
                  stroke="#ef4444"
                  strokeWidth="1.6"
                  strokeDasharray="2 2"
                />
                <text
                  x={flip ? ctX - 4 : ctX + 4}
                  y={elevTop + 12}
                  textAnchor={flip ? "end" : "start"}
                  fill="#ef4444"
                  fontSize="11.5"
                  fontWeight="600"
                  stroke="var(--panel)"
                  strokeWidth="3"
                  paintOrder="stroke"
                >
                  CT.01
                </text>
              </g>
            );
          })()}
          {qlIdx >= 0 && (() => {
            const flip = qlX + 48 > W - padR;
            const stagger = ctIdx >= 0 && Math.abs(qlX - ctX) < 56;
            return (
              <g>
                <line
                  x1={qlX}
                  x2={qlX}
                  y1={elevTop}
                  y2={dhBot}
                  stroke="#d97706"
                  strokeWidth="1.3"
                  strokeDasharray="2 2"
                />
                <text
                  x={flip ? qlX - 4 : qlX + 4}
                  y={stagger ? elevTop + 26 : elevTop + 12}
                  textAnchor={flip ? "end" : "start"}
                  fill="#d97706"
                  fontSize="11.5"
                  fontWeight="600"
                  stroke="var(--panel)"
                  strokeWidth="3"
                  paintOrder="stroke"
                >
                  QL.1A
                </text>
              </g>
            );
          })()}

          {safeHoverIdx !== null && hp && (
            <g>
              <line x1={xScale(safeHoverIdx)} x2={xScale(safeHoverIdx)} y1={elevTop} y2={dhBot} stroke="#06b6d4" strokeWidth="1" />
              {hp.stage_active_m > hp.ground_m + 0.02 && hp.stage_active_m <= yMax && (
                <circle cx={xScale(safeHoverIdx)} cy={yElev(hp.stage_active_m)} r="3.5" fill="var(--chart-scenario)" stroke="#fff" strokeWidth="1" />
              )}
              <circle cx={xScale(safeHoverIdx)} cy={yDh(hpCm)} r="3" fill={hpCm >= 0 ? "var(--chart-scenario)" : "var(--chart-base)"} stroke="#fff" strokeWidth="1" />
            </g>
          )}

          <text x={padL + 4} y={H - 5} fill="var(--chart-text)" fontSize="11">
            {W > 520 ? t.westAxis : uiLang === "vi" ? "← Tây" : "← West"}
          </text>
          <text x={W - padR} y={H - 5} textAnchor="end" fill="var(--chart-text)" fontSize="11">
            {W > 520 ? t.eastAxis : uiLang === "vi" ? "Đông →" : "East →"}
          </text>
        </svg>
      </div>
    </div>
  );
}

function ForecastEnvelopeView({
  uiLang,
  liveConditions,
  dischargeRate,
  forecastScenario,
  onApplyForecastQ,
}: {
  uiLang: UiLang;
  liveConditions: LiveConditionsResponse | null;
  dischargeRate: number;
  forecastScenario: ForecastScenario;
  onApplyForecastQ?: (qBalance24h: number) => void;
}) {
  const [summary, setSummary] = useState<Paper2PredictabilitySummary | null>(null);
  const [envelope, setEnvelope] = useState<ForecastEnvelopeResponse | null>(null);
  const [metric, setMetric] = useState<"q" | "area">("q");
  const [trend, setTrend] = useState<number>(0);
  const [scadaLag, setScadaLag] = useState<number>(1);
  const [hoverLeadIdx, setHoverLeadIdx] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    getPaper2Predictability(ctrl.signal).then(setSummary).catch(() => { });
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
    setEnvelope(null);
    postForecastEnvelope(
      {
        ...forecastScenario,
        sbh_release_m3s: sbhRel,
        sh_release_m3s: shRel,
        sbh_inflow_m3s: sbhIn,
        sh_inflow_m3s: shIn,
        inflow_trend_m3s_per_h: trend,
        scada_lag_h: scadaLag,
      },
      ctrl.signal
    )
      .then((result) => {
        if (!ctrl.signal.aborted) setEnvelope(result);
      })
      .catch((e: Error) => {
        if (!ctrl.signal.aborted) setErr(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [sbhRel, shRel, sbhIn, shIn, trend, forecastScenario, scadaLag]);

  useEffect(() => {
    return runForecast();
  }, [runForecast]);

  const pts = envelope?.horizons ?? [];
  const W = 540;
  const H = 175;
  const padL = 62;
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
  const maxSubzoneRain = Math.max(
    1,
    ...subzones.flatMap((sz) => [sz.rain_last_24h_mm, sz.rain_next_24h_mm])
  );
  const hoveredPt = hoverLeadIdx !== null && pts[hoverLeadIdx] ? pts[hoverLeadIdx] : null;
  const fmtMetric = (v: number) =>
    metric === "q"
      ? `${Math.round(v).toLocaleString(uiLang === "vi" ? "vi-VN" : "en-US")} m³/s`
      : `${v.toFixed(2)} km²`;

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      <div data-tour-id="dss-forecast-chart" className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold">
            {uiLang === "vi" ? "Dự báo lũ 1–24 giờ tới (3 kịch bản xả đập)" : "1–24h Flood Forecast (3 Dam Scenarios)"}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={scadaLag}
              onChange={(e) => setScadaLag(Number(e.target.value))}
              aria-label={uiLang === "vi" ? "Độ trễ số liệu hồ" : "Data delay"}
              className="rounded border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5 text-[11px]"
            >
              {[0, 1, 2, 3].map((l) => (
                <option key={l} value={l}>
                  {uiLang === "vi" ? `Trễ số liệu ${l}h` : `Delay ${l}h`}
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
                aria-pressed={metric === "q"}
                onClick={() => setMetric("q")}
                className={`rounded px-1.5 py-0.5 ${metric === "q" ? "bg-sky-600 text-white" : ""}`}
              >
                Q (m³/s)
              </button>
              <button
                type="button"
                aria-pressed={metric === "area"}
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
          <svg
            viewBox={`0 0 ${W} ${H}`}
            onPointerLeave={() => setHoverLeadIdx(null)}
            onPointerMove={(e) => {
              if (!pts.length) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * W;
              let bestIdx = 0;
              let bestDist = Math.abs(xS(pts[0].lead_h) - relX);
              for (let i = 1; i < pts.length; i++) {
                const dist = Math.abs(xS(pts[i].lead_h) - relX);
                if (dist < bestDist) {
                  bestDist = dist;
                  bestIdx = i;
                }
              }
              setHoverLeadIdx(bestIdx);
            }}
            className="h-44 w-full cursor-crosshair"
          >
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
            {hoveredPt && (
              <g pointerEvents="none">
                <line
                  x1={xS(hoveredPt.lead_h)}
                  x2={xS(hoveredPt.lead_h)}
                  y1={padT}
                  y2={H - padB}
                  stroke="#0284c7"
                  strokeWidth="1.1"
                  strokeDasharray="2 2"
                />
                <circle
                  cx={xS(hoveredPt.lead_h)}
                  cy={yS(metric === "q" ? hoveredPt.hold_q_m3s : hoveredPt.hold_area_km2)}
                  r="3.8"
                  fill="#64748b"
                  stroke="#fff"
                  strokeWidth="1"
                />
                <circle
                  cx={xS(hoveredPt.lead_h)}
                  cy={yS(metric === "q" ? hoveredPt.trend_q_m3s : hoveredPt.trend_area_km2)}
                  r="3.8"
                  fill="#f59e0b"
                  stroke="#fff"
                  strokeWidth="1"
                />
                <circle
                  cx={xS(hoveredPt.lead_h)}
                  cy={yS(metric === "q" ? hoveredPt.balance_q_m3s : hoveredPt.balance_area_km2)}
                  r="4.2"
                  fill="#0ea5e9"
                  stroke="#fff"
                  strokeWidth="1.1"
                />
              </g>
            )}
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
          {hoveredPt ? (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums text-[var(--popup-text)]">
              <span className="rounded bg-sky-100 px-1.5 py-0.5 font-semibold text-sky-800 dark:bg-sky-500/20 dark:text-sky-200">
                +{hoveredPt.lead_h}h
              </span>
              <span className="text-slate-600 dark:text-slate-300">
                {uiLang === "vi" ? "Giữ xả" : "Hold"}: <b>{fmtMetric(metric === "q" ? hoveredPt.hold_q_m3s : hoveredPt.hold_area_km2)}</b>
              </span>
              <span className="text-amber-700 dark:text-amber-300">
                {uiLang === "vi" ? "Đà nước" : "Trend"}: <b>{fmtMetric(metric === "q" ? hoveredPt.trend_q_m3s : hoveredPt.trend_area_km2)}</b>
              </span>
              <span className="text-sky-700 dark:text-sky-300">
                {uiLang === "vi" ? "Cân bằng" : "Match"}: <b>{fmtMetric(metric === "q" ? hoveredPt.balance_q_m3s : hoveredPt.balance_area_km2)}</b>
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-slate-500">--- {uiLang === "vi" ? "Giữ mức xả" : "Hold Release"}</span>
              <span className="text-amber-600 dark:text-amber-300">— {uiLang === "vi" ? "Theo đà nước" : "Current Trend"}</span>
              <span className="text-sky-600 dark:text-sky-300">— {uiLang === "vi" ? "Xả bằng nước về" : "Match Inflow"}</span>
              <span className="hidden text-[var(--muted)] xl:inline">· {uiLang === "vi" ? "Rê chuột đọc từng mốc" : "Hover for lead readout"}</span>
            </div>
          )}
          {bal24Q != null && onApplyForecastQ && (
            <button
              type="button"
              onClick={() => onApplyForecastQ(bal24Q)}
              className="rounded border border-sky-500/50 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-100 dark:bg-sky-500/15 dark:text-sky-200"
            >
              {uiLang === "vi" ? `Áp dụng mức xả cân bằng (${Math.round(bal24Q)} m³/s)` : `Apply Match-Inflow (${Math.round(bal24Q)} m³/s)`}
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
          <div data-tour-id="dss-forecast-reliability" className="rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 text-[11px]">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-semibold">
              <span>{UI_TEXT[uiLang].defense.forecast}</span>
              <span className="text-amber-600 dark:text-amber-300">
                {uiLang === "vi" ? "Trễ tin mưa quốc tế" : "Weather bulletin delay"}{" "}
                {summary.s3_nwp_latency.w6_lag48_median_h.toFixed(1)}–{summary.s3_nwp_latency.w7_lag48_median_h.toFixed(1)}h (max {summary.s3_nwp_latency.w7_lag48_max_h.toFixed(1)}h)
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

        <div data-tour-id="dss-forecast-subzones" className="overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2 text-[11px]">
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
                {subzones.map((sz) => {
                  const pastPct = Math.min(100, (sz.rain_last_24h_mm / maxSubzoneRain) * 100);
                  const nextPct = Math.min(100, (sz.rain_next_24h_mm / maxSubzoneRain) * 100);
                  return (
                    <tr key={sz.id}>
                      <td className="py-0.5 pr-2">
                        {sz.name}{" "}
                        <span className="text-[11px] text-[var(--muted)]">
                          ({sz.zone_group === "upstream" ? (uiLang === "vi" ? "TN" : "US") : (uiLang === "vi" ? "HD" : "DS")})
                        </span>
                      </td>
                      <td className="relative w-24 py-0.5 pl-1 pr-1.5 text-right font-mono tabular-nums">
                        <span
                          aria-hidden="true"
                          style={{ width: `${pastPct}%` }}
                          className="pointer-events-none absolute inset-y-0.5 right-0 rounded-l bg-sky-500/20 dark:bg-sky-400/20"
                        />
                        <span className="relative z-10">{sz.rain_last_24h_mm.toFixed(1)}</span>
                      </td>
                      <td className="relative w-24 py-0.5 pl-1.5 text-right font-mono tabular-nums">
                        <span
                          aria-hidden="true"
                          style={{ width: `${nextPct}%` }}
                          className="pointer-events-none absolute inset-y-0.5 right-0 rounded-l bg-indigo-500/18 dark:bg-indigo-400/22"
                        />
                        <span className="relative z-10">{sz.rain_next_24h_mm.toFixed(1)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function RoadsSafetyView({
  uiLang,
  prediction,
}: {
  uiLang: UiLang;
  prediction: PredictFloodResponse | null;
}) {
  if (!prediction) {
    return (
      <div className="flex h-40 items-center justify-center rounded border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-400">
        {uiLang === "vi"
          ? "Chưa có dữ liệu trạng thái giao thông cho kịch bản hiện tại."
          : "No road safety data for the current scenario yet."}
      </div>
    );
  }
  const t = UI_TEXT[uiLang].analytics;
  const segs = prediction.cut_off_segments;
  const safeCount = segs.filter((s) => s.status === "SAFE").length;
  const cautionCount = segs.filter((s) => s.status === "CAUTION").length;
  const impassableCount = segs.filter((s) => s.status === "IMPASSABLE").length;
  const barCapM = Math.max(0.6, ...segs.map((s) => s.max_depth_m));
  const cutoffPct = Math.min(100, (0.3 / barCapM) * 100);

  const badgeText = (status: string) => {
    if (uiLang !== "vi") return status;
    if (status === "IMPASSABLE") return "CẮT NGẬP · IMPASSABLE";
    if (status === "CAUTION") return "CẢNH BÁO · CAUTION";
    return "AN TOÀN · SAFE";
  };

  return (
    <div data-tour-id="dss-roads-table" className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.roadsTitle}
        </span>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium tabular-nums">
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
            {uiLang === "vi" ? `An toàn: ${safeCount}` : `Safe: ${safeCount}`}
          </span>
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
            {uiLang === "vi"
              ? `Cảnh báo: ${cautionCount} đoạn · ${prediction.road_caution_pct.toFixed(1)}% tuyến`
              : `Caution: ${cautionCount} seg · ${prediction.road_caution_pct.toFixed(1)}% len`}
          </span>
          <span className="rounded-full bg-rose-100 px-2 py-0.5 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
            {uiLang === "vi"
              ? `Cắt ngập: ${impassableCount} đoạn · ${prediction.road_impassable_pct.toFixed(1)}% tuyến`
              : `Impassable: ${impassableCount} seg · ${prediction.road_impassable_pct.toFixed(1)}% len`}
          </span>
        </div>
      </div>
      <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-xs">
        <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E293B] dark:text-slate-400">
          <tr>
            <th className="py-1 pr-2">{t.roadsColSeg}</th>
            <th className="pr-2">{t.roadsColStatus}</th>
            <th className="w-40 pr-2">{uiLang === "vi" ? "Thước sâu (vạch 0,30 m)" : "Depth vs. 0.30 m cutoff"}</th>
            <th className="pr-2 text-right">{t.roadsColDepth}</th>
            <th className="text-right">{t.roadsColCutoff}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200/80 dark:divide-[#1E293B]/70">
          {segs.map((s) => {
            const widthPct = Math.min(100, (Math.max(0, s.max_depth_m) / barCapM) * 100);
            const barColor =
              s.status === "IMPASSABLE"
                ? "bg-rose-500"
                : s.status === "CAUTION"
                  ? "bg-amber-500"
                  : "bg-emerald-500";
            return (
              <tr key={s.segment_name}>
                <td className="py-1.5 pr-2 text-slate-800 dark:text-slate-200">{s.segment_name}</td>
                <td className="pr-2">
                  <span
                    className={`whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${s.status === "IMPASSABLE"
                      ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                      : s.status === "CAUTION"
                        ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                        : "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                      }`}
                  >
                    {badgeText(s.status)}
                  </span>
                </td>
                <td className="pr-2">
                  <div
                    className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800"
                    title={uiLang === "vi" ? `Sâu nhất ${s.max_depth_m.toFixed(2)} m (mốc xe chết máy: 0,30 m · thang 0–${barCapM.toFixed(2)} m)` : `Max ${s.max_depth_m.toFixed(2)} m (vehicle cutoff: 0.30 m · scale 0–${barCapM.toFixed(2)} m)`}
                  >
                    <div
                      className={`h-full rounded-full transition-[width] ${barColor}`}
                      style={{ width: `${widthPct}%` }}
                    />
                    <span
                      aria-hidden="true"
                      style={{ left: `${cutoffPct}%` }}
                      className="absolute inset-y-0 w-0.5 bg-slate-900/75 dark:bg-white/80"
                    />
                  </div>
                </td>
                <td className="pr-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {s.max_depth_m.toFixed(2)} m
                </td>
                <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-200">
                  {s.impassable_pct.toFixed(1)}%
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

type DefenseSubView = "plans" | "equity" | "firo" | "all";

function Paper2DefenseCbaView({
  uiLang,
  activeRetrofitDesign,
  isD00BaselineActive = false,
  tutorialTargetId = null,
  onApplyPaper2Portfolio,
}: {
  uiLang: UiLang;
  activeRetrofitDesign: string | null;
  isD00BaselineActive?: boolean;
  tutorialTargetId?: string | null;
  onApplyPaper2Portfolio?: (item: Paper2DefensePortfolioItem) => void;
}) {
  const td = UI_TEXT[uiLang].defense;
  const [data, setData] = useState<Paper2DefensePortfolioSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [sigma, setSigma] = useState<"sigma_10pct" | "sigma_20pct" | "sigma_30pct">("sigma_20pct");
  const [firoStorm, setFiroStorm] = useState<"Storm_H" | "Storm_X">("Storm_H");
  const [subView, setSubView] = useState<DefenseSubView>("plans");

  useEffect(() => {
    if (!tutorialTargetId) return;
    if (
      tutorialTargetId === "dss-defense-calibration" ||
      tutorialTargetId === "dss-defense-table" ||
      tutorialTargetId === "dss-defense-bcr-delay"
    ) {
      setSubView("plans");
    } else if (tutorialTargetId === "dss-defense-equity") {
      setSubView("equity");
    } else if (tutorialTargetId === "dss-defense-firo") {
      setSubView("firo");
    }
  }, [tutorialTargetId]);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setErr(null);
    getPaper2DefensePortfolios(ctrl.signal)
      .then(setData)
      .catch((e: Error) => {
        if (e.name !== "AbortError") setErr(e.message || td.error);
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [td.error]);

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center gap-2 text-xs text-[var(--muted)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{td.loading}</span>
      </div>
    );
  }
  if (err) {
    return (
      <div className="rounded border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
        {td.error} ({err})
      </div>
    );
  }
  if (!data || !data.available || data.portfolios.length === 0) {
    return <div className="rounded border border-[var(--line)] bg-[var(--subtle)] p-3 text-xs text-[var(--muted)]">{td.empty}</div>;
  }

  const c0 = data.channel_calibration.candidates?.C0_uncal;
  const c4 = data.channel_calibration.candidates?.C4_d35_n025;
  const rmse0 = c0?.channel_box_wc80.variants.original.delta_error_rmse_m;
  const rmse4 = c4?.channel_box_wc80.variants.original.delta_error_rmse_m;
  const rmseCutPct = rmse0 && rmse4 != null ? ((rmse0 - rmse4) / rmse0) * 100 : null;

  const d06 = data.portfolios.find((p) => p.design_id === "D06_L1_med");
  const d08 = data.portfolios.find((p) => p.design_id === "D08_L1med_L2_1500");
  const delays: Array<0 | 12 | 24> = [0, 12, 24];
  const s06 = d06?.forecast_BCR_common_D08_rule?.[sigma]?.p10_p50_p90_by_delay_h;
  const s08 = d08?.forecast_BCR_common_D08_rule?.[sigma]?.p10_p50_p90_by_delay_h;
  const p06 = delays.map((d) => s06?.[d]?.[1] ?? null);
  const p08 = delays.map((d) => s08?.[d]?.[1] ?? null);
  const hasSeries = p06.some((v) => v != null) || p08.some((v) => v != null);
  const maxY = Math.max(1, ...p06.filter((v): v is number => v != null), ...p08.filter((v): v is number => v != null)) * 1.18;
  const W = 380;
  const H = 165;
  const padL = 40;
  const padR = 28;
  const padT = 18;
  const padB = 26;
  const xPos = (idx: number) => padL + (idx / 2) * (W - padL - padR);
  const yPos = (v: number) => H - padB - (v / maxY) * (H - padT - padB);
  const pathOf = (arr: Array<number | null>) => {
    let started = false;
    return arr
      .map((v, i) => {
        if (v == null) return null;
        const cmd = started ? "L" : "M";
        started = true;
        return `${cmd} ${xPos(i).toFixed(1)} ${yPos(v).toFixed(1)}`;
      })
      .filter(Boolean)
      .join(" ");
  };

  const equityDesigns = [
    { id: "D01_P07_single", short: friendlyPortfolioLabel("D01_P07_single", uiLang, true), color: "#f59e0b" },
    { id: "D06_L1_med", short: friendlyPortfolioLabel("D06_L1_med", uiLang, true), color: "#10b981" },
    { id: "D08_L1med_L2_1500", short: friendlyPortfolioLabel("D08_L1med_L2_1500", uiLang, true), color: "#0ea5e9" },
    { id: "D10_L1med_L2_3029_L3_4km", short: friendlyPortfolioLabel("D10_L1med_L2_3029_L3_4km", uiLang, true), color: "#6366f1" },
  ]
    .map((cfg) => {
      const item = data.portfolios.find((p) => p.design_id === cfg.id);
      return item?.Zone_Equity_Storm_H_MUSD ? { ...cfg, eq: item.Zone_Equity_Storm_H_MUSD } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const equityCategories = [
    { key: "Zone_W_BuiltUp" as const, label: uiLang === "vi" ? "Vùng Tây (Nhà)" : "West (Built-up)" },
    { key: "Zone_M_BuiltUp" as const, label: uiLang === "vi" ? "Vùng Giữa (Nhà)" : "Middle (Built-up)" },
    { key: "Zone_E_BuiltUp" as const, label: uiLang === "vi" ? "Vùng Đông (Nhà)" : "East (Built-up)" },
    { key: "crop_total" as const, label: uiLang === "vi" ? "Ruộng lúa" : "Cropland" },
  ];
  const eqVals = equityDesigns.flatMap((d) =>
    equityCategories.map((c) => d.eq[c.key] ?? 0)
  );
  const eqMin = Math.min(0, ...eqVals);
  const eqMax = Math.max(1, ...eqVals);
  const eqLo = eqMin < 0 ? eqMin * 1.45 : 0;
  const eqHi = eqMax * 1.18;
  const EW = 540;
  const EH = 215;
  const ePadL = 48;
  const ePadR = 16;
  const ePadT = 22;
  const ePadB = 42;
  const eY = (v: number) => EH - ePadB - ((v - eqLo) / Math.max(0.1, eqHi - eqLo)) * (EH - ePadT - ePadB);
  const eY0 = eY(0);
  const eGroupW = (EW - ePadL - ePadR) / Math.max(1, equityCategories.length);
  const eBarW = Math.min(20, (eGroupW - 22) / Math.max(1, equityDesigns.length));
  const eTickVals = [eqLo < -0.1 ? eqMin : null, 0, eqMax * 0.5, eqMax].filter((v): v is number => v !== null);
  const baseBuilt = data.baseline_storm_h_damage_musd?.All_BuiltUp;
  const baseCrop = data.baseline_storm_h_damage_musd?.Total_Crop;
  const hoaThinhD10 = equityDesigns.find((d) => d.id === "D10_L1med_L2_3029_L3_4km")?.eq.hoa_thinh_total;
  const rta = data.stage1_ladder?.risk_transfer_audit ?? {};
  const rtaOrder = ["P07_single", "L1", "L1_L2", "L1_L2_L3"].filter((k) => k in rta);

  const firoLeads: Array<{ key: "lead_0h" | "lead_18h" | "lead_30h" | "lead_42h"; label: string }> = [
    { key: "lead_0h", label: "0h" },
    { key: "lead_18h", label: "18h" },
    { key: "lead_30h", label: "30h" },
    { key: "lead_42h", label: "42h" },
  ];
  const firoStratMeta = [
    { id: "L1_only", label: friendlyFiroStrategyLabel("L1_only", uiLang), color: "#10b981", dash: "" },
    { id: "L1_L2_15k", label: friendlyFiroStrategyLabel("L1_L2_15k", uiLang), color: "#0ea5e9", dash: "4 2" },
    { id: "L1_L2_3k", label: friendlyFiroStrategyLabel("L1_L2_3k", uiLang), color: "#f59e0b", dash: "2 2" },
    { id: "L1_L2_3k_L3", label: friendlyFiroStrategyLabel("L1_L2_3k_L3", uiLang), color: "#6366f1", dash: "" },
  ];
  const stormLeadData = data.firo_uncertainty?.lead_time_summary?.[firoStorm] ?? {};
  const firoSeries = firoStratMeta
    .map((m) => {
      const rec = stormLeadData[m.id];
      if (!rec) return null;
      const pts = firoLeads.map((l) => {
        const raw = rec[l.key]?.All_BuiltUp_WME?.dose_change_pct;
        return typeof raw === "number" ? -raw : null;
      });
      if (pts.every((v) => v == null)) return null;
      return { ...m, pts };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const firoMaxRaw = Math.max(1, ...firoSeries.flatMap((s) => s.pts.filter((v): v is number => v !== null)));
  const firoMaxY = Math.ceil(firoMaxRaw * 1.18 * 2) / 2;
  const FW = 490;
  const FH = 190;
  const fPadL = 44;
  const fPadR = 148;
  const fPadT = 18;
  const fPadB = 28;
  const fX = (idx: number) => fPadL + (idx / 3) * (FW - fPadL - fPadR);
  const fY = (v: number) => FH - fPadB - (v / firoMaxY) * (FH - fPadT - fPadB);
  const firoEndLabels = firoSeries
    .map((s) => {
      const lastIdx = s.pts.reduce<number>((acc, v, i) => (v != null ? i : acc), -1);
      const lastVal = lastIdx >= 0 ? s.pts[lastIdx] : null;
      if (lastVal == null) return null;
      return { id: s.id, text: `${s.label} (${lastVal.toFixed(2)}%)`, color: s.color, y: fY(lastVal) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < firoEndLabels.length; i++) {
    if (firoEndLabels[i].y - firoEndLabels[i - 1].y < 12) {
      firoEndLabels[i].y = firoEndLabels[i - 1].y + 12;
    }
  }
  const hasStormX = Boolean(data.firo_uncertainty?.lead_time_summary?.Storm_X);
  const showPlans = subView === "plans" || subView === "all";
  const showEquity = (subView === "equity" || subView === "all") && equityDesigns.length > 0;
  const showFiro = (subView === "firo" || subView === "all") && firoSeries.length > 0;
  const subViewTabs: Array<{ id: DefenseSubView; label: string }> = [
    { id: "plans", label: uiLang === "vi" ? "1. Chọn phương án & Chi phí" : "1. Plans & Cost" },
    ...(equityDesigns.length > 0
      ? [{ id: "equity" as const, label: uiLang === "vi" ? "2. Công bằng 3 vùng" : "2. Spatial Equity" }]
      : []),
    ...(firoSeries.length > 0
      ? [{ id: "firo" as const, label: uiLang === "vi" ? "3. Xả sớm đón lũ" : "3. Early Release" }]
      : []),
    { id: "all", label: uiLang === "vi" ? "Xem tất cả" : "Show all" },
  ];

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] pb-2">
        {subViewTabs.map((sv) => {
          const active = subView === sv.id;
          return (
            <button
              key={sv.id}
              type="button"
              aria-pressed={active}
              onClick={() => setSubView(sv.id)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                active
                  ? "border-sky-600 bg-sky-600 text-white dark:border-sky-500 dark:bg-sky-500"
                  : "border-[var(--line)] bg-[var(--panel)] text-[var(--muted)] hover:bg-[var(--subtle)] hover:text-[var(--popup-text)]"
              }`}
            >
              {sv.label}
            </button>
          );
        })}
      </div>

      {showPlans && (
      <div className="space-y-2.5">
      {c0 && c4 && (
        <div data-tour-id="dss-defense-calibration" className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2 sm:grid-cols-4">
          <div className="col-span-2 sm:col-span-4 text-[11px] font-semibold text-zinc-900 dark:text-[#ededef]">
            {td.stage}:{" "}
            <span className="text-emerald-700 dark:text-emerald-300">
              {uiLang === "vi" ? "Chưa hiệu chỉnh → Đã hiệu chỉnh độ sâu lòng sông" : "Uncalibrated → Calibrated Riverbed Depth"}
            </span>
          </div>
          <div>
            <div className="text-[11px] text-[var(--muted)]">{td.lag}</div>
            <div className="font-mono font-semibold tabular-nums">
              +{c0.channel_box_wc80.peak_lag_h_vs_0300.toFixed(1)} → +{c4.channel_box_wc80.peak_lag_h_vs_0300.toFixed(1)} h
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--muted)]">{uiLang === "vi" ? "Sai số mực nước (m)" : "Water Level Error (m)"}</div>
            <div className="font-mono font-semibold tabular-nums">
              {rmse0?.toFixed(3)} → {rmse4?.toFixed(3)}
              {rmseCutPct != null && <span className="ml-1 text-emerald-700 dark:text-emerald-300">(−{rmseCutPct.toFixed(1)}%)</span>}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--muted)]">{td.bias}</div>
            <div className="font-mono font-semibold tabular-nums">
              {c0.nov21_all_valid_bias.toFixed(2)}× → {c4.nov21_all_valid_bias.toFixed(2)}×
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[var(--muted)]">{td.csi}</div>
            <div className="font-mono font-semibold tabular-nums">
              {c0.nov21_all_valid_csi.toFixed(4)} → {c4.nov21_all_valid_csi.toFixed(4)}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div data-tour-id="dss-defense-table" className="rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 lg:col-span-7">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-semibold">{td.table}</span>
            {data.knee_point && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                {uiLang === "vi" ? "Cân bằng nhất:" : "Best Balance:"}{" "}
                {friendlyPortfolioLabel(data.knee_point.design_id, uiLang, true)}
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-[11px]">
              <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                <tr>
                  <th className="py-1 pr-1.5">{td.code}</th>
                  <th className="pr-1.5">{td.layers}</th>
                  <th className="pr-1.5 text-right">{uiLang === "vi" ? "Chi phí (triệu $)" : "Build Cost (M$)"}</th>
                  <th className="pr-1.5 text-right">{uiLang === "vi" ? "Giảm ngập" : "Flood Cut"}</th>
                  <th className="pr-1.5 text-right">{uiLang === "vi" ? "Lợi ích / 1$ vốn" : "Benefit / $1"}</th>
                  <th className="pr-1.5 text-center">{td.envelope}</th>
                  <th className="text-right">{td.action}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {data.portfolios.map((row) => {
                  const isKnee = data.knee_point?.design_id === row.design_id;
                  const isMaxBcr = row.design_id === "D06_L1_med";
                  const isActive = row.design_id === "D00_B0"
                    ? isD00BaselineActive
                    : activeRetrofitDesign === row.design_id;
                  const bcr = row.BCR_gated_p10_p50_p90;
                  const layers = friendlyLayerSummary(row, uiLang);
                  return (
                    <tr key={row.design_id} className={isActive ? "bg-emerald-50/70 dark:bg-emerald-500/10" : ""}>
                      <td className="py-1 pr-1.5 whitespace-nowrap">
                        <span className="font-medium">{friendlyPortfolioLabel(row.design_id, uiLang)}</span>
                        {isKnee && (
                          <span className="ml-1 rounded bg-amber-100 px-1 text-[10.5px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                            {uiLang === "vi" ? "Cân bằng nhất" : "Best Balance"}
                          </span>
                        )}
                        {isMaxBcr && (
                          <span className="ml-1 rounded bg-emerald-100 px-1 text-[10.5px] font-semibold text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200">
                            {uiLang === "vi" ? "Lợi vốn nhất" : "Highest Return"}
                          </span>
                        )}
                      </td>
                      <td className="pr-1.5 text-[11px] text-[var(--muted)]">{layers}</td>
                      <td className="pr-1.5 text-right font-mono tabular-nums">
                        {row.CAPEX_MUSD_central != null ? row.CAPEX_MUSD_central.toFixed(1) : "—"}
                      </td>
                      <td className="pr-1.5 text-right font-mono tabular-nums text-sky-700 dark:text-sky-300">
                        {row.E_dose_red_pct.toFixed(2)}%
                      </td>
                      <td className="pr-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {bcr ? `${bcr[1].toFixed(2)}× [${bcr[0].toFixed(2)}–${bcr[2].toFixed(2)}]` : "—"}
                      </td>
                      <td className="pr-1.5 text-center whitespace-nowrap">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${row.operational_envelope
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                            : "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200"
                            }`}
                        >
                          {row.operational_envelope ? td.within : td.outside}
                        </span>
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          disabled={!onApplyPaper2Portfolio || !data.c4_available}
                          onClick={() => onApplyPaper2Portfolio?.(row)}
                          className={`rounded border px-1.5 py-0.5 text-[11px] font-medium disabled:opacity-40 ${isActive
                            ? "border-emerald-500 bg-emerald-600 text-white"
                            : "border-[var(--line)] bg-[var(--panel)] hover:bg-zinc-100 dark:hover:bg-[#232730]"
                            }`}
                        >
                          {isActive ? td.active : td.apply}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div data-tour-id="dss-defense-bcr-delay" className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{td.delay}</span>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--muted)]">{uiLang === "vi" ? "Sai số mưa:" : "Rain error:"}</span>
              <div className="flex rounded border border-[var(--line)] bg-[var(--panel)] p-0.5 text-[11px]">
                {(
                  [
                    ["sigma_10pct", "±10%"],
                    ["sigma_20pct", "±20%"],
                    ["sigma_30pct", "±30%"],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={sigma === k}
                    onClick={() => setSigma(k)}
                    className={`rounded px-1.5 py-0.5 font-mono ${sigma === k ? "bg-sky-600 text-white" : ""}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {hasSeries ? (
            <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full">
              {[0, 0.5, 1].map((f) => {
                const v = f * maxY;
                const y = yPos(v);
                return (
                  <g key={f}>
                    <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                    <text x={padL - 5} y={y + 3} textAnchor="end" fill="var(--chart-text)" fontSize="10">
                      {v.toFixed(1)}×
                    </text>
                  </g>
                );
              })}
              <path d={pathOf(p06)} fill="none" stroke="#10b981" strokeWidth="2.3" />
              <path d={pathOf(p08)} fill="none" stroke="#0ea5e9" strokeWidth="2.1" strokeDasharray="4 3" />
              {delays.map((d, i) => {
                const v06 = p06[i];
                const v08 = p08[i];
                const y06 = v06 != null ? yPos(v06) : null;
                const y08 = v08 != null ? yPos(v08) : null;
                let lblY06 = y06 != null ? Math.max(12, y06 - 7) : 0;
                let lblY08 = y08 != null ? Math.min(H - padB - 6, y08 + 13) : 0;
                if (y06 != null && y08 != null) {
                  if (y06 <= y08) {
                    lblY06 = Math.max(12, y06 - 7);
                    lblY08 =
                      y08 + 13 > H - padB - 4 && y08 - y06 >= 20
                        ? y08 - 7
                        : Math.min(H - padB - 6, Math.max(y08 + 13, lblY06 + 12));
                  } else {
                    lblY08 = Math.max(12, y08 - 7);
                    lblY06 =
                      y06 + 13 > H - padB - 4 && y06 - y08 >= 20
                        ? y06 - 7
                        : Math.min(H - padB - 6, Math.max(y06 + 13, lblY08 + 12));
                  }
                }
                return (
                  <g key={d}>
                    {v06 != null && y06 != null && (
                      <>
                        <circle cx={xPos(i)} cy={y06} r="3.2" fill="#10b981" />
                        <text x={xPos(i)} y={lblY06} textAnchor="middle" fill="#10b981" fontSize="9.5" fontWeight="600">
                          {v06.toFixed(2)}×
                        </text>
                      </>
                    )}
                    {v08 != null && y08 != null && (
                      <>
                        <circle cx={xPos(i)} cy={y08} r="3" fill="#0ea5e9" />
                        <text x={xPos(i)} y={lblY08} textAnchor="middle" fill="#0ea5e9" fontSize="9">
                          {v08.toFixed(2)}×
                        </text>
                      </>
                    )}
                    <text x={xPos(i)} y={H - 8} textAnchor="middle" fill="var(--chart-text)" fontSize="10">
                      +{d}h
                    </text>
                  </g>
                );
              })}
            </svg>
          ) : (
            <div className="flex h-36 items-center justify-center text-[11px] text-[var(--muted)]">{td.noSeries}</div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span className="font-medium text-emerald-700 dark:text-emerald-300">— {friendlyPortfolioLabel("D06_L1_med", uiLang, true)}</span>
            <span className="font-medium text-sky-700 dark:text-sky-300">--- {friendlyPortfolioLabel("D08_L1med_L2_1500", uiLang, true)}</span>
          </div>
          <p className="text-[11px] leading-snug text-[var(--muted)]">{td.tradeoff}</p>
        </div>
      </div>
      </div>
      )}

      {(showEquity || showFiro) && (
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {showEquity && (
          <div data-tour-id="dss-defense-equity" className={`space-y-2 rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 ${showFiro ? "lg:col-span-7" : "lg:col-span-12"}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {uiLang === "vi"
                  ? "Công bằng giữa các vùng: Tiền thiệt hại giảm được (Siêu lũ 11/2025, triệu USD)"
                  : "Fairness Across Areas: Avoided Damage (Nov 2025 Flood, M$)"}
              </span>
              {baseBuilt != null && baseCrop != null && (
                <span className="rounded border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--muted)]">
                  {uiLang === "vi" ? "Thiệt hại nền:" : "Baseline:"}{" "}
                  <strong className="text-zinc-900 dark:text-[#ededef]">${baseBuilt.toFixed(1)}M</strong>{" "}
                  {uiLang === "vi" ? "nhà ở" : "built-up"} ·{" "}
                  <strong className="text-zinc-900 dark:text-[#ededef]">${baseCrop.toFixed(1)}M</strong>{" "}
                  {uiLang === "vi" ? "lúa" : "crop"}
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <svg viewBox={`0 0 ${EW} ${EH}`} className="h-48 w-full min-w-[440px]">
                {eTickVals.map((tv) => {
                  const y = eY(tv);
                  return (
                    <g key={tv.toFixed(2)}>
                      <line
                        x1={ePadL}
                        x2={EW - ePadR}
                        y1={y}
                        y2={y}
                        stroke={tv === 0 ? "var(--chart-text)" : "var(--chart-grid)"}
                        strokeDasharray={tv === 0 ? undefined : "3 3"}
                        strokeWidth={tv === 0 ? 1.2 : 1}
                        opacity={tv === 0 ? 0.7 : 1}
                      />
                      <text x={ePadL - 6} y={y + 3} textAnchor="end" fill="var(--chart-text)" fontSize="9.5">
                        {tv === 0 ? "0" : `${tv > 0 ? "+" : ""}${tv.toFixed(1)}`}
                      </text>
                    </g>
                  );
                })}
                {equityCategories.map((cat, gi) => {
                  const gx = ePadL + gi * eGroupW;
                  const totalW = equityDesigns.length * (eBarW + 3) - 3;
                  const startX = gx + (eGroupW - totalW) / 2;
                  return (
                    <g key={cat.key}>
                      {equityDesigns.map((d, di) => {
                        const val = d.eq[cat.key] ?? 0;
                        const yVal = eY(val);
                        const barY = val >= 0 ? yVal : eY0;
                        const barH = Math.max(1.5, Math.abs(eY0 - yVal));
                        const x = startX + di * (eBarW + 3);
                        const fill = val < 0 ? "#e11d48" : d.color;
                        return (
                          <g key={d.id}>
                            <rect x={x} y={barY} width={eBarW} height={barH} rx="2" fill={fill} />
                            {val < -0.05 && (
                              <text
                                x={x + eBarW / 2}
                                y={barY + barH + 10}
                                textAnchor="middle"
                                fill="#e11d48"
                                fontSize="8.5"
                                fontWeight="600"
                              >
                                {val.toFixed(2)}
                              </text>
                            )}
                            {d.id === "D10_L1med_L2_3029_L3_4km" && val > 0.2 && (
                              <text
                                x={x + eBarW / 2}
                                y={Math.max(11, barY - 4)}
                                textAnchor="middle"
                                fill="var(--chart-text)"
                                fontSize="8.5"
                                fontWeight="600"
                              >
                                +{val.toFixed(1)}
                              </text>
                            )}
                          </g>
                        );
                      })}
                      <text x={gx + eGroupW / 2} y={EH - 14} textAnchor="middle" fill="var(--chart-text)" fontSize="10">
                        {cat.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                {equityDesigns.map((d) => (
                  <span key={d.id} className="inline-flex items-center gap-1 font-mono">
                    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: d.color }} />
                    {d.short}
                  </span>
                ))}
                <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-rose-600" />
                  {uiLang === "vi" ? "Tăng thiệt hại (đẩy rủi ro)" : "Added damage (risk transfer)"}
                </span>
              </div>
              {hoaThinhD10 != null && (
                <span className="text-indigo-700 dark:text-indigo-300">
                  {uiLang === "vi" ? "Xã Hòa Thịnh (3 biện pháp):" : "Hoa Thinh (3-Layer):"} +${hoaThinhD10.toFixed(2)}M
                </span>
              )}
            </div>

            {rtaOrder.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-1.5 text-[11px]">
                <span className="font-semibold text-[var(--muted)]">
                  {uiLang === "vi" ? "Kiểm tra không đẩy ngập sang xóm bên:" : "No Downstream Harm Check:"}
                </span>
                {rtaOrder.map((key) => {
                  const pass = rta[key]?.zone_mean_pass === true;
                  return (
                    <span
                      key={key}
                      className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${pass
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                        : "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200"
                        }`}
                    >
                      {friendlyRiskTransferKey(key, uiLang)}:{" "}
                      {pass ? (uiLang === "vi" ? "An toàn" : "Safe") : (uiLang === "vi" ? "Đẩy ngập" : "Shifts Risk")}
                    </span>
                  );
                })}
              </div>
            )}

            <p className="text-[11px] leading-snug text-[var(--muted)]">
              {uiLang === "vi"
                ? "Chỉ mở cống tại một điểm (CT.01) giảm ngập vùng Tây (+2,51 triệu $) nhưng dồn nước xuống làm tăng thiệt hại vùng Giữa (−0,91 triệu $). Kết hợp cả 3 biện pháp (xả sớm + mở cống + tràn ruộng) giúp cả 3 vùng, xã Hòa Thịnh và ruộng lúa đều giảm thiệt hại cùng lúc."
                : "Opening culverts in one spot (CT.01 only) helps the West (+$2.51M) but pushes extra water to the Middle (−$0.91M). Combining all three measures (early release, wider culverts, and farmland overflow) reduces damages across all three zones, Hoa Thinh, and cropland together."}
            </p>
          </div>
        )}

        {showFiro && (
          <div data-tour-id="dss-defense-firo" className={`space-y-2 rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5 ${showEquity ? "lg:col-span-5" : "lg:col-span-12"}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {uiLang === "vi"
                  ? "Hiệu quả xả nước đón lũ theo số giờ biết tin sớm"
                  : "Benefit of Early Dam Release by Warning Time"}
              </span>
              {hasStormX && (
                <div className="flex rounded border border-[var(--line)] bg-[var(--panel)] p-0.5 text-[11px]">
                  {(["Storm_H", "Storm_X"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      aria-pressed={firoStorm === st}
                      onClick={() => setFiroStorm(st)}
                      className={`rounded px-1.5 py-0.5 ${firoStorm === st ? "bg-indigo-600 text-white" : ""}`}
                    >
                      {st === "Storm_H"
                        ? (uiLang === "vi" ? "Siêu lũ 11/2025" : "Nov 2025 Flood")
                        : (uiLang === "vi" ? "Lũ cực đoan (+20%)" : "Extreme +20%")}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <svg viewBox={`0 0 ${FW} ${FH}`} className="h-48 w-full">
              {[0, 0.5, 1].map((f) => {
                const v = f * firoMaxY;
                const y = fY(v);
                return (
                  <g key={f}>
                    <line x1={fPadL} x2={FW - fPadR} y1={y} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                    <text x={fPadL - 6} y={y + 3} textAnchor="end" fill="var(--chart-text)" fontSize="9.5">
                      {v.toFixed(1)}%
                    </text>
                  </g>
                );
              })}
              {firoSeries.map((s) => {
                let started = false;
                const d = s.pts
                  .map((v, i) => {
                    if (v == null) return null;
                    const cmd = started ? "L" : "M";
                    started = true;
                    return `${cmd} ${fX(i).toFixed(1)} ${fY(v).toFixed(1)}`;
                  })
                  .filter(Boolean)
                  .join(" ");
                return (
                  <g key={s.id}>
                    <path d={d} fill="none" stroke={s.color} strokeWidth="2.2" strokeDasharray={s.dash || undefined} />
                    {s.pts.map((v, i) =>
                      v != null ? <circle key={i} cx={fX(i)} cy={fY(v)} r="3" fill={s.color} /> : null
                    )}
                  </g>
                );
              })}
              {firoEndLabels.map((lbl) => (
                <text
                  key={lbl.id}
                  x={FW - fPadR + 8}
                  y={lbl.y + 3}
                  fill={lbl.color}
                  fontSize="9.5"
                  fontWeight="600"
                >
                  {lbl.text}
                </text>
              ))}
              {firoLeads.map((l, i) => (
                <text key={l.key} x={fX(i)} y={FH - 9} textAnchor="middle" fill="var(--chart-text)" fontSize="10">
                  {l.label}
                </text>
              ))}
            </svg>

            <p className="text-[11px] leading-snug text-[var(--muted)]">
              {uiLang === "vi"
                ? "Càng biết lũ sớm (tới 42 giờ), hồ chứa càng xả bớt nước hiệu quả. Ngay cả khi dự báo muộn (0 giờ), việc mở rộng cống và làm tràn ruộng vẫn giữ được mức giảm ngập ổn định."
                : "Longer warning times (up to 42 h) let reservoirs pre-release more water safely. Even with 0 h warning, wider culverts and farmland overflow still keep a steady baseline flood reduction."}
            </p>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
