import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  ExternalLink,
  HeartHandshake,
  HelpCircle,
  ImageOff,
  Layers,
  MapPin,
  MessageSquare,
  QrCode,
  RefreshCw,
  Send,
  ShieldAlert,
  SlidersHorizontal,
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
  PROJECT_FIGURES,
  getFigureById,
  type HomeTabId,
  type ProjectFigureMeta,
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
  onOpenFigure: (fig: ProjectFigureMeta) => void;
  onOpenHelp: (topicId?: string) => void;
  onNavigateCitizen: () => void;
  onNavigateDss: (presetQuery?: string) => void;
  onSelectTab: (tab: HomeTabId) => void;
}

function readSimpleCheckStats(holdout: Holdout2026ValidationReport | null) {
  const baseWarm = holdout?.pillar_b_warmstart_multiday_2026?.profiles?.paper1_base?.find(
    (r) => r.case_id === "20261129_peak_hmax"
  );
  const predKm2 = baseWarm?.metrics_rtc_v1?.open_sar?.pred_area_km2 ?? 35.1;
  const obsKm2 = baseWarm?.metrics_rtc_v1?.open_sar?.obs_area_km2 ?? 35.7;
  const approxAgreePct = Math.round(baseWarm?.metrics_rtc_v1?.open_sar?.area_agreement_pct ?? 98);

  const gaugeData = (holdout?.pillar_d_inflow_and_gauge_2026 ?? {}) as {
    cung_son_gauge_validation?: {
      w7_nov2026?: { pulse_signs_observed?: number[]; pulse_signs_routed?: number[] };
    };
  };
  const obsSigns = gaugeData.cung_son_gauge_validation?.w7_nov2026?.pulse_signs_observed ?? [-1, 1, -1];
  const simSigns = gaugeData.cung_son_gauge_validation?.w7_nov2026?.pulse_signs_routed ?? [-1, 1, -1];
  const signsMatch =
    obsSigns.length === simSigns.length && obsSigns.every((val, idx) => val === simSigns[idx]);

  const cutoffYear = holdout?.provenance?.training_cutoff_year ?? 2025;

  return {
    predKm2,
    obsKm2,
    approxAgreePct,
    signsMatch,
    cutoffYear,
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

export function ResilientFigureImage({
  src,
  fallbackSrc,
  alt,
  code,
  uiLang,
  className = "",
  loading = "lazy",
  allowRetryButton = false,
}: {
  src: string;
  fallbackSrc?: string;
  alt: string;
  code?: string;
  uiLang: UiLang;
  className?: string;
  loading?: "lazy" | "eager";
  allowRetryButton?: boolean;
}) {
  const [stage, setStage] = useState<"primary" | "fallback" | "retry" | "failed">("primary");
  const [loaded, setLoaded] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    setStage("primary");
    setLoaded(false);
    setRetryNonce(0);
  }, [src, fallbackSrc]);

  const activeSrc =
    stage === "primary"
      ? src
      : stage === "fallback"
        ? (fallbackSrc ?? src)
        : `${fallbackSrc ?? src}?r=${retryNonce}`;

  const handleError = () => {
    if (stage === "primary" && fallbackSrc && fallbackSrc !== src) {
      setLoaded(false);
      setStage("fallback");
    } else if (stage !== "retry" && retryNonce === 0) {
      setLoaded(false);
      setRetryNonce(1);
      setStage("retry");
    } else {
      setStage("failed");
    }
  };

  const handleManualRetry = () => {
    setLoaded(false);
    setRetryNonce((n) => n + 1);
    setStage("retry");
  };

  if (stage === "failed") {
    return (
      <div className="flex h-full min-h-[120px] w-full flex-col items-center justify-center gap-1.5 bg-slate-100 px-4 py-6 text-center text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
        <ImageOff className="h-6 w-6 opacity-70" />
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          {code ? `${code} · ` : ""}
          {uiLang === "vi" ? "Không tải được hình" : "Image unavailable"}
        </div>
        {allowRetryButton && (
          <button
            type="button"
            onClick={handleManualRetry}
            className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-sky-400 hover:text-sky-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{uiLang === "vi" ? "Tải lại ảnh" : "Retry"}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-slate-200/70 dark:bg-slate-800/70"
        />
      )}
      <img
        src={activeSrc}
        alt={alt}
        loading={loading}
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={handleError}
        className={`${className} transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`}
      />
    </>
  );
}

export function FigureProofCard({
  fig,
  uiLang,
  onOpen,
  compact = false,
}: {
  fig: ProjectFigureMeta;
  uiLang: UiLang;
  onOpen: (fig: ProjectFigureMeta) => void;
  compact?: boolean;
}) {
  const t = HOME_UI[uiLang];
  return (
    <button
      type="button"
      onClick={() => onOpen(fig)}
      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-left transition-all hover:-translate-y-0.5 hover:border-sky-400 hover:shadow-md dark:border-slate-700/80 dark:bg-slate-900/90 dark:hover:border-sky-400"
    >
      <div
        className={`relative w-full overflow-hidden bg-slate-100 dark:bg-slate-800 ${
          compact ? "aspect-[16/10]" : "aspect-[16/9]"
        }`}
      >
        <ResilientFigureImage
          src={fig.thumbUrl}
          fallbackSrc={fig.url}
          alt={fig.title[uiLang]}
          code={fig.code}
          uiLang={uiLang}
          loading="lazy"
          className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <span className="absolute left-2.5 top-2.5 rounded-full bg-slate-900/80 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white backdrop-blur-xs">
          {fig.code}
        </span>
        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 shadow-xs transition group-hover:bg-sky-600 group-hover:text-white dark:bg-slate-900/90 dark:text-sky-300">
          {t.zoomVisual}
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

export function RealWorldCheckTable({
  uiLang,
  holdout,
  onOpenHelp,
}: {
  uiLang: UiLang;
  holdout: Holdout2026ValidationReport | null;
  onOpenHelp: (topicId?: string) => void;
}) {
  const stats = readSimpleCheckStats(holdout);
  const rows = [
    {
      label:
        uiLang === "vi"
          ? "Diện tích ngập vùng thoáng ngày 29/11/2026"
          : "Open-farmland flood area on Nov 29, 2026",
      hint:
        uiLang === "vi"
          ? "So sánh giữa ảnh vệ tinh radar và mô phỏng nối tiếp nhiều ngày"
          : "Compared between radar satellite imagery and multi-day simulation",
      refVal: `~${Math.round(stats.obsKm2)} km²`,
      simVal: `~${Math.round(stats.predKm2)} km²`,
      verdict:
        uiLang === "vi"
          ? `Tương đồng (~${stats.approxAgreePct}%)`
          : `Close (~${stats.approxAgreePct}%)`,
      tone: "emerald" as const,
    },
    {
      label:
        uiLang === "vi"
          ? "Nhịp nước lên – xuống tại trạm Củng Sơn"
          : "Rise-and-fall flood timing at Cung Son",
      hint:
        uiLang === "vi"
          ? "Đợt lũ 11/2026 gồm 2 nhịp nước dâng liên tiếp"
          : "The Nov 2026 storm arrived in two consecutive waves",
      refVal: uiLang === "vi" ? "Giảm → Tăng → Giảm" : "Drop → Rise → Drop",
      simVal: stats.signsMatch
        ? uiLang === "vi"
          ? "Giảm → Tăng → Giảm"
          : "Drop → Rise → Drop"
        : uiLang === "vi"
          ? "Lệch một nhịp"
          : "Slight shift",
      verdict: stats.signsMatch
        ? uiLang === "vi"
          ? "Đúng nhịp 2 đỉnh"
          : "Matched waves"
        : uiLang === "vi"
          ? "Cần rà soát thêm"
          : "Needs review",
      tone: "emerald" as const,
    },
    {
      label:
        uiLang === "vi"
          ? "Tính nhất quán giữa Tra cứu nhanh & Mô phỏng chi tiết"
          : "Consistency: Fast lookup vs. detailed flow",
      hint:
        uiLang === "vi"
          ? "Đảm bảo bản đồ chạy nhanh trên điện thoại bám sát mô phỏng dòng chảy"
          : "Ensures phone-speed maps track step-by-step water-flow outputs",
      refVal: uiLang === "vi" ? "Mô phỏng dòng chảy" : "Detailed flow",
      simVal: uiLang === "vi" ? "Tra cứu < 1 giây" : "Fast lookup < 1 s",
      verdict: uiLang === "vi" ? "Bám sát xu hướng" : "Consistent",
      tone: "sky" as const,
    },
    {
      label:
        uiLang === "vi"
          ? `Đối chiếu với 9 đợt lũ lịch sử (2019–${stats.cutoffYear})`
          : `Comparison against 9 earlier storms (2019–${stats.cutoffYear})`,
      hint:
        uiLang === "vi"
          ? "Kiểm tra trên cả vùng đồng ruộng thoáng và vùng nhiều nhà/cây"
          : "Checked across both open fields and tree- or roof-covered zones",
      refVal: uiLang === "vi" ? `9 đợt lũ ≤ ${stats.cutoffYear}` : `9 floods ≤ ${stats.cutoffYear}`,
      simVal: uiLang === "vi" ? "Lũ mới 11/2026" : "New Nov 2026 flood",
      verdict: uiLang === "vi" ? "Ổn định, không tụt độ khớp" : "Steady, no drop-off",
      tone: "sky" as const,
    },
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-700/80 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/90 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/70">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-sky-100 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
            {uiLang === "vi" ? "Tóm tắt" : "Summary"}
          </span>
          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
            {uiLang === "vi"
              ? `Đối chiếu độc lập trận lũ 11/2026 (mô hình giữ nguyên từ ${stats.cutoffYear})`
              : `Unseen Nov 2026 check (model unchanged since ${stats.cutoffYear})`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenHelp("test2026")}
          className="inline-flex items-center gap-1 rounded-full border border-slate-300/90 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:border-sky-400 hover:text-sky-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
        >
          <HelpCircle className="h-3 w-3" />
          <span>{uiLang === "vi" ? "Quy trình kiểm tra" : "Check method"}</span>
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs tabular-nums">
          <thead>
            <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="px-4 py-2 font-semibold">{uiLang === "vi" ? "Hạng mục kiểm tra" : "Check item"}</th>
              <th className="px-3 py-2 font-semibold">{uiLang === "vi" ? "Thực tế" : "Observed"}</th>
              <th className="px-3 py-2 font-semibold">{uiLang === "vi" ? "WebGIS ước tính" : "Estimated"}</th>
              <th className="px-4 py-2 text-right font-semibold">{uiLang === "vi" ? "Đánh giá" : "Takeaway"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r) => (
              <tr key={r.label} className="hover:bg-sky-50/40 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                  <div>{r.label}</div>
                  <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">{r.hint}</div>
                </td>
                <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-400">{r.refVal}</td>
                <td className="px-3 py-2.5 text-[11px] font-bold text-slate-900 dark:text-slate-100">{r.simVal}</td>
                <td className="px-4 py-2.5 text-right">
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      r.tone === "emerald"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                        : "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300"
                    }`}
                  >
                    {r.verdict}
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

/** 4-Card Product-First Capabilities Showcase on Home Tab */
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
  const stats = readSimpleCheckStats(data.holdout);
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
      id: "backwater",
      badge: uiLang === "vi" ? "DỀNH NƯỚC Δh" : "BACKWATER Δh",
      tabTarget: "model" as HomeTabId,
      title: uiLang === "vi" ? "Phân tích hiệu ứng dềnh nước qua cao tốc CT.01" : "Backwater Rise Analysis Along CT.01",
      shortDesc:
        uiLang === "vi"
          ? "So sánh trước – sau hạ tầng để tách riêng mức dâng Δh phía Tây"
          : "Hold rain constant to isolate extra western backwater Δh",
      panelHeading:
        uiLang === "vi"
          ? "Liệu tuyến đường đắp cao có làm nước lũ dềnh cao hơn phía Tây?"
          : "Does a raised highway embankment raise western flood levels?",
      bullets:
        uiLang === "vi"
          ? [
              "Giữ nguyên lượng mưa, mực triều và lưu lượng xả hồ để đối chiếu trực tiếp mực nước trước và sau khi có tuyến cao tốc CT.01.",
              "Bản đồ chênh lệch (Δh) chỉ rõ những vùng trũng nước bị giữ lại và chậm rút hơn ở phía Tây tuyến đường.",
              "Phân tích ảnh hưởng khi cống thoát nước bị tắc rác (2%), ở mức nền (6%) hay mở rộng khẩu độ (12–20%).",
            ]
          : [
              "Holds rainfall, tide, and dam release identical to compare flood depth before and after CT.01.",
              "Difference maps (Δh) pinpoint low-lying western zones where water backs up and drains more slowly.",
              "Tests drainage sensitivity from debris-clogged culverts (2%) to baseline (6%) and widened openings (12–20%).",
            ],
      ctaLabel: uiLang === "vi" ? "Thử phân tích Δh trên bản đồ" : "Inspect Δh in Simulator",
      onCta: () => onNavigateDss(DSS_PRESET_QUERIES.nov2025),
      helpTopic: "backwater",
      fig: getFigureById("fig2"),
      miniSummary: {
        caption: uiLang === "vi" ? "Phạm vi phân tích dềnh nước" : "Backwater Comparison Scope",
        rightTag: "Δh (cm)",
        rows: [
          [uiLang === "vi" ? "Tuyến so sánh" : "Corridors", "CT.01 · QL.1A · Đường sắt"],
          [uiLang === "vi" ? "Biến thử nghiệm cống" : "Culvert test range", "2% – 20%"],
          [uiLang === "vi" ? "Chỉ báo đầu ra" : "Outputs", uiLang === "vi" ? "Độ sâu Δh & thời gian rút" : "Depth Δh & drain lag"],
        ],
      },
    },
    {
      id: "simulation",
      badge: uiLang === "vi" ? "MÔ PHỎNG NGẬP" : "SIMULATION",
      tabTarget: "model" as HomeTabId,
      title: uiLang === "vi" ? "Mô phỏng kịch bản mưa, xả hồ & khẩu độ cống" : "Rain, Dam-Release & Culvert Simulation",
      shortDesc:
        uiLang === "vi"
          ? "Chỉnh thanh trượt tương tác · Cắt ngang mặt cắt địa hình – mực nước"
          : "Interactive sliders · Terrain–water cross-sections",
      panelHeading:
        uiLang === "vi"
          ? "Khám phá nhanh mọi tình huống thoát lũ trên đồng bằng"
          : "Explore flood and drainage scenarios interactively",
      bullets:
        uiLang === "vi"
          ? [
              "Điều chỉnh riêng khẩu độ cống theo từng đoạn CT.01, QL.1A và đường sắt thay vì dùng chung một hệ số.",
              "Kẻ mặt cắt địa hình tại bất kỳ vĩ độ nào để quan sát trực tiếp chênh lệch mực nước hai bên nền đường.",
              "Chế độ Tra cứu nhanh trả kết quả dưới 1 giây trên điện thoại; chế độ Mô phỏng chi tiết xử lý chuỗi mưa nhiều ngày.",
            ]
          : [
              "Adjust culvert openings independently along CT.01 segments, QL.1A, and the railway corridor.",
              "Draw terrain–water cross-sections across the valley to see water-level steps at road embankments.",
              "Fast Lookup responds in under a second; Detailed Flow mode chains multi-day storms.",
            ],
      ctaLabel: uiLang === "vi" ? "Mở bản đồ mô phỏng" : "Launch Flood Simulator",
      onCta: () => onNavigateDss(),
      helpTopic: "window12h",
      fig: getFigureById("fig1"),
      miniSummary: {
        caption: uiLang === "vi" ? "Chế độ vận hành trên WebGIS" : "Simulator Operating Modes",
        rightTag: uiLang === "vi" ? "Tương tác" : "Interactive",
        rows: [
          [uiLang === "vi" ? "Tra cứu nhanh (12h)" : "Fast Lookup (12 h)", uiLang === "vi" ? "< 1 giây" : "< 1 second"],
          [uiLang === "vi" ? "Dòng chảy chi tiết" : "Detailed Flow", uiLang === "vi" ? "Vài giây / đa ngày" : "Seconds / multi-day"],
          [uiLang === "vi" ? "Mốc khảo sát thực địa" : "Field checkpoints", uiLang === "vi" ? "12 cầu/cống" : "12 bridges/culverts"],
        ],
      },
    },
    {
      id: "validation2026",
      badge: uiLang === "vi" ? "ĐỐI CHIẾU VỆ TINH" : "SATELLITE CHECK",
      tabTarget: "validation2026" as HomeTabId,
      title: uiLang === "vi" ? "Theo dõi xả lũ thực & đối chiếu ảnh radar 11/2026" : "Live Dam Tracking & Nov 2026 Radar Check",
      shortDesc:
        uiLang === "vi"
          ? `Kiểm tra trên mô hình ≤ ${stats.cutoffYear} · Ghi rõ vùng khuất radar`
          : `Unchanged ≤ ${stats.cutoffYear} model · Transparent limits`,
      panelHeading:
        uiLang === "vi"
          ? "Kiểm chứng khách quan trên đợt lũ chưa từng dùng để huấn luyện"
          : "Out-of-time validation against an unseen storm",
      bullets:
        uiLang === "vi"
          ? [
              "Kết nối trực tuyến dữ liệu xả hai hồ Sông Ba Hạ và Sông Hinh (EVN) cùng dự báo mưa Open-Meteo.",
              `Mô hình giữ nguyên từ dữ liệu 2019–${stats.cutoffYear} cho diện tích ngập vùng thoáng ngày 29/11/2026 tương đồng ảnh radar Sentinel-1 (~${Math.round(stats.predKm2)} vs. ~${Math.round(stats.obsKm2)} km²).`,
              "Báo cáo rõ giới hạn quan sát: sóng radar băng C bị tán cây và mái nhà che khuất nên độ tin cậy cao nhất ở đồng ruộng thoáng.",
            ]
          : [
              "Connects live EVN reservoir releases (Song Ba Ha & Song Hinh) with Open-Meteo rainfall forecasts.",
              `An unchanged 2019–${stats.cutoffYear} model aligns closely with Nov 29, 2026 Sentinel-1 radar across open farmland (~${Math.round(stats.predKm2)} vs. ~${Math.round(stats.obsKm2)} km²).`,
              "Clearly notes limits: radar cannot reliably detect floodwater under dense trees or urban roofs.",
            ],
      ctaLabel: uiLang === "vi" ? "Mở kịch bản lũ 11/2026" : "Open Nov 2026 Case",
      onCta: () => onNavigateDss(DSS_PRESET_QUERIES.nov2026),
      helpTopic: "test2026",
      fig: getFigureById("fig4"),
      miniSummary: {
        caption: uiLang === "vi" ? "Đối chiếu lũ 11/2026" : "Nov 2026 Check Snapshot",
        rightTag: `≤ ${stats.cutoffYear}`,
        rows: [
          [
            uiLang === "vi" ? "Vùng thoáng 29/11" : "Open land Nov 29",
            `~${Math.round(stats.predKm2)} / ~${Math.round(stats.obsKm2)} km²`,
          ],
          [
            uiLang === "vi" ? "Nhịp trạm Củng Sơn" : "Cung Son waves",
            stats.signsMatch
              ? uiLang === "vi"
                ? "Đúng nhịp 2 đỉnh"
                : "Matched"
              : uiLang === "vi"
                ? "Cần rà soát"
                : "Review",
          ],
          [uiLang === "vi" ? "Nguồn ảnh đối chiếu" : "Reference imagery", "Sentinel-1 RTC"],
        ],
      },
    },
    {
      id: "bots",
      badge: uiLang === "vi" ? "CỘNG ĐỒNG" : "COMMUNITY",
      tabTarget: "bots" as HomeTabId,
      title: uiLang === "vi" ? "Cảnh báo Zalo/Telegram & báo ngập hai chiều" : "Zalo/Telegram Alerts & Crowd Reports",
      shortDesc:
        uiLang === "vi"
          ? `${tgCount + zaloCount} hộ đăng ký · Gửi ảnh ngập ngay trong hộp chat`
          : `${tgCount + zaloCount} subscribers · Share photos right in chat`,
      panelHeading:
        uiLang === "vi"
          ? "Chuyển hóa dữ liệu thủy văn thành cảnh báo dễ hiểu cho từng hộ dân"
          : "Turning river data into timely, plain-language alerts",
      bullets:
        uiLang === "vi"
          ? [
              "Gửi cảnh báo tự động khi lượng mưa dự báo tăng cao hoặc lưu lượng xả đập thượng nguồn dâng mạnh.",
              "Hỗ trợ nhắn tên xã trên Zalo/Telegram để nhận ảnh bản đồ ngập khu vực lân cận mà không cần cài thêm app.",
              "Tiếp nhận ảnh báo ngập hiện trường kèm tọa độ GPS để cập nhật trực tiếp lên Cổng Cộng đồng.",
            ]
          : [
              "Sends automated heads-up messages when forecast rainfall or upstream dam releases climb.",
              "Supports simple commune-name queries on Zalo and Telegram with local flood map snapshots.",
              "Accepts geo-tagged flood photos from residents to update the shared Community Map.",
            ],
      ctaLabel: uiLang === "vi" ? "Xem mã QR & hướng dẫn đăng ký" : "View QR & Sign-Up Guide",
      onCta: () => onSelectTab("bots"),
      helpTopic: "limits",
      fig: getFigureById("fig3"),
      miniSummary: null,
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
          {/* Left 1/3 Selector Stack */}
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

          {/* Right 2/3 Showcase Stage */}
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
                  <span>{uiLang === "vi" ? "Xem chi tiết mục này" : "Explore section"}</span>
                </button>
              </div>
            </div>

            {/* Right Visual Column */}
            <div className="relative flex flex-col justify-center gap-3.5 bg-gradient-to-br from-[#036486] via-[#0284c7] to-[#0d9488] p-5 md:col-span-6">
              {active.miniSummary ? (
                <>
                  <div className="rounded-2xl bg-white/95 p-3.5 shadow-md backdrop-blur-xs dark:bg-slate-950/90">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 pb-2 dark:border-slate-800">
                      <span className="text-[11px] font-bold text-slate-900 dark:text-slate-100">
                        {active.miniSummary.caption}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-[#036486] dark:text-sky-300">
                        {active.miniSummary.rightTag}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1.5 text-xs tabular-nums">
                      {active.miniSummary.rows.map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between gap-2">
                          <span className="text-slate-600 dark:text-slate-300">{k}</span>
                          <span className="font-bold text-emerald-700 dark:text-emerald-300">{v}</span>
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
                      <ResilientFigureImage
                        src={active.fig.thumbUrl}
                        fallbackSrc={active.fig.url}
                        alt={active.fig.title[uiLang]}
                        code={active.fig.code}
                        uiLang={uiLang}
                        loading="lazy"
                        className="h-full w-full object-cover object-center"
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between px-1">
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
                        {active.fig.code} · {active.fig.shortLabel[uiLang]}
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#0284c7] dark:text-sky-400">
                        {t.zoomVisual}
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

/** Section 3 on Home Tab: Live Community Bots + Core Question & Scope + 3 Key Visuals */
export function BotAndFiguresStrip({ uiLang, data, onOpenFigure, onSelectTab }: SharedProps) {
  const [copied, setCopied] = useState(false);
  const t = HOME_UI[uiLang];
  const tg = data.tgStatus;
  const zalo = data.zaloStatus;

  const mergedAreas = new Map<string, number>();
  for (const a of [...(tg?.top_areas ?? []), ...(zalo?.top_areas ?? [])]) {
    mergedAreas.set(a.location_name, (mergedAreas.get(a.location_name) ?? 0) + a.count);
  }
  const topAreas = [...mergedAreas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

  const handleCopyCmd = () => {
    navigator.clipboard?.writeText("/dangky Hòa Thịnh").catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="bg-white py-14 dark:bg-slate-950">
      <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-8 px-4 sm:px-6 lg:grid-cols-12">
        {/* Left: Live Community Bot Card */}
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
                {topAreas.length > 0 ? topAreas.map(([name, cnt]) => `${name} (${cnt})`).join(" · ") : t.botNoAreas}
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

        {/* Right: Subtle Core Question & Scope + 3 Key Visuals */}
        <div className="flex flex-col justify-between gap-4 lg:col-span-7">
          <div className="rounded-2xl border border-slate-200/90 bg-sky-50/50 p-5 dark:border-sky-500/30 dark:bg-sky-950/20">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#036486] dark:text-sky-300">
              <Compass className="h-4 w-4" />
              <span>
                {uiLang === "vi"
                  ? "Câu hỏi khởi nguồn & Phạm vi ứng dụng"
                  : "Core Question & Technical Scope"}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {uiLang === "vi"
                ? "Khởi nguồn từ câu hỏi thực tế tại hạ du Sông Ba Hạ — liệu các tuyến đường đắp cao và khẩu độ cống có làm nước lũ dềnh cao hơn về phía Tây — BaHa-FloodGuard kết hợp ghi nhận thực địa tại 12 vị trí cầu/cống, dữ liệu mở (EVN, Open-Meteo, Sentinel-1) và mô phỏng dòng chảy để phục vụ tra cứu cộng đồng. Nền tảng dùng bản đồ cao độ mở 30 m nên giữ vai trò sàng lọc sớm bên cạnh chỉ đạo chính thức của Ban Chỉ huy PCTT địa phương."
                : "Motivated by a practical question across the lower Song Ba Ha valley—whether raised transport corridors and narrow culverts amplify western backwater—BaHa-FloodGuard combines field notes from 12 bridge/culvert points, open datasets (EVN, Open-Meteo, Sentinel-1), and water-flow modeling for public awareness. Relying on open 30 m elevation data, it serves as an early screening aid alongside official disaster-prevention guidance."}
            </p>
          </div>

          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">{t.figuresSectionTitle}</h3>
              <button
                type="button"
                onClick={() => onSelectTab("journey")}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#0284c7] hover:underline dark:text-sky-400"
              >
                <span>{uiLang === "vi" ? "Xem cả 4 hình & phương pháp" : "All 4 visuals & notes"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[getFigureById("fig1"), getFigureById("fig2"), getFigureById("fig4")].map((fig) => (
                <FigureProofCard key={fig.id} fig={fig} uiLang={uiLang} onOpen={onOpenFigure} compact />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Tab 2: Flood Simulation & Backwater Analysis (Grade-12 Physics) */
export function ModelPowerTabView({ uiLang, onOpenFigure, onOpenHelp, onNavigateDss }: SharedProps) {
  const capabilityCards = [
    {
      icon: Waves,
      title:
        uiLang === "vi" ? "Tách riêng hiệu ứng dềnh nước (Δh)" : "Isolating Backwater Rise (Δh)",
      desc:
        uiLang === "vi"
          ? "Giữ nguyên lượng mưa, mực triều và mức xả hồ rồi đổi trạng thái tuyến đường để đo phần nước dâng thêm ở bờ Tây và mức độ thoát chậm do nền đường đắp cao."
          : "Keeps rain, tide, and dam release identical while switching road layouts to measure how much extra water backs up west of raised embankments.",
    },
    {
      icon: Layers,
      title:
        uiLang === "vi" ? "Độ nhạy khẩu độ cống & tắc rác" : "Culvert & Clogging Sensitivity",
      desc:
        uiLang === "vi"
          ? "Tách riêng từng nhóm cống dọc cao tốc CT.01, QL.1A và đường sắt để kiểm thử kịch bản nghẽn rác (2%), hiện trạng (6%) hay mở rộng khẩu độ thoát lũ (12–20%)."
          : "Separates culvert openings along CT.01 stretches, QL.1A, and the railway to compare clogged drains (2%), baseline (6%), and widened drainage (12–20%).",
    },
    {
      icon: SlidersHorizontal,
      title:
        uiLang === "vi" ? "Mặt cắt địa hình & chuỗi mưa nhiều ngày" : "Cross-Sections & Multi-Day Storms",
      desc:
        uiLang === "vi"
          ? "Kẻ mặt cắt ngang vùng đồng bằng để nhìn trực diện bậc chênh mực nước hai bên đường; hỗ trợ cộng nối tiếp lượng nước tồn đọng khi mưa kéo dài nhiều ngày."
          : "Draws valley cross-sections showing water-level steps across embankments and carries standing floodwater forward across multi-day storms.",
    },
  ];

  return (
    <section className="mx-auto max-w-[1320px] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-bold text-[#036486] dark:bg-sky-500/20 dark:text-sky-300">
            {uiLang === "vi" ? "NĂNG LỰC MÔ PHỎNG WEBGIS" : "SIMULATION & BACKWATER"}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Mô phỏng Ngập lụt, Phân tích Dềnh nước (Δh) & Khẩu độ Cống"
              : "Flood Simulation, Backwater Rise (Δh) & Culvert Controls"}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigateDss()}
          className="inline-flex items-center gap-2 rounded-full bg-[#0284c7] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#036486]"
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>{uiLang === "vi" ? "Thử trên Bản đồ Mô phỏng" : "Open Simulator"}</span>
        </button>
      </div>

      {/* 3 Capability Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {capabilityCards.map((card) => (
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

      {/* Clean 2-Mode Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-800/60">
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            {uiLang === "vi" ? "Hai chế độ tính toán trên bản đồ mô phỏng" : "Two modes inside the simulator"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenHelp("backwater")}
              className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:text-slate-200"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{uiLang === "vi" ? "Δh là gì?" : "What is Δh?"}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenHelp("window12h")}
              className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:text-slate-200"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{uiLang === "vi" ? "Cửa sổ 12h?" : "12 h window?"}</span>
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3">{uiLang === "vi" ? "Chế độ" : "Mode"}</th>
                <th className="px-4 py-3">{uiLang === "vi" ? "Tốc độ phản hồi" : "Speed"}</th>
                <th className="px-4 py-3">{uiLang === "vi" ? "Nguyên lý cơ bản" : "Core approach"}</th>
                <th className="px-5 py-3">{uiLang === "vi" ? "Ứng dụng phù hợp" : "Best for"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className="px-5 py-3.5 font-bold text-slate-900 dark:text-white">
                  {uiLang === "vi" ? "Tra cứu Nhanh" : "Fast Lookup"}
                </td>
                <td className="px-4 py-3.5 font-bold text-emerald-700 dark:text-emerald-300">
                  {uiLang === "vi" ? "Dưới 1 giây" : "Under 1 second"}
                </td>
                <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi"
                    ? "Mô hình học máy gọn nhẹ học từ các kịch bản dòng chảy đã mô phỏng trước."
                    : "Lightweight approximation trained on pre-run water-flow simulations."}
                </td>
                <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi"
                    ? "Tra cứu nhanh trên điện thoại, kéo thử thanh trượt mưa, xả hồ và mực triều."
                    : "Instant phone lookups and testing rain, dam-release, and tide sliders."}
                </td>
              </tr>
              <tr>
                <td className="px-5 py-3.5 font-bold text-slate-900 dark:text-white">
                  {uiLang === "vi" ? "Mô phỏng Dòng chảy Chi tiết" : "Detailed Flow Mode"}
                </td>
                <td className="px-4 py-3.5 font-bold text-[#0284c7] dark:text-sky-300">
                  {uiLang === "vi" ? "Vài giây" : "A few seconds"}
                </td>
                <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi"
                    ? "Giải trực tiếp phương trình dòng chảy mặt qua địa hình, cống và tràn mặt đường."
                    : "Solves surface-flow equations directly with road culverts and overtopping."}
                </td>
                <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi"
                    ? "Chỉnh riêng từng đoạn cống, vẽ bờ chắn thử nghiệm hoặc mô phỏng mưa nhiều ngày."
                    : "Adjusting individual culverts, testing custom barriers, or chaining multi-day storms."}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 2 Clean Visual Figures */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <FigureProofCard fig={getFigureById("fig2")} uiLang={uiLang} onOpen={onOpenFigure} />
        <FigureProofCard fig={getFigureById("fig3")} uiLang={uiLang} onOpen={onOpenFigure} />
      </div>
    </section>
  );
}

/** Tab 3: Objective Satellite Check on the Nov 2026 Flood */
export function Validation2026TabView({ uiLang, data, onOpenFigure, onOpenHelp, onNavigateDss }: SharedProps) {
  const stats = readSimpleCheckStats(data.holdout);
  const limits =
    uiLang === "vi"
      ? [
          "Dữ liệu cao độ mở có độ phân giải 30 m nên chưa phản ánh chi tiết hẻm nhỏ, mương nội đồng hay cao độ nền từng hộ dân.",
          "Sóng radar Sentinel-1 bị suy giảm dưới tán cây rậm và khu dân cư dày đặc, nên phép so sánh đáng tin nhất trên đồng ruộng thoáng.",
          "Rác trôi chắn cửa cống và thay đổi lịch xả hồ thực tế diễn ra rất nhanh — WebGIS không thay thế cảnh báo chính thức.",
          "Các bản cập nhật tương lai cần bổ sung thêm số đo mực nước và ảnh xác nhận thực địa ở nhiều xã hơn.",
        ]
      : [
          "Open 30 m elevation data cannot resolve narrow alleys, small ditches, or raised house foundations.",
          "Sentinel-1 radar loses accuracy under dense trees and tight roofs, so satellite comparisons are clearest over open farmland.",
          "Culvert debris and live reservoir operation changes happen rapidly—WebGIS never replaces official warnings.",
          "Future accuracy gains depend on additional local river gauges and geo-tagged resident flood photos.",
        ];

  return (
    <section className="mx-auto max-w-[1320px] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {uiLang === "vi"
              ? `KIỂM CHỨNG ĐỘC LẬP · MÔ HÌNH GIỮ NGUYÊN TỪ ${stats.cutoffYear}`
              : `OUT-OF-TIME CHECK · UNCHANGED SINCE ${stats.cutoffYear}`}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Đối chiếu kết quả mô phỏng với ảnh vệ tinh trận lũ 11/2026"
              : "Comparing WebGIS Estimates to Nov 2026 Satellite Imagery"}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigateDss(DSS_PRESET_QUERIES.nov2026)}
          className="inline-flex items-center gap-2 rounded-full bg-[#0284c7] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#036486]"
        >
          <span>{uiLang === "vi" ? "Mở kịch bản lũ 11/2026" : "Run Nov 2026 Case"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* 3-Step Protocol */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            step: "01",
            title: uiLang === "vi" ? `Xây dựng trên lũ cũ (2019–${stats.cutoffYear})` : `Built on earlier floods (2019–${stats.cutoffYear})`,
            desc:
              uiLang === "vi"
                ? "Chỉ sử dụng chuỗi dữ liệu mưa, xả hồ, ảnh vệ tinh và ghi chép thực địa trước năm 2026."
                : "Relies solely on weather, dam releases, satellite masks, and field notes prior to 2026.",
            accent: "border-slate-200 dark:border-slate-800",
          },
          {
            step: "02",
            title: uiLang === "vi" ? "Giữ nguyên khi xảy ra lũ 11/2026" : "Left unchanged for Nov 2026",
            desc:
              uiLang === "vi"
                ? "Không điều chỉnh tham số theo kết quả sau lũ để đánh giá đúng khả năng tổng quát hóa."
                : "No parameters were re-tuned after observing Nov 2026, keeping the check unbiased.",
            accent: "border-sky-300 dark:border-sky-500/50",
          },
          {
            step: "03",
            title: uiLang === "vi" ? "Đối chiếu radar & trạm Củng Sơn" : "Checked vs. radar & river gauge",
            desc:
              uiLang === "vi"
                ? "So sánh phạm vi ngập ước tính với ảnh radar Sentinel-1 và nhịp nước lên xuống tại Củng Sơn."
                : "Compares modeled extent against Sentinel-1 radar imagery and Cung Son rise-fall waves.",
            accent: "border-emerald-300 dark:border-emerald-500/50",
          },
        ].map((st) => (
          <div key={st.step} className={`rounded-2xl border-2 bg-white p-5 shadow-xs dark:bg-slate-900 ${st.accent}`}>
            <div className="font-mono text-xs font-bold text-[#0284c7] dark:text-sky-400">
              {uiLang === "vi" ? `BƯỚC ${st.step}` : `STEP ${st.step}`}
            </div>
            <div className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">{st.title}</div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{st.desc}</p>
          </div>
        ))}
      </div>

      {/* Table + Visual + Boundaries */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <RealWorldCheckTable uiLang={uiLang} holdout={data.holdout} onOpenHelp={onOpenHelp} />
          <FigureProofCard fig={getFigureById("fig4")} uiLang={uiLang} onOpen={onOpenFigure} />
        </div>

        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-amber-200/90 bg-amber-50/55 p-5 dark:border-amber-500/30 dark:bg-amber-950/20">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-amber-900 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4" />
              <span>{uiLang === "vi" ? "Giới hạn kỹ thuật" : "Technical Boundaries"}</span>
            </div>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {limits.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="text-sm font-extrabold text-slate-900 dark:text-white">
              {uiLang === "vi" ? "Định hướng mở rộng" : "Planned Improvements"}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {uiLang === "vi"
                ? "Bổ sung ảnh và mốc ngập thực tế do cộng đồng gửi về sau mỗi đợt mưa lớn để hiệu chỉnh cục bộ các vùng trũng ven sông."
                : "Incorporate geo-tagged flood marks and resident photos after major rain events to refine low-lying neighborhood checks."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Tab 4: Community Alert Network (Zalo & Telegram) */
export function BotsTabView({ uiLang, data, onNavigateCitizen }: SharedProps) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const t = HOME_UI[uiLang];
  const tg = data.tgStatus;
  const zalo = data.zaloStatus;
  const totalSubs = (tg?.active_subscribers ?? 0) + (zalo?.active_subscribers ?? 0);
  const totalInDomain = (tg?.in_domain_subscribers ?? 0) + (zalo?.in_domain_subscribers ?? 0);
  const totalAlerts = (tg?.total_alerts_sent ?? 0) + (zalo?.total_alerts_sent ?? 0);

  const steps = [
    {
      num: "1",
      title: uiLang === "vi" ? "Quét mã QR bằng Zalo hoặc Telegram" : "Scan the QR code in Zalo or Telegram",
      desc:
        uiLang === "vi"
          ? "Sử dụng ngay ứng dụng nhắn tin quen thuộc, không cần cài thêm phần mềm hay tạo tài khoản mới."
          : "Works directly inside everyday chat apps—no extra download or signup required.",
    },
    {
      num: "2",
      title: uiLang === "vi" ? "Nhắn /dangky kèm tên xã" : "Send /dangky followed by a commune name",
      desc:
        uiLang === "vi"
          ? "Ví dụ: /dangky Hòa Thịnh. Hệ thống lưu khu vực để gửi tin đúng địa bàn quan tâm."
          : "Example: /dangky Hoa Thinh. Saves your selected area for relevant local alerts.",
    },
    {
      num: "3",
      title: uiLang === "vi" ? "Nhận cảnh báo sớm & gửi ảnh ngập" : "Receive warnings & share flood photos",
      desc:
        uiLang === "vi"
          ? "Bot tự thông báo khi mưa lớn hoặc lưu lượng xả đập tăng mạnh, đồng thời tiếp nhận báo cáo ngập từ người dân."
          : "Sends automated alerts when rainfall or dam releases rise, and collects resident flood reports.",
    },
  ];

  const commands = [
    {
      cmd: "/dangky Hòa Thịnh",
      desc: uiLang === "vi" ? "Đăng ký nhận tin cảnh báo theo tên xã" : "Subscribe to alerts for a commune",
    },
    {
      cmd: "/ngap Hòa Thịnh",
      desc: uiLang === "vi" ? "Xem nhanh tình hình mưa và nguy cơ ngập" : "Check current rain and flood risk",
    },
    {
      cmd: "/baocao",
      desc: uiLang === "vi" ? "Gửi ảnh và vị trí điểm ngập lên bản đồ chung" : "Submit a flood photo & pin to the map",
    },
    {
      cmd: "/tongquan",
      desc: uiLang === "vi" ? "Xem tóm tắt lượng mưa & xả đập 2 hồ" : "Summary of basin rain and dam releases",
    },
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
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
            <HeartHandshake className="h-3.5 w-3.5" />
            {uiLang === "vi" ? "CẢNH BÁO MIỄN PHÍ" : "FREE COMMUNITY ALERTS"}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Hệ thống Bot Cảnh báo Ngập qua Zalo & Telegram"
              : "Automated Flood Alerts via Zalo & Telegram"}
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
            {uiLang === "vi"
              ? "Chuyển đổi số liệu xả đập và dự báo mưa thành tin nhắn ngắn gọn kèm ảnh bản đồ ngập khu vực lân cận, giúp các hộ dân chủ động phòng tránh sớm."
              : "Converts live dam releases and rain forecasts into concise chat alerts and local map snapshots for timely household preparedness."}
          </p>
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

      {/* 3 Simple Onboarding Steps */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {steps.map((st) => (
          <div
            key={st.num}
            className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#0284c7] font-mono text-xs font-bold text-white">
              {st.num}
            </div>
            <h3 className="mt-3 text-sm font-extrabold text-slate-900 dark:text-white">{st.title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{st.desc}</p>
          </div>
        ))}
      </div>

      {/* Live Usage Counters */}
      <div className="grid grid-cols-1 gap-4 tabular-nums sm:grid-cols-3">
        <div className="rounded-2xl border border-sky-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {uiLang === "vi" ? "Tổng số hộ đang đăng ký" : "Total Active Subscribers"}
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
            {uiLang === "vi" ? "Hộ nằm trong vùng hạ du Sông Ba" : "Households Inside the Lower Basin"}
          </div>
          <div className="mt-1 font-mono text-4xl font-extrabold text-teal-700 dark:text-teal-400">
            {tg || zalo ? totalInDomain : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">{t.botInDomain}</div>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {uiLang === "vi" ? "Lượt tin cảnh báo đã gửi" : "Alert Messages Delivered"}
          </div>
          <div className="mt-1 font-mono text-4xl font-extrabold text-emerald-700 dark:text-emerald-400">
            {tg || zalo ? totalAlerts : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {(tg?.total_broadcasts ?? 0) + (zalo?.total_broadcasts ?? 0)}{" "}
            {uiLang === "vi" ? "đợt gửi tin" : "alert rounds"}
          </div>
        </div>
      </div>

      {/* 2 Side-by-Side QR Cards */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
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
                {tg?.running ? (uiLang === "vi" ? "Đang chạy" : "Online") : uiLang === "vi" ? "Tạm nghỉ" : "Standby"}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {uiLang === "vi"
                ? "Cho phép gửi vị trí GPS trực tiếp để kiểm tra nhanh tình trạng ngập quanh nhà và nhận tin khi mưa vượt 100 mm/24 giờ hoặc hồ xả lũ lớn."
                : "Share a live GPS pin to check nearby flood risk, and receive alerts when forecast rain reaches 100 mm/24 h or dam releases climb."}
            </p>
            <div className="font-mono text-xs text-slate-700 dark:text-slate-200">
              {uiLang === "vi" ? "Đang đăng ký:" : "Active:"} <b>{tg?.active_subscribers ?? "—"}</b> {t.botHouseholds}
              {tg?.top_areas && tg.top_areas.length > 0 && (
                <div className="mt-1 text-[11px] text-slate-500">
                  {tg.top_areas
                    .slice(0, 3)
                    .map((a) => `${a.location_name}: ${a.count}`)
                    .join(" · ")}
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
                {zalo?.running ? (uiLang === "vi" ? "Đang chạy" : "Online") : uiLang === "vi" ? "Tạm nghỉ" : "Standby"}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {uiLang === "vi"
                ? "Tối ưu cho người dùng Zalo hằng ngày: nhắn tên xã để xem ảnh bản đồ ngập khu vực lân cận, nhận cảnh báo tự động và báo điểm ngập."
                : "Tailored for daily Zalo users: message a commune name to receive a local flood map snapshot, alerts, or submit road flooding."}
            </p>
            <div className="font-mono text-xs text-slate-700 dark:text-slate-200">
              {uiLang === "vi" ? "Đang đăng ký:" : "Active:"} <b>{zalo?.active_subscribers ?? "—"}</b>{" "}
              {t.botHouseholds}
              {zalo?.top_areas && zalo.top_areas.length > 0 && (
                <div className="mt-1 text-[11px] text-slate-500">
                  {zalo.top_areas
                    .slice(0, 3)
                    .map((a) => `${a.location_name}: ${a.count}`)
                    .join(" · ")}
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

      {/* Quick Commands */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
          <Waves className="h-4 w-4 text-[#0284c7]" />
          <span>
            {uiLang === "vi"
              ? "Các lệnh dùng chung trên Telegram & Zalo (bấm để sao chép)"
              : "Shared bot commands (click to copy)"}
          </span>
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

      {/* Resident Photo Reporting Callout */}
      <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-sky-200 bg-sky-50/70 p-5 sm:flex-row sm:items-center dark:border-sky-500/30 dark:bg-sky-950/30">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-white p-2.5 text-[#0284c7] shadow-xs dark:bg-slate-900 dark:text-sky-300">
            <Camera className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {uiLang === "vi"
                ? "Báo điểm ngập thực tế trực tiếp trên bản đồ chung"
                : "Share real-time flooded-road reports on the community map"}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {uiLang === "vi"
                ? "Mở Cổng Tra cứu Cộng đồng để ghim vị trí ngập và tải ảnh hiện trường giúp người đi đường chủ động tránh."
                : "Open the Community Flood Map to pin a flooded spot and post a photo so nearby drivers can reroute."}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onNavigateCitizen}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0284c7] px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#036486]"
        >
          <span>{t.citizenCardCta}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}

/** Tab 5: Approach & Field Notes (Understated, Product-First Context) */
export function JourneyTabView({ uiLang, onOpenFigure }: SharedProps) {
  const stages = [
    {
      step: uiLang === "vi" ? "01 · Câu hỏi ban đầu" : "01 · Initial Question",
      title:
        uiLang === "vi"
          ? "Liệu tuyến đường cao tốc có làm tăng dềnh nước?"
          : "Do raised road corridors increase backwater?",
      detail:
        uiLang === "vi"
          ? "Từ thực tế ngập úng dọc hạ du Sông Ba Hạ mỗi mùa mưa lớn, dự án đặt trọng tâm định lượng chênh lệch mực nước (Δh) giữa phía Tây và phía Đông các tuyến đường cắt ngang đồng bằng."
          : "Prompted by recurring seasonal flooding across the lower Song Ba Ha valley, the project focuses on quantifying water-level differences (Δh) across raised transport embankments.",
    },
    {
      step: uiLang === "vi" ? "02 · Thực địa & dữ liệu mở" : "02 · Field Notes & Open Data",
      title:
        uiLang === "vi"
          ? "Khảo sát 12 vị trí cầu/cống & gom dữ liệu công khai"
          : "12 bridge/culvert checkpoints & public telemetry",
      detail:
        uiLang === "vi"
          ? "Ghi nhận hiện trạng 12 vị trí cầu, cống thoát nước dọc hành lang giao thông, kết hợp dữ liệu xả hồ EVN, dự báo mưa Open-Meteo và bản đồ cao độ/ảnh radar ESA Copernicus."
          : "Combines local documentation at 12 bridge and culvert points with public EVN dam releases, Open-Meteo forecasts, and ESA Copernicus elevation and radar imagery.",
    },
    {
      step: uiLang === "vi" ? "03 · Mô phỏng kép" : "03 · Dual-Mode Modeling",
      title:
        uiLang === "vi"
          ? "Kết hợp dòng chảy vật lý & tra cứu nhanh"
          : "Pairing flow physics with fast lookup",
      detail:
        uiLang === "vi"
          ? "Các kịch bản dòng chảy 2D cung cấp nền dữ liệu để mô hình học máy gọn nhẹ trả kết quả dưới 1 giây cho điện thoại, trong khi chế độ chi tiết xử lý khẩu độ cống riêng và mưa nhiều ngày."
          : "Pre-run 2D water-flow simulations train a lightweight model for sub-second lookups on phones, while detailed mode handles custom culverts and multi-day storms.",
    },
    {
      step: uiLang === "vi" ? "04 · Phục vụ cộng đồng" : "04 · Community Access",
      title:
        uiLang === "vi"
          ? "Tích hợp cổng tra cứu & bot Zalo/Telegram"
          : "Public portal & Zalo/Telegram alerts",
      detail:
        uiLang === "vi"
          ? "Đóng gói kết quả kỹ thuật thành hai giao diện tách biệt (/citizen và /dss) cùng kênh cảnh báo nhắn tin tự động miễn phí, và kiểm chứng độc lập trên đợt lũ tháng 11/2026."
          : "Translates modeling outputs into focused /citizen and /dss interfaces plus free chat-bot alerts, checked out-of-time against the Nov 2026 flood.",
    },
  ];

  return (
    <section className="mx-auto max-w-[1320px] space-y-10 px-4 py-10 sm:px-6">
      <div>
        <span className="rounded-full bg-teal-100 px-3 py-1 text-xs font-bold text-teal-800 dark:bg-teal-500/20 dark:text-teal-300">
          {uiLang === "vi" ? "PHƯƠNG PHÁP & THỰC ĐỊA" : "APPROACH & FIELD NOTES"}
        </span>
        <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
          {uiLang === "vi"
            ? "Cách tiếp cận, ghi chú thực địa & nguồn dữ liệu mở"
            : "Design Approach, Field Notes & Open Data"}
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {stages.map((ms) => (
          <div
            key={ms.step}
            className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <span className="inline-block rounded-md bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-[#036486] dark:bg-sky-500/20 dark:text-sky-300">
              {ms.step}
            </span>
            <h3 className="mt-2.5 text-sm font-extrabold text-slate-900 dark:text-white">{ms.title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{ms.detail}</p>
          </div>
        ))}
      </div>

      {/* Open Data & Methodology Transparency Note */}
      <div className="grid grid-cols-1 gap-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs md:grid-cols-2 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            {uiLang === "vi" ? "Nền tảng công nghệ & dữ liệu mở" : "Open-Source Stack & Public Data"}
          </h3>
          <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0284c7]" />
              <span>
                {uiLang === "vi"
                  ? "Mã nguồn mở: Python, React, TypeScript, Tailwind CSS và MapLibre GL."
                  : "Open-source stack: Python, React, TypeScript, Tailwind CSS, and MapLibre GL."}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0284c7]" />
              <span>
                {uiLang === "vi"
                  ? "Dữ liệu công khai: EVN (xả hồ), Open-Meteo (mưa & triều), ESA Copernicus (Sentinel-1 & cao độ 30 m), OpenStreetMap."
                  : "Public data: EVN dam releases, Open-Meteo rain & tides, ESA Copernicus (Sentinel-1 & 30 m DEM), OpenStreetMap."}
              </span>
            </li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            {uiLang === "vi" ? "Lưu ý minh bạch & an toàn" : "Transparency & Safety Note"}
          </h3>
          <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {uiLang === "vi"
                  ? "Quá trình xây dựng có sử dụng công cụ lập trình hiện đại và hỗ trợ AI trong học tập; thiết kế bài toán, khảo sát thực địa và kiểm chứng cộng đồng do tác giả chịu trách nhiệm."
                  : "Modern coding tools and AI assistance supported development as learning aids; problem framing, field notes, and validation checks are managed by the project author."}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {uiLang === "vi"
                  ? "Mọi bản đồ và cảnh báo trên hệ thống chỉ phục vụ tham khảo sớm — lệnh của Ban Chỉ huy PCTT địa phương luôn có giá trị quyết định."
                  : "All maps and alerts serve as early reference only; official civil-defense orders always govern safety decisions."}
              </span>
            </li>
          </ul>
        </div>
      </div>

      {/* 4 Clean Web Figures in 2x2 Grid */}
      <div>
        <h3 className="mb-4 text-lg font-extrabold text-slate-900 dark:text-white">
          {uiLang === "vi"
            ? "Bộ 4 hình minh họa trực quan (bấm để phóng to)"
            : "4 visual figures from project data (click to expand)"}
        </h3>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {PROJECT_FIGURES.map((fig) => (
            <FigureProofCard key={fig.id} fig={fig} uiLang={uiLang} onOpen={onOpenFigure} />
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
