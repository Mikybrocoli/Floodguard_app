import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Globe,
  HelpCircle,
  MapPin,
  Moon,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import type { UiLang } from "../i18n";
import {
  getHoldout2026Validation,
  getMetadata,
  getPublicLiveStatus,
  getTelegramBotStatus,
  getZaloBotStatus,
} from "../services/api";
import type {
  Holdout2026ValidationReport,
  MetadataResponse,
  PublicLiveStatusResponse,
  TelegramBotStatus,
  UiTheme,
  ZaloBotStatus,
} from "../types/flood";
import { BrandLogoMark } from "./BrandLogo";
import { PhaoBahaMascot } from "./PhaoBahaMascot";
import {
  BotAndFiguresStrip,
  BotsTabView,
  HelpGlossaryModal,
  InteractiveShowcaseSection,
  JourneyTabView,
  ModelPowerTabView,
  ResilientFigureImage,
  Validation2026TabView,
} from "./home/HomeTabsContent";
import {
  DSS_PRESET_QUERIES,
  HOME_TABS,
  HOME_UI,
  getFigureById,
  type HomeTabId,
  type ProjectFigureMeta,
} from "./home/homeCopy";

interface Props {
  uiTheme: UiTheme;
  uiLang: UiLang;
  onChangeTheme: (theme: UiTheme) => void;
  onChangeLang: (lang: UiLang) => void;
  onSwitchToCitizen: () => void;
  onSwitchToDss: (presetQuery?: string) => void;
}

function CulvertSummaryTab({ uiLang, onOpenDss }: { uiLang: UiLang; onOpenDss: () => void }) {
  const vi = uiLang === "vi";
  const steps = vi
    ? [
        { title: "Chia cao tốc thành 4 đoạn", body: "Tuy An → Phú Hòa → Tây Hòa → Đông Hòa, mỗi đoạn có thể mở thêm cống riêng." },
        { title: "Thử nhiều mức mở cống", body: "Mô phỏng lại trận lũ lớn với từng cách mở khác nhau, giữ nguyên các điều kiện còn lại." },
        { title: "So sánh mức giảm dềnh nước", body: "Xem phương án nào làm mực nước dâng sau nền đường giảm nhiều nhất so với hiện trạng." },
      ]
    : [
        { title: "Split the expressway into 4 segments", body: "Tuy An → Phu Hoa → Tay Hoa → Dong Hoa; each segment can get extra culverts." },
        { title: "Try different openings", body: "Re-run the big flood with each option while keeping other conditions the same." },
        { title: "Compare backwater reduction", body: "See which option lowers the water piled up behind the embankment the most versus today." },
      ];
  return (
    <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl dark:text-white">
        {vi ? "Phương án mở cống dưới cao tốc" : "Culvert options under the expressway"}
      </h1>
      <p className="mt-4 text-base leading-relaxed text-slate-700 dark:text-slate-300">
        {vi
          ? "Nền đường cao tốc giống một bức tường thấp chắn ngang cánh đồng. Cống là những “cửa” cho nước đi qua. Giống như lỗ thoát của bồn rửa: lỗ càng nhỏ, nước càng đọng lại. Nhóm muốn biết: nếu mở thêm cống, nước đọng sau nền đường (hiệu ứng dềnh) có giảm không, và nên mở ở đoạn nào?"
          : "An expressway embankment acts like a low wall across the floodplain. Culverts are the “doors” letting water through. Like a sink drain: the smaller the hole, the more water backs up. We asked: if more culverts are opened, does the backed-up water drop, and which segment matters most?"}
      </p>
      <ol className="mt-8 grid gap-4 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-extrabold text-[#0284c7] dark:text-sky-400">{vi ? `Bước ${i + 1}` : `Step ${i + 1}`}</div>
            <div className="mt-1 font-bold text-slate-900 dark:text-white">{s.title}</div>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{s.body}</p>
          </li>
        ))}
      </ol>
      <div className="mt-8 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 dark:border-emerald-900 dark:bg-emerald-950/40">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
            {vi
              ? "Kết quả chính: mở thêm cống đúng chỗ giúp giảm dềnh nước ở phía thượng lưu, nhưng hiệu quả khác nhau giữa các đoạn — không phải cứ mở nhiều là tốt nhất. Vì vậy cần cân nhắc giữa lợi ích giảm ngập và chi phí xây dựng."
              : "Main finding: adding culverts in the right places lowers upstream backwater, but the benefit differs by segment — more openings are not always better. Flood reduction must be weighed against construction cost."}
          </p>
        </div>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        {vi
          ? "Lưu ý: đây là kết quả mô phỏng trên máy tính, chưa được kiểm chứng ngoài thực địa và không phải đề xuất thiết kế chính thức."
          : "Note: these are computer simulations, not yet field-verified, and not an official design proposal."}
      </p>
      <button
        type="button"
        onClick={onOpenDss}
        className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-[#036486] px-5 py-2 text-sm font-extrabold text-white shadow-sm transition hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
      >
        <span>{vi ? "Mở công cụ chi tiết trong Mô phỏng Δh" : "Open detailed tool in the Simulator"}</span>
        <ArrowRight className="h-4 w-4" />
      </button>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        {vi ? "Trong trang mô phỏng: mở Phân tích → tab “Mở cống & chi phí”." : "In the simulator: open Analytics → “Culverts & costs” tab."}
      </p>
    </section>
  );
}

export function ProjectHomeView({
  uiTheme,
  uiLang,
  onChangeTheme,
  onChangeLang,
  onSwitchToCitizen,
  onSwitchToDss,
}: Props) {
  const [activeTab, setActiveTab] = useState<HomeTabId>("overview");
  const [headerCompact, setHeaderCompact] = useState(false);
  const [scrollPct, setScrollPct] = useState(0);

  const [holdout, setHoldout] = useState<Holdout2026ValidationReport | null>(null);
  const [tgStatus, setTgStatus] = useState<TelegramBotStatus | null>(null);
  const [zaloStatus, setZaloStatus] = useState<ZaloBotStatus | null>(null);
  const [publicStatus, setPublicStatus] = useState<PublicLiveStatusResponse | null>(null);
  const [metadata, setMetadata] = useState<MetadataResponse | null>(null);
  const [refreshingBots, setRefreshingBots] = useState(false);

  const [lightboxFigure, setLightboxFigure] = useState<ProjectFigureMeta | null>(null);
  const [helpTopicId, setHelpTopicId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const botReqIdRef = useRef(0);

  const t = HOME_UI[uiLang];
  const citizenPreviewFig = getFigureById("fig1");
  const simulatorPreviewFig = getFigureById("fig2");

  const refreshBotStats = useCallback(() => {
    const reqId = ++botReqIdRef.current;
    setRefreshingBots(true);
    Promise.allSettled([getTelegramBotStatus(), getZaloBotStatus()])
      .then(([tgRes, zaloRes]) => {
        if (!mountedRef.current || reqId !== botReqIdRef.current) return;
        if (tgRes.status === "fulfilled") setTgStatus(tgRes.value);
        if (zaloRes.status === "fulfilled") setZaloStatus(zaloRes.value);
      })
      .finally(() => {
        if (mountedRef.current && reqId === botReqIdRef.current) {
          setRefreshingBots(false);
        }
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const ctrl = new AbortController();
    const applyIfMounted = <T,>(setter: (value: T) => void) => (value: T) => {
      if (!ctrl.signal.aborted && mountedRef.current) setter(value);
    };
    Promise.allSettled([
      getHoldout2026Validation(ctrl.signal).then(applyIfMounted(setHoldout)),
      getTelegramBotStatus().then(applyIfMounted(setTgStatus)),
      getZaloBotStatus().then(applyIfMounted(setZaloStatus)),
      getPublicLiveStatus(false).then(applyIfMounted(setPublicStatus)),
      getMetadata().then(applyIfMounted(setMetadata)),
    ]);
    const botTimer = window.setInterval(refreshBotStats, 60_000);
    return () => {
      mountedRef.current = false;
      ctrl.abort();
      window.clearInterval(botTimer);
    };
  }, [refreshBotStats]);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY || 0;
      setHeaderCompact(y > 56);
      const docH = document.documentElement.scrollHeight - window.innerHeight;
      setScrollPct(docH > 0 ? Math.min(100, Math.max(0, (y / docH) * 100)) : 0);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [activeTab]);

  useEffect(() => {
    if (!lightboxFigure && !helpTopicId) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxFigure(null);
        setHelpTopicId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [lightboxFigure, helpTopicId]);

  const selectTab = useCallback((next: HomeTabId) => {
    setActiveTab(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const evnQ = publicStatus?.live_conditions?.effective_discharge_m3s;
  const hoaThinhRain = publicStatus?.live_conditions?.stations?.find((s) => s.id === "Hoa_Thinh")?.rain_last_24h_mm;
  const bothBotsLoaded = Boolean(tgStatus && zaloStatus);
  const anyBotLoaded = Boolean(tgStatus || zaloStatus);
  const totalBotSubs = (tgStatus?.active_subscribers ?? 0) + (zaloStatus?.active_subscribers ?? 0);

  const botTickerPart = bothBotsLoaded
    ? uiLang === "vi"
      ? `${totalBotSubs} hộ đăng ký nhận tin`
      : `${totalBotSubs} residents subscribed`
    : anyBotLoaded
      ? uiLang === "vi"
        ? `${totalBotSubs}+ hộ đăng ký`
        : `${totalBotSubs}+ subscribed`
      : uiLang === "vi"
        ? "miễn phí qua Zalo & Telegram"
        : "free on Zalo & Telegram";

  const tickerText =
    uiLang === "vi"
      ? `Xả đập EVN hiện tại: ${evnQ != null ? `${Math.round(evnQ)} m³/s` : "đang cập nhật"} · Mưa 24h Hòa Thịnh: ${
          hoaThinhRain != null ? `${hoaThinhRain.toFixed(1).replace(".", ",")} mm` : "đang đo"
        } · Cảnh báo Zalo & Telegram: ${botTickerPart}`
      : `Current EVN release: ${evnQ != null ? `${Math.round(evnQ)} m³/s` : "updating"} · Hoa Thinh 24h rain: ${
          hoaThinhRain != null ? `${hoaThinhRain.toFixed(1)} mm` : "updating"
        } · Community alerts: ${botTickerPart}`;

  const heroSubtitle =
    uiLang === "vi"
      ? "Nền tảng bản đồ tương tác mô phỏng độ sâu ngập, phân tích hiệu ứng dềnh nước (Δh) qua các tuyến đường đắp cao & khẩu độ cống, đồng thời gửi cảnh báo tự động qua Zalo/Telegram cho cộng đồng hạ du Sông Ba Hạ (Phú Yên)."
      : "An interactive WebGIS platform that simulates local flood depth, isolates backwater rise (Δh) behind highway embankments and culverts, and delivers automated Zalo/Telegram flood alerts across the lower Song Ba Ha basin.";

  const dataBundle = {
    holdout,
    tgStatus,
    zaloStatus,
    publicStatus,
    metadata,
    refreshingBots,
    onRefreshBots: refreshBotStats,
  };

  const sharedTabProps = {
    uiLang,
    data: dataBundle,
    onOpenFigure: (fig: ProjectFigureMeta) => setLightboxFigure(fig),
    onOpenHelp: (topicId?: string) => setHelpTopicId(topicId ?? "backwater"),
    onNavigateCitizen: onSwitchToCitizen,
    onNavigateDss: onSwitchToDss,
    onSelectTab: selectTab,
  };

  const modelTabLabel = HOME_TABS.find((tab) => tab.id === "model")?.label[uiLang] ?? "";
  const botsTabLabel = HOME_TABS.find((tab) => tab.id === "bots")?.label[uiLang] ?? "";
  const validationTabLabel = HOME_TABS.find((tab) => tab.id === "validation2026")?.label[uiLang] ?? "";
  const journeyTabLabel = HOME_TABS.find((tab) => tab.id === "journey")?.label[uiLang] ?? "";

  return (
    <div className="min-h-screen bg-[#f6fafc] text-[#0f172a] antialiased dark:bg-slate-950 dark:text-slate-100">
      {/* 3-tier sticky header */}
      <header
        className={`sticky top-0 z-50 w-full transition-transform duration-200 ${
          headerCompact ? "-translate-y-[52px] shadow-md" : "shadow-xs"
        }`}
      >
        {/* Row 1: Brand + Live Telemetry Ticker + Utilities */}
        <div className="border-b border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950">
          <div className="mx-auto flex h-[52px] max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6">
            <button
              type="button"
              onClick={() => selectTab("overview")}
              title={uiLang === "vi" ? "Về đầu Trang chủ" : "Back to Overview top"}
              className="brand-home-btn shrink-0 gap-2.5 text-left"
            >
              <BrandLogoMark size={34} />
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-extrabold tracking-tight text-slate-900 sm:text-base dark:text-white">
                    BaHa<span className="text-[#0284c7] dark:text-sky-400">-FloodGuard</span>
                  </span>
                </div>
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.authorTag}</div>
              </div>
            </button>

            {/* Live Community Status Ticker */}
            <div className="hidden max-w-xl flex-1 overflow-hidden rounded-full border border-slate-200/80 bg-[#f0f6fa] px-3 py-1 lg:flex dark:border-slate-800 dark:bg-slate-900">
              <div className="home-ticker-track font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="mx-4 inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  {tickerText}
                </span>
                <span className="mx-4 inline-flex items-center gap-1.5" aria-hidden="true">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  {tickerText}
                </span>
              </div>
            </div>

            {/* Right Utility Actions */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => selectTab("bots")}
                className="hidden rounded-lg px-2 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100 hover:text-[#0284c7] xl:inline-flex dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Zalo &amp; Telegram
              </button>
              <button
                type="button"
                onClick={() => setHelpTopicId("backwater")}
                title={t.helpTitle}
                aria-label={t.helpTitle}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onChangeLang(uiLang === "vi" ? "en" : "vi")}
                aria-label="Language"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 font-mono text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{uiLang.toUpperCase()}</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTheme(uiTheme === "dark" ? "light" : "dark")}
                aria-label="Theme"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {uiTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={onSwitchToCitizen}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[#0284c7] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#036486]"
              >
                <span>{t.openGisNow}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Product-First Folder-Tab Navigation Bar */}
        <nav aria-label="Project sections" className="w-full bg-[#8dd8c5] dark:bg-[#103846]">
          <div className="mx-auto flex h-[44px] max-w-[1440px] items-end gap-1 overflow-x-auto px-3 sm:px-6">
            {HOME_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`relative shrink-0 whitespace-nowrap rounded-t-[10px] px-4 py-2 text-xs font-bold transition sm:px-5 sm:text-sm ${
                    isActive
                      ? "bg-white text-[#036486] shadow-xs dark:bg-slate-950 dark:text-sky-300"
                      : "text-slate-900/85 hover:bg-white/45 hover:text-[#036486] dark:text-slate-100/85 dark:hover:bg-white/10"
                  }`}
                >
                  {tab.label[uiLang]}
                  {tab.id === "bots" && anyBotLoaded && (
                    <span className="ml-1.5 rounded-full bg-emerald-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      {bothBotsLoaded ? totalBotSubs : `${totalBotSubs}+`}
                    </span>
                  )}
                </button>
              );
            })}

            {/* Quick Portal Switch Pills */}
            <div className="ml-auto hidden items-center gap-2 pb-1.5 md:flex">
              <button
                type="button"
                onClick={onSwitchToCitizen}
                className="rounded-full bg-[#0284c7] px-3 py-1 text-[11px] font-bold text-white transition hover:bg-[#036486]"
              >
                {uiLang === "vi" ? "Cổng Cộng đồng" : "Community Map"}
              </button>
              <button
                type="button"
                onClick={() => onSwitchToDss()}
                className="rounded-full bg-[#036486] px-3 py-1 text-[11px] font-bold text-white transition hover:bg-teal-800"
              >
                {uiLang === "vi" ? "Mô phỏng Δh →" : "Simulator →"}
              </button>
            </div>
          </div>
        </nav>

        {/* Row 3: Scroll-Progress Gradient Bar */}
        <div className="bg-white dark:bg-slate-950">
          <div className="h-[5px] w-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-gradient-to-r from-[#036486] via-[#0284c7] to-[#10b981] transition-[width] duration-100"
              style={{ width: `${Math.max(4, scrollPct)}%` }}
            />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main>
        {activeTab === "overview" && (
          <>
            {/* Hero + Balanced Dual Portal Cards */}
            <section className="relative overflow-hidden bg-gradient-to-b from-[#f6fafc] via-[#eef7fa] to-[#e9f5f3] py-12 sm:py-16 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-[8%] top-12 h-7 w-7 rounded-full bg-teal-300/35 blur-[1px]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-[10%] top-20 h-9 w-9 rounded-full bg-sky-300/35 blur-[1px]"
              />

              <div className="relative mx-auto max-w-[1320px] px-4 sm:px-6">
                <div className="mx-auto max-w-3xl text-center">
                  <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-5xl sm:leading-[1.18] dark:text-white">
                    {t.heroLine1Prefix}{" "}
                    <span className="inline-block -rotate-[0.6deg] rounded-xl bg-[#036486] px-3.5 py-0.5 text-white shadow-sm dark:bg-sky-600">
                      {t.heroLine1Mark}
                    </span>
                    <br />
                    <span className="mt-2 inline-block rotate-[0.4deg] rounded-xl bg-[#0d9488] px-4 py-0.5 text-white shadow-sm dark:bg-teal-600">
                      {t.heroLine2Mark}
                    </span>
                  </h1>
                  <p className="mx-auto mt-5 max-w-2xl text-sm font-medium leading-relaxed text-slate-700 sm:text-base dark:text-slate-300">
                    {heroSubtitle}
                  </p>
                </div>

                {/* Balanced 50/50 Dual Portal Cards */}
                <div className="mt-10 grid grid-cols-1 gap-7 lg:grid-cols-2">
                  {/* LEFT CARD: Community Flood Map (/citizen) */}
                  <div className="group relative flex flex-col overflow-hidden rounded-[28px] border-[2.5px] border-[#0284c7] bg-white shadow-[0_22px_44px_-14px_rgba(3,100,134,0.22)] transition-all hover:-translate-y-1 dark:border-sky-500/80 dark:bg-slate-900">
                    <div className="flex items-center justify-between bg-[#e6f3f9] px-5 py-3.5 transition-colors duration-300 group-hover:bg-[#0284c7] group-hover:text-white dark:bg-sky-950/60 dark:group-hover:bg-sky-600">
                      <div className="flex items-center gap-2 text-base font-extrabold text-[#036486] group-hover:text-white dark:text-sky-300">
                        <MapPin className="h-5 w-5" />
                        <span>{t.citizenCardTitle}</span>
                      </div>
                      <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                        {t.citizenCardTag}
                      </span>
                    </div>

                    <div className="relative h-[265px] overflow-hidden bg-slate-100 sm:h-[290px] dark:bg-slate-950">
                      <ResilientFigureImage
                        src={citizenPreviewFig.thumbUrl}
                        fallbackSrc={citizenPreviewFig.url}
                        alt={citizenPreviewFig.title[uiLang]}
                        code={citizenPreviewFig.code}
                        uiLang={uiLang}
                        loading="eager"
                        className="h-full w-full object-cover object-center opacity-95 transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/40 via-transparent to-slate-950/10" />

                      <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-bold text-slate-800 shadow-md backdrop-blur-xs dark:bg-slate-900/90 dark:text-slate-100">
                        <Compass className="h-3.5 w-3.5 text-[#0284c7]" />
                        <span>{uiLang === "vi" ? "Tra cứu GPS & báo ngập" : "GPS lookup & reports"}</span>
                      </div>

                      <div className="absolute bottom-4 right-4 flex items-center gap-2 rounded-2xl border border-sky-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-xs dark:border-sky-500/40 dark:bg-slate-900/95">
                        <PhaoBahaMascot className="h-10 w-10" calm />
                        <div className="leading-tight">
                          <div className="text-xs font-extrabold text-[#036486] dark:text-sky-300">Phao BaHa</div>
                          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            {uiLang === "vi" ? "Hướng dẫn từng bước" : "Step-by-step guide"}
                          </div>
                        </div>
                      </div>

                      <div className="pointer-events-none absolute inset-0 flex flex-col justify-center bg-white/92 px-6 opacity-0 backdrop-blur-md transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 dark:bg-slate-900/94">
                        <div className="text-xs font-extrabold uppercase tracking-wider text-[#0284c7] dark:text-sky-400">
                          {uiLang === "vi" ? "Tính năng cổng cộng đồng" : "Community Portal Features"}
                        </div>
                        <ul className="mt-3 space-y-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {t.citizenBullets.map((b) => (
                            <li key={b} className="flex items-start gap-2.5">
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <ul className="space-y-1.5 border-t border-slate-100 bg-slate-50/70 px-5 py-3 text-xs text-slate-700 lg:hidden dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                      {t.citizenBullets.map((b) => (
                        <li key={b} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{t.citizenCardFoot}</span>
                      <button
                        type="button"
                        onClick={onSwitchToCitizen}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0284c7] px-5 py-2 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#036486]"
                      >
                        <span>{t.citizenCardCta}</span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* RIGHT CARD: Flood & Backwater Simulator (/dss) */}
                  <div className="group relative flex flex-col overflow-hidden rounded-[28px] border-[2.5px] border-[#036486] bg-white shadow-[0_22px_44px_-14px_rgba(3,100,134,0.22)] transition-all hover:-translate-y-1 dark:border-teal-400/80 dark:bg-slate-900">
                    <div className="flex items-center justify-between bg-[#e0f2f1] px-5 py-3.5 transition-colors duration-300 group-hover:bg-[#036486] group-hover:text-white dark:bg-teal-950/60 dark:group-hover:bg-teal-600">
                      <div className="flex items-center gap-2 text-base font-extrabold text-[#036486] group-hover:text-white dark:text-teal-300">
                        <SlidersHorizontal className="h-5 w-5" />
                        <span>{t.dssCardTitle}</span>
                      </div>
                      <span className="rounded-full bg-[#036486] px-2.5 py-0.5 text-[11px] font-bold text-white">
                        {t.dssCardTag}
                      </span>
                    </div>

                    <div className="relative h-[265px] overflow-hidden bg-slate-100 sm:h-[290px] dark:bg-slate-950">
                      <ResilientFigureImage
                        src={simulatorPreviewFig.thumbUrl}
                        fallbackSrc={simulatorPreviewFig.url}
                        alt={simulatorPreviewFig.title[uiLang]}
                        code={simulatorPreviewFig.code}
                        uiLang={uiLang}
                        loading="eager"
                        className="h-full w-full object-cover object-center opacity-95 transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/40 via-transparent to-slate-950/10" />

                      <div className="absolute left-4 top-4 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-white/95 px-3 py-1 text-[11px] font-bold text-[#036486] shadow-xs">
                          {uiLang === "vi" ? "Phân tích Δh" : "Backwater Δh"}
                        </span>
                        <span className="rounded-full bg-slate-900/85 px-3 py-1 text-[11px] font-bold text-white shadow-xs">
                          {uiLang === "vi" ? "Khẩu độ cống" : "Culvert Control"}
                        </span>
                      </div>

                      <div className="pointer-events-none absolute inset-0 flex flex-col justify-center bg-white/92 px-6 opacity-0 backdrop-blur-md transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 dark:bg-slate-900/94">
                        <div className="text-xs font-extrabold uppercase tracking-wider text-[#036486] dark:text-teal-300">
                          {uiLang === "vi" ? "Phân tích & mô phỏng kịch bản" : "Simulation & Backwater Tools"}
                        </div>
                        <ul className="mt-3 space-y-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {t.dssBullets.map((b) => (
                            <li key={b} className="flex items-start gap-2.5">
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0284c7] dark:text-sky-400" />
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <ul className="space-y-1.5 border-t border-slate-100 bg-slate-50/70 px-5 py-3 text-xs text-slate-700 lg:hidden dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                      {t.dssBullets.map((b) => (
                        <li key={b} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0284c7] dark:text-sky-400" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-200/80 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSwitchToDss(DSS_PRESET_QUERIES.nov2026)}
                          className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 dark:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          {t.try2026}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSwitchToDss(DSS_PRESET_QUERIES.nov2025)}
                          className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {t.try2025}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSwitchToDss()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#036486] px-5 py-2 text-sm font-extrabold text-white shadow-sm transition hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
                      >
                        <span>{t.dssCardCta}</span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Culvert options teaser (details in dedicated tab) */}
            <section id="culvert-optimization" className="mx-auto max-w-7xl px-4 pt-10 sm:px-6 lg:px-8">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-200 bg-sky-50/70 p-5 dark:border-sky-900 dark:bg-sky-950/40">
                <div className="max-w-2xl">
                  <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    {uiLang === "vi" ? "Mở rộng cống có giúp nước rút nhanh hơn?" : "Can wider culverts help floodwater drain faster?"}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    {uiLang === "vi"
                      ? "Nhóm thử mô phỏng việc mở thêm cống dưới cao tốc CT.01 theo từng đoạn để xem nơi nào giảm dềnh nước rõ nhất."
                      : "We simulated adding culvert openings under the CT.01 expressway, segment by segment, to see where backwater drops most."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectTab("culverts")}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0284c7] px-5 py-2 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#036486]"
                >
                  <span>{uiLang === "vi" ? "Xem phương án mở cống" : "See culvert options"}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>

            {/* Interactive 4-Capability Showcase */}
            <InteractiveShowcaseSection {...sharedTabProps} />

            {/* Community Alert Hub + Core Question & Key Visuals */}
            <BotAndFiguresStrip {...sharedTabProps} />
          </>
        )}

        {activeTab === "model" && <ModelPowerTabView {...sharedTabProps} />}
        {activeTab === "culverts" && <CulvertSummaryTab uiLang={uiLang} onOpenDss={() => onSwitchToDss()} />}
        {activeTab === "validation2026" && <Validation2026TabView {...sharedTabProps} />}
        {activeTab === "bots" && <BotsTabView {...sharedTabProps} />}
        {activeTab === "journey" && <JourneyTabView {...sharedTabProps} />}
      </main>

      {/* Clean 3-Column Footer */}
      <footer className="border-t border-slate-200/90 bg-white py-10 dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-8 px-4 sm:px-6 md:grid-cols-3">
          <div>
            <div className="flex items-center gap-2">
              <BrandLogoMark size={28} />
              <span className="text-sm font-extrabold text-slate-900 dark:text-white">BaHa-FloodGuard</span>
            </div>
            <div className="mt-1.5 text-xs font-bold text-[#036486] dark:text-sky-400">{t.authorTag}</div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{t.footerNote}</p>
          </div>
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wide text-slate-900 dark:text-white">
              {t.footerNavTitle}
            </div>
            <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              <li>
                <button type="button" onClick={onSwitchToCitizen} className="hover:text-[#0284c7] hover:underline">
                  {t.citizenCardTitle}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onSwitchToDss()} className="hover:text-[#0284c7] hover:underline">
                  {t.dssCardTitle}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => selectTab("model")} className="hover:text-[#0284c7] hover:underline">
                  {modelTabLabel}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => selectTab("validation2026")} className="hover:text-[#0284c7] hover:underline">
                  {validationTabLabel}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => selectTab("bots")} className="hover:text-[#0284c7] hover:underline">
                  {botsTabLabel}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => selectTab("journey")} className="hover:text-[#0284c7] hover:underline">
                  {journeyTabLabel}
                </button>
              </li>
            </ul>
          </div>
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wide text-slate-900 dark:text-white">
              {t.footerSourcesTitle}
            </div>
            <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              <li>
                {uiLang === "vi"
                  ? "Số liệu xả hồ công khai EVN — Sông Ba Hạ & Sông Hinh"
                  : "Public EVN dam releases — Song Ba Ha & Song Hinh"}
              </li>
              <li>
                {uiLang === "vi"
                  ? "Dự báo mưa, triều & dòng chảy mở Open-Meteo"
                  : "Open-Meteo rain, tide & river forecasts"}
              </li>
              <li>
                {uiLang === "vi"
                  ? "Ảnh vệ tinh radar & cao độ mở ESA Copernicus"
                  : "ESA Copernicus open radar imagery & elevation"}
              </li>
              <li>
                {uiLang === "vi"
                  ? "Bản đồ đường sá OpenStreetMap & khảo sát thực địa"
                  : "OpenStreetMap roads & local field notes"}
              </li>
            </ul>
          </div>
        </div>
      </footer>

      {/* Image Lightbox Modal */}
      {lightboxFigure && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={() => setLightboxFigure(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lightboxFigure.title[uiLang]}
            className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-slate-700 bg-white shadow-2xl dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="min-w-0">
                <span className="rounded bg-sky-100 px-2 py-0.5 font-mono text-xs font-bold text-[#036486] dark:bg-sky-500/20 dark:text-sky-300">
                  {lightboxFigure.code}
                </span>
                <h3 className="mt-1 truncate text-sm font-extrabold text-slate-900 dark:text-white">
                  {lightboxFigure.title[uiLang]}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLightboxFigure(null)}
                aria-label="Close"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative flex-1 overflow-auto bg-slate-50 p-4 dark:bg-slate-950">
              <ResilientFigureImage
                src={lightboxFigure.url}
                fallbackSrc={lightboxFigure.thumbUrl}
                alt={lightboxFigure.title[uiLang]}
                code={lightboxFigure.code}
                uiLang={uiLang}
                loading="eager"
                allowRetryButton
                className="mx-auto max-h-[72vh] w-auto rounded-xl border border-slate-200 bg-white object-contain shadow-sm"
              />
            </div>
            <div className="border-t border-slate-200 bg-white px-5 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <p className="font-medium">{lightboxFigure.caption[uiLang]}</p>
            </div>
          </div>
        </div>
      )}

      {/* Plain-English Help Modal */}
      <HelpGlossaryModal
        uiLang={uiLang}
        openTopicId={helpTopicId}
        onClose={() => setHelpTopicId(null)}
      />
    </div>
  );
}
