import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  CloudRain,
  Compass,
  Cpu,
  Eye,
  Flame,
  Layers,
  MapPin,
  Radio,
  Sliders,
  Waves,
  Wrench,
} from "lucide-react";
import type {
  BasemapMode,
  BaselineState,
  EngineMode,
  Hotspot30mMeta,
  InfraState,
  KeyLocation,
  LiveConditionsResponse,
  OverlayMode,
  PresetScenario,
  SarOverlayMeta,
} from "../types/flood";

interface Props {
  presets: PresetScenario[];
  sarOverlays: SarOverlayMeta[];
  hotspot30mMeta?: Hotspot30mMeta;
  keyLocations: KeyLocation[];
  liveConditions: LiveConditionsResponse | null;
  activePresetId: string | null;
  dischargeRate: number;
  rainfall24h: number;
  tideLevel: number;
  infraState: InfraState;
  compareBaseline: BaselineState;
  engineMode: EngineMode;
  culvertAlpha: number;
  retrofitDesignId: string | null;
  lsgAvailable: boolean;
  overlayMode: OverlayMode;
  basemapMode: BasemapMode;
  overlayOpacity: number;
  showCheckpoints: boolean;
  showCulverts: boolean;
  showRoadStatus: boolean;
  showIncidents: boolean;
  onSelectPreset: (p: PresetScenario) => void;
  onApplyLiveConditions: () => void;
  onJumpLocation: (loc: KeyLocation) => void;
  onChangeParams: (next: {
    dischargeRate?: number;
    rainfall24h?: number;
    tideLevel?: number;
    infraState?: InfraState;
    compareBaseline?: BaselineState;
    engineMode?: EngineMode;
    culvertAlpha?: number;
    retrofitDesignId?: string | null;
  }) => void;
  onChangeOverlay: (mode: OverlayMode) => void;
  onChangeBasemap: (mode: BasemapMode) => void;
  onChangeOpacity: (v: number) => void;
  onToggleCheckpoints: () => void;
  onToggleCulverts: () => void;
  onToggleRoadStatus: () => void;
  onToggleIncidents: () => void;
}

const CULVERT_STEPS = [
  { alpha: 0.02, label: "2% Tắc rác" },
  { alpha: 0.04, label: "4%" },
  { alpha: 0.06, label: "6% Chuẩn" },
  { alpha: 0.12, label: "12%" },
  { alpha: 0.20, label: "20%" },
  { alpha: 0.30, label: "30% Thoát" },
];

const PARETO_QUICK = [
  { id: null, label: "Hiện trạng" },
  { id: "P-02", label: "P-02 (-27%)" },
  { id: "P-03", label: "P-03 (Cân bằng)" },
  { id: "P-04", label: "P-04 (-46%)" },
  { id: "P-07", label: "P-07 (Tối đa)" },
];

export function ScenarioControlPanel({
  presets,
  sarOverlays,
  hotspot30mMeta,
  keyLocations,
  liveConditions,
  activePresetId,
  dischargeRate,
  rainfall24h,
  tideLevel,
  infraState,
  compareBaseline,
  engineMode,
  culvertAlpha,
  retrofitDesignId,
  lsgAvailable,
  overlayMode,
  basemapMode,
  overlayOpacity,
  showCheckpoints,
  showCulverts,
  showRoadStatus,
  showIncidents,
  onSelectPreset,
  onApplyLiveConditions,
  onJumpLocation,
  onChangeParams,
  onChangeOverlay,
  onChangeBasemap,
  onChangeOpacity,
  onToggleCheckpoints,
  onToggleCulverts,
  onToggleRoadStatus,
  onToggleIncidents,
}: Props) {
  const [mobileOpen, setMobileOpen] = useState(true);

  return (
    <aside className="no-print flex w-full shrink-0 flex-col border-b border-slate-800 bg-slate-900/90 lg:h-full lg:w-[355px] lg:border-b-0 lg:border-r">
      <button
        type="button"
        onClick={() => setMobileOpen((v) => !v)}
        className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-sky-300 lg:hidden"
      >
        <span>Bảng Điều Khiển Kịch Bản &amp; Lớp Bản Đồ</span>
        {mobileOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>

      <div className={`${mobileOpen ? "flex" : "hidden"} max-h-[42vh] flex-col gap-3.5 overflow-y-auto p-3.5 lg:flex lg:max-h-none lg:flex-1`}>
        {/* Location Jumper */}
        {keyLocations.length > 0 && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
            <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
              <Compass className="h-3.5 w-3.5" />
              <span>Di chuyển nhanh Địa danh / Điểm nóng</span>
            </label>
            <select
              defaultValue=""
              onChange={(e) => {
                const loc = keyLocations.find((l) => l.id === e.target.value);
                if (loc) onJumpLocation(loc);
              }}
              className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            >
              <option value="" disabled>
                -- Chọn vùng / trạm / điểm khảo sát --
              </option>
              {keyLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Live Hydro-Meteo Quick Load */}
        {liveConditions && (
          <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex items-center gap-1.5 font-semibold text-cyan-300">
                <Radio className="h-3.5 w-3.5" />
                {liveConditions.source_mode === "live_open_meteo" ? "Quan trắc Thực tế" : "Mức nền Thực địa"}
              </span>
              <span className="text-[10px] text-slate-400 tabular-nums">
                GloFAS: {liveConditions.glofas_cung_son_m3s.toFixed(0)} m³/s
              </span>
            </div>
            <div className="mt-1 grid grid-cols-2 gap-1 text-[10px] text-slate-300">
              <div>Mưa Hòa Thịnh: <b>{liveConditions.suggested_inputs.rainfall_24h} mm</b></div>
              <div>Gợi ý xả: <b>{liveConditions.suggested_inputs.discharge_rate.toLocaleString("vi-VN")} m³/s</b></div>
            </div>
            <button
              type="button"
              onClick={onApplyLiveConditions}
              className="mt-2 w-full rounded bg-cyan-500/20 px-2 py-1 text-[11px] font-semibold text-cyan-200 ring-1 ring-cyan-500/40 transition hover:bg-cyan-500/30"
            >
              Nạp Điều kiện Thực tế Hiện tại vào Mô hình
            </button>
          </div>
        )}

        {/* Section 1: Historical & Design Presets */}
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-sky-300">
            <Waves className="h-3.5 w-3.5" />
            <span>Kịch bản Lịch sử &amp; Thiết kế</span>
          </div>
          <div className="grid gap-1.5">
            {presets.map((p) => {
              const active = activePresetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPreset(p)}
                  className={`rounded-lg border p-2 text-left transition ${
                    active
                      ? "border-sky-400/70 bg-sky-500/15 shadow-sm shadow-sky-500/10"
                      : "border-slate-800 bg-slate-950/70 hover:border-slate-700 hover:bg-slate-800/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100">{p.name}</span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold ${
                        p.id === "nov2025_superflood"
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {p.badge}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] leading-snug text-slate-400">{p.subtitle}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Section 2: Real-Time Sliders */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
            <Sliders className="h-3.5 w-3.5" />
            <span>Điều khiển Thủy văn – Triều cường</span>
          </div>

          <SliderField
            label="Lưu lượng xả Sông Ba Hạ (Q)"
            valueText={`${dischargeRate.toLocaleString("vi-VN")} m³/s`}
            min={1000}
            max={17000}
            step={100}
            value={dischargeRate}
            accent="accent-sky-400"
            onChange={(v) => onChangeParams({ dischargeRate: v })}
          />
          <SliderField
            label="Mưa nội đồng tích lũy 24h (R)"
            valueText={`${rainfall24h.toFixed(0)} mm`}
            min={0}
            max={500}
            step={10}
            value={rainfall24h}
            accent="accent-cyan-400"
            onChange={(v) => onChangeParams({ rainfall24h: v })}
          />
          <SliderField
            label="Mực nước triều Đà Diễn (H_triều)"
            valueText={`${tideLevel.toFixed(1)} m`}
            min={0.5}
            max={2.5}
            step={0.1}
            value={tideLevel}
            accent="accent-indigo-400"
            onChange={(v) => onChangeParams({ tideLevel: v })}
          />
        </div>

        {/* Section 3: Engine Mode + 3-State Infrastructure + Culvert Engineering */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-violet-300">
            <span className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5" />
              Động cơ AI Suy luận
            </span>
          </div>
          <div className="mb-3 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onChangeParams({ engineMode: "fast_lgbm", culvertAlpha: 0.06, retrofitDesignId: null })}
              className={`rounded-md border px-2 py-1.5 text-left transition ${
                engineMode === "fast_lgbm"
                  ? "border-violet-400 bg-violet-500/20 text-white"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              <div className="text-[11px] font-bold">⚡ AI Nhanh</div>
              <div className="text-[9px]">Pure LightGBM (~50ms)</div>
            </button>
            <button
              type="button"
              disabled={!lsgAvailable}
              onClick={() => onChangeParams({ engineMode: "lsg_hybrid" })}
              className={`rounded-md border px-2 py-1.5 text-left transition disabled:opacity-40 ${
                engineMode === "lsg_hybrid"
                  ? "border-violet-400 bg-violet-500/20 text-white"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              <div className="text-[11px] font-bold">🌊 Lai Vật lý LSG</div>
              <div className="text-[9px]">2D 600m + Dư 150m</div>
            </button>
          </div>

          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-rose-300">
            <CloudRain className="h-3.5 w-3.5" />
            <span>Trạng thái Hạ tầng 3 Cấp</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: "S0", title: "S0: 1993", desc: "Tự nhiên" },
                { id: "S1", title: "S1: 2021", desc: "Chỉ QL.1A" },
                { id: "S2", title: "S2: 2025", desc: "QL1A+CT01" },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => onChangeParams({ infraState: st.id })}
                className={`rounded-md border px-2 py-1.5 text-center transition ${
                  infraState === st.id
                    ? "border-rose-400 bg-rose-500/20 text-white"
                    : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                }`}
              >
                <div className="text-[11px] font-bold">{st.title}</div>
                <div className="text-[9px]">{st.desc}</div>
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-400">Đối chứng ΔH so với:</span>
            <div className="flex rounded-md border border-slate-800 bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => onChangeParams({ compareBaseline: "S1" })}
                className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                  compareBaseline === "S1" ? "bg-amber-500/25 text-amber-200" : "text-slate-400"
                }`}
              >
                S1 (Riêng CT.01)
              </button>
              <button
                type="button"
                onClick={() => onChangeParams({ compareBaseline: "S0" })}
                className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                  compareBaseline === "S0" ? "bg-amber-500/25 text-amber-200" : "text-slate-400"
                }`}
              >
                S0 (Tổng hạ tầng)
              </button>
            </div>
          </div>

          {infraState === "S2" && lsgAvailable && (
            <div className="mt-3 border-t border-slate-800 pt-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-amber-300">
                <Wrench className="h-3.5 w-3.5" />
                <span>Khẩu độ Cống &amp; Tắc rác (Gap A / E)</span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {CULVERT_STEPS.map((c) => {
                  const active = Math.abs(culvertAlpha - c.alpha) < 0.005 && !retrofitDesignId;
                  return (
                    <button
                      key={c.alpha}
                      type="button"
                      onClick={() =>
                        onChangeParams({
                          engineMode: c.alpha === 0.06 ? engineMode : "lsg_hybrid",
                          culvertAlpha: c.alpha,
                          retrofitDesignId: null,
                        })
                      }
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium transition ${
                        active
                          ? "border-amber-400 bg-amber-500/20 text-amber-200"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 text-[10px] text-slate-400">Phương án Mở rộng Pareto CT.01:</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {PARETO_QUICK.map((p) => {
                  const active = retrofitDesignId === p.id;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() =>
                        onChangeParams({
                          engineMode: p.id ? "lsg_hybrid" : engineMode,
                          culvertAlpha: 0.06,
                          retrofitDesignId: p.id,
                        })
                      }
                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold transition ${
                        active
                          ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Section 4: Raster Overlay & Satellite SAR Switcher */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
            <Layers className="h-3.5 w-3.5" />
            <span>Lớp bản đồ Phân tích &amp; Vệ tinh SAR</span>
          </div>
          <div className="grid gap-1">
            {[
              { id: "depth" as const, label: "AI: Độ sâu ngập h(x,y) [m]" },
              { id: "delta_h" as const, label: "AI: Độ dềnh nước ΔH(x,y) [m]" },
              { id: "duration" as const, label: "AI: Thời gian ngâm lũ ≥0,3m [giờ]" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeOverlay(item.id)}
                className={`rounded-md border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                  overlayMode === item.id
                    ? "border-emerald-400/70 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-800 bg-slate-900/70 text-slate-300 hover:bg-slate-800"
                }`}
              >
                {item.label}
              </button>
            ))}

            {hotspot30mMeta && (
              <button
                type="button"
                onClick={() => onChangeOverlay("nested_30m_hotspot")}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                  overlayMode === "nested_30m_hotspot"
                    ? "border-orange-400/70 bg-orange-500/15 text-orange-200"
                    : "border-slate-800 bg-slate-900/70 text-orange-300/90 hover:bg-slate-800"
                }`}
              >
                <Flame className="h-3.5 w-3.5 shrink-0" />
                <span>{hotspot30mMeta.label}</span>
              </button>
            )}

            <div className="my-1 border-t border-slate-800" />
            {sarOverlays.map((sar) => (
              <button
                key={sar.id}
                type="button"
                onClick={() => onChangeOverlay(sar.id)}
                className={`rounded-md border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                  overlayMode === sar.id
                    ? "border-cyan-400/70 bg-cyan-500/15 text-cyan-200"
                    : "border-slate-800 bg-slate-900/70 text-slate-300 hover:bg-slate-800"
                }`}
              >
                {sar.label}
              </button>
            ))}
          </div>

          <div className="mt-3">
            <div className="mb-1 flex justify-between text-[10px] text-slate-400">
              <span>Độ mờ lớp ngập</span>
              <span className="tabular-nums">{Math.round(overlayOpacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1.0}
              step={0.05}
              value={overlayOpacity}
              onChange={(e) => onChangeOpacity(Number(e.target.value))}
              className="w-full accent-emerald-400"
            />
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-[10px]">
            <span className="flex items-center gap-1 text-slate-400">
              <Eye className="h-3 w-3" /> Bản đồ nền:
            </span>
            <div className="flex gap-1">
              {(
                [
                  { id: "dark", label: "Tối" },
                  { id: "satellite", label: "Vệ tinh" },
                  { id: "topo", label: "Địa hình" },
                ] as const
              ).map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  onClick={() => onChangeBasemap(bm.id)}
                  className={`rounded px-2 py-0.5 font-medium ${
                    basemapMode === bm.id ? "bg-sky-500 text-slate-950" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  {bm.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5 pt-1 text-[10px]">
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={showCheckpoints}
                onChange={onToggleCheckpoints}
                className="accent-amber-400"
              />
              <MapPin className="h-3 w-3 text-amber-400" />
              12 Điểm GPS HWM
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={showRoadStatus}
                onChange={onToggleRoadStatus}
                className="accent-rose-400"
              />
              Cảnh báo Cắt đường
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={showCulverts}
                onChange={onToggleCulverts}
                className="accent-cyan-400"
              />
              561 Cầu &amp; Cống OSM
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={showIncidents}
                onChange={onToggleIncidents}
                className="accent-fuchsia-400"
              />
              Sự cố Hiện trường
            </label>
          </div>
        </div>
      </div>
    </aside>
  );
}

interface SliderProps {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  accent: string;
  onChange: (v: number) => void;
}

function SliderField({ label, valueText, min, max, step, value, accent, onChange }: SliderProps) {
  return (
    <div className="mb-2.5 last:mb-0">
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="text-slate-300">{label}</span>
        <span className="font-bold text-white tabular-nums">{valueText}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`w-full cursor-pointer ${accent}`}
      />
    </div>
  );
}
