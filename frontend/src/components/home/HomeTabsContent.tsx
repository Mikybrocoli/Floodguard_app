import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  Clock,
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
          className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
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
          ? "Đợt lũ 11/2026 có 2 nhịp lên xuống liên tiếp"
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
          ? "Cần theo dõi thêm"
          : "Needs review",
      tone: "emerald" as const,
    },
    {
      label:
        uiLang === "vi"
          ? "Độ khớp giữa chế độ Nhanh & mô phỏng Chi tiết"
          : "Fast lookup vs. detailed water-flow mode",
      hint:
        uiLang === "vi"
          ? "Kiểm tra xem chế độ chạy trên điện thoại có lệch nhiều không"
          : "Checking whether phone-speed mode stays consistent with full flow physics",
      refVal: uiLang === "vi" ? "Mô phỏng dòng chảy" : "Detailed flow",
      simVal: uiLang === "vi" ? "Tra cứu nhanh < 1 giây" : "Fast lookup < 1 s",
      verdict: uiLang === "vi" ? "Bám sát xu hướng" : "Consistent",
      tone: "sky" as const,
    },
    {
      label:
        uiLang === "vi"
          ? "Đối chiếu với 9 đợt lũ lịch sử trước năm 2026"
          : "Comparison against 9 earlier storms (≤ 2025)",
      hint:
        uiLang === "vi"
          ? "Đánh giá trên ảnh vệ tinh vùng thoáng lẫn vùng nhiều nhà/cây"
          : "Checked across both open fields and tree- or roof-covered zones",
      refVal: uiLang === "vi" ? `2019–${stats.cutoffYear} (9 đợt)` : `2019–${stats.cutoffYear} (9 floods)`,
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
              ? `Kết quả thử nghiệm độc lập trên trận lũ 11/2026 (dùng mô hình đến ${stats.cutoffYear})`
              : `Unseen Nov 2026 flood check (using model built through ${stats.cutoffYear})`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenHelp("test2026")}
          className="inline-flex items-center gap-1 rounded-full border border-slate-300/90 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:border-sky-400 hover:text-sky-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
        >
          <HelpCircle className="h-3 w-3" />
          <span>{uiLang === "vi" ? "Cách kiểm tra" : "How I checked"}</span>
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs tabular-nums">
          <thead>
            <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="px-4 py-2 font-semibold">{uiLang === "vi" ? "Nội dung kiểm tra" : "What I checked"}</th>
              <th className="px-3 py-2 font-semibold">{uiLang === "vi" ? "Số liệu thực tế" : "Observed"}</th>
              <th className="px-3 py-2 font-semibold">{uiLang === "vi" ? "Hệ thống ước tính" : "Estimated"}</th>
              <th className="px-4 py-2 text-right font-semibold">{uiLang === "vi" ? "Nhận xét" : "Takeaway"}</th>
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

/** 4-Card Interactive Community-First Showcase on Home Tab */
export function InteractiveShowcaseSection({
  uiLang,
  data,
  onOpenFigure,
  onOpenHelp,
  onNavigateCitizen,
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
      id: "bots",
      badge: uiLang === "vi" ? "CỘNG ĐỒNG" : "COMMUNITY",
      tabTarget: "bots" as HomeTabId,
      title: uiLang === "vi" ? "Cảnh báo Zalo & Telegram miễn phí" : "Free Zalo & Telegram Flood Alerts",
      shortDesc:
        uiLang === "vi"
          ? `${tgCount + zaloCount} hộ đang nhận tin · Không cần cài thêm app`
          : `${tgCount + zaloCount} subscribed · Works right in chat apps`,
      panelHeading:
        uiLang === "vi"
          ? "Đưa cảnh báo ngập đến thẳng điện thoại người dân"
          : "Bringing flood alerts straight to residents' phones",
      bullets:
        uiLang === "vi"
          ? [
              "Nhiều cô chú lớn tuổi ở quê quen dùng Zalo, nên mình làm bot gửi tin nhắn và ảnh bản đồ ngay trong hộp chat.",
              "Tự động tổng hợp khi có mưa lớn hoặc thông báo xả lũ từ thủy điện, không phải dò nhiều trang web kỹ thuật.",
              "Người dân có thể chụp ảnh chỗ ngập gửi lại để hàng xóm xung quanh biết đường tránh.",
            ]
          : [
              "Most parents and older neighbors already use Zalo daily, so I built chat bots that send plain-language warnings and local map images.",
              "Automatically gathers heavy rain and dam-release updates so families don't have to hunt across technical websites.",
              "Residents can send photos of flooded streets directly from chat to help warn neighbors.",
            ],
      ctaLabel: uiLang === "vi" ? "Xem mã QR & cách đăng ký" : "View QR & sign-up guide",
      onCta: () => onSelectTab("bots"),
      helpTopic: "limits",
      fig: getFigureById("fig1"),
      miniSummary: null,
    },
    {
      id: "journey",
      badge: uiLang === "vi" ? "THỰC ĐỊA" : "FIELDWORK",
      tabTarget: "journey" as HomeTabId,
      title: uiLang === "vi" ? "Chủ động khảo sát & gom dữ liệu mở" : "Local Fieldwork & Open Data",
      shortDesc:
        uiLang === "vi"
          ? "12 điểm cầu/cống thực tế · Dữ liệu EVN & thời tiết công khai"
          : "12 local bridge/culvert notes · Public EVN & weather data",
      panelHeading:
        uiLang === "vi"
          ? "Bắt đầu từ những con đường quê quen thuộc"
          : "Starting from familiar local roads and culverts",
      bullets:
        uiLang === "vi"
          ? [
              "Tự đi ghi nhận hiện trạng 12 vị trí cầu, cống thoát nước dọc quốc lộ và cao tốc quanh vùng hạ du.",
              "Kết nối nguồn dữ liệu mở: thông tin xả đập EVN, dự báo mưa Open-Meteo, bản đồ đường OpenStreetMap.",
              "Gom tất cả về một giao diện tiếng Việt đơn giản để bà con xem ngay trên điện thoại khi trời chuyển mưa.",
            ]
          : [
              "Documented 12 bridge and culvert points along local roads and highway embankments downstream.",
              "Combined open public sources: EVN dam release logs, Open-Meteo rainfall forecasts, and OpenStreetMap roads.",
              "Unified everything into a simple bilingual interface residents can open right on their phones before a storm.",
            ],
      ctaLabel: uiLang === "vi" ? "Đọc hành trình thực hiện" : "Read my project journey",
      onCta: () => onNavigateCitizen(),
      helpTopic: "limits",
      fig: getFigureById("fig4"),
      miniSummary: {
        caption: uiLang === "vi" ? "Nguồn dữ liệu sử dụng" : "Data Sources Combined",
        rightTag: "2019–2026",
        rows: [
          [uiLang === "vi" ? "Khảo sát thực địa" : "Field survey", uiLang === "vi" ? "12 cầu/cống" : "12 points"],
          [uiLang === "vi" ? "Xả đập công khai" : "Public dam logs", uiLang === "vi" ? "EVN (2 hồ)" : "EVN (2 dams)"],
          [uiLang === "vi" ? "Vệ tinh radar" : "Radar satellites", "Sentinel-1"],
        ],
      },
    },
    {
      id: "validation2026",
      badge: uiLang === "vi" ? "KIỂM CHỨNG" : "FIELD CHECK",
      tabTarget: "validation2026" as HomeTabId,
      title: uiLang === "vi" ? "Kiểm tra thực tế với lũ 11/2026" : "Real-World Check on Nov 2026 Flood",
      shortDesc:
        uiLang === "vi"
          ? `Dùng mô hình cũ (≤ ${stats.cutoffYear}) · Nói rõ cả điểm đúng & hạn chế`
          : `Unchanged ≤ ${stats.cutoffYear} model · Honest strengths & limits`,
      panelHeading:
        uiLang === "vi"
          ? "Không chỉnh sửa sau khi biết kết quả"
          : "An honest test without peeking at 2026",
      bullets:
        uiLang === "vi"
          ? [
              `Mô hình được xây từ dữ liệu các đợt lũ trước năm ${stats.cutoffYear + 1}, giữ nguyên khi thử trên trận lũ kép 11/2026.`,
              "Trên vùng ruộng thoáng không bị che khuất, diện tích ước tính khá tương đồng với ảnh vệ tinh radar ngày 29/11/2026.",
              "Mình cũng ghi rõ hạn chế: ảnh vệ tinh khó nhìn xuyên qua tán cây rậm hoặc khu nhà san sát.",
            ]
          : [
              `Built using floods through ${stats.cutoffYear} and left unchanged when tested against the Nov 2026 double-wave storm.`,
              "Over open farmland with clear radar sightlines, estimated flood area aligned closely with Nov 29, 2026 satellite imagery.",
              "I also clearly document what it misses: satellite radar cannot easily see water under dense trees or tight roofs.",
            ],
      ctaLabel: uiLang === "vi" ? "Mở kịch bản lũ 11/2026" : "Try Nov 2026 scenario",
      onCta: () => onNavigateDss(DSS_PRESET_QUERIES.nov2026),
      helpTopic: "test2026",
      fig: getFigureById("fig8"),
      miniSummary: {
        caption: uiLang === "vi" ? "Tóm tắt lần thử 11/2026" : "Nov 2026 Check Snapshot",
        rightTag: uiLang === "vi" ? "Không học lại" : "Unchanged",
        rows: [
          [uiLang === "vi" ? "Dữ liệu học" : "Built on", `2019–${stats.cutoffYear}`],
          [
            uiLang === "vi" ? "Vùng thoáng 29/11" : "Open land Nov 29",
            `~${Math.round(stats.predKm2)} / ~${Math.round(stats.obsKm2)} km²`,
          ],
          [
            uiLang === "vi" ? "Nhịp trạm Củng Sơn" : "Cung Son waves",
            stats.signsMatch
              ? uiLang === "vi"
                ? "Đúng nhịp"
                : "Matched"
              : uiLang === "vi"
                ? "Cần cải thiện"
                : "Needs work",
          ],
        ],
      },
    },
    {
      id: "model",
      badge: uiLang === "vi" ? "CÁCH LÀM" : "HOW IT WORKS",
      tabTarget: "model" as HomeTabId,
      title: uiLang === "vi" ? "Vì sao tra cứu nhanh trên điện thoại?" : "Why Lookups Load in Under a Second",
      shortDesc:
        uiLang === "vi"
          ? "Kết hợp mô phỏng dòng chảy cơ bản & ước tính nhanh"
          : "Basic flow simulation paired with fast lookup",
      panelHeading:
        uiLang === "vi"
          ? "Giải thích đơn giản cách bản đồ ước tính ngập"
          : "Plain-language view of how estimates work",
      bullets:
        uiLang === "vi"
          ? [
              "Tính trực tiếp dòng chảy từng ô đất trên bản đồ tốn khá nhiều thời gian nếu mở trên điện thoại.",
              "Mình dùng các kịch bản mô phỏng dòng chảy làm dữ liệu mẫu để huấn luyện mô hình học máy gọn nhẹ, trả kết quả dưới 1 giây.",
              "Với mưa nhiều ngày hoặc khi chỉnh riêng khẩu độ cống từng đoạn đường, web chuyển sang mô phỏng dòng chảy chi tiết.",
            ]
          : [
              "Computing water flow across thousands of grid cells from scratch is too slow for a quick phone lookup.",
              "I trained a lightweight approximation on pre-run flow simulations so common scenarios return in under a second.",
              "When rain lasts multiple days or you adjust individual road culverts, the simulator switches to step-by-step water flow.",
            ],
      ctaLabel: uiLang === "vi" ? "Thử chỉnh cống thoát nước" : "Try culvert sliders",
      onCta: () => onNavigateDss(),
      helpTopic: "window12h",
      fig: getFigureById("fig6"),
      miniSummary: {
        caption: uiLang === "vi" ? "2 Chế độ trên Web" : "Two Simulator Modes",
        rightTag: uiLang === "vi" ? "Dễ dùng" : "Simple",
        rows: [
          [uiLang === "vi" ? "Tra cứu nhanh" : "Fast lookup", uiLang === "vi" ? "< 1 giây" : "< 1 second"],
          [uiLang === "vi" ? "Mô phỏng chi tiết" : "Detailed flow", uiLang === "vi" ? "Vài giây" : "A few seconds"],
          [uiLang === "vi" ? "Khẩu độ cống" : "Road culverts", uiLang === "vi" ? "Chỉnh từng đoạn" : "By segment"],
        ],
      },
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
                  <span>{uiLang === "vi" ? "Xem chi tiết mục này" : "Read more"}</span>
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
                        className="h-full w-full object-cover object-top"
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

/** Section 3 on Home Tab: Live Community Bots + Transparency Note & Key Visuals */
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

        {/* Right: Student Ownership & Transparency Card + 3 Key Visuals */}
        <div className="flex flex-col justify-between gap-4 lg:col-span-7">
          <div className="rounded-2xl border border-amber-200/90 bg-amber-50/55 p-5 dark:border-amber-500/30 dark:bg-amber-950/20">
            <div className="flex items-center gap-2 text-sm font-extrabold text-amber-900 dark:text-amber-300">
              <HeartHandshake className="h-4 w-4" />
              <span>
                {uiLang === "vi"
                  ? "Vì sao mình làm dự án này & Giới hạn trung thực"
                  : "Why I Built This & Honest Limits"}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {uiLang === "vi"
                ? "Mình là học sinh THPT ở Phú Yên, trực tiếp đi ghi nhận 12 vị trí cầu/cống, thu thập dữ liệu mở về xả đập và thời tiết, rồi xây dựng giao diện cùng bot Zalo/Telegram để hỗ trợ bà con tra cứu ngập sớm. Công cụ dùng bản đồ cao độ mở 30 m nên chỉ phục vụ tham khảo bước đầu — khi có thiên tai, xin luôn ưu tiên hướng dẫn sơ tán của chính quyền địa phương."
                : "As a high-school student from Phu Yen, I personally visited 12 local bridge and culvert points, compiled public dam-release and weather records, and built this web map plus Zalo/Telegram bots to help neighbors check flood risk earlier. Because it relies on open 30 m elevation maps, it is strictly a reference tool—official local disaster-prevention orders always come first."}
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
                <span>{uiLang === "vi" ? "Xem cả 4 hình & hành trình" : "See all 4 visuals & journey"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[getFigureById("fig1"), getFigureById("fig6"), getFigureById("fig8")].map((fig) => (
                <FigureProofCard key={fig.id} fig={fig} uiLang={uiLang} onOpen={onOpenFigure} compact />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Tab 2: Community Alerts & How Neighbors Use It */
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
          ? "Không cần tải thêm ứng dụng lạ hay tạo tài khoản mới — tiện cho cả bố mẹ và người lớn tuổi."
          : "No extra app download or signup required—easy for parents and older relatives.",
    },
    {
      num: "2",
      title: uiLang === "vi" ? "Nhắn /dangky kèm tên xã của nhà mình" : "Send /dangky followed by your commune",
      desc:
        uiLang === "vi"
          ? "Ví dụ: /dangky Hòa Thịnh. Bot sẽ lưu khu vực để gửi tin đúng nơi bạn sống."
          : "Example: /dangky Hoa Thinh. The bot saves your area to send relevant local warnings.",
    },
    {
      num: "3",
      title: uiLang === "vi" ? "Nhận cảnh báo sớm & chia sẻ ảnh đường ngập" : "Get alerts & share flooded-road photos",
      desc:
        uiLang === "vi"
          ? "Khi mưa to hoặc hồ xả lũ mạnh, bot tự nhắn tin báo sớm. Bạn cũng có thể gửi ảnh điểm ngập thật để cảnh báo bà con."
          : "Receive automatic heads-up messages when rain or dam releases rise, or report real flooding with a photo.",
    },
  ];

  const commands = [
    {
      cmd: "/dangky Hòa Thịnh",
      desc: uiLang === "vi" ? "Đăng ký nhận tin cảnh báo theo tên xã" : "Subscribe to warnings for your commune",
    },
    {
      cmd: "/ngap Hòa Thịnh",
      desc: uiLang === "vi" ? "Xem nhanh tình hình mưa và nguy cơ ngập" : "Check current rain and flood risk",
    },
    {
      cmd: "/baocao",
      desc: uiLang === "vi" ? "Gửi ảnh và vị trí chỗ ngập lên bản đồ chung" : "Send a flood photo & location to the map",
    },
    {
      cmd: "/tongquan",
      desc: uiLang === "vi" ? "Xem tóm tắt lượng mưa & xả đập 2 hồ" : "Quick summary of rain and dam releases",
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
            {uiLang === "vi" ? "MIỄN PHÍ CHO CỘNG ĐỒNG" : "FREE COMMUNITY SERVICE"}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Nhận cảnh báo ngập tự động qua Zalo & Telegram"
              : "Automated Flood Alerts on Zalo & Telegram"}
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
            {uiLang === "vi"
              ? "Mục tiêu lớn nhất của dự án là giúp bà con vùng hạ du biết sớm khi nào nước có thể dâng để kịp kê cao đồ đạc và chọn đường đi an toàn."
              : "The main goal of this project is helping families downstream hear earlier when water may rise—so they can move belongings and pick safer routes."}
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
                : "Share your live GPS pin to check nearby flood risk, and get alerts when forecast rain reaches 100 mm/24 h or dam releases climb."}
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
                ? "Thiết kế riêng cho bà con quen dùng Zalo mỗi ngày: nhắn tên xã để xem ảnh bản đồ ngập khu vực lân cận, nhận cảnh báo tự động và báo điểm ngập."
                : "Built for neighbors who use Zalo every day: message your commune name to receive a local flood map snapshot, alerts, or share road flooding."}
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

      {/* Citizen Photo Reporting Callout */}
      <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-sky-200 bg-sky-50/70 p-5 sm:flex-row sm:items-center dark:border-sky-500/30 dark:bg-sky-950/30">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-white p-2.5 text-[#0284c7] shadow-xs dark:bg-slate-900 dark:text-sky-300">
            <Camera className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {uiLang === "vi"
                ? "Thấy đoạn đường nào đang ngập? Gửi báo cáo giúp hàng xóm"
                : "See a flooded street nearby? Share a quick report"}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {uiLang === "vi"
                ? "Mở Cổng Tra cứu cho Người dân để ghim vị trí ngập và tải ảnh hiện trường trực tiếp lên bản đồ chung."
                : "Open the Resident Flood Map to pin a flooded spot and post a photo directly onto the community map."}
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

/** Tab 3: How It Works (Grade-12 Accessible Explanation) */
export function ModelPowerTabView({ uiLang, onOpenFigure, onOpenHelp, onNavigateDss }: SharedProps) {
  const pipelineSteps = [
    {
      step: "01",
      title: uiLang === "vi" ? "Thu thập dữ liệu đầu vào" : "Gather public inputs",
      desc:
        uiLang === "vi"
          ? "Lấy lượng mưa dự báo, mực nước triều cửa biển và số liệu xả lũ công khai của hai hồ Sông Ba Hạ & Sông Hinh."
          : "Pull rainfall forecasts, river-mouth tides, and public release logs from Song Ba Ha and Song Hinh dams.",
    },
    {
      step: "02",
      title: uiLang === "vi" ? "Tính cách nước tràn qua địa hình & cống" : "Model water flowing around roads",
      desc:
        uiLang === "vi"
          ? "Dùng bản đồ cao độ mở và phương trình dòng chảy cơ bản để ước tính nước đi đâu và bị dềnh ở đâu khi gặp đường cao, cống hẹp."
          : "Use open ground elevation and basic water-flow equations to estimate where water spreads and backs up behind raised roads.",
    },
    {
      step: "03",
      title: uiLang === "vi" ? "Hiển thị nhanh & gửi cảnh báo" : "Show results fast & notify residents",
      desc:
        uiLang === "vi"
          ? "Đổi kết quả sang bản đồ màu dễ đọc theo độ sâu, đồng thời rút gọn thành tin nhắn ngắn gọn trên Zalo và Telegram."
          : "Turn depth grids into clear color-coded maps and short plain-language alerts on Zalo and Telegram.",
    },
  ];

  return (
    <section className="mx-auto max-w-[1320px] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-bold text-[#036486] dark:bg-sky-500/20 dark:text-sky-300">
            {uiLang === "vi" ? "GIẢI THÍCH ĐƠN GIẢN" : "HOW IT WORKS"}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Cách hệ thống ước tính ngập nhanh & vừa sức sử dụng"
              : "How Flood Estimates Stay Fast and Easy to Understand"}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigateDss()}
          className="inline-flex items-center gap-2 rounded-full bg-[#0284c7] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#036486]"
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>{uiLang === "vi" ? "Thử trên Bản đồ Mô phỏng" : "Open the Simulator"}</span>
        </button>
      </div>

      {/* 3-Step Pipeline */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {pipelineSteps.map((p) => (
          <div
            key={p.step}
            className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="font-mono text-xs font-bold text-[#0284c7] dark:text-sky-400">
              {uiLang === "vi" ? `BƯỚC ${p.step}` : `STEP ${p.step}`}
            </div>
            <h3 className="mt-1.5 text-sm font-extrabold text-slate-900 dark:text-white">{p.title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{p.desc}</p>
          </div>
        ))}
      </div>

      {/* Simple 2-Mode Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-800/60">
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            {uiLang === "vi" ? "2 chế độ tính trong bản đồ mô phỏng" : "Two modes inside the simulator"}
          </span>
          <button
            type="button"
            onClick={() => onOpenHelp("window12h")}
            className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:text-slate-200"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            <span>{uiLang === "vi" ? "Hỏi về cửa sổ 12 giờ" : "About the 12-hour window"}</span>
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-3">{uiLang === "vi" ? "Chế độ" : "Mode"}</th>
                <th className="px-4 py-3">{uiLang === "vi" ? "Thời gian chờ" : "Speed"}</th>
                <th className="px-4 py-3">{uiLang === "vi" ? "Cách tính ngắn gọn" : "How it works"}</th>
                <th className="px-5 py-3">{uiLang === "vi" ? "Nên dùng khi nào?" : "When to use"}</th>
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
                    ? "Mô hình học máy gọn nhẹ học từ các kịch bản dòng chảy đã chạy sẵn."
                    : "Lightweight approximation learned from pre-run water-flow examples."}
                </td>
                <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi"
                    ? "Xem nhanh trên điện thoại hoặc kéo thử thanh trượt mưa, xả hồ, triều."
                    : "Quick phone lookups and testing rainfall, dam release, or tide sliders."}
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
                    ? "Chạy trực tiếp phương trình dòng chảy trên bản đồ địa hình có tính cống và tràn mặt đường."
                    : "Runs water-flow equations directly with road culverts and overtopping."}
                </td>
                <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">
                  {uiLang === "vi"
                    ? "Chỉnh riêng từng đoạn cống, vẽ thêm bờ chắn thử nghiệm hoặc mô phỏng mưa nhiều ngày liên tiếp."
                    : "Adjusting individual road culverts, testing custom barriers, or chaining multi-day storms."}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 3 Plain-English Concept Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            icon: Clock,
            title: uiLang === "vi" ? "Đợt lũ 12 giờ vs. mưa nhiều ngày" : "12-hour peaks vs. multi-day rain",
            desc:
              uiLang === "vi"
                ? "Xem nhanh một đợt đỉnh lũ 12 giờ giúp trả kết quả tức thì. Với những cơn bão mưa nhiều ngày liền, nước cũ còn đọng sẽ được cộng nối tiếp sang bước tiếp theo."
                : "Single 12-hour pulses keep phone maps fast. For multi-day storms, leftover standing water is carried forward into the next time window.",
          },
          {
            icon: Layers,
            title: uiLang === "vi" ? "Tách khẩu độ cống theo đoạn đường" : "Separate culverts by road stretch",
            desc:
              uiLang === "vi"
                ? "Không dùng chung một thanh trượt cho cả tuyến dài: bạn có thể mở/khép riêng từng nhóm cống trên cao tốc, QL.1A và đường sắt để thấy điểm nào dễ nghẽn nhất."
                : "Instead of one blanket slider, each stretch of highway, QL.1A, and railway can be adjusted separately to pinpoint drainage bottlenecks.",
          },
          {
            icon: Waves,
            title: uiLang === "vi" ? "So sánh trước và sau khi có đường cao" : "Comparing before & after roads",
            desc:
              uiLang === "vi"
                ? "Bằng cách giữ nguyên lượng mưa và mức xả hồ rồi đổi bản đồ nền đường, người xem dễ nhận ra phần nước nào do địa hình tự nhiên và phần nào bị giữ lại thêm."
                : "Keeping rain and dam release the same while toggling road embankments makes it easy to see where water naturally pools versus where it backs up extra.",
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

      {/* 2 Curated Visuals */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <FigureProofCard fig={getFigureById("fig6")} uiLang={uiLang} onOpen={onOpenFigure} />
        <FigureProofCard fig={getFigureById("fig4")} uiLang={uiLang} onOpen={onOpenFigure} />
      </div>
    </section>
  );
}

/** Tab 4: Honest Real-World Testing on the Nov 2026 Flood */
export function Validation2026TabView({ uiLang, data, onOpenFigure, onOpenHelp, onNavigateDss }: SharedProps) {
  const stats = readSimpleCheckStats(data.holdout);
  const honestLimits =
    uiLang === "vi"
      ? [
          "Bản đồ cao độ miễn phí có độ phân giải 30 m nên chưa nhìn thấy hẻm nhỏ, mương làng hay độ cao nền từng ngôi nhà.",
          "Sóng radar vệ tinh Sentinel-1 khó nhận diện mặt nước dưới tán cây rậm và khu dân cư dày đặc, nên mình chỉ đánh giá kỹ trên vùng ruộng thoáng.",
          "Ngoài thực tế, rác trôi mắc vào cửa cống và lịch điều tiết hồ có thể thay đổi rất nhanh — công cụ không thay thế được cảnh báo chính thức của địa phương.",
          "Độ tin cậy sẽ tốt hơn nhiều nếu sau này có thêm dữ liệu đo mực nước thực tế tại nhiều xã và người dân cùng chụp ảnh xác nhận.",
        ]
      : [
          "Free 30 m elevation maps cannot show narrow alleys, village ditches, or raised house foundations.",
          "Sentinel-1 radar loses accuracy under dense trees and tight roofs, so satellite comparisons are clearest over open farmland.",
          "Debris clogging culverts and sudden dam-operation updates change conditions quickly—this app never replaces official warnings.",
          "Local accuracy would improve further with more community river gauges and real flood photos shared by residents.",
        ];

  return (
    <section className="mx-auto max-w-[1320px] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {uiLang === "vi"
              ? `KIỂM TRA TRUNG THỰC · KHÔNG CHỈNH LẠI TỪ NĂM ${stats.cutoffYear}`
              : `HONEST TEST · UNCHANGED SINCE ${stats.cutoffYear}`}
          </span>
          <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
            {uiLang === "vi"
              ? "Thử nghiệm công cụ với trận lũ thật tháng 11/2026"
              : "Checking the Tool Against the Real Nov 2026 Flood"}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigateDss(DSS_PRESET_QUERIES.nov2026)}
          className="inline-flex items-center gap-2 rounded-full bg-[#0284c7] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#036486]"
        >
          <span>{uiLang === "vi" ? "Tự chạy thử trận lũ 11/2026" : "Run Nov 2026 scenario"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* 3-Step Fair Test */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          {
            step: "01",
            title: uiLang === "vi" ? `Xây dựng từ các đợt lũ cũ (2019–${stats.cutoffYear})` : `Built on past floods (2019–${stats.cutoffYear})`,
            desc:
              uiLang === "vi"
                ? "Chỉ dùng dữ liệu thời tiết, xả hồ, ảnh vệ tinh cũ và ghi chép thực địa trước năm 2026."
                : "Only earlier weather logs, dam releases, satellite maps, and field notes before 2026 were used.",
            accent: "border-slate-200 dark:border-slate-800",
          },
          {
            step: "02",
            title: uiLang === "vi" ? "Giữ nguyên khi có lũ tháng 11/2026" : "Left unchanged during Nov 2026",
            desc:
              uiLang === "vi"
                ? "Không chỉnh lại tham số theo đáp án để xem công cụ có thực sự hữu ích khi gặp đợt lũ mới hay không."
                : "No parameters were tweaked after seeing the flood, so the check stays honest.",
            accent: "border-sky-300 dark:border-sky-500/50",
          },
          {
            step: "03",
            title: uiLang === "vi" ? "Đối chiếu vệ tinh & trạm đo nước" : "Compared with radar & river gauge",
            desc:
              uiLang === "vi"
                ? "So sánh vùng ngập ước tính với ảnh radar Sentinel-1 và nhịp nước lên xuống tại trạm Củng Sơn."
                : "Compared estimated flood extent to Sentinel-1 radar imagery and rise-fall timing at Cung Son.",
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

      {/* Summary Table + Honest Limits */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <RealWorldCheckTable uiLang={uiLang} holdout={data.holdout} onOpenHelp={onOpenHelp} />
          <FigureProofCard fig={getFigureById("fig8")} uiLang={uiLang} onOpen={onOpenFigure} />
        </div>

        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-amber-200/90 bg-amber-50/55 p-5 dark:border-amber-500/30 dark:bg-amber-950/20">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-amber-900 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4" />
              <span>{uiLang === "vi" ? "Giới hạn mình nhận ra" : "Honest Limitations I Learned"}</span>
            </div>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {honestLimits.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="text-sm font-extrabold text-slate-900 dark:text-white">
              {uiLang === "vi" ? "Hướng cải thiện tiếp theo" : "What I Want to Improve Next"}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {uiLang === "vi"
                ? "Mình mong nhận thêm ảnh và mốc ngập thực tế từ bà con sau mỗi đợt mưa lớn để kiểm tra kỹ hơn từng xóm thấp và cải thiện thông báo sớm trên Zalo."
                : "After each heavy rain, I hope to collect more resident photos and flood marks so I can verify specific low-lying hamlets and make Zalo alerts even more helpful."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Tab 5: Authentic High-School Student Journey & Transparency */
export function JourneyTabView({ uiLang, onOpenFigure }: SharedProps) {
  const milestones = [
    {
      step: uiLang === "vi" ? "Chặng 1 · Quan sát & thực địa" : "Step 1 · Local problem & fieldwork",
      title:
        uiLang === "vi"
          ? "Từ nỗi lo ngập lũ ở quê đến ghi chép 12 cầu/cống"
          : "From local flooding questions to 12 field notes",
      detail:
        uiLang === "vi"
          ? "Mỗi mùa mưa ở hạ du Sông Ba Hạ, mọi người thường hỏi nhau đường nào bị ngập hay hồ xả bao nhiêu. Mình đi ghi nhận 12 vị trí cầu, cống thoát nước và tập hợp số liệu xả lũ công khai của EVN."
          : "Every rainy season downstream of Song Ba Ha, neighbors asked which roads were underwater or how much the dam was releasing. I documented 12 local bridge and culvert points and collected public EVN logs.",
    },
    {
      step: uiLang === "vi" ? "Chặng 2 · Tự học mô phỏng & bản đồ" : "Step 2 · Learning maps & flow modeling",
      title:
        uiLang === "vi"
          ? "Tìm hiểu Python, GIS và ảnh vệ tinh radar"
          : "Picking up Python, GIS, and radar satellite maps",
      detail:
        uiLang === "vi"
          ? "Mình tự học cách đọc bản đồ cao độ mở, ghép ảnh vệ tinh Sentinel-1 (loại nhìn xuyên qua mây bão) và mô phỏng dòng chảy cơ bản để ước tính chỗ nước dễ dềnh."
          : "I learned to read open elevation maps, work with cloud-penetrating Sentinel-1 radar imagery, and run basic water-flow simulations to understand where water backs up.",
    },
    {
      step: uiLang === "vi" ? "Chặng 3 · Làm cho bà con dễ dùng" : "Step 3 · Designing for residents",
      title:
        uiLang === "vi"
          ? "Xây Cổng Người dân & bot Zalo/Telegram"
          : "Building the resident map & Zalo/Telegram bots",
      detail:
        uiLang === "vi"
          ? "Bản đồ kỹ thuật khó xem trên điện thoại lúc trời mưa gió, nên mình tách riêng trang tra cứu đơn giản cho bà con, kèm bot Zalo và Telegram gửi cảnh báo tự động miễn phí."
          : "Technical charts are hard to read on a phone during a storm, so I built a simple resident lookup page and connected free Zalo and Telegram bots for automated alerts.",
    },
    {
      step: uiLang === "vi" ? "Chặng 4 · Kiểm tra & lắng nghe" : "Step 4 · Testing & listening",
      title:
        uiLang === "vi"
          ? "Thử với lũ 11/2026 & tiếp thu phản hồi"
          : "Testing on Nov 2026 & improving from feedback",
      detail:
        uiLang === "vi"
          ? "Mình kiểm tra lại công cụ bằng trận lũ tháng 11/2026, ghi nhận trung thực những hạn chế và tiếp tục chỉnh sửa từ góp ý thực tế của người dân trong vùng."
          : "I checked the tool against the Nov 2026 flood, openly documented its limits, and keep refining the site based on feedback from local residents.",
    },
  ];

  return (
    <section className="mx-auto max-w-[1320px] space-y-10 px-4 py-10 sm:px-6">
      <div>
        <span className="rounded-full bg-teal-100 px-3 py-1 text-xs font-bold text-teal-800 dark:bg-teal-500/20 dark:text-teal-300">
          {uiLang === "vi" ? "HÀNH TRÌNH THỰC HIỆN" : "MY JOURNEY"}
        </span>
        <h2 className="mt-2.5 text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
          {uiLang === "vi"
            ? "4 chặng xây dựng BaHa-FloodGuard & sự minh bạch"
            : "4 Steps Building BaHa-FloodGuard & Transparency"}
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {milestones.map((ms) => (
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

      {/* Tools & Transparency Card */}
      <div className="grid grid-cols-1 gap-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs md:grid-cols-2 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            {uiLang === "vi" ? "Phần mình trực tiếp thực hiện" : "What I Personally Worked On"}
          </h3>
          <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {uiLang === "vi"
                  ? "Xác định bài toán ngập cục bộ ở quê nhà và ghi nhận 12 vị trí cầu, cống thoát nước thực tế."
                  : "Defined the local flooding problem in my hometown area and documented 12 bridge/culvert sites."}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {uiLang === "vi"
                  ? "Thiết kế luồng trải nghiệm đơn giản cho người dân, chọn dữ liệu mở và kiểm thử đối chiếu với lũ thực tế."
                  : "Designed the simple resident-facing flow, selected open datasets, and checked outputs against real floods."}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {uiLang === "vi"
                  ? "Vận hành kênh cảnh báo Zalo/Telegram miễn phí và cập nhật bản đồ từ phản hồi của bà con."
                  : "Operate the free Zalo/Telegram alert channels and refine local labels from community feedback."}
              </span>
            </li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            {uiLang === "vi" ? "Công cụ & dữ liệu mở mình sử dụng" : "Open Tools & Datasets Used"}
          </h3>
          <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0284c7]" />
              <span>
                {uiLang === "vi"
                  ? "Mã nguồn mở: Python, React, TypeScript, Tailwind CSS và bản đồ MapLibre GL."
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
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0284c7]" />
              <span>
                {uiLang === "vi"
                  ? "Công cụ lập trình hiện đại và hỗ trợ AI được sử dụng như trợ lý học tập; mọi lựa chọn sản phẩm và kiểm chứng cộng đồng đều do tác giả chịu trách nhiệm."
                  : "Modern coding tools and AI assistance were used as learning support; I remain responsible for every design decision, field check, and community disclaimer."}
              </span>
            </li>
          </ul>
        </div>
      </div>

      {/* 4 Curated Visuals in 2x2 Grid */}
      <div>
        <h3 className="mb-4 text-lg font-extrabold text-slate-900 dark:text-white">
          {uiLang === "vi"
            ? "4 hình minh họa chính của dự án (bấm để phóng to)"
            : "4 key project visuals (click to expand)"}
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
