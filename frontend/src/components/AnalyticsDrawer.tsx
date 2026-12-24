import { useCallback, useState } from "react";
import { BarChart3, Brain, Cpu, Maximize2, Minimize2, Route, X } from "lucide-react";
import { UI_TEXT, type UiLang } from "../i18n";
import type { MetadataResponse, PredictFloodResponse, ShapExplainResponse } from "../types/flood";

interface Props {
  uiLang: UiLang;
  open: boolean;
  prediction: PredictFloodResponse | null;
  metadata: MetadataResponse | null;
  shap: ShapExplainResponse | null;
  activeRetrofitDesign: string | null;
  onApplyParetoDesign: (designId: string) => void;
  onClose: () => void;
}

type TabId = "transect" | "shap_did" | "roads_pareto" | "validation_gaps";

export function AnalyticsDrawer({
  uiLang,
  open,
  prediction,
  metadata,
  shap,
  activeRetrofitDesign,
  onApplyParetoDesign,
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
                        · Hòa Thịnh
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

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
      </div>

      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            {t.didTitle}
          </span>
          <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            Radar CT.01: +{metadata.ct01_radar_construction.net_embankment_backscatter_shift_db} dB
          </span>
        </div>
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

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.valBenchTitle}
        </div>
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
                <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {bench[m].mae_m?.toFixed(4)}m
                </td>
                <td className="text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                  {bench[m].nse?.toFixed(3)}
                </td>
                <td className="text-right font-mono tabular-nums text-sky-700 dark:text-sky-300">
                  {bench[m].csi_015m?.toFixed(3)}
                </td>
                <td className="text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {bench[m].total_latency_ms?.toFixed(0)}ms
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {metadata.gap_d_ood_superflood?.LSG_Physics_Guided_LightGBM && (
          <div className="mt-2 rounded border border-violet-300 bg-violet-50 p-1.5 text-xs text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200">
            {t.valOodNote(metadata.gap_d_ood_superflood.n_test_superflood_scenarios)}{" "}
            <b className="font-mono">{metadata.gap_d_ood_superflood.LSG_Physics_Guided_LightGBM.csi_015m?.toFixed(4)}</b> vs Pure{" "}
            {metadata.gap_d_ood_superflood.Pure_LightGBM?.csi_015m?.toFixed(4)}
          </div>
        )}
      </div>

      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.valGapATitle}
        </div>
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
                <td className="text-right font-mono tabular-nums text-rose-700 dark:text-rose-300">
                  +{r.west_p95_delta_H_CT01_m.toFixed(3)}m
                </td>
                <td className="text-right font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  +{r.hoa_thinh_p95_delta_H_CT01_m.toFixed(3)}m
                </td>
                <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  +{r.west_p95_extra_stagnation_h.toFixed(2)}h
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 dark:border-[#1E293B] dark:bg-[#070D19]/70">
        <div className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t.valSarTitle}
        </div>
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
                <td className="text-right font-mono font-bold tabular-nums text-cyan-700 dark:text-cyan-300">
                  {s.flooded_area_km2.toFixed(2)} km²
                </td>
                <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {s.west_ct01_0_4km_flooded_km2.toFixed(1)} / {s.east_ct01_0_4km_flooded_km2.toFixed(1)} km²
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-2 rounded border border-orange-300 bg-orange-50 p-1.5 text-xs text-orange-900 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-200">
          {t.val30mNote} p95 = +{metadata.gap_c_nested_30m.p95_delta_H_CT01_30m_m}m, max ={" "}
          <b className="font-mono">+{metadata.gap_c_nested_30m.max_delta_H_CT01_30m_m}m</b> {t.val30mDouble}
        </div>
      </div>
    </div>
  );
}
