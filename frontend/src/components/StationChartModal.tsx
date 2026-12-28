import { useLayoutEffect, useRef } from "react";
import { AlertTriangle, CloudRain, Droplets, Gauge, X } from "lucide-react";
import type { UiLang } from "../i18n";
import type {
  MonitoringRainStation,
  MonitoringReservoir,
  MonitoringRiverGauge,
  SelectedMonitoringStation,
} from "../types/flood";

interface Props {
  uiLang: UiLang;
  station: SelectedMonitoringStation | null;
  allRainSubzones?: MonitoringRainStation[];
  onClose: () => void;
}

export function StationChartModal({ uiLang, station, allRainSubzones = [], onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const open = station !== null;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  const dismiss = () => {
    dialogRef.current?.close();
    onClose();
  };
  if (!station) return null;
  const locale = uiLang === "en" ? "en-US" : "vi-VN";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="station-modal-title"
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      className="dialog-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div className="dialog-sheet max-w-3xl">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/35 dark:bg-sky-500/15 dark:text-sky-300">
              {station.station_type === "reservoir" ? (
                <Droplets className="h-4 w-4" />
              ) : station.station_type === "river_gauge" ? (
                <Gauge className="h-4 w-4" />
              ) : (
                <CloudRain className="h-4 w-4" />
              )}
            </div>
            <div>
              <h2 id="station-modal-title" className="text-sm font-semibold">
                {station.name}
              </h2>
              <p className="font-mono text-xs text-[var(--muted)]">
                {station.lat.toFixed(4)}°N, {station.lon.toFixed(4)}°E ·{" "}
                {station.station_type === "reservoir"
                  ? "EVN SCADA"
                  : station.station_type === "river_gauge"
                    ? `Hệ cao độ: ${station.datum}`
                    : station.zone_group === "upstream"
                      ? uiLang === "vi"
                        ? "Tiểu vùng mưa Thượng nguồn"
                        : "Upstream Rain Subzone"
                      : uiLang === "vi"
                        ? "Tiểu vùng mưa Hạ du"
                        : "Downstream Rain Subzone"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label={uiLang === "vi" ? "Đóng biểu đồ trạm" : "Close station chart"}
            className="rounded p-1.5 text-[var(--muted)] hover:bg-[var(--subtle)] hover:text-[var(--popup-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {station.station_type === "reservoir" && (
            <ReservoirPanel uiLang={uiLang} locale={locale} res={station} />
          )}
          {station.station_type === "river_gauge" && (
            <RiverGaugePanel uiLang={uiLang} locale={locale} gauge={station} />
          )}
          {station.station_type === "rain_station" && (
            <RainStationPanel
              uiLang={uiLang}
              rain={station}
              allRainSubzones={allRainSubzones}
            />
          )}
        </div>
      </div>
    </dialog>
  );
}

function ReservoirPanel({
  uiLang,
  locale,
  res,
}: {
  uiLang: UiLang;
  locale: string;
  res: MonitoringReservoir;
}) {
  const latest = res.latest;
  const okHist = res.history.filter((p) => p.qc_flag === "OK");
  const badCount = res.history.length - okHist.length;
  const routeBadge =
    res.routing_method === "vpmc_4reach"
      ? uiLang === "vi"
        ? `VPMC 4 đoạn${res.vpmc_tau_h != null ? ` (τ=${res.vpmc_tau_h}h)` : ""}`
        : `4-Reach VPMC${res.vpmc_tau_h != null ? ` (τ=${res.vpmc_tau_h}h)` : ""}`
      : uiLang === "vi"
        ? "0,96× (dự phòng tích lũy lịch sử)"
        : "0.96× (history warm-up)";

  const W = 640;
  const H = 200;
  const padL = 54;
  const padR = 82;
  const padT = 18;
  const padB = 30;
  const maxQ = Math.max(
    100,
    ...okHist.map((p) => Math.max(p.qve_m3s ?? 0, p.sum_qx_m3s ?? 0)),
    latest?.qve_m3s ?? 0,
    latest?.sum_qx_m3s ?? 0
  );
  const minH = Math.min(res.mnc_m - 1, ...okHist.map((p) => p.htl_m ?? res.mnc_m));
  const maxH = Math.max(res.mndbt_m + 1, ...okHist.map((p) => p.htl_m ?? res.mndbt_m));
  const xAt = (i: number) =>
    okHist.length <= 1 ? (padL + W - padR) / 2 : padL + (i / (okHist.length - 1)) * (W - padL - padR);
  const yQ = (q: number) => H - padB - (q / (maxQ * 1.15)) * (H - padT - padB);
  const yH = (h: number) => H - padB - ((h - minH) / Math.max(maxH - minH, 1)) * (H - padT - padB);

  const qvePath = okHist
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yQ(p.qve_m3s ?? 0).toFixed(1)}`)
    .join(" ");
  const qxPath = okHist
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yQ(p.sum_qx_m3s ?? 0).toFixed(1)}`)
    .join(" ");
  const htlPath = okHist
    .filter((p) => p.htl_m !== null)
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xAt(okHist.indexOf(p)).toFixed(1)} ${yH(p.htl_m as number).toFixed(1)}`)
    .join(" ");

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatCard
          label={uiLang === "vi" ? "Mực nước hồ" : "Reservoir Level"}
          value={latest?.htl_m != null ? `${latest.htl_m.toFixed(2)} m` : "—"}
          sub={`MNC ${res.mnc_m} / MNDBT ${res.mndbt_m} m`}
        />
        <StatCard
          label={uiLang === "vi" ? "Q về / Q xả" : "Inflow / Release"}
          value={`${latest?.qve_m3s?.toLocaleString(locale) ?? "—"} / ${latest?.sum_qx_m3s?.toLocaleString(locale) ?? "—"}`}
          sub="m³/s"
        />
        <StatCard
          label={uiLang === "vi" ? "Tràn / Phát điện" : "Spill / Turbine"}
          value={`${latest?.qxt_m3s?.toLocaleString(locale) ?? "—"} / ${latest?.qxm_m3s?.toLocaleString(locale) ?? "—"}`}
          sub={`Cửa mở: ${latest?.ncxs ?? 0} tràn · ${latest?.ncxm ?? 0} máy`}
        />
        <StatCard
          label={uiLang === "vi" ? "Định tuyến / QC" : "Routing / QC"}
          value={res.qc_flag === "OK" ? "QC OK" : res.qc_flag}
          sub={routeBadge}
        />
      </div>

      {badCount > 0 && (
        <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {uiLang === "vi"
              ? `Bộ lọc QC đã tự động loại ${badCount} mẫu nhảy vọt/ngoài ngưỡng khỏi biểu đồ và cảnh báo.`
              : `QC filter automatically excluded ${badCount} spike/out-of-range readings from charts and alerts.`}
          </span>
        </div>
      )}

      <div className="rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            {uiLang === "vi" ? "Biểu đồ thủy văn 72 giờ gần nhất" : "72-Hour Reservoir Hydrograph"}
          </span>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="text-amber-600 dark:text-amber-300">● Q về</span>
            <span className="text-sky-600 dark:text-sky-300">● Q xả</span>
            <span className="text-emerald-600 dark:text-emerald-300">● Mực nước</span>
            <span className="text-rose-600 dark:text-rose-300">--- MNDBT</span>
          </div>
        </div>
        {okHist.length < 2 ? (
          <div className="flex h-36 items-center justify-center rounded border border-dashed border-[var(--line)] text-center text-[var(--muted)]">
            {uiLang === "vi"
              ? `Đang tích lũy chuỗi thời gian thực (${okHist.length} mẫu QC OK). Hệ thống lưu tự động mỗi 10 phút vào scada_history.`
              : `Collecting live time series (${okHist.length} valid samples). Snapshots are saved every 10 minutes.`}
          </div>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-52 w-full">
            {[0, 0.5, 1].map((f) => {
              const qv = f * maxQ * 1.15;
              const y = yQ(qv);
              return (
                <g key={f}>
                  <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                  <text x={padL - 6} y={y + 4} textAnchor="end" fill="var(--chart-text)" fontSize="11">
                    {Math.round(qv)}
                  </text>
                </g>
              );
            })}
            <line
              x1={padL}
              x2={W - padR}
              y1={yH(res.mndbt_m)}
              y2={yH(res.mndbt_m)}
              stroke="#e11d48"
              strokeDasharray="4 3"
              strokeWidth="1.2"
            />
            <text x={W - padR + 5} y={yH(res.mndbt_m) + 3} fill="#e11d48" fontSize="10">
              MNDBT {res.mndbt_m}
            </text>
            <line
              x1={padL}
              x2={W - padR}
              y1={yH(res.mnc_m)}
              y2={yH(res.mnc_m)}
              stroke="#64748b"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <text x={W - padR + 5} y={yH(res.mnc_m) + 3} fill="var(--chart-text)" fontSize="10">
              MNC {res.mnc_m}
            </text>
            <path d={qvePath} fill="none" stroke="#f59e0b" strokeWidth="2" />
            <path d={qxPath} fill="none" stroke="#0ea5e9" strokeWidth="2" />
            {htlPath && <path d={htlPath} fill="none" stroke="#10b981" strokeWidth="1.8" strokeDasharray="2 2" />}
            <text x={padL} y={H - 8} fill="var(--chart-text)" fontSize="10">
              {okHist[0].obs_datetime_iso.slice(5, 16).replace("T", " ")}
            </text>
            <text x={W - padR} y={H - 8} textAnchor="end" fill="var(--chart-text)" fontSize="10">
              {okHist[okHist.length - 1].obs_datetime_iso.slice(5, 16).replace("T", " ")}
            </text>
          </svg>
        )}
      </div>
    </>
  );
}

function RiverGaugePanel({
  uiLang,
  locale,
  gauge,
}: {
  uiLang: UiLang;
  locale: string;
  gauge: MonitoringRiverGauge;
}) {
  const minLvl = Math.floor(Math.min(gauge.bd1_m - 2.0, gauge.current_stage_m ?? gauge.bd1_m - 1));
  const maxLvl = Math.ceil(Math.max(gauge.peak_2025_m + 1.0, gauge.current_stage_m ?? gauge.peak_2025_m));
  const pct = (v: number) => Math.min(100, Math.max(0, ((v - minLvl) / Math.max(maxLvl - minLvl, 1)) * 100));

  const marks = [
    { label: "BĐ1", short: "BĐ1", val: gauge.bd1_m, color: "#10b981" },
    { label: "BĐ2", short: "BĐ2", val: gauge.bd2_m, color: "#f59e0b" },
    { label: "BĐ3", short: "BĐ3", val: gauge.bd3_m, color: "#ef4444" },
    { label: "Đỉnh 1993", short: "1993", val: gauge.peak_1993_m, color: "#8b5cf6" },
    { label: "Đỉnh 2025", short: "2025", val: gauge.peak_2025_m, color: "#be123c" },
  ];
  const positionedMarks = marks.reduce<Array<(typeof marks)[number] & { pos: number; tier: 0 | 1 }>>(
    (acc, m) => {
      const pos = pct(m.val);
      const prev = acc[acc.length - 1];
      const tier: 0 | 1 = prev && pos - prev.pos < 14 ? (prev.tier === 0 ? 1 : 0) : 0;
      acc.push({ ...m, pos, tier });
      return acc;
    },
    []
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatCard label="BĐ1 / BĐ2 / BĐ3" value={`${gauge.bd1_m} / ${gauge.bd2_m} / ${gauge.bd3_m} m`} sub={`Hệ ${gauge.datum}`} />
        <StatCard
          label={uiLang === "vi" ? "Mực nước hiện tại" : "Active Stage"}
          value={gauge.current_stage_m != null ? `${gauge.current_stage_m.toFixed(2)} m` : "—"}
          sub={gauge.stage_source ?? (uiLang === "vi" ? "Chưa có công điện mới" : "No active dispatch")}
        />
        <StatCard
          label={uiLang === "vi" ? "Q hợp lưu hiện hành" : "Routed River Q"}
          value={gauge.routed_discharge_m3s != null ? `${Math.round(gauge.routed_discharge_m3s).toLocaleString(locale)} m³/s` : "—"}
          sub="EVN SCADA / GloFAS"
        />
        <StatCard
          label={uiLang === "vi" ? "Đỉnh 1993 / 2025" : "1993 / 2025 Peaks"}
          value={`${gauge.peak_1993_m} / ${gauge.peak_2025_m} m`}
          sub="Hòn Dấu"
        />
      </div>

      <div className="rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-4">
        <div className="mb-2 font-semibold">
          {uiLang === "vi"
            ? "Thước mực nước so với ngưỡng Báo động BĐ1–BĐ3 & Lịch sử"
            : "Stage Bar vs Official BĐ1–BĐ3 & Historical Peaks"}
        </div>
        <div className="relative mt-10 h-12 rounded-md border border-[var(--line)] bg-white dark:bg-[#0f1114]">
          {positionedMarks.map((m) => {
            const alignClass = m.pos < 10 ? "translate-x-0" : m.pos > 90 ? "-translate-x-full" : "-translate-x-1/2";
            const topClass = m.tier === 1 ? "-top-9" : "-top-5";
            return (
              <div
                key={m.label}
                style={{ left: `${m.pos}%`, borderColor: m.color }}
                className="absolute bottom-0 top-0 border-l-2"
                title={`${m.label}: ${m.val.toFixed(2)} m`}
              >
                <span
                  style={{ color: m.color }}
                  className={`absolute ${topClass} ${alignClass} whitespace-nowrap font-mono text-[11px] font-semibold`}
                >
                  {m.short}
                </span>
              </div>
            );
          })}
          {gauge.current_stage_m != null && (
            <div
              style={{ width: `${pct(gauge.current_stage_m)}%` }}
              className="h-full rounded-l-md bg-sky-500/35 transition-[width] duration-200"
            />
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {positionedMarks.map((m) => (
            <span
              key={m.label}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-0.5 font-mono text-[11px] tabular-nums"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.color }} />
              <span>{m.label}:</span>
              <b>{m.val.toFixed(2)} m</b>
            </span>
          ))}
        </div>
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{gauge.datum_note}</span>
        </div>
      </div>
    </>
  );
}

function RainStationPanel({
  uiLang,
  rain,
  allRainSubzones,
}: {
  uiLang: UiLang;
  rain: MonitoringRainStation;
  allRainSubzones: MonitoringRainStation[];
}) {
  const hourly = rain.hourly_24h ?? [];
  const maxBar = Math.max(5, ...hourly.map((h) => h.rain_mm));
  const W = 640;
  const H = 175;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const barW = hourly.length > 0 ? Math.max(6, (W - padL - padR) / hourly.length - 4) : 12;

  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        <StatCard label={uiLang === "vi" ? "Mưa 24h qua" : "Past 24h"} value={`${rain.rain_last_24h_mm.toFixed(1)} mm`} sub="Open-Meteo" />
        <StatCard label={uiLang === "vi" ? "Dự báo 24h tới" : "Next 24h"} value={`${rain.rain_next_24h_mm.toFixed(1)} mm`} sub="Forecast" />
        <StatCard
          label={uiLang === "vi" ? "Trạng thái" : "Status"}
          value={rain.status}
          sub={rain.zone_group === "upstream" ? "Thượng nguồn" : "Hạ du (IDW)"}
        />
      </div>

      <div className="rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-3">
        <div className="mb-2 font-semibold">
          {uiLang === "vi" ? "Biểu đồ mưa theo giờ (24 giờ qua)" : "Hourly Rainfall Hyetograph (Past 24h)"}
        </div>
        {hourly.length === 0 ? (
          <div className="flex h-28 items-center justify-center text-[var(--muted)]">
            {uiLang === "vi" ? "Chưa có dữ liệu mưa theo giờ." : "No hourly rainfall data available."}
          </div>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full">
            {[0, 0.5, 1].map((f) => {
              const v = f * maxBar;
              const y = H - padB - f * (H - padT - padB);
              return (
                <g key={f}>
                  <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--chart-grid)" strokeDasharray="3 3" />
                  <text x={padL - 5} y={y + 3} textAnchor="end" fill="var(--chart-text)" fontSize="10">
                    {v.toFixed(0)}
                  </text>
                </g>
              );
            })}
            {hourly.map((h, i) => {
              const x = padL + (i / hourly.length) * (W - padL - padR) + 2;
              const bh = (h.rain_mm / maxBar) * (H - padT - padB);
              return (
                <g key={`${h.time_ict}-${i}`}>
                  <rect x={x} y={H - padB - bh} width={barW} height={Math.max(1, bh)} rx="2" fill="#0ea5e9" opacity={0.85} />
                  {i % 4 === 0 && (
                    <text x={x + barW / 2} y={H - 8} textAnchor="middle" fill="var(--chart-text)" fontSize="10">
                      {h.time_ict}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {allRainSubzones.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[var(--line)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--line)] bg-[var(--subtle)] text-[var(--muted)]">
              <tr>
                <th className="px-2.5 py-1.5">{uiLang === "vi" ? "Xếp hạng 8 tiểu vùng mưa" : "8 Rain Subzones Ranking"}</th>
                <th>{uiLang === "vi" ? "Nhóm" : "Zone"}</th>
                <th className="text-right">{uiLang === "vi" ? "24h qua" : "Past 24h"}</th>
                <th className="px-2.5 text-right">{uiLang === "vi" ? "24h tới" : "Next 24h"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {allRainSubzones.map((sz) => (
                <tr key={sz.id} className={sz.id === rain.id ? "bg-sky-50/70 font-semibold dark:bg-sky-500/10" : ""}>
                  <td className="px-2.5 py-1.5">{sz.name}</td>
                  <td className="text-[var(--muted)]">{sz.zone_group === "upstream" ? "Thượng nguồn" : "Hạ du"}</td>
                  <td className="text-right font-mono tabular-nums">{sz.rain_last_24h_mm.toFixed(1)} mm</td>
                  <td className="px-2.5 text-right font-mono tabular-nums">{sz.rain_next_24h_mm.toFixed(1)} mm</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--subtle)] p-2.5">
      <div className="text-[11px] text-[var(--muted)]">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-[var(--muted)]">{sub}</div>
    </div>
  );
}
