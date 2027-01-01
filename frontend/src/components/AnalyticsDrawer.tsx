import { useCallback, useEffect, useId, useState } from "react";
import { BarChart3, Maximize2, Minimize2, Route, X } from "lucide-react";
import { UI_TEXT, type UiLang } from "../i18n";
import type { MetadataResponse, PredictFloodResponse } from "../types/flood";
import { CulvertOptimizationView, type OptimizationOption } from "./CulvertOptimizationView";

interface Props {
  uiLang: UiLang;
  open: boolean;
  prediction: PredictFloodResponse | null;
  metadata: MetadataResponse | null;
  activeDesign: string | null;
  onApplyDesign: (option: OptimizationOption) => void;
  requestedTab?: { tab: AnalyticsTabId; seq: number } | null;
  onClose: () => void;
}

export type AnalyticsTabId = "transect" | "roads" | "optimization";

export function AnalyticsDrawer({
  uiLang,
  open,
  prediction,
  metadata,
  activeDesign,
  onApplyDesign,
  requestedTab = null,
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
          <option value="optimization">{uiLang === "vi" ? "Mở cống & chi phí" : "Culverts & costs"}</option>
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
          <TabBtn active={tab === "optimization"} onClick={() => setTab("optimization")} icon={<Route className="h-3.5 w-3.5" />}>
            {uiLang === "vi" ? "Mở cống & chi phí" : "Culverts & costs"}
          </TabBtn>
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
        <p className="mb-1 text-[11px] text-amber-800 dark:text-amber-200">
          {uiLang === "vi" ? "Δh là chênh lệch ngập mô phỏng; chưa kiểm chứng độ chính xác đến cm. Tác động CT.01 phụ thuộc vào giả định địa hình và cầu/cống." : "Δh is a simulated depth difference; centimetre accuracy is unverified. CT.01 effects depend on terrain and bridge/culvert assumptions."}
        </p>
        {tab === "transect" && (
          <div className="h-full min-h-[220px]">
            <TransectChart uiLang={uiLang} prediction={prediction} />
          </div>
        )}
        {tab === "roads" && (
          <RoadsSafetyView
            uiLang={uiLang}
            prediction={prediction}
          />
        )}
        {tab === "optimization" && (
          <CulvertOptimizationView uiLang={uiLang} metadata={metadata} activeDesign={activeDesign} onApply={onApplyDesign} />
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

