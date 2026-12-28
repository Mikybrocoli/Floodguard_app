import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, CloudRain, Layers, RefreshCw, Route, Satellite, Waves, X } from "lucide-react";
import { getDailyHistory, predictFlood } from "../services/api";
import type { DailyHistoryDay, PredictFloodResponse } from "../types/flood";

interface Props {
  open: boolean;
  lsgAvailable: boolean;
  onClose: () => void;
  onApplyReplay: (day: DailyHistoryDay, prediction: PredictFloodResponse) => void;
}

const SAR_DATES = new Set([
  "2019-11-11",
  "2020-11-11",
  "2020-11-29",
  "2021-11-18",
  "2021-11-30",
  "2025-11-15",
  "2025-11-16",
  "2025-11-21",
  "2025-11-28",
]);

const QUICK_MONTHS = [
  { id: "cur", label: "Tháng hiện tại", year: 0, month: 0 },
  { id: "2025-11", label: "Siêu lũ 11/2025", year: 2025, month: 11 },
  { id: "2021-11", label: "Lũ 11/2021", year: 2021, month: 11 },
  { id: "2020-11", label: "Lũ 11/2020", year: 2020, month: 11 },
  { id: "2019-11", label: "Bão Nakri 11/2019", year: 2019, month: 11 },
  { id: "2017-11", label: "Bão Damrey 11/2017", year: 2017, month: 11 },
];

const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

const ALERT_BADGE: Record<string, string> = {
  LEVEL_4_EMERGENCY:
    "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/45 dark:bg-rose-500/15 dark:text-rose-200",
  LEVEL_3_WARNING:
    "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/45 dark:bg-amber-500/15 dark:text-amber-200",
  LEVEL_2_WATCH:
    "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-500/45 dark:bg-sky-500/15 dark:text-sky-200",
  LEVEL_1_NORMAL:
    "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300",
};

function getTodayIct(): { year: number; month: number; day: number; iso: string } {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, iso };
}

export function DailyFloodHistoryModal({ open, lsgAvailable, onClose, onApplyReplay }: Props) {
  const todayIct = useMemo(() => getTodayIct(), [open]);
  const [selectedYear, setSelectedYear] = useState<number>(todayIct.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(todayIct.month);
  const [selectedDateIso, setSelectedDateIso] = useState<string | null>(null);

  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState<string | null>(null);
  const [loadedDay, setLoadedDay] = useState<DailyHistoryDay | null>(null);
  const [loadedSourceProvider, setLoadedSourceProvider] = useState<string>("");
  const [previewPred, setPreviewPred] = useState<PredictFloodResponse | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const yearsList = useMemo(() => {
    const arr: number[] = [];
    for (let y = todayIct.year; y >= 2017; y -= 1) {
      arr.push(y);
    }
    return arr;
  }, [todayIct.year]);

  const calendarCells = useMemo(() => {
    const daysInMonth = new Date(Date.UTC(selectedYear, selectedMonth, 0)).getUTCDate();
    // Convert Sunday=0..Saturday=6 into Monday=0..Sunday=6
    const firstDow = (new Date(Date.UTC(selectedYear, selectedMonth - 1, 1)).getUTCDay() + 6) % 7;
    const cells: Array<{ day: number; iso: string; isFuture: boolean; hasSar: boolean } | null> = [];
    for (let i = 0; i < firstDow; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      const iso = `${selectedYear}-${String(selectedMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({
        day: d,
        iso,
        isFuture: iso > todayIct.iso,
        hasSar: SAR_DATES.has(iso),
      });
    }
    return cells;
  }, [selectedYear, selectedMonth, todayIct.iso]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      abortRef.current?.abort();
    };
  }, [open, onClose]);

  const handleSelectDay = async (iso: string) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setSelectedDateIso(iso);
    setDayLoading(true);
    setDayError(null);
    setLoadedDay(null);
    setPreviewPred(null);

    try {
      const hist = await getDailyHistory(iso, iso, ctrl.signal);
      const dayItem = hist.days[0];
      if (!dayItem) {
        throw new Error(`Không có dữ liệu cho ngày ${iso}.`);
      }
      setLoadedDay(dayItem);
      setLoadedSourceProvider(hist.provider);

      const pred = await predictFlood(
        {
          discharge_rate: dayItem.discharge_rate_m3s,
          rainfall_24h: dayItem.rainfall_24h_mm,
          tide_level: dayItem.tide_level_m,
          infra_state: dayItem.infra_state,
          compare_baseline: dayItem.infra_state === "S2" ? "S1" : "S0",
          cross_section_lat: 13.0004,
          engine_mode: lsgAvailable ? "lsg_hybrid" : "fast_lgbm",
          culvert_alpha: 0.06,
        },
        ctrl.signal
      );
      setPreviewPred(pred);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setDayError(`Lỗi nạp ngày ${iso}: ${(err as Error).message}`);
    } finally {
      if (!ctrl.signal.aborted) setDayLoading(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="dialog-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="history-title" className="dialog-sheet max-w-5xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-[var(--line)]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/35 dark:bg-sky-500/15 dark:text-sky-300">
              <Calendar className="h-4 w-4" />
            </div>
            <div>
              <h2 id="history-title" className="text-base font-semibold">Lịch sử ngập theo ngày</h2>
              <p className="text-xs text-[var(--muted)]">Chọn ngày từ năm 2017 để xem dữ liệu và mô phỏng ngập.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            autoFocus
            aria-label="Đóng cửa sổ lịch sử ngập"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Year / Month Selector + Quick Flood Months */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
              <span>Năm:</span>
              <select
                value={selectedYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  setSelectedYear(y);
                  if (y === todayIct.year && selectedMonth > todayIct.month) {
                    setSelectedMonth(todayIct.month);
                  }
                }}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-slate-900 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-white"
              >
                {yearsList.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
              <span>Tháng:</span>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-slate-900 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-white"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m} disabled={selectedYear === todayIct.year && m > todayIct.month}>
                    Tháng {String(m).padStart(2, "0")}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {QUICK_MONTHS.map((qm) => {
              const targetY = qm.year || todayIct.year;
              const targetM = qm.month || todayIct.month;
              const active = selectedYear === targetY && selectedMonth === targetM;
              return (
                <button
                  key={qm.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedYear(targetY);
                    setSelectedMonth(targetM);
                  }}
                  className={`rounded border px-2 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "border-sky-500 bg-sky-50 font-semibold text-sky-800 dark:border-sky-400/70 dark:bg-sky-500/20 dark:text-sky-200"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-300"
                  }`}
                >
                  {qm.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body: Left Calendar Grid (All Days in Month) + Right Loaded Day Details */}
        <div className="min-h-0 flex-1 divide-y overflow-y-auto lg:grid divide-slate-200 dark:divide-[#1E293B] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Calendar Grid */}
          <div className="p-3 lg:col-span-6 lg:overflow-y-auto lg:p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900 dark:text-white">
                Tháng {String(selectedMonth).padStart(2, "0")}/{selectedYear}
              </span>
              <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Satellite className="h-3 w-3 text-violet-500" /> SAR · Có ảnh vệ tinh
              </span>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">
                  {w}
                </div>
              ))}
            </div>

            <div className="mt-1 grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`pad-${idx}`} className="h-11 rounded bg-transparent" />;
                }
                const isSelected = selectedDateIso === cell.iso;
                const isToday = cell.iso === todayIct.iso;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    aria-label={cell.iso}
                    aria-pressed={isSelected}
                    disabled={cell.isFuture}
                    onClick={() => handleSelectDay(cell.iso)}
                    className={`relative flex h-11 flex-col items-center justify-center rounded-lg border font-mono text-xs transition-colors ${
                      isSelected
                        ? "border-sky-700 bg-sky-700 font-semibold text-white"
                        : cell.isFuture
                          ? "cursor-not-allowed border-slate-200/60 bg-slate-100/60 text-slate-400 dark:border-[var(--line)]/60 dark:bg-[var(--subtle)]/50 dark:text-slate-600"
                          : isToday
                            ? "border-emerald-400 bg-emerald-50/70 font-semibold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-200"
                            : "border-slate-200 bg-white text-slate-800 hover:border-sky-400 hover:bg-sky-50/70 dark:border-[var(--line)] dark:bg-[var(--subtle)] dark:text-slate-200 dark:hover:border-sky-500/60 dark:hover:bg-sky-500/10"
                    }`}
                  >
                    <span className="font-medium tabular-nums">{cell.day}</span>
                    {cell.hasSar && (
                      <span
                        className={`text-xs font-semibold leading-none ${
                          isSelected ? "text-sky-100" : "text-violet-600 dark:text-violet-400"
                        }`}
                      >
                        SAR
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Simulation Details */}
          <div className="flex flex-col justify-between gap-3 lg:overflow-y-auto bg-slate-50/60 p-4 dark:bg-[var(--subtle)] lg:col-span-6">
            {!selectedDateIso ? (
              <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
                <Waves className="mb-2 h-7 w-7 text-sky-500/70" />
                <p className="font-medium text-slate-700 dark:text-slate-300">
                  Chọn một ngày trên lịch
                </p>
                <p className="mt-1 text-xs">
                  Hệ thống sẽ nạp dữ liệu mưa (ERA5/Forecast), lưu lượng (GloFAS/SQLite) của đúng ngày đó từ năm 2017 tới nay.
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                      Ngày {selectedDateIso}
                    </div>
                    {loadedDay && (
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {loadedDay.discharge_source} • Hạ tầng {loadedDay.infra_state}
                        {loadedSourceProvider ? ` • ${loadedSourceProvider}` : ""}
                      </div>
                    )}
                  </div>
                  {previewPred && (
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-semibold ${
                        ALERT_BADGE[previewPred.alert_level] ?? ALERT_BADGE.LEVEL_2_WATCH
                      }`}
                    >
                      {previewPred.alert_label_vi}
                    </span>
                  )}
                </div>

                {dayLoading && (
                  <div className="flex items-center gap-2 rounded border border-sky-200 bg-sky-50 p-3 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Đang nạp số liệu online và tính toán bản đồ ngập ngày {selectedDateIso}...
                  </div>
                )}

                {dayError && (
                  <div className="rounded border border-rose-300 bg-rose-50 p-2.5 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200">
                    {dayError}
                  </div>
                )}

                {loadedDay && (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded border border-slate-200 bg-white p-2 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                      <div className="text-xs text-slate-500">Lưu lượng Q</div>
                      <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {loadedDay.discharge_rate_m3s.toLocaleString("vi-VN")} m³/s
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-white p-2 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                      <div className="flex items-center justify-center gap-1 text-xs text-slate-500">
                        <CloudRain className="h-3 w-3" /> Mưa 24h
                      </div>
                      <div className="font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-300">
                        {loadedDay.rainfall_24h_mm.toFixed(1)} mm
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-white p-2 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                      <div className="text-xs text-slate-500">Triều Đà Diễn</div>
                      <div className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                        +{loadedDay.tide_level_m.toFixed(2)} m
                      </div>
                    </div>
                  </div>
                )}

                {loadedDay && previewPred && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded border border-slate-200 bg-white p-2 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                        <div className="text-xs text-slate-500">Diện tích ngập</div>
                        <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                          {previewPred.inundated_area_km2.toFixed(1)} km²
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white p-2 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                        <div className="text-xs text-slate-500">Độ sâu lớn nhất</div>
                        <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                          {previewPred.max_flood_depth_m.toFixed(2)} m
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white p-2 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                        <div className="text-xs text-slate-500">Đường bị chia cắt</div>
                        <div className="font-mono text-sm font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                          {previewPred.road_impassable_pct.toFixed(1)}%
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1 rounded border border-slate-200 bg-white p-2.5 dark:border-[var(--line)] dark:bg-[var(--subtle)]">
                      <div className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                        <Route className="h-3.5 w-3.5" /> Tình trạng tuyến giao thông
                      </div>
                      {previewPred.cut_off_segments.map((seg) => (
                        <div key={seg.segment_name} className="flex items-center justify-between text-xs">
                          <span className="truncate pr-2">{seg.segment_name}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${
                              seg.status === "IMPASSABLE"
                                ? "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200"
                                : seg.status === "CAUTION"
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200"
                                  : "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
                            }`}
                          >
                            {seg.status === "IMPASSABLE" ? "CẮT NGẬP" : seg.status === "CAUTION" ? "CẢNH BÁO" : "AN TOÀN"}
                          </span>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onApplyReplay(loadedDay, previewPred);
                        onClose();
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Áp dụng lên bản đồ
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
