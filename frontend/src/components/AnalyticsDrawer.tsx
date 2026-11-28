import { useState } from "react";
import { BarChart3, Brain, Cpu, Maximize2, Minimize2, Route } from "lucide-react";
import type { MetadataResponse, PredictFloodResponse, ShapExplainResponse } from "../types/flood";

interface Props {
  prediction: PredictFloodResponse | null;
  metadata: MetadataResponse | null;
  shap: ShapExplainResponse | null;
  activeRetrofitDesign: string | null;
  onApplyParetoDesign: (designId: string) => void;
}

type TabId = "transect" | "shap_did" | "roads_pareto" | "validation_gaps";

export function AnalyticsDrawer({
  prediction,
  metadata,
  shap,
  activeRetrofitDesign,
  onApplyParetoDesign,
}: Props) {
  const [tab, setTab] = useState<TabId>("transect");
  const [shapEra, setShapEra] = useState<"2025" | "2021">("2025");
  const [drawerSize, setDrawerSize] = useState<"collapsed" | "normal" | "expanded">("normal");

  const heightClass =
    drawerSize === "collapsed" ? "h-[40px]" : drawerSize === "expanded" ? "h-[410px]" : "h-[260px]";

  return (
    <section className={`no-print flex flex-col border-t border-slate-800 bg-slate-900/95 transition-all ${heightClass}`}>
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-1.5">
        <div className="flex flex-wrap gap-1">
          <TabBtn active={tab === "transect"} onClick={() => { setTab("transect"); if (drawerSize === "collapsed") setDrawerSize("normal"); }} icon={<BarChart3 className="h-3.5 w-3.5" />}>
            Trắc dọc Mực nước &amp; ΔH
          </TabBtn>
          <TabBtn active={tab === "shap_did"} onClick={() => { setTab("shap_did"); if (drawerSize === "collapsed") setDrawerSize("normal"); }} icon={<Brain className="h-3.5 w-3.5" />}>
            TreeSHAP &amp; Kiểm định DiD
          </TabBtn>
          <TabBtn active={tab === "roads_pareto"} onClick={() => { setTab("roads_pareto"); if (drawerSize === "collapsed") setDrawerSize("normal"); }} icon={<Route className="h-3.5 w-3.5" />}>
            Giao thông &amp; Tối ưu Pareto (Gap E)
          </TabBtn>
          <TabBtn active={tab === "validation_gaps"} onClick={() => { setTab("validation_gaps"); if (drawerSize === "collapsed") setDrawerSize("normal"); }} icon={<Cpu className="h-3.5 w-3.5" />}>
            Kiểm chuẩn AI &amp; Lưới 30m (Gaps A–D)
          </TabBtn>
        </div>

        <div className="flex items-center gap-2">
          {tab === "shap_did" && drawerSize !== "collapsed" && (
            <div className="flex rounded border border-slate-700 bg-slate-950 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setShapEra("2025")}
                className={`rounded px-2 py-0.5 font-semibold ${
                  shapEra === "2025" ? "bg-rose-500/25 text-rose-200" : "text-slate-400"
                }`}
              >
                2025 (Sau CT.01)
              </button>
              <button
                type="button"
                onClick={() => setShapEra("2021")}
                className={`rounded px-2 py-0.5 font-semibold ${
                  shapEra === "2021" ? "bg-sky-500/25 text-sky-200" : "text-slate-400"
                }`}
              >
                2021 (Trước CT.01)
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              setDrawerSize((s) => (s === "normal" ? "expanded" : s === "expanded" ? "collapsed" : "normal"))
            }
            title="Thu gọn / Mở rộng bảng phân tích"
            className="rounded border border-slate-700 bg-slate-950 p-1 text-slate-300 hover:bg-slate-800"
          >
            {drawerSize === "expanded" ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {drawerSize !== "collapsed" && (
        <div className="flex-1 overflow-y-auto px-4 py-2.5">
          {tab === "transect" && <TransectChart prediction={prediction} />}
          {tab === "shap_did" && <ShapAndDidView shap={shap} metadata={metadata} era={shapEra} />}
          {tab === "roads_pareto" && (
            <RoadsAndParetoView
              prediction={prediction}
              metadata={metadata}
              activeRetrofitDesign={activeRetrofitDesign}
              onApplyParetoDesign={onApplyParetoDesign}
            />
          )}
          {tab === "validation_gaps" && <ValidationAndGapsView metadata={metadata} />}
        </div>
      )}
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
      className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
        active
          ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
          : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
      }`}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

function TransectChart({ prediction }: { prediction: PredictFloodResponse | null }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!prediction || prediction.cross_section.points.length < 2) {
    return <div className="text-xs text-slate-400">Đang tải dữ liệu mặt cắt thủy lực...</div>;
  }
  const pts = prediction.cross_section.points;
  const W = 900;
  const H = 180;
  const padL = 42;
  const padR = 16;
  const padT = 16;
  const padB = 24;

  const ys = pts.flatMap((p) => [p.ground_m, p.stage_active_m, p.stage_base_m]);
  const yMin = Math.max(0, Math.floor(Math.min(...ys)));
  const yMax = Math.ceil(Math.max(...ys, yMin + 4));

  const xScale = (i: number) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const yScale = (v: number) => H - padB - ((v - yMin) / Math.max(yMax - yMin, 1)) * (H - padT - padB);

  const groundArea = [
    `M ${xScale(0)} ${H - padB}`,
    ...pts.map((p, i) => `L ${xScale(i).toFixed(1)} ${yScale(p.ground_m).toFixed(1)}`),
    `L ${xScale(pts.length - 1)} ${H - padB} Z`,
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
    <div className="grid h-full grid-cols-1 gap-3 lg:grid-cols-4">
      <div className="relative lg:col-span-3">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * W;
            const norm = Math.min(1, Math.max(0, (relX - padL) / (W - padL - padR)));
            setHoverIdx(Math.round(norm * (pts.length - 1)));
          }}
          className="h-[180px] w-full cursor-crosshair rounded-lg border border-slate-800 bg-slate-950/70"
        >
          {[0, 0.33, 0.66, 1].map((t) => {
            const val = yMin + t * (yMax - yMin);
            const y = yScale(val);
            return (
              <g key={t}>
                <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                <text x={padL - 5} y={y + 3} textAnchor="end" fill="#94a3b8" fontSize="9">
                  {val.toFixed(1)}m
                </text>
              </g>
            );
          })}

          <path d={groundArea} fill="#334155" opacity={0.75} />
          <path d={lineBase} fill="none" stroke="#38bdf8" strokeWidth="1.8" strokeDasharray="5 3" />
          <path d={lineActive} fill="none" stroke="#f43f5e" strokeWidth="2.3" />

          {ctIdx >= 0 && (
            <g>
              <line x1={xScale(ctIdx)} x2={xScale(ctIdx)} y1={padT} y2={H - padB} stroke="#ef4444" strokeWidth="1.5" strokeDasharray="2 2" />
              <text x={xScale(ctIdx) + 4} y={padT + 10} fill="#fca5a5" fontSize="9.5" fontWeight="bold">
                CT.01
              </text>
            </g>
          )}
          {qlIdx >= 0 && (
            <g>
              <line x1={xScale(qlIdx)} x2={xScale(qlIdx)} y1={padT} y2={H - padB} stroke="#f59e0b" strokeWidth="1.3" strokeDasharray="2 2" />
              <text x={xScale(qlIdx) + 4} y={padT + 22} fill="#fcd34d" fontSize="9.5" fontWeight="bold">
                QL.1A
              </text>
            </g>
          )}

          {hoverIdx !== null && hp && (
            <g>
              <line x1={xScale(hoverIdx)} x2={xScale(hoverIdx)} y1={padT} y2={H - padB} stroke="#22d3ee" strokeWidth="1" />
              <circle cx={xScale(hoverIdx)} cy={yScale(hp.stage_active_m)} r="3.5" fill="#f43f5e" stroke="#fff" strokeWidth="1" />
            </g>
          )}

          <text x={padL + 4} y={H - 7} fill="#94a3b8" fontSize="9">
            ← Phía Tây (Thượng lưu Sông Ba)
          </text>
          <text x={W - padR} y={H - 7} textAnchor="end" fill="#94a3b8" fontSize="9">
            Phía Đông (Ra Biển Đông) →
          </text>
        </svg>

        {hp && (
          <div className="pointer-events-none absolute right-2 top-2 rounded border border-slate-700 bg-slate-950/90 px-2 py-1 text-[10px] text-slate-200">
            Kinh độ <b>{hp.lon.toFixed(4)}°E</b> ({hp.signed_dist_km >= 0 ? `Tây ${hp.signed_dist_km.toFixed(2)}` : `Đông ${Math.abs(hp.signed_dist_km).toFixed(2)}`} km) • Nền {hp.ground_m}m • {prediction.infra_state} {hp.stage_active_m}m • ΔH <b className="text-rose-300">{hp.delta_h_m >= 0 ? "+" : ""}{hp.delta_h_m.toFixed(3)}m</b>
          </div>
        )}
      </div>

      <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs">
        <div>
          <div className="font-semibold text-sky-300">Mặt cắt Vĩ độ {prediction.cross_section.latitude_deg.toFixed(4)}°N</div>
          <div className="mt-2 space-y-1.5 text-[11px]">
            <div className="flex items-center gap-2">
              <span className="inline-block h-0.5 w-4 bg-rose-500" /> Mực nước {prediction.infra_state} (Hiện hành)
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-0.5 w-4 border-b-2 border-dashed border-sky-400" /> Đối chứng {prediction.compare_baseline}
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-4 rounded-xs bg-slate-600" /> Địa hình nền (m MSL)
            </div>
          </div>
        </div>
        <div className="rounded border border-rose-500/30 bg-rose-500/10 p-2 text-[11px]">
          <div className="text-slate-300">Đỉnh dềnh trên mặt cắt này:</div>
          <div className="text-sm font-bold text-rose-300">+{prediction.cross_section.max_delta_h_m.toFixed(3)} m</div>
        </div>
      </div>
    </div>
  );
}

function ShapAndDidView({
  shap,
  metadata,
  era,
}: {
  shap: ShapExplainResponse | null;
  metadata: MetadataResponse | null;
  era: "2025" | "2021";
}) {
  if (!shap || !metadata) return <div className="text-xs text-slate-400">Đang tải kết quả TreeSHAP &amp; DiD...</div>;
  const eraObj = era === "2025" ? shap.era_2025_post_ct01 : shap.era_2021_pre_ct01;
  const infraSet = new Set(["West_Expressway_Shadow", "West_QL1A_Shadow", "Culvert_Bridge_Density"]);
  const didRows = metadata.did_stratification.filter((r) => r.elevation_band_m !== "15.0-20.0");

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-2 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-slate-200">
            TreeSHAP ({era === "2025" ? "Siêu lũ 21/11/2025 — Sau CT.01" : "Lũ 30/11/2021 — Trước CT.01"})
          </span>
          <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
            Hạ tầng &amp; Cống: {eraObj.grouped_pct.transport_infrastructure_and_culverts_pct.toFixed(2)}%
          </span>
        </div>
        <div className="space-y-1">
          {eraObj.ranking.slice(0, 7).map((r) => {
            const isInfra = infraSet.has(r.feature);
            return (
              <div key={r.feature} className="flex items-center gap-2 text-[10px]">
                <span className={`w-40 truncate ${isInfra ? "font-bold text-rose-300" : "text-slate-300"}`}>
                  {r.feature}
                </span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full ${isInfra ? "bg-rose-500" : "bg-sky-500"}`}
                    style={{ width: `${Math.min(100, r.importance_pct * 4)}%` }}
                  />
                </div>
                <span className="w-11 text-right font-semibold tabular-nums text-slate-200">
                  {r.importance_pct.toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-2 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-slate-200">Kiểm định Nhân quả DiD Trước–Sau Cao tốc (0–4 km Tây vs. Đông)</span>
          <span className="text-[10px] text-emerald-300">Radar CT.01: +{metadata.ct01_radar_construction.net_embankment_backscatter_shift_db} dB</span>
        </div>
        <table className="w-full text-left text-[10px]">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-1">Dải cao độ</th>
              <th>Trước CT.01</th>
              <th>Sau CT.01 (2025)</th>
              <th className="text-right">Causal DiD</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {didRows.map((d) => (
              <tr key={d.elevation_band_m}>
                <td className="py-1 font-medium text-slate-200">{d.elevation_band_m} m</td>
                <td className="tabular-nums text-slate-300">+{d.gap_pre_pp.toFixed(2)} pp</td>
                <td className="tabular-nums text-slate-300">+{d.gap_post2025_pp.toFixed(2)} pp</td>
                <td className={`text-right font-bold tabular-nums ${d.did_pp > 0.5 ? "text-rose-400" : "text-slate-400"}`}>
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
  prediction,
  metadata,
  activeRetrofitDesign,
  onApplyParetoDesign,
}: {
  prediction: PredictFloodResponse | null;
  metadata: MetadataResponse | null;
  activeRetrofitDesign: string | null;
  onApplyParetoDesign: (designId: string) => void;
}) {
  if (!prediction || !metadata) return null;
  const allDesigns = metadata.gap_e_pareto_front.all_verified_150m_designs;
  const paretoIds = new Set(metadata.gap_e_pareto_front.pareto_optimal_150m_front.map((x) => x.design_id));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 text-[11px] font-semibold text-slate-200">
          Trạng thái An toàn Giao thông Theo Ngưỡng Pregnolato et al. (2017)
        </div>
        <table className="w-full text-left text-[10px]">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-1">Phân đoạn hành lang</th>
              <th>Trạng thái</th>
              <th className="text-right">Sâu cực đại</th>
              <th className="text-right">Chia cắt (≥0,3m)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {prediction.cut_off_segments.map((s) => (
              <tr key={s.segment_name}>
                <td className="py-1 text-slate-200">{s.segment_name}</td>
                <td>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                      s.status === "IMPASSABLE"
                        ? "bg-rose-500/20 text-rose-300"
                        : s.status === "CAUTION"
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-emerald-500/20 text-emerald-300"
                    }`}
                  >
                    {s.status}
                  </span>
                </td>
                <td className="text-right tabular-nums text-slate-300">{s.max_depth_m.toFixed(2)} m</td>
                <td className="text-right font-semibold tabular-nums text-slate-200">{s.impassable_pct.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-slate-200">Phương án Mở rộng Cống CT.01 (Kiểm chứng 150m ở Q=16.100)</span>
          <span className="text-[10px] text-amber-300">30m Hotspot: +{metadata.gap_c_nested_30m.max_delta_H_CT01_30m_m} m</span>
        </div>
        <table className="w-full text-left text-[10px]">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-1">Phương án</th>
              <th>4 đoạn (Tuy An / Phú Hòa / Hòa Thịnh / Đông Hòa)</th>
              <th className="text-right">Mở rộng</th>
              <th className="text-right">Tây p95 ΔH</th>
              <th className="text-right">Mô phỏng</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {allDesigns.map((p) => {
              const isPareto = paretoIds.has(p.design_id);
              const isActive = activeRetrofitDesign === p.design_id;
              return (
                <tr key={p.design_id} className={isActive ? "bg-emerald-500/15" : isPareto ? "bg-slate-900/60" : ""}>
                  <td className="py-1 font-bold text-slate-100">
                    {p.design_id}{" "}
                    {isPareto && <span className="rounded bg-emerald-500/20 px-1 text-[8.5px] text-emerald-300">Pareto</span>}
                    {p.design_id === "P-03" && <span className="rounded bg-sky-500/20 px-1 text-[8.5px] text-sky-300">Hòa Thịnh</span>}
                  </td>
                  <td className="tabular-nums text-slate-300">
                    {p.seg_alphas.map((a) => `${(a * 100).toFixed(1)}%`).join(" / ")}
                  </td>
                  <td className="text-right tabular-nums text-slate-300">+{p.equivalent_added_opening_m.toFixed(0)} m</td>
                  <td className="text-right font-bold tabular-nums text-emerald-300">+{p.west_p95_delta_H_CT01_m.toFixed(3)} m</td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => onApplyParetoDesign(p.design_id)}
                      className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                        isActive ? "bg-emerald-500 text-slate-950" : "bg-slate-800 text-sky-300 hover:bg-slate-700"
                      }`}
                    >
                      {isActive ? "Đang chạy" : "Áp dụng"}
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

function ValidationAndGapsView({ metadata }: { metadata: MetadataResponse | null }) {
  if (!metadata) return null;
  const bench = metadata.surrogate_benchmark;
  const models = Object.keys(bench);
  const gapA = metadata.gap_a_culvert_sensitivity;
  const sarSeq = metadata.nov2025_multitemporal_sar;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 text-[11px] font-semibold text-slate-200">
          Benchmark 36 Kịch bản Độc lập &amp; Ngoại suy OOD (Gap D)
        </div>
        <table className="w-full text-left text-[10px]">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-1">Mô hình</th>
              <th className="text-right">MAE</th>
              <th className="text-right">NSE</th>
              <th className="text-right">CSI</th>
              <th className="text-right">Độ trễ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {models.map((m) => (
              <tr key={m}>
                <td className="py-1 font-medium text-slate-200">{m.replace("_Physics_Guided_", " ")}</td>
                <td className="text-right tabular-nums text-slate-300">{bench[m].mae_m?.toFixed(4)}m</td>
                <td className="text-right tabular-nums text-emerald-300">{bench[m].nse?.toFixed(3)}</td>
                <td className="text-right tabular-nums text-sky-300">{bench[m].csi_015m?.toFixed(3)}</td>
                <td className="text-right tabular-nums text-slate-400">{bench[m].total_latency_ms?.toFixed(0)}ms</td>
              </tr>
            ))}
          </tbody>
        </table>
        {metadata.gap_d_ood_superflood?.LSG_Physics_Guided_LightGBM && (
          <div className="mt-2 rounded border border-violet-500/30 bg-violet-500/10 p-1.5 text-[9.5px] text-violet-200">
            Ngoại suy Siêu lũ Q&gt;9.500 m³/s (84 kịch bản): LSG đạt CSI ={" "}
            <b>{metadata.gap_d_ood_superflood.LSG_Physics_Guided_LightGBM.csi_015m?.toFixed(4)}</b> vs Pure{" "}
            {metadata.gap_d_ood_superflood.Pure_LightGBM?.csi_015m?.toFixed(4)}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 text-[11px] font-semibold text-slate-200">
          Độ nhạy Tắc cống &amp; Khẩu độ CT.01 ở Q=16.100 (Gap A)
        </div>
        <table className="w-full text-left text-[10px]">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-1">Chế độ thông thủy</th>
              <th className="text-right">Tây p95 ΔH</th>
              <th className="text-right">Hòa Thịnh</th>
              <th className="text-right">Ngâm thêm</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {gapA.map((r) => (
              <tr key={r.culvert_alpha}>
                <td className="py-1 text-slate-200">{r.regime_label}</td>
                <td className="text-right tabular-nums text-rose-300">+{r.west_p95_delta_H_CT01_m.toFixed(3)}m</td>
                <td className="text-right tabular-nums text-amber-300">+{r.hoa_thinh_p95_delta_H_CT01_m.toFixed(3)}m</td>
                <td className="text-right tabular-nums text-slate-300">+{r.west_p95_extra_stagnation_h.toFixed(2)}h</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
        <div className="mb-1.5 text-[11px] font-semibold text-slate-200">
          Chuỗi Ảnh Sentinel-1 Đa thời điểm Lũ 11/2025
        </div>
        <table className="w-full text-left text-[10px]">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-1">Mốc chụp (ICT)</th>
              <th className="text-right">Tổng ngập</th>
              <th className="text-right">Tây / Đông CT.01</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {sarSeq.map((s) => (
              <tr key={s.date_ict}>
                <td className="py-1 text-slate-200">{s.date_ict.slice(0, 16)}</td>
                <td className="text-right font-bold tabular-nums text-cyan-300">{s.flooded_area_km2.toFixed(2)} km²</td>
                <td className="text-right tabular-nums text-slate-300">
                  {s.west_ct01_0_4km_flooded_km2.toFixed(1)} / {s.east_ct01_0_4km_flooded_km2.toFixed(1)} km²
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-2 rounded border border-orange-500/30 bg-orange-500/10 p-1.5 text-[9.5px] text-orange-200">
          Lưới lồng 30m (Gap C) tại Hòa Thịnh: p95 = +{metadata.gap_c_nested_30m.p95_delta_H_CT01_30m_m}m, max ={" "}
          <b>+{metadata.gap_c_nested_30m.max_delta_H_CT01_30m_m}m</b> (gấp đôi lưới 150m).
        </div>
      </div>
    </div>
  );
}
