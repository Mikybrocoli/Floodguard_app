import { Download, Printer, X } from "lucide-react";
import { buildGeoJsonExportUrl } from "../services/api";
import type { BaselineState, EngineMode, InfraState, PredictFloodResponse } from "../types/flood";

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
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="print-only-sheet flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="no-print flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h2 className="text-sm font-bold text-white">Xuất Báo cáo Kịch bản Ứng phó &amp; Dữ liệu GIS</h2>
          <div className="flex items-center gap-2">
            <a
              href={geojsonUrl}
              download="baha_flood_scenario.geojson"
              className="flex items-center gap-1.5 rounded bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30"
            >
              <Download className="h-3.5 w-3.5" />
              Tải GeoJSON Ngập
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 rounded bg-sky-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-sky-400"
            >
              <Printer className="h-3.5 w-3.5" />
              In / Lưu PDF
            </button>
            <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 text-xs leading-relaxed">
          <div className="border-b border-slate-700 pb-3">
            <div className="text-[11px] uppercase tracking-wider text-sky-400">
              HỆ THỐNG HỖ TRỢ RA QUYẾT ĐỊNH BAHA-FLOODGUARD WEBGIS v3.0
            </div>
            <h3 className="mt-1 text-lg font-bold">
              BÁO CÁO ĐÁNH GIÁ NHANH NGẬP LỤT &amp; TÁC ĐỘNG HẠ TẦNG HẠ DU SÔNG BA HẠ
            </h3>
            <div className="mt-1 text-[11px] text-slate-400">
              Thời điểm trích xuất: {new Date().toLocaleString("vi-VN")} • Mức cảnh báo: <b>{prediction.alert_label_vi}</b>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded border border-slate-700/70 p-2.5">
              <div className="text-[10px] text-slate-400">Thông số Đầu vào</div>
              <div className="mt-1 font-bold">Q = {dischargeRate.toLocaleString("vi-VN")} m³/s</div>
              <div>Mưa 24h: {rainfall24h} mm • Triều: {tideLevel} m</div>
              <div>Trạng thái: {infraState} vs {compareBaseline}</div>
            </div>
            <div className="rounded border border-slate-700/70 p-2.5">
              <div className="text-[10px] text-slate-400">Phạm vi &amp; Độ sâu</div>
              <div className="mt-1 font-bold">Diện ngập: {prediction.inundated_area_km2.toFixed(2)} km²</div>
              <div>Sâu cực đại: {prediction.max_flood_depth_m.toFixed(2)} m</div>
              <div>Ước tính: ~{prediction.estimated_exposed_households.toLocaleString("vi-VN")} hộ</div>
            </div>
            <div className="rounded border border-slate-700/70 p-2.5">
              <div className="text-[10px] text-slate-400">Hiệu ứng Dềnh lũ CT.01</div>
              <div className="mt-1 font-bold">Tây p95 ΔH: +{prediction.backwater_delta_H_p95_m.toFixed(3)} m</div>
              <div>Hòa Thịnh p95: +{prediction.hoa_thinh_p95_delta_H_m.toFixed(3)} m</div>
              <div>Áp lực ngang: {prediction.lateral_thrust_p95_kn_m.toFixed(2)} kN/m</div>
            </div>
            <div className="rounded border border-slate-700/70 p-2.5">
              <div className="text-[10px] text-slate-400">Giao thông &amp; Động cơ AI</div>
              <div className="mt-1 font-bold">Chia cắt (≥0,3m): {prediction.road_impassable_pct.toFixed(1)}%</div>
              <div>Động cơ: {prediction.engine_mode_used} ({prediction.inference_time_ms.toFixed(0)}ms)</div>
              <div>Khẩu độ α={Math.round(prediction.effective_culvert_alpha * 100)}% {prediction.active_retrofit_design ?? ""}</div>
            </div>
          </div>

          <div className="mt-4">
            <h4 className="font-bold uppercase tracking-wider text-sky-400">1. Trạng thái An toàn các Phân đoạn Hành lang Giao thông</h4>
            <table className="mt-2 w-full border-collapse border border-slate-700 text-left text-[11px]">
              <thead>
                <tr className="border-b border-slate-700 bg-slate-800/40">
                  <th className="p-2">Phân đoạn</th>
                  <th className="p-2">Trạng thái</th>
                  <th className="p-2 text-right">Sâu cực đại</th>
                  <th className="p-2 text-right">Chia cắt (≥0,30m)</th>
                </tr>
              </thead>
              <tbody>
                {prediction.cut_off_segments.map((s) => (
                  <tr key={s.segment_name} className="border-b border-slate-800">
                    <td className="p-2">{s.segment_name}</td>
                    <td className="p-2 font-bold">{s.status}</td>
                    <td className="p-2 text-right">{s.max_depth_m.toFixed(2)} m</td>
                    <td className="p-2 text-right">{s.impassable_pct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4">
            <h4 className="font-bold uppercase tracking-wider text-amber-400">2. Khuyến nghị Hành động Điều hành</h4>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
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
