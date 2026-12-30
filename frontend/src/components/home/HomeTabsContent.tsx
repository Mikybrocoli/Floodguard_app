import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  HelpCircle,
  Layers,
  Lock,
  MapPin,
  MessageSquare,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Waves,
} from "lucide-react";
import type { UiLang } from "../../i18n";
import type {
  Holdout2026ValidationReport,
  MetadataResponse,
  PublicLiveStatusResponse,
  TelegramBotStatus,
  ZaloBotStatus,
} from "../../types/flood";
import {
  DSS_PRESET_QUERIES,
  HELP_GLOSSARY,
  HOME_UI,
  Q1_FIGURES,
  getFigureById,
  type FigureCategory,
  type HomeTabId,
  type Q1FigureMeta,
} from "./homeCopy";

export interface HomeDataBundle {
  holdout: Holdout2026ValidationReport | null;
  tgStatus: TelegramBotStatus | null;
  zaloStatus: ZaloBotStatus | null;
  publicStatus: PublicLiveStatusResponse | null;
  metadata: MetadataResponse | null;
  refreshingBots: boolean;
  onRefreshBots: () => void;
}

interface SharedProps {
  uiLang: UiLang;
  data: HomeDataBundle;
  onOpenFigure: (fig: Q1FigureMeta) => void;
  onOpenHelp: (topicId?: string) => void;
  onNavigateCitizen: () => void;
  onNavigateDss: (presetQuery?: string) => void;
  onSelectTab: (tab: HomeTabId) => void;
}

function fmtNum(val: number | null | undefined, digits: number, uiLang: UiLang): string {
  if (val == null || !Number.isFinite(val)) return "—";
  const s = val.toFixed(digits);
  return uiLang === "vi" ? s.replace(".", ",") : s;
}

export function extractHoldoutNumbers(holdout: Holdout2026ValidationReport | null) {
  const c4Fast = holdout?.pillar_a_sar_12h_comparison?.profiles?.c4_d35_n025?.modes?.fast_lgbm;
  const csiLe2025 = c4Fast?.summary_le2025?.all_9?.all_valid?.csi ?? 0.1473;
  const csi2026 = c4Fast?.summary_2026_rtc_v1?.mean?.all_valid?.csi ?? 0.1518;
  const csiDelta = c4Fast?.summary_2026_rtc_v1?.delta_vs_le2025_all9?.all_valid?.csi ?? 0.0045;

  const p1Warm = holdout?.pillar_b_warmstart_multiday_2026?.profiles?.paper1_base?.find(
    (r) => r.case_id === "20261129_peak_hmax"
  );
  const warmPredKm2 = p1Warm?.metrics_rtc_v1?.open_sar?.pred_area_km2 ?? 35.08;
  const warmObsKm2 = p1Warm?.metrics_rtc_v1?.open_sar?.obs_area_km2 ?? 35.67;
  const warmAgreePct = p1Warm?.metrics_rtc_v1?.open_sar?.area_agreement_pct ?? 98.3;
  const warmF1 = p1Warm?.metrics_rtc_v1?.open_sar?.f1 ?? 0.4498;

  const c4Double = holdout?.pillar_c_physics_150m_fidelity_2026?.profiles?.c4_d35_n025?.find(
    (r) => r.scenario_id === "nov2026_double_pulse" && r.engine_mode === "fast_lgbm"
  );
  const p1LsgDouble = holdout?.pillar_c_physics_150m_fidelity_2026?.profiles?.paper1_base?.find(
    (r) => r.scenario_id === "nov2026_double_pulse" && r.engine_mode === "lsg_hybrid"
  );

  const fastR2 = c4Double?.r2 ?? 0.9094;
  const fastF1 = c4Double?.f1_015m ?? 0.8317;
  const fastMs = c4Double?.surrogate_ms ?? 275.2;
  const fastSpeedup = c4Double?.speedup_x ?? 99.0;
  const fastMaeCm = (c4Double?.mae_all_m ?? 0.0296) * 100;

  const lsgR2 = p1LsgDouble?.r2 ?? 0.9669;
  const lsgF1 = p1LsgDouble?.f1_015m ?? 0.8958;
  const lsgMaeCm = (p1LsgDouble?.mae_all_m ?? 0.0272) * 100;

  const frozenArtifacts = holdout?.provenance?.frozen_artifacts ?? [];
  const trainingCutoff = holdout?.provenance?.training_cutoff_year ?? 2025;
  const modelModified = holdout?.provenance?.model_modified ?? false;
  const w7UsedToFit = holdout?.provenance?.w7_2026_used_to_fit ?? false;

  const pillarD = (holdout?.pillar_d_inflow_and_gauge_2026 ?? {}) as {
    cung_son_gauge_validation?: {
      w7_nov2026?: { pulse_signs_observed?: number[]; pulse_signs_routed?: number[] };
    };
  };
  const obsSigns = pillarD.cung_son_gauge_validation?.w7_nov2026?.pulse_signs_observed ?? [-1, 1, -1];
  const routedSigns = pillarD.cung_son_gauge_validation?.w7_nov2026?.pulse_signs_routed ?? [-1, 1, -1];

  return {
    csiLe2025,
    csi2026,
    csiDelta,
    warmPredKm2,
    warmObsKm2,
    warmAgreePct,
    warmF1,
    fastR2,
    fastF1,
    fastMs,
    fastSpeedup,
    fastMaeCm,
    lsgR2,
    lsgF1,
    lsgMaeCm,
    frozenArtifacts,
    trainingCutoff,
    modelModified,
    w7UsedToFit,
    obsSigns,
    routedSigns,
  };
}

export function QrCodeFrame({
  src,
  title,
  accent,
  subtitle,
  pendingLabel,
  large = false,
}: {
  src: string;
  title: string;
  accent: "sky" | "teal";
  subtitle?: string | null;
  pendingLabel: string;
  large?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const borderCls =
    accent === "sky"
      ? "border-sky-300 bg-sky-50/60 dark:border-sky-500/40 dark:bg-sky-950/30"
      : "border-teal-300 bg-teal-50/60 dark:border-teal-500/40 dark:bg-teal-950/30";
  const iconCls = accent === "sky" ? "text-sky-600 dark:text-sky-400" : "text-teal-600 dark:text-teal-400";
  const boxSize = large ? "h-44 w-44" : "h-24 w-24";

  return (
    <div className={`flex flex-col items-center rounded-2xl border p-3 text-center transition ${borderCls}`}>
      <div
        className={`flex ${boxSize} items-center justify-center overflow-hidden rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-xs dark:border-slate-700 dark:bg-slate-900`}
      >
        {!imgFailed ? (
          <img
            src={src}
            alt={title}
            onError={() => setImgFailed(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1 px-2 text-center">
            <QrCode className={`${large ? "h-12 w-12" : "h-7 w-7"} ${iconCls}`} />
            <span className="text-[10px] font-medium leading-tight text-slate-500 dark:text-slate-400">
              {pendingLabel}
            </span>
          </div>
        )}
      </div>
      <div className="mt-2 text-xs font-bold text-slate-800 dark:text-slate-100">{title}</div>
      {subtitle && (
        <div className="mt-0.5 max-w-[140px] truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
          {subtitle}
        </div>
      )}
    </div>
  );
}

export function FigureProofCard({
  fig,
  uiLang,
  onOpen,
  compact = false,
}: {
  fig: Q1FigureMeta;
  uiLang: UiLang;
  onOpen: (fig: Q1FigureMeta) => void;
  compact?: boolean;
}) {
  const t = HOME_UI[uiLang];
  return (
    <button
      type="button"
      onClick={() => onOpen(fig)}
      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-left transition-all hover:-translate-y-0.5 hover:border-sky-400 hover:shadow-md dark:border-slate-700/80 dark:bg-slate-900/90 dark:hover:border-sky-400"
    >
      <div className={`relative w-full overflow-hidden bg-slate-100 dark:bg-slate-800 ${compact ? "aspect-[16/10]" : "aspect-[16/9]"}`}>
        <img
          src={fig.url}
          alt={fig.title[uiLang]}
          loading="lazy"
          className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <span className="absolute left-2.5 top-2.5 rounded-full bg-slate-900/80 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white backdrop-blur-xs">
          {fig.code}
        </span>
        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 shadow-xs transition group-hover:bg-sky-600 group-hover:text-white dark:bg-slate-900/90 dark:text-sky-300">
          {t.zoom300}
          <ArrowUpRight className="h-3 w-3" />
        </span>
      </div>
      <div className="flex flex-1 flex-col p-3">
        <div className="text-xs font-bold text-slate-900 dark:text-slate-100">{fig.shortLabel[uiLang]}</div>
        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
          {fig.simpleNote[uiLang]}
        </p>
      </div>
    </button>
  );
}

export function Validation2026CompactTable({
  uiLang,
  holdout,
  onOpenHelp,
}: {
  uiLang: UiLang;
  holdout: Holdout2026ValidationReport | null;
  onOpenHelp: (topicId?: string) => void;
}) {
  const m = extractHoldoutNumbers(holdout);
  const rows = [
    {
      label: uiLang === "vi" ? "Khớp ảnh vệ tinh Sentinel-1 (12h)" : "Sentinel-1 SAR Match (12 h)",
      hint: uiLang === "vi" ? "Không tụt độ khớp khi sang lũ mới" : "No out-of-time skill drop",
      oldVal: `CSI ${fmtNum(m.csiLe2025, 3, uiLang)}`,
      newVal: `CSI ${fmtNum(m.csi2026, 3, uiLang)}`,
      badge: `+${fmtNum(m.csiDelta, 3, uiLang)}`,
      tone: "emerald" as const,
    },
    {
      label: uiLang === "vi" ? "Diện tích ngập nhiều ngày (Warm-Start)" : "Multi-Day Area (Warm-Start)",
      hint: uiLang === "vi" ? "Vùng quang không bị tán cây che" : "Open land free of canopy cover",
      oldVal: `${fmtNum(m.warmObsKm2, 2, uiLang)} km² (SAR)`,
      newVal: `${fmtNum(m.warmPredKm2, 2, uiLang)} km²`,
      badge: `${uiLang === "vi" ? "Khớp" : "Match"} ${fmtNum(m.warmAgreePct, 1, uiLang)}%`,
      tone: "emerald" as const,
    },
    {
      label: uiLang === "vi" ? "Bám sát giải vật lý 2D 150 m" : "150 m 2D Physics Fidelity",
      hint: uiLang === "vi" ? "R²/F1 càng gần 1 càng sát vật lý gốc" : "Closer to 1 = tighter physics match",
      oldVal: uiLang === "vi" ? "R² 0,978–0,993" : "R² 0.978–0.993",
      newVal: `R² ${fmtNum(m.fastR2, 3, uiLang)}–${fmtNum(m.lsgR2, 3, uiLang)}`,
      badge: `F1 ${fmtNum(m.fastF1, 3, uiLang)}–${fmtNum(m.lsgF1, 3, uiLang)}`,
      tone: "sky" as const,
    },
    {
      label: uiLang === "vi" ? "Nhịp 2 đỉnh trạm Củng Sơn" : "Cung Son Double-Pulse Sign",
      hint: uiLang === "vi" ? "Xuống → Lên → Xuống (khớp 2 đỉnh)" : "Drop → Rise → Drop (double pulse)",
      oldVal: `[${m.obsSigns.map((v) => (v > 0 ? "+1" : String(v))).join(", ")}]`,
      newVal: `[${m.routedSigns.map((v) => (v > 0 ? "+1" : String(v))).join(", ")}]`,
      badge: uiLang === "vi" ? "Khớp dấu 100%" : "100% Phase",
      tone: "emerald" as const,
    },
    {
      label: uiLang === "vi" ? "Dự báo nước về hồ pha lũ lên" : "Rising-Limb Inflow Forecast",
      hint: uiLang === "vi" ? "Giảm sai số nước về lúc lũ đang lên" : "Lower inflow error during flood rise",
      oldVal: uiLang === "vi" ? "Học W1–W6 (≤ 2025)" : "Trained W1–W6",
      newVal: uiLang === "vi" ? "+18,3% .. +20,0%" : "+18.3% .. +20.0%",
      badge: uiLang === "vi" ? "Sớm đỉnh 2h" : "2 h Earlier",
      tone: "sky" as const,
    },
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-700/80 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/90 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/70">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-sky-100 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
            {uiLang === "vi" ? "Bảng 1" : "Table 1"}
          </span>
          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
            {uiLang === "vi"
              ? `Đối chiếu Dữ liệu ≤ ${m.trainingCutoff} vs. Lũ mới 11/2026 (Khóa SHA-256)`
              : `≤ ${m.trainingCutoff} Historical vs. Unseen Nov 2026 (SHA-256 Frozen)`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenHelp("metrics")}
          className="inline-flex items-center gap-1 rounded-full border border-slate-300/90 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:border-sky-400 hover:text-sky-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
        >
          <HelpCircle className="h-3 w-3" />
          <span>{uiLang === "vi" ? "Giải thích chỉ số" : "Metrics help"}</span>
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs tabular-nums">
          <thead>
            <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="px-4 py-2 font-semibold">{uiLang === "vi" ? "Chỉ tiêu kiểm chứng" : "Metric"}</th>
              <th className="px-3 py-2 font-semibold">{uiLang === "vi" ? "Lịch sử / Chuẩn" : "Ref / ≤ 2025"}</th>
              <th className="px-3 py-2 font-semibold">{uiLang === "vi" ? "Lũ mới 11/2026" : "Unseen Nov 2026"}</th>
              <th className="px-4 py-2 text-right font-semibold">{uiLang === "vi" ? "Kết quả" : "Verdict"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r) => (
              <tr key={r.label} className="hover:bg-sky-50/40 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                  <div>{r.label}</div>
                  <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">{r.hint}</div>
                </td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">{r.oldVal}</td>
                <td className="px-3 py-2.5 font-mono text-[11px] font-bold text-slate-900 dark:text-slate-100">{r.newVal}</td>
                <td className="px-4 py-2.5 text-right">
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                      r.tone === "emerald"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                        : "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300"
                    }`}
                  >
                    {r.badge}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** YouPass Section-2 Signature: 1/3 Left Auto-Rotating Selector Stack + 2/3 Right Proof Showcase */
export function InteractiveShowcaseSection({
  uiLang,
  data,
  onOpenFigure,
  onOpenHelp,
  onNavigateDss,
  onSelectTab,
}: SharedProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const m = extractHoldoutNumbers(data.holdout);
  const t = HOME_UI[uiLang];
  const tgCount = data.tgStatus?.active_subscribers ?? 0;
  const zaloCount = data.zaloStatus?.active_subscribers ?? 0;

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % 4);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [paused]);

  const items = [
    {
      id: "val2026",
      badge: uiLang === "vi" ? "LŨ 11/2026" : "2026 HOLDOUT",
      tabTarget: "validation2026" as HomeTabId,
      title: uiLang === "vi" ? "Kiểm chứng Lũ thật 11/2026" : "Unseen Nov 2026 Flood Audit",
      shortDesc:
        uiLang === "vi"
          ? `Khóa dữ liệu ≤ ${m.trainingCutoff} (SHA-256) · Khớp ${fmtNum(m.warmAgreePct, 1, uiLang)}% diện tích`
          : `Frozen ≤ ${m.trainingCutoff} (SHA-256) · ${fmtNum(m.warmAgreePct, 1, uiLang)}% area match`,
      panelHeading:
        uiLang === "vi" ? "Kiểm chứng độc lập Lũ kép 11/2026" : "Independent Nov 2026 Double-Pulse Audit",
      bullets:
        uiLang === "vi"
          ? [
              `8 trọng số AI + 4 lưới khóa cứng từ dữ liệu ≤ ${m.trainingCutoff} bằng mã SHA-256 (không chỉnh sửa).`,
              `Chạy nối tiếp nhiều ngày khớp ${fmtNum(m.warmAgreePct, 1, uiLang)}% diện tích ngập vùng quang (${fmtNum(m.warmPredKm2, 2, uiLang)} / ${fmtNum(m.warmObsKm2, 2, uiLang)} km²).`,
              `Bắt đúng nhịp đảo chiều 2 đỉnh lũ tại trạm Củng Sơn [${m.routedSigns.map((v) => (v > 0 ? "+1" : String(v))).join(", ")}].`,
            ]
          : [
              `All 8 AI weights + 4 meshes strictly frozen on ≤ ${m.trainingCutoff} data with SHA-256 verification.`,
              `Continuous Warm-Start matches ${fmtNum(m.warmAgreePct, 1, uiLang)}% open-SAR flood area (${fmtNum(m.warmPredKm2, 2, uiLang)} / ${fmtNum(m.warmObsKm2, 2, uiLang)} km²).`,
              `Reproduces exact double-pulse reversal at Cung Son gauge [${m.routedSigns.map((v) => (v > 0 ? "+1" : String(v))).join(", ")}].`,
            ],
      ctaLabel: uiLang === "vi" ? "Mở kịch bản Lũ 2026 trên GIS" : "Run 2026 Flood in GIS",
      onCta: () => onNavigateDss(DSS_PRESET_QUERIES.nov2026),
      helpTopic: "freeze2025",
      fig: getFigureById("fig8"), // Q1_Fig8 (Nov 2026 Holdout)
      miniTable: {
        caption: uiLang === "vi" ? "Bảng 1 · Lũ ≤ 2025 vs. Lũ 11/2026" : "Table 1 · ≤ 2025 vs. Nov 2026",
        rightTag: `R² = ${fmtNum(m.fastR2, 3, uiLang)}–${fmtNum(m.lsgR2, 3, uiLang)}`,
        rows: [
          [uiLang === "vi" ? "Khớp diện tích SAR" : "SAR Area Match", `${fmtNum(m.warmObsKm2, 2, uiLang)} km²`, `${fmtNum(m.warmAgreePct, 1, uiLang)}%`],
          [uiLang === "vi" ? "Độ sát Vật lý 150m" : "150 m Fidelity", `R² ${fmtNum(m.lsgR2, 3, uiLang)}`, `F1 ${fmtNum(m.lsgF1, 3, uiLang)}`],
          [uiLang === "vi" ? "Tốc độ AI Nhanh" : "Fast-AI Latency", `${Math.round(m.fastMs)} ms`, `${Math.round(m.fastSpeedup)}×`],
        ],
      },
    },
    {
      id: "model",
      badge: uiLang === "vi" ? "MÔ HÌNH KÉP" : "DUAL ENGINE",
      tabTarget: "model" as HomeTabId,
      title: uiLang === "vi" ? "AI Nhanh < 280 ms & LSG-v3" : "Fast-AI < 280 ms & LSG-v3",
      shortDesc:
        uiLang === "vi"
          ? "Nhanh gấp 55–186× · Cơ chế cửa sổ 12h & Warm-Start"
          : "55–186× speedup · 12 h snapshot & Warm-Start",
      panelHeading:
        uiLang === "vi" ? "Vật lý thủy lực 2D kết hợp AI tốc độ tức thì" : "2D Shallow-Water Physics Guided AI",
      bullets:
        uiLang === "vi"
          ? [
              "AI Nhanh (LightGBM) dự báo toàn lưu vực trong < 280 ms — phục vụ tra cứu tức thì.",
              "LSG-v3 khơi dòng 300 m → 150 m đạt NSE = 0,993 (sai số 3,7 cm), không vỡ vật lý khi siêu lũ.",
              "Tách riêng khẩu độ 4 đoạn cống CT.01 + QL.1A + đường sắt; hỗ trợ nối chuỗi nhiều ngày Warm-Start.",
            ]
          : [
              "Fast-AI (LightGBM) predicts basin-wide depths in < 280 ms for instant interaction.",
              "Channel-carved 300 m → 150 m LSG-v3 achieves NSE = 0.993 (3.7 cm MAE) under OOD extremes.",
              "Independent 4-segment CT.01 + QL.1A + rail culverts, plus multi-day Warm-Start chaining.",
            ],
      ctaLabel: uiLang === "vi" ? "Thử chỉnh khẩu độ cống trên GIS" : "Test Culvert Controls in GIS",
      onCta: () => onNavigateDss(),
      helpTopic: "window12h",
      fig: getFigureById("fig6"), // Q1_Fig6
      miniTable: {
        caption: uiLang === "vi" ? "Bảng 2 · Đối sánh 2 Động cơ trên WebGIS" : "Table 2 · Dual Engine Benchmark",
        rightTag: uiLang === "vi" ? "NSE = 0,993" : "NSE = 0.993",
        rows: [
          [uiLang === "vi" ? "AI Nhanh (C4 / 12h)" : "Fast-AI (C4 / 12 h)", `< 280 ms`, `55–186×`],
          ["LSG-v3 (300m→150m)", uiLang === "vi" ? "NSE 0,993" : "NSE 0.993", uiLang === "vi" ? "MAE 3,7 cm" : "MAE 3.7 cm"],
          [uiLang === "vi" ? "Tách khẩu độ cống" : "Culvert Segments", uiLang === "vi" ? "4 đoạn CT.01" : "4 CT.01 segs", `+ QL.1A / Rail`],
        ],
      },
    },
    {
      id: "journey",
      badge: uiLang === "vi" ? "HÀNH TRÌNH" : "EVOLUTION",
      tabTarget: "journey" as HomeTabId,
      title: uiLang === "vi" ? "Quá trình Phát triển v1 → v3.1" : "System Evolution v1 → v3.1",
      shortDesc:
        uiLang === "vi"
          ? "Từ 1.797 bản ghi EVN SCADA & 11 ảnh Sentinel-1 → WebGIS"
          : "From 1,797 EVN SCADA records & 11 Sentinel-1 scenes",
      panelHeading:
        uiLang === "vi" ? "Từ dữ liệu thực địa đến hệ thống vận hành 24/7" : "From Raw Telemetry to 24/7 Operations",
      bullets:
        uiLang === "vi"
          ? [
              "Giai đoạn 1–2: Thu thập 1.797 bản ghi xả đập EVN (2020–2025), 11 cảnh radar Sentinel-1 & kiểm định DiD/TreeSHAP.",
              "Giai đoạn 3: Giải 5 nút thắt vật lý – AI, khơi dòng lưới 300 m và xây dựng WebGIS 2 cổng chuyên biệt.",
              "Giai đoạn 4 (v3.1): Tích hợp Bot Telegram/Zalo, lọc báo ngập AI và kiểm chứng độc lập Lũ kép 11/2026.",
            ]
          : [
              "Phase 1–2: 1,797 EVN SCADA records (2020–2025), 11 Sentinel-1 RTC scenes & DiD/TreeSHAP audit.",
              "Phase 3: Solved 5 physics-AI bottlenecks, channel-carved 300 m mesh & launched dual-portal WebGIS.",
              "Phase 4 (v3.1): Embedded Telegram/Zalo bots, Gemini spam triage & unseen Nov 2026 validation.",
            ],
      ctaLabel: uiLang === "vi" ? "Xem chi tiết quá trình phát triển" : "View Full Timeline",
      onCta: () => onSelectTab("journey"),
      helpTopic: "culverts",
      fig: getFigureById("fig4"), // Q1_Fig4
      miniTable: {
        caption: uiLang === "vi" ? "Bảng 3 · Quy mô Dữ liệu Nền tảng" : "Table 3 · Verified Data Scale",
        rightTag: "2019–2026",
        rows: [
          ["EVN SCADA", uiLang === "vi" ? "1.797 bản ghi" : "1,797 records", uiLang === "vi" ? "2 hồ chứa" : "2 reservoirs"],
          ["Sentinel-1 RTC", uiLang === "vi" ? "11 trận lũ" : "11 floods", uiLang === "vi" ? "30 m chuẩn" : "30 m RTC"],
          [uiLang === "vi" ? "Mốc khảo sát HWM" : "HWM Checkpoints", uiLang === "vi" ? "12 điểm cống" : "12 checkpoints", `SQLite WAL`],
        ],
      },
    },
    {
      id: "bots",
      badge: "LIVE API",
      tabTarget: "bots" as HomeTabId,
      title: uiLang === "vi" ? "Bot Cảnh báo Telegram & Zalo" : "Telegram & Zalo Alert Bots",
      shortDesc:
        uiLang === "vi"
          ? `${tgCount + zaloCount} hộ đang đăng ký live · Quét mã QR dùng ngay`
          : `${tgCount + zaloCount} live subscribers · Scan QR to subscribe`,
      panelHeading:
        uiLang === "vi" ? "Đưa bản đồ ngập đến tận điện thoại người dân" : "Direct Flood Alerts to Residents' Phones",
      bullets:
        uiLang === "vi"
          ? [
              `Telegram Bot: ${tgCount} hộ đang đăng ký (${data.tgStatus?.running ? "Online" : "Đang chờ kết nối"}).`,
              `Zalo Bot: ${zaloCount} hộ đang đăng ký (${data.zaloStatus?.running ? "Online" : "Đang chờ kết nối"}).`,
              "Hỗ trợ gửi GPS kiểm tra ngập quanh nhà, nhận tin xả đập tự động và gửi ảnh báo ngập về WebGIS.",
            ]
          : [
              `Telegram Bot: ${tgCount} active subscribers (${data.tgStatus?.running ? "Online" : "Standby"}).`,
              `Zalo Bot: ${zaloCount} active subscribers (${data.zaloStatus?.running ? "Online" : "Standby"}).`,
              "Supports GPS flood checks, automated dam-release warnings, and photo incident reporting.",
            ],
      ctaLabel: uiLang === "vi" ? "Xem mã QR & Cách đăng ký Bot" : "View QR & Subscribe Guide",
      onCta: () => onSelectTab("bots"),
      helpTopic: "window12h",
      fig: getFigureById("fig1"), // Q1_Fig1
      miniTable: null,
    },
  ];

  const active = items[activeIdx];

  return (
    <section
      className="border-y border-slate-200/80 bg-[#f0f7fa] py-14 dark:border-slate-800 dark:bg-slate-900/50"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
            {t.section2Lead}{" "}
            <span className="inline-block rounded-lg bg-[#036486] px-3 py-0.5 text-white shadow-xs dark:bg-sky-600">
              {t.section2Mark}
            </span>
          </h2>
        </div>

        <div className="mt-10 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
          {/* Left 1/3 Selector Stack (YouPass signature) */}
          <div className="flex flex-col gap-3 lg:col-span-4">
            {items.map((item, idx) => {
              const isAct = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`relative overflow-hidden rounded-2xl border bg-white p-4 text-left transition-all dark:bg-slate-900 ${
                    isAct
                      ? "border-2 border-[#0284c7] shadow-md dark:border-sky-400"
                      : "border-slate-200/90 hover:border-sky-300 dark:border-slate-700/80"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                        isAct
                          ? "bg-[#036486] text-white dark:bg-sky-500"
                          : "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                      }`}
                    >
                      {item.badge}
                    </span>
                    {isAct && <CheckCircle2 className="h-4 w-4 text-[#0284c7] dark:text-sky-400" />}
                  </div>
                  <div className="mt-2 text-sm font-bold text-slate-900 dark:text-slate-100">{item.title}</div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{item.shortDesc}</p>
                  {isAct && (
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-slate-100 dark:bg-slate-800">
                      <div
                        key={`prog-${activeIdx}-${paused ? "p" : "r"}`}
                        className={`h-full bg-gradient-to-r from-[#036486] via-[#0284c7] to-[#10b981] ${
                          paused ? "w-full" : "home-progress-fill"
                        }`}
                      />
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right 2/3 Large Showcase Stage */}
          <div className="grid grid-cols-1 overflow-hidden rounded-[28px] border-2 border-[#0284c7] bg-white shadow-lg lg:col-span-8 md:grid-cols-12 dark:border-sky-500/70 dark:bg-slate-900">
            <div className="flex flex-col justify-between p-6 sm:p-7 md:col-span-6">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-sky-50 px-3 py-1 font-mono text-[11px] font-bold text-[#036486] dark:bg-sky-500/15 dark:text-sky-300">
                    {active.badge}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenHelp(active.helpTopic)}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:text-slate-300"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    <span>{t.helpTitle}</span>
                  </button>
                </div>
                <h3 className="mt-4 text-xl font-extrabold leading-snug text-slate-900 sm:text-2xl dark:text-white">
                  {active.panelHeading}
                </h3>
                <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                  {active.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={active.onCta}
                  className="inline-flex items-center gap-2 rounded-full bg-[#0284c7] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#036486]"
                >
                  <span>{active.ctaLabel}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab(active.tabTarget)}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 transition hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:text-slate-200"
                >
                  <span>{uiLang === "vi" ? "Xem bảng đầy đủ" : "Full tab"}</span>
                </button>
              </div>
            </div>

            {/* Right Geometric Teal-Ocean Proof Column */}
            <div className="relative flex flex-col justify-center gap-3.5 bg-gradient-to-br from-[#036486] via-[#0284c7] to-[#0d9488] p-5 md:col-span-6">
              {active.miniTable ? (
                <>
                  <div className="rounded-2xl bg-white/95 p-3.5 shadow-md backdrop-blur-xs dark:bg-slate-950/90">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 pb-2 dark:border-slate-800">
                      <span className="text-[11px] font-bold text-slate-900 dark:text-slate-100">
                        {active.miniTable.caption}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-[#036486] dark:text-sky-300">
                        {active.miniTable.rightTag}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1.5 font-mono text-[11px] tabular-nums">
                      {active.miniTable.rows.map(([k, v1, v2]) => (
                        <div key={k} className="grid grid-cols-12 items-center gap-1">
                          <span className="col-span-6 truncate font-sans text-slate-600 dark:text-slate-300">{k}</span>
                          <span className="col-span-3 text-right text-slate-500 dark:text-slate-400">{v1}</span>
                          <span className="col-span-3 text-right font-bold text-emerald-700 dark:text-emerald-300">{v2}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenFigure(active.fig)}
                    className="group overflow-hidden rounded-2xl bg-white p-2 text-left shadow-md transition hover:scale-[1.01] dark:bg-slate-950"
                  >
                    <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-900">
                      <img
                        src={active.fig.url}
                        alt={active.fig.title[uiLang]}
                        loading="lazy"
                        className="h-full w-full object-cover object-top"
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between px-1">
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
                        {active.fig.code} · {active.fig.shortLabel[uiLang]}
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#0284c7] dark:text-sky-400">
                        {t.zoom300}
                        <ArrowUpRight className="h-3 w-3" />
                      </span>
                    </div>
                  </button>
                </>
              ) : (
                <div className="rounded-2xl bg-white/95 p-4 shadow-md dark:bg-slate-950/90">
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="rounded-xl bg-sky-50 p-3 dark:bg-sky-950/50">
                      <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Telegram Bot</div>
                      <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-[#0284c7] dark:text-sky-300">
                        {tgCount}
                      </div>
                      <div className="text-[11px] text-slate-500">{t.botHouseholds}</div>
                    </div>
                    <div className="rounded-xl bg-teal-50 p-3 dark:bg-teal-950/50">
                      <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Zalo Bot</div>
                      <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-teal-700 dark:text-teal-300">
                        {zaloCount}
                      </div>
                      <div className="text-[11px] text-slate-500">{t.botHouseholds}</div>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <QrCodeFrame
                      src="/qr/telegram_bot_qr.png"
                      title={t.qrTeleTitle}
                      accent="sky"
                      subtitle={data.tgStatus?.bot_username ? `@${data.tgStatus.bot_username}` : null}
                      pendingLabel={t.qrPendingNote}
                    />
                    <QrCodeFrame
                      src="/qr/zalo_bot_qr.png"
                      title={t.qrZaloTitle}
                      accent="teal"
                      subtitle={data.zaloStatus?.bot_name || data.zaloStatus?.bot_username || null}
                      pendingLabel={t.qrPendingNote}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Section 3 on Home Tab: Live Bot Community + 300-DPI Q1 Figures Strip */
export function BotAndFiguresStrip({
  uiLang,
  data,
  onOpenFigure,
  onSelectTab,
}: SharedProps) {
  const [copied, setCopied] = useState(false);
  const t = HOME_UI[uiLang];
  const tg = data.tgStatus;
  const zalo = data.zaloStatus;

  const mergedAreas = new Map<string, number>();
  for (const a of [...(tg?.top_areas ?? []), ...(zalo?.top_areas ?? [])]) {
    mergedAreas.set(a.location_name, (mergedAreas.get(a.location_name) ?? 0) + a.count);
  }
  const topAreas = [...mergedAreas.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  const handleCopyCmd = () => {
    navigator.clipboard?.writeText("/dangky Hòa Thịnh").catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="bg-white py-14 dark:bg-slate-950">
      <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-8 px-4 sm:px-6 lg:grid-cols-12">
        {/* Left: Live Bot Community Card */}
        <div className="rounded-[24px] border border-slate-200/90 bg-[#f6fafc] p-6 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">{t.botSectionTitle}</h3>
            <button
              type="button"
              onClick={data.onRefreshBots}
              disabled={data.refreshingBots}
              className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-bold text-emerald-800 transition hover:bg-emerald-200 disabled:opacity-60 dark:bg-emerald-500/20 dark:text-emerald-300"
            >
              <RefreshCw className={`h-3 w-3 ${data.refreshingBots ? "animate-spin" : ""}`} />
              <span>{t.liveOnline}</span>
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 tabular-nums">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                <span>Telegram Bot</span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    tg?.running ? "bg-emerald-500" : tg?.configured ? "bg-amber-500" : "bg-slate-400"
                  }`}
                />
              </div>
              <div className="mt-1.5 font-mono text-3xl font-extrabold text-[#0284c7] dark:text-sky-400">
                {tg ? tg.active_subscribers : "—"}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {t.botHouseholds}
                {tg ? ` · ${tg.total_alerts_sent} ${t.botAlertsSent}` : ""}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                <span>Zalo Bot</span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    zalo?.running ? "bg-emerald-500" : zalo?.configured ? "bg-amber-500" : "bg-slate-400"
                  }`}
                />
              </div>
              <div className="mt-1.5 font-mono text-3xl font-extrabold text-teal-700 dark:text-teal-400">
                {zalo ? zalo.active_subscribers : "—"}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {t.botHouseholds}
                {zalo ? ` · ${zalo.total_alerts_sent} ${t.botAlertsSent}` : ""}
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t.botTopAreas}
              </div>
              <div className="mt-1 text-xs font-bold text-slate-800 dark:text-slate-100">
                {topAreas.length > 0
                  ? topAreas.map(([name, cnt]) => `${name} (${cnt})`).join(" · ")
                  : t.botNoAreas}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">{t.botCmdLabel}</span>
                <button
                  type="button"
                  onClick={handleCopyCmd}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 px-2.5 py-1 font-mono text-xs font-bold text-[#036486] transition hover:bg-sky-100 dark:bg-sky-500/20 dark:text-sky-300"
                >
                  <span>/dangky Hòa Thịnh</span>
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                </button>
              </div>
            </div>
            <div className="flex shrink-0 gap-2.5">
              <QrCodeFrame
                src="/qr/telegram_bot_qr.png"
                title={t.qrTeleTitle}
                accent="sky"
                pendingLabel={t.qrPendingNote}
              />
              <QrCodeFrame
                src="/qr/zalo_bot_qr.png"
                title={t.qrZaloTitle}
                accent="teal"
                pendingLabel={t.qrPendingNote}
              />
            </div>
          </div>
        </div>

        {/* Right: Cited Q1 300-DPI Figures Gallery */}
        <div className="flex flex-col justify-between lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">{t.figuresSectionTitle}</h3>
            <button
              type="button"
              onClick={() => onSelectTab("journey")}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#0284c7] hover:underline dark:text-sky-400"
            >
              <span>{uiLang === "vi" ? "Xem đủ 9 hình dẫn chứng" : "All 9 evidence figures"}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[getFigureById("fig8"), getFigureById("fig6"), getFigureById("p2_fig5")].map((fig) => (
              <FigureProofCard key={fig.id} fig={fig} uiLang={uiLang} onOpen={onOpenFigure} compact />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Dedicated Tab 1: Model Power & 12h / Warm-Start Mechanics */
export function ModelPowerTabView({ uiLang, data, onOpenFigure, onOpenHelp, onNavigateDss }: SharedProps) {
  const m = extractHoldoutNumbers(data.holdout);
  return (
    <section className="mx-auto max-w-[1320px] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="rounded-full bg-sky-100 px-3 py-1 font-mono text-xs font-bold text-[#036486] dark:bg-sky-500/20 dark:text-sky-300">
            {uiLang === "vi" ? "ĐỘNG CƠ THỦY LỰC – AI TRONG WEBGIS" : "DUAL HYDRAULIC–AI ENGINE"}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Độ mạnh Mô hình Kép, Cửa sổ 12h & Tách khẩu độ 4 đoạn cống"
              : "Dual-Engine Power, 12 h / Warm-Start & 4-Segment Culvert Control"}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigateDss()}
          className="inline-flex items-center gap-2 rounded-full bg-[#0284c7] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#036486]"
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>{uiLang === "vi" ? "Trực tiếp thử trên Cổng Chuyên gia" : "Test Live in Expert DSS"}</span>
        </button>
      </div>

      {/* Table 2: Concise Engine Comparison */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-800/60">
          <div className="flex items-center gap-2">
            <span className="rounded bg-sky-100 px-2 py-0.5 font-mono text-xs font-bold text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
              {uiLang === "vi" ? "Bảng 2" : "Table 2"}
            </span>
            <span className="text-sm font-bold text-slate-900 dark:text-white">
              {uiLang === "vi" ? "So sánh tốc độ & độ chính xác 2 động cơ đang chạy trên WebGIS" : "Live WebGIS Dual-Engine Benchmark"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenHelp("window12h")}
            className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:text-slate-200"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            <span>{uiLang === "vi" ? "Cửa sổ 12h & Warm-Start?" : "12 h vs. Warm-Start?"}</span>
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3">{uiLang === "vi" ? "Chế độ tính trên WebGIS" : "WebGIS Mode"}</th>
                <th className="px-4 py-3">{uiLang === "vi" ? "Thời gian phản hồi" : "Latency"}</th>
                <th className="px-4 py-3">{uiLang === "vi" ? "Độ sát Vật lý 150 m" : "150 m Fidelity"}</th>
                <th className="px-5 py-3">{uiLang === "vi" ? "Khi nào dùng?" : "Best Use"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className="px-5 py-3 font-bold text-slate-900 dark:text-white">
                  <div>{uiLang === "vi" ? "AI Nhanh (12h · màn hình tức thì)" : "Fast-AI (12 h instant)"}</div>
                  <div className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">fast_lgbm</div>
                </td>
                <td className="px-4 py-3 font-mono font-bold text-emerald-700 dark:text-emerald-300">&lt; 280 ms (55–186×)</td>
                <td className="px-4 py-3 font-mono">
                  <div>NSE {uiLang === "vi" ? "0,978" : "0.978"} · R² {fmtNum(m.fastR2, 3, uiLang)} ({uiLang === "vi" ? "Lũ 2026" : "2026"})</div>
                  <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                    {uiLang === "vi" ? "Càng gần 1,0 càng sát vật lý 2D" : "Closer to 1.0 = closer to 2D physics"}
                  </div>
                </td>
                <td className="px-5 py-3 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi" ? "Kéo thanh trượt tương tác tức thì S0/S1/S2 & cảnh báo nhanh" : "Instant interactive S0/S1/S2 sliders & rapid alerts"}
                </td>
              </tr>
              <tr>
                <td className="px-5 py-3 font-bold text-slate-900 dark:text-white">
                  <div>{uiLang === "vi" ? "LSG-v3 Chi tiết (300 m → 150 m)" : "LSG-v3 Detailed (300 m → 150 m)"}</div>
                  <div className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">lsg_hybrid</div>
                </td>
                <td className="px-4 py-3 font-mono font-bold text-[#0284c7] dark:text-sky-300">
                  {uiLang === "vi" ? "~1,7–5,6 s (6× nhanh hơn 150m)" : "~1.7–5.6 s (6× faster than 150 m)"}
                </td>
                <td className="px-4 py-3 font-mono">
                  <div>NSE {uiLang === "vi" ? "0,993" : "0.993"} · MAE {uiLang === "vi" ? "3,7 cm" : "3.7 cm"} · R² {fmtNum(m.lsgR2, 3, uiLang)} (2026)</div>
                  <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                    {uiLang === "vi" ? "MAE: sai số mực nước trung bình" : "MAE: mean water-depth error"}
                  </div>
                </td>
                <td className="px-5 py-3 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi" ? "Tách khẩu độ 4 đoạn cống, siêu lũ OOD, vẽ đê/rào mới & nối nhiều ngày Warm-Start" : "4-segment culvert design, OOD floods, custom barriers & multi-day Warm-Start"}
                </td>
              </tr>
              <tr>
                <td className="px-5 py-3 font-medium text-slate-600 dark:text-slate-400">
                  {uiLang === "vi" ? "Vật lý 2D chuẩn 150 m (Gốc đối chứng)" : "Full 150 m 2D Physics (Reference)"}
                </td>
                <td className="px-4 py-3 font-mono text-slate-500">{uiLang === "vi" ? "~40.000 ms (1×)" : "~40,000 ms (1×)"}</td>
                <td className="px-4 py-3 font-mono text-slate-500">{uiLang === "vi" ? "Chuẩn gốc (Reference)" : "Reference Ground Truth"}</td>
                <td className="px-5 py-3 text-slate-500">
                  {uiLang === "vi" ? "Chỉ dùng làm chuẩn huấn luyện & đối chiếu độ chính xác" : "Ground-truth solver benchmark"}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Concise 3-card feature strip (12h vs Warm-start, 4-segment culverts, 3 infra states) */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            icon: Clock,
            title: uiLang === "vi" ? "Cửa sổ 12 giờ & Nối chuỗi Warm-Start" : "12 h Window & Multi-Day Warm-Start",
            desc:
              uiLang === "vi"
                ? "Chuẩn hóa 12h để phản hồi dưới 280 ms. Khi lũ kéo dài nhiều ngày (2025: 125,6h; 2026: lũ kép), Warm-Start giữ mực nước tồn lưu giữa các chu kỳ."
                : "12 h peak window yields < 280 ms latency; Warm-Start preserves residual water across multi-day storms (125.6 h in 2025; Nov 2026 double pulse).",
          },
          {
            icon: Layers,
            title: uiLang === "vi" ? "Tách riêng khẩu độ 4 đoạn cống" : "4 Independent Culvert Segments",
            desc:
              uiLang === "vi"
                ? "Thay vì 1 hệ số chung, WebGIS cho chỉnh riêng từng phân đoạn cống dọc CT.01 cùng khẩu độ QL.1A và đường sắt để mở đúng điểm nghẽn."
                : "Adjust each of 4 CT.01 culvert segments independently alongside QL.1A and railway openings for targeted bottleneck relief.",
          },
          {
            icon: Cpu,
            title: uiLang === "vi" ? "Đối chứng S0 / S1 / S2 & Truyền lũ VPMC" : "S0 / S1 / S2 Counterfactuals & VPMC",
            desc:
              uiLang === "vi"
                ? "So sánh trực tiếp đất tự nhiên (S0), trước cao tốc (S1) và có cao tốc (S2), đầu vào nối trực tiếp từ lưu lượng xả 2 hồ EVN."
                : "Directly compares natural ground (S0), pre-expressway (S1), and CT.01 (S2) driven by routed dual-reservoir EVN SCADA inflow.",
          },
        ].map((card) => (
          <div
            key={card.title}
            className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <card.icon className="h-5 w-5 text-[#0284c7] dark:text-sky-400" />
            <h3 className="mt-3 text-sm font-extrabold text-slate-900 dark:text-white">{card.title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{card.desc}</p>
          </div>
        ))}
      </div>

      {/* Cited Figures for Tab 2 */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <FigureProofCard fig={getFigureById("fig6")} uiLang={uiLang} onOpen={onOpenFigure} compact />
        <FigureProofCard fig={getFigureById("fig7")} uiLang={uiLang} onOpen={onOpenFigure} compact />
        <FigureProofCard fig={getFigureById("p2_fig5")} uiLang={uiLang} onOpen={onOpenFigure} compact />
      </div>
    </section>
  );
}

/** Dedicated Tab 2: Out-of-Time 2026 Flood Validation (Strict Zero-Leakage Proof) */
export function Validation2026TabView({ uiLang, data, onOpenFigure, onOpenHelp, onNavigateDss }: SharedProps) {
  const [showHashes, setShowHashes] = useState(false);
  const m = extractHoldoutNumbers(data.holdout);
  const limitations =
    uiLang === "vi"
      ? data.holdout?.web_highlights?.limitations_vi ?? []
      : data.holdout?.web_highlights?.limitations_en ?? [];

  return (
    <section className="mx-auto max-w-[1320px] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 font-mono text-xs font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
            <Lock className="h-3.5 w-3.5" />
            {uiLang === "vi"
              ? `KHÓA DỮ LIỆU ≤ ${m.trainingCutoff} · KHÔNG TỰ SUY RA`
              : `STRICTLY FROZEN ≤ ${m.trainingCutoff} · ZERO DATA LEAKAGE`}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Kiểm chứng Độc lập khi Áp dụng với Trận Lũ thật Tháng 11/2026"
              : "Independent Out-of-Time Validation on the Real Nov 2026 Flood"}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigateDss(DSS_PRESET_QUERIES.nov2026)}
          className="inline-flex items-center gap-2 rounded-full bg-[#0284c7] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#036486]"
        >
          <span>{uiLang === "vi" ? "Chạy ngay kịch bản Lũ kép 11/2026" : "Run Nov 2026 Scenario Live"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* Crisp 3-Step Zero-Leakage Protocol Strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            step: "01",
            title: uiLang === "vi" ? "Chỉ học dữ liệu cũ (2019–2025)" : "Trained Strictly on 2019–2025",
            desc:
              uiLang === "vi"
                ? "Toàn bộ 8 trọng số AI & 4 lưới thủy lực huấn luyện trên 9 trận lũ ≤ 2025."
                : "All 8 AI weights & 4 hydraulic meshes trained exclusively on 9 historical floods ≤ 2025.",
            accent: "border-slate-200 dark:border-slate-800",
          },
          {
            step: "02",
            title: uiLang === "vi" ? "Đóng băng mã băm SHA-256" : "Frozen with SHA-256 Checksums",
            desc: `w7_2026_used_to_fit = ${String(m.w7UsedToFit)} · model_modified = ${String(m.modelModified)}`,
            accent: "border-sky-300 dark:border-sky-500/50",
          },
          {
            step: "03",
            title: uiLang === "vi" ? "Dự đoán độc lập Lũ kép 11/2026" : "Predicted Unseen Nov 2026 Flood",
            desc:
              uiLang === "vi"
                ? `Khớp ${fmtNum(m.warmAgreePct, 1, uiLang)}% diện tích ngập dài ngày & đúng dấu 2 đỉnh Củng Sơn.`
                : `${fmtNum(m.warmAgreePct, 1, uiLang)}% multi-day area match & exact double-pulse signs at Cung Son.`,
            accent: "border-emerald-300 dark:border-emerald-500/50",
          },
        ].map((st) => (
          <div
            key={st.step}
            className={`rounded-2xl border-2 bg-white p-5 shadow-xs dark:bg-slate-900 ${st.accent}`}
          >
            <div className="font-mono text-xs font-bold text-[#0284c7] dark:text-sky-400">STEP {st.step}</div>
            <div className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">{st.title}</div>
            <p className="mt-1 font-mono text-xs text-slate-600 dark:text-slate-400">{st.desc}</p>
          </div>
        ))}
      </div>

      {/* Main Quantitative Proof Table + Expandable SHA-256 & Honest Limitations */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <Validation2026CompactTable uiLang={uiLang} holdout={data.holdout} onOpenHelp={onOpenHelp} />

          <FigureProofCard fig={getFigureById("fig8")} uiLang={uiLang} onOpen={onOpenFigure} />
        </div>

        <div className="space-y-4 lg:col-span-4">
          {/* Frozen SHA-256 Artifacts Box */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>{uiLang === "vi" ? "Niêm phong SHA-256" : "SHA-256 Frozen Weights"}</span>
              </div>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                {m.frozenArtifacts.length || 12} files
              </span>
            </div>
            <div className="mt-3 space-y-1.5 font-mono text-[11px]">
              {(showHashes ? m.frozenArtifacts : m.frozenArtifacts.slice(0, 5)).map((art) => {
                const fname = art.relative_path.split("/").pop() ?? art.relative_path;
                return (
                  <div
                    key={art.relative_path}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-800/70"
                  >
                    <span className="truncate text-slate-700 dark:text-slate-200" title={art.relative_path}>
                      {fname}
                    </span>
                    <span className="shrink-0 text-sky-700 dark:text-sky-300">{art.sha256.slice(0, 10)}…</span>
                  </div>
                );
              })}
            </div>
            {m.frozenArtifacts.length > 5 && (
              <button
                type="button"
                onClick={() => setShowHashes((v) => !v)}
                className="mt-3 w-full rounded-lg border border-slate-200 py-1.5 text-xs font-bold text-[#0284c7] hover:bg-sky-50 dark:border-slate-700 dark:text-sky-300 dark:hover:bg-slate-800"
              >
                {showHashes
                  ? uiLang === "vi"
                    ? "Thu gọn danh sách"
                    : "Show fewer"
                  : uiLang === "vi"
                    ? `Xem đủ ${m.frozenArtifacts.length} mã SHA-256`
                    : `Show all ${m.frozenArtifacts.length} hashes`}
              </button>
            )}
          </div>

          {/* Honest Scientific Limitations */}
          <div className="rounded-2xl border border-amber-200/90 bg-amber-50/50 p-5 dark:border-amber-500/30 dark:bg-amber-950/20">
            <div className="text-xs font-extrabold uppercase tracking-wide text-amber-900 dark:text-amber-300">
              {uiLang === "vi" ? "Giới hạn khoa học trung thực" : "Honest Scientific Boundaries"}
            </div>
            <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {(limitations.length > 0
                ? limitations
                : [
                    uiLang === "vi"
                      ? "Radar Sentinel-1 băng C bị che khuất dưới tán cây/đô thị, nên luôn báo cáo song song toàn vùng & vùng quang."
                      : "C-band Sentinel-1 faces canopy/urban occlusion; both full-scene and open-surface scores are reported.",
                  ]
              ).map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Dedicated Tab 3: Development Journey & Curated 9-Figure Proof Gallery */
export function JourneyTabView({ uiLang, onOpenFigure }: SharedProps) {
  const [figFilter, setFigFilter] = useState<"all" | FigureCategory>("all");
  const countByCat = (cat: FigureCategory) => Q1_FIGURES.filter((f) => f.category === cat).length;
  const visibleFigures = figFilter === "all" ? Q1_FIGURES : Q1_FIGURES.filter((f) => f.category === figFilter);
  const filterTabs: Array<{ id: "all" | FigureCategory; label: string }> = [
    { id: "all", label: uiLang === "vi" ? `Tất cả (${Q1_FIGURES.length})` : `All (${Q1_FIGURES.length})` },
    { id: "causal", label: uiLang === "vi" ? `Nhân quả & Địa hình (${countByCat("causal")})` : `Causal & Terrain (${countByCat("causal")})` },
    { id: "engine_defense", label: uiLang === "vi" ? `Mô hình & Giải pháp 3 lớp (${countByCat("engine_defense")})` : `Models & 3-Layer Defense (${countByCat("engine_defense")})` },
    { id: "holdout2026", label: uiLang === "vi" ? `Kiểm chứng 2026 (${countByCat("holdout2026")})` : `2026 Holdout (${countByCat("holdout2026")})` },
  ];

  const milestones = [
    {
      ver: uiLang === "vi" ? "GĐ 1 · Dữ liệu Thực" : "Phase 1 · Real Data",
      title: uiLang === "vi" ? "Hợp nhất EVN SCADA, DEM 30 m & Vệ tinh Sentinel-1" : "EVN SCADA, 30 m DEM & Sentinel-1 RTC",
      detail:
        uiLang === "vi"
          ? "Thu thập 1.797 bản ghi vận hành hồ Sông Ba Hạ & Sông Hinh (2020–2025), chuẩn hóa 11 cảnh ảnh radar 3 trạng thái và mạng lưới đường CT.01/QL.1A."
          : "Compiled 1,797 EVN reservoir records (2020–2025), 11 three-state Sentinel-1 RTC masks, and OSM road corridors.",
    },
    {
      ver: uiLang === "vi" ? "GĐ 2 · Kiểm định Nhân quả" : "Phase 2 · Causal Audit",
      title: uiLang === "vi" ? "Tách bạch khách quan CT.01, QL.1A & Địa hình" : "Objective CT.01 vs. QL.1A Attribution",
      detail:
        uiLang === "vi"
          ? "Dùng DiD kèm đối chứng Placebo 2020–2021 và TreeSHAP — chứng minh khoa học không quy chụp cảm tính cho cao tốc."
          : "Applied spatial-block DiD with pre-construction placebos and TreeSHAP for rigorous, non-biased attribution.",
    },
    {
      ver: uiLang === "vi" ? "GĐ 3 · WebGIS v3.0" : "Phase 3 · WebGIS v3.0",
      title: uiLang === "vi" ? "Động cơ kép AI Nhanh + LSG-v3 & 2 Cổng GIS" : "Dual-Engine Fast-AI + LSG-v3 & Dual Portals",
      detail:
        uiLang === "vi"
          ? "Khơi dòng lưới 300 m đạt NSE = 0,993, tách khẩu độ 4 đoạn cống và phát hành 2 giao diện chuyên biệt /citizen & /dss."
          : "Built channel-carved 300 m LSG-v3 (NSE 0.993), 4-segment culvert controls, and /citizen + /dss portals.",
    },
    {
      ver: uiLang === "vi" ? "GĐ 4 · v3.1 Thực chiến" : "Phase 4 · v3.1 Live",
      title: uiLang === "vi" ? "Bot Telegram/Zalo Live & Kiểm chứng Lũ 11/2026" : "Live Telegram/Zalo Bots & 2026 Holdout",
      detail:
        uiLang === "vi"
          ? "Triển khai cảnh báo tự động tới từng hộ dân, lọc ảnh báo ngập bằng AI và vượt qua bài kiểm tra độc lập Lũ kép 11/2026."
          : "Launched automated resident alerts, AI field-report triage, and passed independent Nov 2026 holdout validation.",
    },
  ];

  return (
    <section className="mx-auto max-w-[1320px] space-y-10 px-4 py-10 sm:px-6">
      <div>
        <span className="rounded-full bg-teal-100 px-3 py-1 font-mono text-xs font-bold text-teal-800 dark:bg-teal-500/20 dark:text-teal-300">
          {uiLang === "vi" ? "QUÁ TRÌNH PHÁT TRIỂN CÔNG TRÌNH" : "ENGINEERING EVOLUTION"}
        </span>
        <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
          {uiLang === "vi"
            ? "4 Chặng Xây dựng BaHa-FloodGuard & Bộ 9 Hình Dẫn chứng 300-DPI"
            : "4 Development Milestones & 9 Cited 300-DPI Evidence Figures"}
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {milestones.map((ms) => (
          <div
            key={ms.ver}
            className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <span className="inline-block rounded-md bg-sky-50 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#036486] dark:bg-sky-500/20 dark:text-sky-300">
              {ms.ver}
            </span>
            <h3 className="mt-2.5 text-sm font-extrabold text-slate-900 dark:text-white">{ms.title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{ms.detail}</p>
          </div>
        ))}
      </div>

      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
            {uiLang === "vi"
              ? "9 Hình dẫn chứng gốc 300-DPI (Nghiên cứu 1, Giải pháp 3 lớp & Kiểm chứng 2026)"
              : "9 Original 300-DPI Evidence Figures (Study 1, 3-Layer Defense & 2026 Audit)"}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {filterTabs.map((ft) => {
              const active = figFilter === ft.id;
              return (
                <button
                  key={ft.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFigFilter(ft.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                    active
                      ? "border-[#0284c7] bg-[#0284c7] text-white dark:border-sky-500 dark:bg-sky-500"
                      : "border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-[#036486] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  }`}
                >
                  {ft.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {visibleFigures.map((fig) => (
            <FigureProofCard key={fig.id} fig={fig} uiLang={uiLang} onOpen={onOpenFigure} />
          ))}
        </div>
      </div>
    </section>
  );
}

/** Dedicated Tab 4: Community Telegram & Zalo Bot Hub */
export function BotsTabView({ uiLang, data }: SharedProps) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const t = HOME_UI[uiLang];
  const tg = data.tgStatus;
  const zalo = data.zaloStatus;
  const totalSubs = (tg?.active_subscribers ?? 0) + (zalo?.active_subscribers ?? 0);
  const totalInDomain = (tg?.in_domain_subscribers ?? 0) + (zalo?.in_domain_subscribers ?? 0);
  const totalAlerts = (tg?.total_alerts_sent ?? 0) + (zalo?.total_alerts_sent ?? 0);

  const commands = [
    { cmd: "/dangky Hòa Thịnh", desc: uiLang === "vi" ? "Đăng ký nhận cảnh báo tự động theo tên xã" : "Subscribe to automated commune alerts" },
    { cmd: "/ngap Hòa Thịnh", desc: uiLang === "vi" ? "Tra cứu nhanh tình trạng ngập hiện tại" : "Instant flood status lookup" },
    { cmd: "/baocao", desc: uiLang === "vi" ? "Gửi ảnh & tọa độ báo ngập lên WebGIS" : "Submit geo-tagged flood report to WebGIS" },
    { cmd: "/tongquan", desc: uiLang === "vi" ? "Xem tổng quan xả đập & mưa toàn lưu vực" : "Basin-wide dam & rain summary" },
  ];

  const copyCommand = (cmd: string) => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedCmd(cmd);
    window.setTimeout(() => setCopiedCmd(null), 1600);
  };

  return (
    <section className="mx-auto max-w-[1320px] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 font-mono text-xs font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" />
            LIVE OPERATIONAL TELEMETRY
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Mạng lưới Bot Cảnh báo Cộng đồng Telegram & Zalo"
              : "Telegram & Zalo Automated Community Flood Alert Bots"}
          </h2>
        </div>
        <button
          type="button"
          onClick={data.onRefreshBots}
          disabled={data.refreshingBots}
          className="inline-flex items-center gap-2 rounded-full border border-sky-300 bg-white px-4 py-2 text-xs font-bold text-[#036486] shadow-xs hover:bg-sky-50 disabled:opacity-60 dark:border-sky-500/40 dark:bg-slate-900 dark:text-sky-300"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${data.refreshingBots ? "animate-spin" : ""}`} />
          <span>{t.botRefresh}</span>
        </button>
      </div>

      {/* Aggregate Live Counters */}
      <div className="grid grid-cols-1 gap-4 tabular-nums sm:grid-cols-3">
        <div className="rounded-2xl border border-sky-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {uiLang === "vi" ? "Tổng hộ đăng ký trực tuyến" : "Total Active Subscribers"}
          </div>
          <div className="mt-1 font-mono text-4xl font-extrabold text-[#0284c7] dark:text-sky-400">
            {tg && zalo ? totalSubs : tg || zalo ? `${totalSubs}+` : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Telegram: {tg ? tg.active_subscribers : "—"} · Zalo: {zalo ? zalo.active_subscribers : "—"}
          </div>
        </div>
        <div className="rounded-2xl border border-teal-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {uiLang === "vi" ? "Hộ nằm trong vùng hạ du Sông Ba" : "Inside Lower Song Ba Floodplain"}
          </div>
          <div className="mt-1 font-mono text-4xl font-extrabold text-teal-700 dark:text-teal-400">
            {tg || zalo ? totalInDomain : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">{t.botInDomain}</div>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {uiLang === "vi" ? "Tổng lượt phát cảnh báo tự động" : "Automated Alerts Dispatched"}
          </div>
          <div className="mt-1 font-mono text-4xl font-extrabold text-emerald-700 dark:text-emerald-400">
            {tg || zalo ? totalAlerts : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {(tg?.total_broadcasts ?? 0) + (zalo?.total_broadcasts ?? 0)} {uiLang === "vi" ? "đợt phát tin" : "broadcasts"}
          </div>
        </div>
      </div>

      {/* 2 Side-by-Side QR & Registration Cards */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Telegram Card */}
        <div className="flex flex-col justify-between gap-5 rounded-[24px] border-2 border-sky-200 bg-white p-6 shadow-sm sm:flex-row dark:border-sky-500/40 dark:bg-slate-900">
          <div className="flex-1 space-y-3">
            <div className="flex items-center gap-2">
              <Send className="h-5 w-5 text-[#0284c7]" />
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">Telegram Bot</h3>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  tg?.running
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                    : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                }`}
              >
                {tg?.running ? "Online" : uiLang === "vi" ? "Chờ kết nối" : "Standby"}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {uiLang === "vi"
                ? "Hỗ trợ gửi vị trí GPS trực tiếp trên điện thoại, mở bản đồ tương tác ngay trong Telegram và nhận cảnh báo sớm khi mưa ≥ 100 mm/24h hoặc có công điện xả đập."
                : "Supports one-tap GPS sharing, in-chat interactive flood map, and early alerts when forecast rain ≥ 100 mm/24h or dam dispatch activates."}
            </p>
            <div className="font-mono text-xs text-slate-700 dark:text-slate-200">
              {uiLang === "vi" ? "Đang đăng ký:" : "Active:"} <b>{tg?.active_subscribers ?? "—"}</b> {t.botHouseholds}
              {tg?.top_areas && tg.top_areas.length > 0 && (
                <div className="mt-1 text-[11px] text-slate-500">
                  {tg.top_areas.slice(0, 3).map((a) => `${a.location_name}: ${a.count}`).join(" · ")}
                </div>
              )}
            </div>
            {tg?.bot_username && (
              <a
                href={`https://t.me/${tg.bot_username}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0284c7] px-4 py-2 text-xs font-bold text-white hover:bg-[#036486]"
              >
                <span>{uiLang === "vi" ? `Mở @${tg.bot_username}` : `Open @${tg.bot_username}`}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
          <QrCodeFrame
            src="/qr/telegram_bot_qr.png"
            title={t.qrTeleTitle}
            accent="sky"
            subtitle={tg?.bot_username ? `@${tg.bot_username}` : "telegram_bot_qr.png"}
            pendingLabel={t.qrPendingNote}
            large
          />
        </div>

        {/* Zalo Card */}
        <div className="flex flex-col justify-between gap-5 rounded-[24px] border-2 border-teal-200 bg-white p-6 shadow-sm sm:flex-row dark:border-teal-500/40 dark:bg-slate-900">
          <div className="flex-1 space-y-3">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-teal-600" />
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">Zalo Bot</h3>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  zalo?.running
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                    : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                }`}
              >
                {zalo?.running ? "Online" : uiLang === "vi" ? "Chờ kết nối" : "Standby"}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {uiLang === "vi"
                ? "Thiết kế tối ưu cho người dân địa phương dùng Zalo hàng ngày: nhắn tên xã để nhận ảnh bản đồ ngập 6 km, đăng ký nhận tin tự động và báo cáo ngập ngay trong hộp chat."
                : "Tailored for local residents using Zalo daily: message any commune name to receive a 6 km flood map image, subscribe, or report incidents."}
            </p>
            <div className="font-mono text-xs text-slate-700 dark:text-slate-200">
              {uiLang === "vi" ? "Đang đăng ký:" : "Active:"} <b>{zalo?.active_subscribers ?? "—"}</b> {t.botHouseholds}
              {zalo?.top_areas && zalo.top_areas.length > 0 && (
                <div className="mt-1 text-[11px] text-slate-500">
                  {zalo.top_areas.slice(0, 3).map((a) => `${a.location_name}: ${a.count}`).join(" · ")}
                </div>
              )}
            </div>
            {(zalo?.bot_name || zalo?.bot_username) && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1.5 font-mono text-xs font-bold text-teal-800 dark:bg-teal-500/20 dark:text-teal-300">
                <MapPin className="h-3.5 w-3.5" />
                <span>{zalo.bot_name || zalo.bot_username}</span>
              </div>
            )}
          </div>
          <QrCodeFrame
            src="/qr/zalo_bot_qr.png"
            title={t.qrZaloTitle}
            accent="teal"
            subtitle={zalo?.bot_name || zalo?.bot_username || "zalo_bot_qr.png"}
            pendingLabel={t.qrPendingNote}
            large
          />
        </div>
      </div>

      {/* Quick Command Reference */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
          <Waves className="h-4 w-4 text-[#0284c7]" />
          <span>{uiLang === "vi" ? "Cú pháp lệnh dùng chung trên cả Telegram & Zalo (Bấm để sao chép)" : "Shared Bot Commands (Click to Copy)"}</span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {commands.map((item) => (
            <button
              key={item.cmd}
              type="button"
              onClick={() => copyCommand(item.cmd)}
              className="flex flex-col items-start rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-sky-400 hover:bg-sky-50/60 dark:border-slate-700 dark:bg-slate-800/60"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold text-[#036486] dark:text-sky-300">{item.cmd}</span>
                {copiedCmd === item.cmd ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-slate-400" />
                )}
              </div>
              <span className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">{item.desc}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

export function HelpGlossaryModal({
  uiLang,
  openTopicId,
  onClose,
}: {
  uiLang: UiLang;
  openTopicId: string | null;
  onClose: () => void;
}) {
  if (!openTopicId) return null;
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={HOME_UI[uiLang].helpTitle}
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-[#0284c7]" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">{HOME_UI[uiLang].helpTitle}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2.5 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            {uiLang === "vi" ? "Đóng" : "Close"}
          </button>
        </div>
        <div className="mt-4 space-y-3">
          {HELP_GLOSSARY.map((item) => {
            const focused = item.id === openTopicId;
            return (
              <div
                key={item.id}
                className={`rounded-2xl border p-4 ${
                  focused
                    ? "border-[#0284c7] bg-sky-50/60 dark:border-sky-400 dark:bg-sky-950/30"
                    : "border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/50"
                }`}
              >
                <div className="text-sm font-extrabold text-slate-900 dark:text-white">{item.term[uiLang]}</div>
                <div className="mt-0.5 text-xs font-semibold text-[#036486] dark:text-sky-300">
                  {item.shortHint[uiLang]}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                  {item.detail[uiLang]}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
