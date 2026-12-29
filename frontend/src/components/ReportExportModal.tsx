import { Download, FileSpreadsheet, Printer, X } from "lucide-react";
import { friendlyInfraLabel, friendlyL1Label, friendlyPortfolioLabel } from "../i18n";
import { buildExcelReportUrl, buildGeoJsonExportUrl } from "../services/api";
import { BrandLogoMark, BrandWordmark } from "./BrandLogo";
import type {
  BaselineState,
  ChannelProfile,
  CustomBarrierSpec,
  EngineMode,
  InfraState,
  L1Tier,
  PredictFloodResponse,
} from "../types/flood";

const signedMeters = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
  signDisplay: "exceptZero",
});

interface Props {
  open: boolean;
  prediction: PredictFloodResponse | null;
  dischargeRate: number;
  rainfall24h: number;
  tideLevel: number;
  infraState: InfraState;
  compareBaseline: BaselineState;
  engineMode: EngineMode;
  culvertAlpha: number;
  segAlphas?: number[] | null;
  retrofitDesignId: string | null;
  channelProfile?: ChannelProfile;
  l1Tier?: L1Tier | null;
  railAlpha?: number;
  ql1aAlpha?: number;
  l3Floodway?: boolean;
  downstreamRain4ZonesMm?: number[] | null;
  customBarriers?: CustomBarrierSpec[];
  onClose: () => void;
}

export function ReportExportModal({
  open,
  prediction,
  dischargeRate,
  rainfall24h,
  tideLevel,
  infraState,
  compareBaseline,
  engineMode,
  culvertAlpha,
  segAlphas = null,
  retrofitDesignId,
  channelProfile = "c4_d35_n025",
  l1Tier = null,
  railAlpha = 0.06,
  ql1aAlpha = 0.06,
  l3Floodway = false,
  downstreamRain4ZonesMm = null,
  customBarriers = [],
  onClose,
}: Props) {
  if (!open || !prediction) return null;

  const exportParams = {
    discharge_rate: dischargeRate,
    rainfall_24h: rainfall24h,
    tide_level: tideLevel,
    infra_state: infraState,
    compare_baseline: compareBaseline,
    engine_mode: engineMode,
    init_state_mode: prediction.warm_start_info ? "warm_live" as const : "cold" as const,
    warm_start_version: prediction.warm_start_info?.version,
    culvert_alpha: culvertAlpha,
    seg_alphas: segAlphas,
    retrofit_design_id: retrofitDesignId,
    channel_profile: channelProfile,
    l1_tier: l1Tier,
    rail_alpha: railAlpha,
    ql1a_alpha: ql1aAlpha,
    l3_floodway: l3Floodway,
    downstream_rain_4zones_mm: downstreamRain4ZonesMm,
    custom_barriers: customBarriers,
  };

  const geojsonUrl = buildGeoJsonExportUrl(exportParams, prediction.data_version);

  const excelUrl = buildExcelReportUrl(exportParams, prediction.data_version);
  const baselineLabel = friendlyInfraLabel(prediction.compare_baseline, "vi", true);

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-modal-title"
        className="print-only-sheet dialog-sheet max-w-4xl"
      >
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-[var(--line)]">
          <h2 id="report-modal-title" className="text-sm font-semibold text-slate-900 dark:text-white">
            Xuất báo cáo kịch bản
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={excelUrl}
              download="baha_flood_report.xlsx"
              className="flex items-center gap-1.5 rounded border border-sky-300 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 dark:border-sky-500/40 dark:bg-sky-500/20 dark:text-sky-200 dark:hover:bg-sky-500/30"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Tải Excel (.xlsx)
            </a>
            <a
              href={geojsonUrl}
              download="baha_flood_scenario.geojson"
              className="flex items-center gap-1.5 rounded border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-200 dark:hover:bg-emerald-500/30"
            >
              <Download className="h-3.5 w-3.5" />
              Tải GeoJSON
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 rounded bg-sky-700 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-sky-800 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
            >
              <Printer className="h-3.5 w-3.5" />
              In / lưu PDF
            </button>
            <button
              type="button"
              title="Đóng (Esc)"
              autoFocus
              aria-label="Đóng cửa sổ báo cáo"
              onClick={onClose}
              className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 text-[13px] leading-relaxed sm:p-6">
          <div className="border-b border-slate-200 pb-3 dark:border-[var(--line)]">
            <div className="flex items-center gap-3">
              <BrandLogoMark size={34} />
              <div className="min-w-0">
                <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <BrandWordmark />{" "}
                  <span className="font-normal text-slate-500 dark:text-slate-400">WebGIS v3.1.0</span>
                </div>
                <h3 className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-white">
                  Đánh giá ngập lụt và tác động của hạ tầng hạ du sông Ba Hạ
                </h3>
              </div>
            </div>
            <div className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              Thời điểm trích xuất:{" "}
              <span className="font-mono tabular-nums">{new Date().toLocaleString("vi-VN")}</span> • Phiên bản dữ liệu: v{prediction.data_version} • Chế độ:{" "}
              <b>{prediction.engine_mode_used === "lsg_hybrid" ? "Chi tiết (2D)" : "Nhanh (AI)"}</b> • Mức cảnh báo:{" "}
              <b className="text-slate-900 dark:text-slate-100">{prediction.alert_label_vi}</b>
              {prediction.warm_start_info && (
                <p>{prediction.warm_start_info.status === "ready"
                  ? `Nền SCADA · ${prediction.warm_start_info.antecedent_hours.toFixed(1)} giờ trước dự báo`
                  : "Dùng nền khô cho lần dự báo này"}
                  {prediction.warm_start_info.observed_until && " · " + new Date(prediction.warm_start_info.observed_until).toLocaleString("vi-VN")}
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 grid gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4 print:grid-cols-2">
            <div className="rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Thông số đầu vào
              </div>
              <div className="mt-1 font-mono font-semibold tabular-nums">
                Q = {dischargeRate.toLocaleString("vi-VN")} m³/s
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Mưa 24h: {rainfall24h} mm • Triều: {tideLevel} m
              </div>
              <div className="text-slate-600 dark:text-slate-300">
                {friendlyInfraLabel(prediction.infra_state, "vi", true)} so với {baselineLabel}
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Phạm vi và độ sâu
              </div>
              <div className="mt-1 font-mono font-semibold tabular-nums">
                Ngập đất liền ròng: {prediction.inundated_area_km2.toFixed(2)} km²
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                Gộp 150 m: {(prediction.gross_active_floodplain_wet_km2 ?? prediction.inundated_area_km2).toFixed(2)} km²
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Sâu cực đại: {prediction.max_flood_depth_m.toFixed(2)} m
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Ước tính: ~{prediction.estimated_exposed_households.toLocaleString("vi-VN")} hộ
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Chênh lệch mực nước P95 so với {baselineLabel}
              </div>
              <div className="mt-1 font-mono font-semibold tabular-nums">
                Phía Tây 0–5 km: <span className="whitespace-nowrap">{signedMeters.format(prediction.backwater_delta_H_p95_m)} m</span>
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                Dải Tây Nam: {signedMeters.format(prediction.southern_west_strip_p95_delta_H_m ?? prediction.hoa_thinh_p95_delta_H_m)} m
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                Vùng nước bị chặn: {prediction.d8_connected_p95_delta_H_m == null ? "—" : `${signedMeters.format(prediction.d8_connected_p95_delta_H_m)} m`}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                Xã Hòa Thịnh: {prediction.hoa_thinh_commune_p95_delta_H_m == null ? "—" : `${signedMeters.format(prediction.hoa_thinh_commune_p95_delta_H_m)} m`}
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Lực nước ép: {prediction.lateral_thrust_p95_kn_m.toFixed(2)} kN/m
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Giao thông và mô hình
              </div>
              <div className="mt-1 font-mono font-semibold tabular-nums">
                Chia cắt (≥0,3m): {prediction.road_impassable_pct.toFixed(1)}%
              </div>
              <div className="tabular-nums text-slate-600 dark:text-slate-300">
                Chế độ: {prediction.engine_mode_used === "lsg_hybrid" ? "Chi tiết (2D)" : "Nhanh (AI)"} ({prediction.inference_time_ms.toFixed(0)}ms)
              </div>
              <div className="tabular-nums text-slate-600 dark:text-slate-300">
                Mở cống: {(prediction.effective_culvert_alpha * 100).toFixed(1)}%{" "}
                {prediction.active_retrofit_design ? `(${friendlyPortfolioLabel(prediction.active_retrofit_design, "vi", true)})` : ""}
              </div>
              {prediction.seg_alphas_applied && prediction.seg_alphas_applied.length === 4 && (
                <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                  4 đoạn CT.01: [{prediction.seg_alphas_applied.map((a) => `${(a * 100).toFixed(1)}%`).join(", ")}]
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 rounded border border-emerald-200 bg-emerald-50/70 p-3 text-xs leading-relaxed text-slate-700 dark:border-emerald-500/30 dark:bg-emerald-950/20 dark:text-slate-200">
            <div className="font-semibold text-emerald-900 dark:text-emerald-200">
            Cấu hình giảm ngập 3 lớp &amp; hiệu quả (so với {baselineLabel})
            </div>
            <div className="mt-1.5 grid gap-1 text-[11px] sm:grid-cols-2">
              <span>• Nền lòng sông: <b>{(prediction.channel_profile_used ?? channelProfile) === "c4_d35_n025" ? "Đã hiệu chỉnh" : "Nền gốc"}</b></span>
              <span>
                • Bước 1 (Xả đón lũ sớm): <b>{friendlyL1Label(prediction.l1_tier_applied, "vi")}</b>
                {prediction.effective_peak_discharge_m3s != null
                  ? ` (đỉnh sau điều tiết ${Math.round(prediction.effective_peak_discharge_m3s).toLocaleString("vi-VN")} m³/s)`
                  : ""}
              </span>
              <span>
                • Bước 2 (Mở cống Đường sắt / QL.1A): <b>{((prediction.rail_alpha_applied ?? railAlpha) * 100).toFixed(1)}%</b> /{" "}
                <b>{((prediction.ql1a_alpha_applied ?? ql1aAlpha) * 100).toFixed(1)}%</b> (QL.25/29 giữ 6%)
              </span>
              <span>• Bước 3 (Tràn ruộng khẩn cấp CT.01): <b>{(prediction.l3_floodway_applied ?? l3Floodway) ? "Bật" : "Tắt"}</b></span>
              <span>
                • Chênh lệch mực nước P05 Tây / Đông: <b>{signedMeters.format(prediction.delta_H_p05_m ?? 0)} m</b> /{" "}
                <b>{signedMeters.format(prediction.east_delta_H_p05_m ?? 0)} m</b>
              </span>
              <span>
                • Thay đổi diện tích ngập: <b>{(prediction.inundated_area_delta_km2 ?? 0) >= 0 ? "+" : ""}{(prediction.inundated_area_delta_km2 ?? 0).toFixed(2)} km²</b>
              </span>
            </div>
            {prediction.operational_envelope_warning_vi && (
              <p className="mt-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                {prediction.operational_envelope_warning_vi}
              </p>
            )}
            {prediction.l3_status_note_vi && (
              <p className="mt-1 text-[11px] text-sky-800 dark:text-sky-300">
                {prediction.l3_status_note_vi}
              </p>
            )}
            {prediction.custom_barrier_summary && prediction.custom_barrier_summary.barrier_count > 0 && (
              <p className="mt-1 font-mono text-[11px] text-fuchsia-800 dark:text-fuchsia-300">
                • Công trình tự vẽ ({prediction.custom_barrier_summary.barrier_count} tuyến,{" "}
                {prediction.custom_barrier_summary.total_length_km.toFixed(2)} km): ΔH≥3cm{" "}
                {prediction.custom_barrier_summary.affected_area_km2.toFixed(2)} km², P95{" "}
                {signedMeters.format(prediction.custom_barrier_summary.p95_delta_h_m)} m, cực đại{" "}
                {signedMeters.format(prediction.custom_barrier_summary.max_delta_h_m)} m
              </p>
            )}
          </div>

          <div className="mt-4 rounded border border-sky-200 bg-sky-50/70 p-3 text-xs leading-relaxed text-slate-700 dark:border-sky-500/30 dark:bg-sky-950/25 dark:text-slate-200">
            <div className="font-semibold text-sky-900 dark:text-sky-200">
              Chú thích đối soát mặt sông, hồ &amp; bãi bồi (tách khỏi diện ngập đất liền)
            </div>
            <div className="mt-1.5 grid gap-1 font-mono text-[11px] sm:grid-cols-2">
              <span>• Ngập đất liền ròng: <b>{prediction.inundated_area_km2.toFixed(2)} km²</b></span>
              <span>• Ngập gộp lưới 150 m: <b>{(prediction.gross_active_floodplain_wet_km2 ?? prediction.inundated_area_km2).toFixed(2)} km²</b></span>
              <span>
                • Sông, hồ, ao nội địa (đã tách):{" "}
                <b>{(prediction.permanent_water_inland_km2 ?? 26.82).toFixed(2)} km²</b>{" "}
                ({(prediction.permanent_water_wc80_inland_km2 ?? 21.29).toFixed(2)} WC80 +{" "}
                {(prediction.permanent_water_osm_river_km2 ?? 5.53).toFixed(2)} sông OSM)
              </span>
              <span>• Bãi bồi / kênh hẹp ướt (đã tách): <b>{(prediction.riverbed_sandbar_wet_km2 ?? 0).toFixed(2)} km²</b></span>
              <span>• Biển Đông / cửa sông (đã tách): <b>{(prediction.ocean_area_km2 ?? 109.6).toFixed(2)} km²</b></span>
              <span>• Đất ven bờ ô hỗn hợp pool_any: <b>{(prediction.mixed_bank_excluded_land_km2 ?? 25.76).toFixed(2)} km²</b></span>
            </div>
            {prediction.area_accounting_note_vi && (
              <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                {prediction.area_accounting_note_vi}
              </p>
            )}
          </div>

          <div className="mt-4 overflow-x-auto print:overflow-visible">
            <h4 className="font-semibold text-sky-700 dark:text-sky-400">
              1. Tình trạng các đoạn đường
            </h4>
            <table className="mt-2 w-full min-w-md print:min-w-0 border-collapse border border-slate-300 text-left text-xs dark:border-[var(--line)]">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-100 text-slate-700 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-300">
                  <th className="p-2">Phân đoạn</th>
                  <th className="p-2">Trạng thái</th>
                  <th className="p-2 text-right">Sâu cực đại</th>
                  <th className="p-2 text-right">Chia cắt (≥0,30m)</th>
                </tr>
              </thead>
              <tbody>
                {prediction.cut_off_segments.map((s) => (
                  <tr key={s.segment_name} className="border-b border-slate-200 dark:border-[var(--line)]">
                    <td className="p-2">{s.segment_name}</td>
                    <td className="p-2 font-mono font-semibold">{s.status}</td>
                    <td className="p-2 text-right font-mono tabular-nums">{s.max_depth_m.toFixed(2)} m</td>
                    <td className="p-2 text-right font-mono tabular-nums">{s.impassable_pct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4">
            <h4 className="font-semibold text-amber-700 dark:text-amber-400">
              2. Khuyến nghị theo kịch bản
            </h4>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
              {prediction.recommended_actions.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
