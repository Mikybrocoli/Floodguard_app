import { Download, Printer, X } from "lucide-react";
import { buildGeoJsonExportUrl } from "../services/api";
import type { BaselineState, CustomBarrierSpec, EngineMode, InfraState, PredictFloodResponse } from "../types/flood";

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
  retrofitDesignId: string | null;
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
  retrofitDesignId,
  downstreamRain4ZonesMm = null,
  customBarriers = [],
  onClose,
}: Props) {
  if (!open || !prediction) return null;

  const geojsonUrl = buildGeoJsonExportUrl({
    discharge_rate: dischargeRate,
    rainfall_24h: rainfall24h,
    tide_level: tideLevel,
    infra_state: infraState,
    compare_baseline: compareBaseline,
    engine_mode: engineMode,
    culvert_alpha: culvertAlpha,
    retrofit_design_id: retrofitDesignId,
    downstream_rain_4zones_mm: downstreamRain4ZonesMm,
    custom_barriers: customBarriers,
  }, prediction.data_version);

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
            <div className="font-mono text-xs font-semibold text-sky-700 dark:text-sky-400">
              BaHa-FloodGuard WebGIS v3.1.0
            </div>
            <h3 className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">
              Đánh giá ngập lụt và tác động của hạ tầng hạ du sông Ba Hạ
            </h3>
            <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Thời điểm trích xuất:{" "}
              <span className="font-mono tabular-nums">{new Date().toLocaleString("vi-VN")}</span> • Phiên bản dữ liệu: {prediction.data_version} • Mức cảnh báo:{" "}
              <b className="text-slate-900 dark:text-slate-100">{prediction.alert_label_vi}</b>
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
              <div className="font-mono text-slate-600 dark:text-slate-300">
                Trạng thái: {infraState} vs {compareBaseline}
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Phạm vi và độ sâu
              </div>
              <div className="mt-1 font-mono font-semibold tabular-nums">
                Diện ngập: {prediction.inundated_area_km2.toFixed(2)} km²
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
                Dềnh lũ tại CT.01
              </div>
              <div className="mt-1 font-mono font-semibold tabular-nums">
                Tây p95 ΔH: +{prediction.backwater_delta_H_p95_m.toFixed(3)} m
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Hòa Thịnh p95: +{prediction.hoa_thinh_p95_delta_H_m.toFixed(3)} m
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Áp lực ngang: {prediction.lateral_thrust_p95_kn_m.toFixed(2)} kN/m
              </div>
            </div>
            <div className="rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Giao thông và mô hình
              </div>
              <div className="mt-1 font-mono font-semibold tabular-nums">
                Chia cắt (≥0,3m): {prediction.road_impassable_pct.toFixed(1)}%
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Động cơ: {prediction.engine_mode_used} ({prediction.inference_time_ms.toFixed(0)}ms)
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Khẩu độ α={Math.round(prediction.effective_culvert_alpha * 100)}% {prediction.active_retrofit_design ?? ""}
              </div>
            </div>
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
