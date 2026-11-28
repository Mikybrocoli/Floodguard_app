import {
  Activity,
  AlertTriangle,
  ClipboardList,
  Clock,
  FileText,
  Gauge,
  Layers,
  Link2,
  Radio,
  RefreshCw,
  Route,
  ShieldAlert,
  Waves,
} from "lucide-react";
import type { LiveConditionsResponse, OpsSummary, PredictFloodResponse, SyncStatus } from "../types/flood";

interface Props {
  prediction: PredictFloodResponse | null;
  loading: boolean;
  syncStatus: SyncStatus | null;
  syncing: boolean;
  opsSummary: OpsSummary | null;
  liveConditions: LiveConditionsResponse | null;
  copiedToast: boolean;
  onManualSync: () => void;
  onOpenOps: () => void;
  onOpenReport: () => void;
  onCopyShareLink: () => void;
  onRefreshLive: () => void;
}

const ALERT_BADGE_STYLES: Record<string, string> = {
  LEVEL_4_EMERGENCY: "border-rose-500/60 bg-rose-500/20 text-rose-200 animate-pulse",
  LEVEL_3_WARNING: "border-amber-500/60 bg-amber-500/20 text-amber-200",
  LEVEL_2_WATCH: "border-sky-500/50 bg-sky-500/15 text-sky-200",
  LEVEL_1_NORMAL: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
};

export function KpiHeaderBar({
  prediction,
  loading,
  syncStatus,
  syncing,
  opsSummary,
  liveConditions,
  copiedToast,
  onManualSync,
  onOpenOps,
  onOpenReport,
  onCopyShareLink,
  onRefreshLive,
}: Props) {
  const isBusy = syncing || Boolean(syncStatus?.is_rebuilding);
  const alertStyle =
    ALERT_BADGE_STYLES[prediction?.alert_level ?? "LEVEL_2_WATCH"] ?? ALERT_BADGE_STYLES.LEVEL_2_WATCH;

  return (
    <header className="no-print flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 bg-slate-900/95 px-3.5 py-2 backdrop-blur">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-cyan-400 text-slate-950 shadow-md shadow-sky-500/20">
          <Waves className="h-5 w-5" />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <h1 className="text-sm font-bold tracking-tight text-white sm:text-base">
              BaHa-FloodGuard WebGIS
            </h1>
            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
              PRODUCTION v3.0
            </span>
            {prediction && (
              <span className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${alertStyle}`}>
                <AlertTriangle className="h-3 w-3" />
                {prediction.alert_label_vi}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onRefreshLive}
              title={
                liveConditions
                  ? `${liveConditions.provider} | Củng Sơn: ${liveConditions.glofas_cung_son_m3s} m³/s`
                  : "Đồng bộ khí tượng thủy văn thực tế"
              }
              className="flex items-center gap-1 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300 ring-1 ring-cyan-500/30 transition hover:bg-cyan-500/25"
            >
              <Radio className="h-3 w-3" />
              <span>
                {liveConditions?.source_mode === "live_open_meteo"
                  ? `Live Open-Meteo (${liveConditions.glofas_cung_son_m3s.toFixed(0)} m³/s)`
                  : "Khí tượng Thực tế / Dự phòng"}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenOps}
              className="flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 ring-1 ring-amber-500/35 transition hover:bg-amber-500/25"
            >
              <ClipboardList className="h-3 w-3" />
              <span>
                Điều hành &amp; Hiện trường
                {opsSummary ? ` (${opsSummary.open_incidents_count} sự cố • ${opsSummary.verified_field_checkpoints}/${opsSummary.total_field_checkpoints} HWM)` : ""}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenReport}
              className="flex items-center gap-1 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200 ring-1 ring-indigo-500/35 transition hover:bg-indigo-500/25"
            >
              <FileText className="h-3 w-3" />
              <span>Báo cáo &amp; Xuất GIS</span>
            </button>

            <button
              type="button"
              onClick={onCopyShareLink}
              className="flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200 ring-1 ring-slate-700 transition hover:bg-slate-700"
            >
              <Link2 className="h-3 w-3" />
              <span>{copiedToast ? "Đã sao chép Link!" : "Chia sẻ Kịch bản"}</span>
            </button>

            <button
              type="button"
              onClick={onManualSync}
              disabled={isBusy}
              title={
                syncStatus
                  ? `Tự động đồng bộ ${syncStatus.watched_files_count} tệp (${syncStatus.last_sync_mode}) — Nhấp để nạp lại`
                  : "Đồng bộ dữ liệu"
              }
              className="flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35 transition hover:bg-emerald-500/25 disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${isBusy ? "animate-spin" : ""}`} />
              <span>
                {isBusy
                  ? "Đang đồng bộ..."
                  : `Sync v${syncStatus?.data_version ?? 1}`}
              </span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <KpiPill
          icon={<Gauge className="h-3.5 w-3.5 text-emerald-400" />}
          label={prediction?.engine_mode_used === "lsg_hybrid" ? "AI Lai 2D LSG" : "AI Nhanh"}
          value={prediction ? `${prediction.inference_time_ms.toFixed(0)} ms` : "—"}
          sub={prediction ? `${prediction.speedup_vs_physics.toFixed(0)}× vs 150m` : undefined}
          loading={loading}
        />
        <KpiPill
          icon={<Layers className="h-3.5 w-3.5 text-sky-400" />}
          label="Diện tích ngập"
          value={prediction ? `${prediction.inundated_area_km2.toFixed(1)} km²` : "—"}
          sub={prediction ? `Max ${prediction.max_flood_depth_m.toFixed(2)}m • ~${prediction.estimated_exposed_households.toLocaleString("vi-VN")} hộ` : undefined}
          loading={loading}
        />
        <KpiPill
          icon={<Activity className="h-3.5 w-3.5 text-amber-400" />}
          label="Dềnh ΔH p95 (Tây)"
          value={prediction ? `${prediction.backwater_delta_H_p95_m >= 0 ? "+" : ""}${prediction.backwater_delta_H_p95_m.toFixed(3)} m` : "—"}
          sub={prediction ? `Hòa Thịnh ${prediction.hoa_thinh_p95_delta_H_m >= 0 ? "+" : ""}${prediction.hoa_thinh_p95_delta_H_m.toFixed(3)} m` : undefined}
          highlight={Boolean(prediction && prediction.backwater_delta_H_p95_m > 0.05)}
          loading={loading}
        />
        <KpiPill
          icon={<Clock className="h-3.5 w-3.5 text-orange-400" />}
          label="Ngâm lũ p95"
          value={prediction ? `${prediction.stagnation_p95_hours.toFixed(1)} giờ` : "—"}
          sub={prediction ? `Tăng +${Math.max(0, prediction.extra_stagnation_p95_hours).toFixed(2)} h` : undefined}
          loading={loading}
        />
        <KpiPill
          icon={<ShieldAlert className="h-3.5 w-3.5 text-rose-400" />}
          label="Áp lực CT.01"
          value={prediction ? `${prediction.lateral_thrust_p95_kn_m.toFixed(2)} kN/m` : "—"}
          sub={prediction ? `α=${(prediction.effective_culvert_alpha * 100).toFixed(0)}%${prediction.active_retrofit_design ? ` • ${prediction.active_retrofit_design}` : ""}` : undefined}
          loading={loading}
        />
        <KpiPill
          icon={<Route className="h-3.5 w-3.5 text-red-400" />}
          label="Đường chia cắt"
          value={prediction ? `${prediction.road_impassable_pct.toFixed(1)}%` : "—"}
          sub={prediction ? `Cảnh báo ${prediction.road_caution_pct.toFixed(1)}%` : undefined}
          highlight={Boolean(prediction && prediction.road_impassable_pct >= 15)}
          loading={loading}
        />
      </div>
    </header>
  );
}

interface PillProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
  loading?: boolean;
}

function KpiPill({ icon, label, value, sub, highlight, loading }: PillProps) {
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1 transition-colors ${
        highlight
          ? "border-amber-500/40 bg-amber-500/10"
          : "border-slate-800 bg-slate-950/80"
      }`}
    >
      {icon}
      <div className="leading-tight">
        <div className="text-[9.5px] font-medium uppercase tracking-wider text-slate-400">{label}</div>
        <div className="flex items-baseline gap-1.5">
          <span className={`text-xs font-bold tabular-nums ${loading ? "opacity-50" : "text-slate-100"}`}>
            {value}
          </span>
          {sub && <span className="text-[9.5px] text-slate-400 tabular-nums">{sub}</span>}
        </div>
      </div>
    </div>
  );
}
