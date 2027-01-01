import { useState } from "react";
import type { UiLang } from "../i18n";
import type { MetadataResponse } from "../types/flood";

export interface OptimizationOption {
  id: string;
  label: string;
  cost: number;
  benefit: number;
  alphas?: number[];
  span?: number;
  dh?: number;
  bcr?: number;
  npv?: number;
  eligible: boolean;
}

// Compare only within one experiment and metric; never mix old and 12h results.
export function culvertOptions(metadata: MetadataResponse, unitCost: number): OptimizationOption[] {
  const latest = metadata.culvert_12h_warmstart?.part1_12h_q18133;
  const historical = metadata.gap_e_pareto_front?.all_verified_150m_designs ?? [];
  const rows = latest?.length ? latest.map((row) => ({
    id: row.design, alphas: row.alphas, span: row.added_span_m,
    dh: row.zones.west_5km.p95_dh_m,
  })) : historical.map((row) => ({
    id: row.design_id, alphas: row.seg_alphas, span: row.equivalent_added_opening_m,
    dh: row.west_p95_delta_H_CT01_m,
  }));
  const baseline = rows.find((row) => row.id === "P-01")?.dh;
  return rows.filter((row) => row.alphas.length === 4 && Number.isFinite(row.dh) && Number.isFinite(row.span)).map((row) => ({
    ...row, label: row.id, cost: row.span * unitCost / 1e6,
    benefit: baseline && baseline > 0 ? (baseline - row.dh!) / baseline * 100 : 0,
    eligible: true,
  }));
}

export function economicOptions(metadata: MetadataResponse): OptimizationOption[] {
  const summary = metadata.paper2_defense_cba;
  return (summary?.tier_a_designs ?? []).flatMap((row) => {
    const cost = summary?.cba?.designs?.[row.design_id];
    return cost && Number.isFinite(cost.CAPEX_MUSD_central) ? [{
      id: row.design_id, label: row.label, cost: cost.CAPEX_MUSD_central,
      benefit: row.E_dose_red_pct, bcr: cost.BCR_gated_p10_p50_p90?.[1],
      npv: cost.NPV30_gated_MUSD_p50, eligible: row.operational_envelope === true,
    }] : [];
  });
}

export function paretoOptions(rows: OptimizationOption[]): OptimizationOption[] {
  return rows.filter((row) => row.eligible && !rows.some((other) => other.eligible &&
    other.cost <= row.cost && other.benefit >= row.benefit &&
    (other.cost < row.cost || other.benefit > row.benefit)));
}

export function recommendOption(rows: OptimizationOption[], budget: number, objective: "benefit" | "bcr") {
  return rows.filter((row) => row.eligible && row.cost <= budget && row.benefit > 0 &&
    (objective !== "bcr" || (row.bcr !== undefined && Number.isFinite(row.bcr))))
    .sort((a, b) => (objective === "bcr" ? b.bcr! - a.bcr! : b.benefit - a.benefit) || a.cost - b.cost)[0];
}

export function optimizationQuery(option: OptimizationOption) {
  const query = new URLSearchParams({
    q: "18133.43", r: "260", t: "1.9", s: "S2", b: "S2", m: "lsg_hybrid",
    a: "0.06", p: option.id, ch: "c4_d35_n025", lat: "13.0004",
  });
  if (option.alphas) query.set("sa", option.alphas.join(","));
  return query.toString();
}

interface Props {
  uiLang: UiLang;
  metadata: MetadataResponse | null;
  activeDesign?: string | null;
  onApply: (option: OptimizationOption) => void;
}

export function CulvertOptimizationView({ uiLang, metadata, activeDesign, onApply }: Props) {
  const vi = uiLang === "vi";
  const [mode, setMode] = useState<"culvert" | "economic">("culvert");
  const [budgetText, setBudgetText] = useState("");
  const [unitCostText, setUnitCostText] = useState<string | null>(null);
  const [objective, setObjective] = useState<"benefit" | "bcr">("benefit");
  const unitCost = unitCostText === null
    ? metadata?.paper2_defense_cba?.cba?.assumptions?.capex_ct01_usd_m?.[0] ?? 30000
    : Number(unitCostText);
  const validCost = Number.isFinite(unitCost) && unitCost > 0;
  const budget = budgetText === "" ? Infinity : Number(budgetText);
  const validBudget = Number.isFinite(budget) ? budget >= 0 : budgetText === "";
  const rows = metadata ? (mode === "culvert" ? culvertOptions(metadata, validCost ? unitCost : 0) : economicOptions(metadata)) : [];
  const front = paretoOptions(rows);
  const visibleRows = budgetText !== "" && validBudget && (mode === "economic" || validCost)
    ? rows.filter((row) => row.cost <= budget) : rows;
  const recommendation = validBudget && (mode === "economic" || validCost)
    ? recommendOption(rows, budget, objective) : undefined;
  const fmt = (value: number, digits = 2) => value.toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: digits });
  const canApply = Boolean(metadata?.lsg_available && (mode !== "economic" || metadata?.c4_available));
  const maxCost = Math.max(1, ...rows.map((row) => row.cost));
  const maxBenefit = Math.max(1, ...rows.map((row) => row.benefit));
  const x = (cost: number) => 54 + cost / maxCost * 505;
  const y = (benefit: number) => 184 - benefit / maxBenefit * 148;
  const button = "rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-600 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800";

  return (
    <section aria-label={vi ? "Mở cống & tối ưu chi phí" : "Culverts & cost optimization"} className="space-y-4 text-slate-800 dark:text-slate-200">
      <div className="flex flex-wrap gap-2">
        <button className={`${button} ${mode === "culvert" ? "bg-sky-100 dark:bg-sky-900" : ""}`} aria-pressed={mode === "culvert"} onClick={() => { setMode("culvert"); setObjective("benefit"); }}>{vi ? "Mở cống theo 4 đoạn" : "Four-segment culvert retrofits"}</button>
        <button className={`${button} ${mode === "economic" ? "bg-sky-100 dark:bg-sky-900" : ""}`} aria-pressed={mode === "economic"} onClick={() => setMode("economic")}>{vi ? "Chi phí – lợi ích tổng hợp" : "Portfolio costs & benefits"}</button>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        {mode === "culvert"
          ? metadata?.culvert_12h_warmstart?.part1_12h_q18133?.length
            ? (vi ? "Thí nghiệm 12 giờ · Q = 18.133,43 m³/s · mưa 260 mm · triều 1,9 m. Giảm P95 Δh vùng Tây so với P-01; kết quả tham chiếu đã lưu, không tự đổi theo bản đồ." : "Saved 12h experiment · Q = 18,133.43 m³/s · rain 260 mm · tide 1.9 m. West-zone P95 Δh reduction versus P-01; independent of the current map scenario.")
            : (vi ? "Dữ liệu Pareto lịch sử Q = 16.100 m³/s; giảm P95 Δh vùng Tây so với P-01. Không đồng nhất với mô hình 12 giờ hiện tại." : "Historical Pareto experiment at Q = 16,100 m³/s; West P95 Δh reduction versus P-01. Different from the current 12h model.")
          : (vi ? "Danh mục phối hợp điều tiết hồ (L1), mở cống (L2), hành lang thoát lũ (L3). Hiệu quả là mức giảm chỉ số ngập tích lũy có trọng số đa trận lũ; không phải phần trăm giảm độ sâu." : "Portfolios combine reservoir operation (L1), culverts (L2), and floodways (L3). Benefit is weighted multistorm flood-dose reduction, not depth reduction.")}
      </p>
      {!metadata ? <p role="status">{vi ? "Đang chờ dữ liệu phương án từ máy chủ." : "Waiting for design data from the server."}</p> : rows.length === 0 ? <p role="status">{vi ? "Chưa có dữ liệu cho nhóm phương án này." : "No data for this design group."}</p> : <>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm"><span className="block">{vi ? "Ngân sách CAPEX (triệu USD)" : "CAPEX budget (USD million)"}</span>
            <input type="number" min="0" step="0.1" value={budgetText} onChange={(e) => setBudgetText(e.target.value)} placeholder={vi ? "Không giới hạn" : "No limit"} className="w-48 rounded border border-slate-300 bg-transparent p-2 dark:border-slate-700" />
          </label>
          {mode === "culvert" ? <label className="space-y-1 text-sm"><span className="block">{vi ? "Đơn giá giả định (USD/m mở thêm)" : "Assumed cost (USD/added metre)"}</span>
            <input type="number" min="1" step="1000" value={unitCostText ?? unitCost} onChange={(e) => setUnitCostText(e.target.value)} className="w-48 rounded border border-slate-300 bg-transparent p-2 dark:border-slate-700" />
          </label> : <label className="space-y-1 text-sm"><span className="block">{vi ? "Tiêu chí trong ngân sách" : "Objective within budget"}</span>
            <select value={objective} onChange={(e) => setObjective(e.target.value as "benefit" | "bcr")} className="rounded border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
              <option value="benefit">{vi ? "Giảm ngập nhiều nhất" : "Largest flood reduction"}</option>
              <option value="bcr">{vi ? "BCR trung vị cao nhất" : "Highest median BCR"}</option>
            </select>
          </label>}
        </div>
        <p role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm dark:border-sky-900 dark:bg-sky-950">
          {!validBudget || (mode === "culvert" && !validCost)
            ? (vi ? "Nhập ngân sách không âm và đơn giá lớn hơn 0." : "Enter a non-negative budget and a positive unit cost.")
            : recommendation
              ? `${vi ? "Ứng viên theo tiêu chí" : "Candidate for this objective"}: ${recommendation.label} · ${fmt(recommendation.cost)} ${vi ? "triệu USD" : "M USD"} · ${vi ? "giảm" : "reduction"} ${fmt(recommendation.benefit)}%.`
              : (vi ? "Không có phương án cải thiện phù hợp ngân sách và tiêu chí đã chọn." : "No improving option fits the budget and objective.")}
        </p>
        {(mode === "economic" || validCost) && <figure className="rounded-lg border border-slate-200 p-2 dark:border-slate-700">
          <svg viewBox="0 0 600 225" role="img" aria-label={vi ? "Biểu đồ Pareto chi phí và hiệu quả giảm ngập" : "Cost versus flood reduction Pareto chart"} className="mx-auto w-full max-w-3xl">
            {[0, 0.5, 1].map((fraction) => <g key={fraction}>
              <path d={`M54 ${y(maxBenefit * fraction)} H559`} stroke="currentColor" opacity="0.15" />
              <text x="48" y={y(maxBenefit * fraction) + 4} textAnchor="end" fill="currentColor" fontSize="11">{fmt(maxBenefit * fraction, 1)}%</text>
              <text x={x(maxCost * fraction)} y="201" textAnchor="middle" fill="currentColor" fontSize="11">{fmt(maxCost * fraction, 1)}</text>
            </g>)}
            <text x="54" y="18" fill="currentColor" fontSize="12">{vi ? "Giảm ngập (%) ↑" : "Flood reduction (%) ↑"}</text>
            <text x="559" y="219" textAnchor="end" fill="currentColor" fontSize="12">{vi ? "CAPEX (triệu USD) →" : "CAPEX (USD million) →"}</text>
            <path d={front.slice().sort((a, b) => a.cost - b.cost).map((row, i) => `${i ? "L" : "M"}${x(row.cost)} ${y(row.benefit)}`).join(" ")} fill="none" stroke="#0284c7" strokeWidth="2" />
            {rows.map((row) => <g key={row.id}>
              <circle cx={x(row.cost)} cy={y(row.benefit)} r={row.id === recommendation?.id ? 6 : 4} fill={!row.eligible ? "#d97706" : front.includes(row) ? "#0284c7" : "#64748b"}><title>{`${row.label}: ${fmt(row.cost)} M USD; ${fmt(row.benefit)}%`}</title></circle>
              {row.id === recommendation?.id && <text x={x(row.cost)} y={y(row.benefit) - 10} textAnchor="middle" fill="currentColor" fontSize="11">{row.label}</text>}
            </g>)}
          </svg>
          <figcaption className="text-center text-xs text-slate-600 dark:text-slate-400">{vi ? "Xanh: Pareto chi phí–hiệu quả · Xám: phương án khác · Cam: ngoài phạm vi vận hành" : "Blue: cost-benefit Pareto · Gray: other designs · Orange: outside operational envelope"}</figcaption>
        </figure>}
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {vi ? `Bảng hiển thị ${visibleRows.length}/${rows.length} phương án trong ngân sách; biểu đồ giữ toàn bộ để so sánh.` : `Table shows ${visibleRows.length}/${rows.length} options within budget; chart retains all for comparison.`}
          {mode === "culvert" && (vi ? " Thứ tự 4 đoạn: Tuy An → Phú Hòa → Tây Hòa → Đông Hòa." : " Four segments: Tuy An → Phu Hoa → Tay Hoa → Dong Hoa.")}
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-left text-sm tabular-nums">
            <thead className="border-b border-slate-300 dark:border-slate-700"><tr>
              <th className="p-2">{vi ? "Phương án" : "Design"}</th><th className="p-2">CAPEX (M USD)</th><th className="p-2">{vi ? "Giảm ngập" : "Reduction"}</th>
              <th className="p-2">{mode === "culvert" ? (vi ? "P95 Δh Tây / khẩu độ 4 đoạn" : "West P95 Δh / 4 openings") : "BCR P50 / NPV (M USD)"}</th><th className="p-2">{vi ? "Mô phỏng" : "Simulate"}</th>
            </tr></thead>
            <tbody>{visibleRows.map((row) => <tr key={row.id} className={`border-b border-slate-200 dark:border-slate-800 ${row.id === recommendation?.id ? "bg-sky-50 dark:bg-sky-950" : ""}`}>
              <td className="p-2"><strong>{row.label}</strong>{front.includes(row) && <span className="ml-2 text-xs text-sky-700 dark:text-sky-300">Pareto</span>}{!row.eligible && <div className="text-xs text-amber-700 dark:text-amber-300">{vi ? "Ngoài phạm vi vận hành" : "Outside operational envelope"}</div>}</td>
              <td className="p-2">{mode === "culvert" && !validCost ? "—" : fmt(row.cost)}</td><td className="p-2">{fmt(row.benefit)}%</td>
              <td className="p-2">{mode === "culvert" ? <>{fmt(row.dh ?? 0, 4)} m<div className="text-xs">[{row.alphas?.map((a) => `${fmt(a * 100, 1)}%`).join(" / ")}]</div><div className="text-xs">+{fmt(row.span ?? 0, 1)} m</div></> : <>{row.bcr == null ? "—" : fmt(row.bcr, 3)} / {row.npv == null ? "—" : fmt(row.npv)}</>}</td>
              <td className="p-2"><button className={button} disabled={!canApply || !row.eligible} onClick={() => onApply(row)}>{row.id === activeDesign ? (vi ? "Đã chọn · chạy lại" : "Selected · rerun") : (vi ? "Áp dụng" : "Apply")}</button></td>
            </tr>)}</tbody>
          </table>
        </div>
      </>}
      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
        {vi ? "Chi phí là giả định nghiên cứu, chưa phải dự toán xây dựng. CAPEX cống = mét mở thêm × đơn giá; chưa gồm đất, bảo trì và hạng mục khác. BCR/NPV dùng kết quả 30 năm, chiết khấu trung tâm 5%, giả định phân loại trận lũ đúng và vận hành đúng thời điểm; BCR < 1 nghĩa là lợi ích quy đổi thấp hơn chi phí. Pareto chỉ xét các phương án đang có, không bảo đảm tối ưu toàn cục hay không chuyển rủi ro. Kết quả mô phỏng chưa được xác minh thực địa." : "Research cost assumptions, not construction quotes. Culvert CAPEX = added span × unit cost; land, maintenance and other works excluded. BCR/NPV use saved 30-year results at central 5% discount, perfect storm classification and timely operation; BCR < 1 means monetized benefits fall below costs. Pareto covers available options only, without guaranteeing a global optimum or no risk transfer. Simulations remain unverified in the field."}
        {!canApply && <span className="block">{vi ? "Máy chủ chưa sẵn sàng mô hình cần thiết để áp dụng phương án." : "The required simulation model is unavailable on the server."}</span>}
      </p>
    </section>
  );
}
