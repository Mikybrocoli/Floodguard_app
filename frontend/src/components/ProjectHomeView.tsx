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
  Validation2026TabView,
  extractHoldoutNumbers,
} from "./home/HomeTabsContent";
import {
  DSS_PRESET_QUERIES,
  HOME_TABS,
  HOME_UI,
  type HomeTabId,
  type Q1FigureMeta,
} from "./home/homeCopy";

interface Props {
  uiTheme: UiTheme;
  uiLang: UiLang;
  onChangeTheme: (theme: UiTheme) => void;
  onChangeLang: (lang: UiLang) => void;
  onSwitchToCitizen: () => void;
  onSwitchToDss: (presetQuery?: string) => void;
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

  const [lightboxFigure, setLightboxFigure] = useState<Q1FigureMeta | null>(null);
  const [helpTopicId, setHelpTopicId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const botReqIdRef = useRef(0);

  const t = HOME_UI[uiLang];
  const m = extractHoldoutNumbers(holdout);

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
    Promise.allSettled([
      getHoldout2026Validation(ctrl.signal),
      getTelegramBotStatus(),
      getZaloBotStatus(),
      getPublicLiveStatus(false),
      getMetadata(),
    ]).then(([hRes, tgRes, zaloRes, pubRes, metaRes]) => {
      if (ctrl.signal.aborted || !mountedRef.current) return;
      if (hRes.status === "fulfilled") setHoldout(hRes.value);
      if (tgRes.status === "fulfilled") setTgStatus(tgRes.value);
      if (zaloRes.status === "fulfilled") setZaloStatus(zaloRes.value);
      if (pubRes.status === "fulfilled") setPublicStatus(pubRes.value);
      if (metaRes.status === "fulfilled") setMetadata(metaRes.value);
    });
    const botTimer = window.setInterval(refreshBotStats, 60_000);
    return () => {
      mountedRef.current = false;
      ctrl.abort();
      window.clearInterval(botTimer);
    };
  }, [refreshBotStats]);

  // YouPass signature: compact Row 1 on scroll + live reading progress bar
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

  // Lock background scroll & close modal on Escape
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
  const warmPctStr = Number.isFinite(m.warmAgreePct)
    ? uiLang === "vi"
      ? m.warmAgreePct.toFixed(1).replace(".", ",")
      : m.warmAgreePct.toFixed(1)
    : "—";

  const botTickerPart = bothBotsLoaded
    ? uiLang === "vi"
      ? `${totalBotSubs} hộ đăng ký`
      : `${totalBotSubs} subscribers`
    : anyBotLoaded
      ? uiLang === "vi"
        ? `${totalBotSubs}+ hộ (1 kênh)`
        : `${totalBotSubs}+ (1 channel)`
      : uiLang === "vi"
        ? "Trực tuyến"
        : "Online";

  const tickerText =
    uiLang === "vi"
      ? `EVN SCADA Trực tuyến${evnQ != null ? ` (${Math.round(evnQ)} m³/s)` : ""} · Mưa 24h Hòa Thịnh: ${
          hoaThinhRain != null ? `${hoaThinhRain.toFixed(1).replace(".", ",")} mm` : "đang đo"
        } · Kiểm chứng độc lập Lũ 11/2026 khớp ${warmPctStr}% · Cộng đồng Bot Telegram & Zalo: ${botTickerPart}`
      : `EVN SCADA Live${evnQ != null ? ` (${Math.round(evnQ)} m³/s)` : ""} · Hoa Thinh 24h Rain: ${
          hoaThinhRain != null ? `${hoaThinhRain.toFixed(1)} mm` : "syncing"
        } · Nov 2026 Holdout Match ${warmPctStr}% · Telegram & Zalo Bots: ${botTickerPart}`;

  const heroSubtitle =
    uiLang === "vi"
      ? `Nền tảng WebGIS thủy lực – AI hạ du Sông Ba Hạ do Nguyễn Võ Quyền xây dựng: huấn luyện trên dữ liệu ≤ ${m.trainingCutoff}, kiểm chứng độc lập Lũ 11/2026 khớp ${warmPctStr}% diện tích ngập dài ngày, cảnh báo tự động tới từng hộ dân qua Telegram & Zalo.`
      : `Hydraulic–AI WebGIS platform for the lower Song Ba Ha floodplain built by Nguyen Vo Quyen: trained strictly on ≤ ${m.trainingCutoff} data, independently validated on the Nov 2026 flood (${warmPctStr}% continuous area match), with live Telegram & Zalo alerts.`;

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
    onOpenFigure: (fig: Q1FigureMeta) => setLightboxFigure(fig),
    onOpenHelp: (topicId?: string) => setHelpTopicId(topicId ?? "window12h"),
    onNavigateCitizen: onSwitchToCitizen,
    onNavigateDss: onSwitchToDss,
    onSelectTab: selectTab,
  };

  return (
    <div className="min-h-screen bg-[#f6fafc] text-[#0f172a] antialiased dark:bg-slate-950 dark:text-slate-100">
      {/* 1. 3-TIER STACKED STICKY FOLDER-TAB HEADER (YouPass exact signature, Ocean-Cerulean palette) */}
      <header
        className={`sticky top-0 z-50 w-full transition-transform duration-200 ${
          headerCompact ? "-translate-y-[52px] shadow-md" : "shadow-xs"
        }`}
      >
        {/* Row 1: Brand + Author + Live Basin Ticker + Utilities (52px) */}
        <div className="border-b border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950">
          <div className="mx-auto flex h-[52px] max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6">
            <button
              type="button"
              onClick={() => selectTab("overview")}
              title={uiLang === "vi" ? "Về đầu Trang chủ" : "Back to Home top"}
              className="brand-home-btn shrink-0 gap-2.5 text-left"
            >
              <BrandLogoMark size={34} />
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-extrabold tracking-tight text-slate-900 sm:text-base dark:text-white">
                    BaHa<span className="text-[#0284c7] dark:text-sky-400">-FloodGuard</span>
                  </span>
                  <span className="rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#036486] dark:bg-sky-500/20 dark:text-sky-300">
                    v3.1
                  </span>
                </div>
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.authorTag}</div>
              </div>
            </button>

            {/* Live Basin Ticker */}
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
                Telegram & Zalo
              </button>
              <button
                type="button"
                onClick={() => setHelpTopicId("window12h")}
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
                onClick={() => onSwitchToDss()}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[#0284c7] px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#036486]"
              >
                <span>{t.openGisNow}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Full-Bleed Seafoam-Mint Folder-Tab Bar (44px) */}
        <nav
          aria-label="Project sections"
          className="w-full bg-[#8dd8c5] dark:bg-[#103846]"
        >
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

            {/* Quick GIS Switch Pills when scrolled */}
            <div className="ml-auto hidden items-center gap-2 pb-1.5 md:flex">
              <button
                type="button"
                onClick={onSwitchToCitizen}
                className="rounded-full bg-white/80 px-3 py-1 text-[11px] font-bold text-slate-800 transition hover:bg-white dark:bg-slate-900/80 dark:text-slate-100"
              >
                {uiLang === "vi" ? "GIS Người dân" : "Citizen GIS"}
              </button>
              <button
                type="button"
                onClick={() => onSwitchToDss()}
                className="rounded-full bg-[#036486] px-3 py-1 text-[11px] font-bold text-white transition hover:bg-sky-700"
              >
                {uiLang === "vi" ? "GIS Chuyên gia →" : "Expert DSS →"}
              </button>
            </div>
          </div>
        </nav>

        {/* Row 3: White Breathing Strip + Live Dynamic Scroll-Progress Gradient Bar */}
        <div className="bg-white dark:bg-slate-950">
          <div className="h-[5px] w-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-gradient-to-r from-[#036486] via-[#0284c7] to-[#10b981] transition-[width] duration-100"
              style={{ width: `${Math.max(4, scrollPct)}%` }}
            />
          </div>
        </div>
      </header>

      {/* MAIN CONTENT BY ACTIVE FOLDER TAB */}
      <main>
        {activeTab === "overview" && (
          <>
            {/* 2. HERO WITH BRUSHED HIGHLIGHT HEADLINE + 50/50 DUAL GIS GATEWAY CARDS */}
            <section className="relative overflow-hidden bg-gradient-to-b from-[#f6fafc] via-[#eef7fa] to-[#e9f5f3] py-12 sm:py-16 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
              {/* Subtle floating hydrological droplets */}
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

                {/* 50/50 Symmetrical Interactive Dual GIS Gateway Cards (YouPass hover frosted-glass reveal) */}
                <div className="mt-10 grid grid-cols-1 gap-7 lg:grid-cols-2">
                  {/* LEFT CARD: Citizen GIS (/citizen) */}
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

                    {/* Visual Citizen Map Preview Stage + Hover Glass Drawer */}
                    <div className="relative h-[265px] overflow-hidden bg-slate-100 sm:h-[290px] dark:bg-slate-950">
                      <img
                        src="/static/figures/Q1_Fig1_Study_Area_DEM_RTC.png"
                        alt="Citizen Flood Map Preview"
                        className="h-full w-full object-cover object-left opacity-90 transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/45 via-transparent to-slate-950/15" />

                      {/* Stylized live UI overlay badges */}
                      <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-bold text-slate-800 shadow-md backdrop-blur-xs dark:bg-slate-900/90 dark:text-slate-100">
                        <Compass className="h-3.5 w-3.5 text-[#0284c7]" />
                        <span>
                          {uiLang === "vi" ? "Xã Hòa Thịnh · Tra cứu GPS trực tuyến" : "Hoa Thinh · Live GPS Check"}
                        </span>
                      </div>

                      <div className="absolute bottom-4 right-4 flex items-center gap-2 rounded-2xl border border-sky-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-xs dark:border-sky-500/40 dark:bg-slate-900/95">
                        <PhaoBahaMascot className="h-10 w-10" calm />
                        <div className="leading-tight">
                          <div className="text-xs font-extrabold text-[#036486] dark:text-sky-300">Phao BaHa</div>
                          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            {uiLang === "vi" ? "Trợ lý hướng dẫn 24/7" : "24/7 Guided Assistant"}
                          </div>
                        </div>
                      </div>

                      {/* YouPass Hover & Focus Frosted-Glass Reveal Overlay */}
                      <div className="pointer-events-none absolute inset-0 flex flex-col justify-center bg-white/92 px-6 opacity-0 backdrop-blur-md transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 dark:bg-slate-900/94">
                        <div className="text-xs font-extrabold uppercase tracking-wider text-[#0284c7] dark:text-sky-400">
                          {uiLang === "vi" ? "Tính năng Cổng Người dân" : "Citizen Portal Features"}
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

                    {/* Compact touch-friendly bullet summary visible on narrow/touch screens */}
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
                        className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#0284c7] bg-sky-50 px-5 py-2 text-sm font-extrabold text-[#036486] transition group-hover:bg-[#0284c7] group-hover:text-white dark:bg-sky-950/60 dark:text-sky-300 dark:group-hover:bg-sky-500 dark:group-hover:text-slate-950"
                      >
                        <span>{t.citizenCardCta}</span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* RIGHT CARD: Expert DSS (/dss) */}
                  <div className="group relative flex flex-col overflow-hidden rounded-[28px] border-[2.5px] border-[#036486] bg-white shadow-[0_22px_44px_-14px_rgba(3,100,134,0.22)] transition-all hover:-translate-y-1 dark:border-teal-400/80 dark:bg-slate-900">
                    <div className="flex items-center justify-between bg-[#e0f2f1] px-5 py-3.5 transition-colors duration-300 group-hover:bg-[#036486] group-hover:text-white dark:bg-teal-950/60 dark:group-hover:bg-teal-600">
                      <div className="flex items-center gap-2 text-base font-extrabold text-[#036486] group-hover:text-white dark:text-teal-300">
                        <SlidersHorizontal className="h-5 w-5" />
                        <span>{t.dssCardTitle}</span>
                      </div>
                      <span className="rounded-full bg-[#036486] px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                        {t.dssCardTag}
                      </span>
                    </div>

                    {/* Visual Expert DSS Preview Stage + Hover Glass Drawer */}
                    <div className="relative h-[265px] overflow-hidden bg-slate-100 sm:h-[290px] dark:bg-slate-950">
                      <img
                        src="/static/figures/Q1_Fig6_ThreeState_Counterfactual_and_Clogging.png"
                        alt="Expert DSS Flood Modeling Preview"
                        className="h-full w-full object-cover object-top opacity-95 transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/45 via-transparent to-slate-950/15" />

                      <div className="absolute left-4 top-4 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-slate-900/90 px-3 py-1 font-mono text-[11px] font-bold text-white">
                          S0 · S1 · S2
                        </span>
                        <span className="rounded-full bg-white/95 px-3 py-1 font-mono text-[11px] font-bold text-[#036486] shadow-xs">
                          CT.01 / QL.1A
                        </span>
                        <span className="rounded-full bg-emerald-600 px-3 py-1 font-mono text-[11px] font-bold text-white shadow-xs">
                          &lt; 280 ms · NSE {uiLang === "vi" ? "0,993" : "0.993"}
                        </span>
                      </div>

                      {/* YouPass Hover & Focus Frosted-Glass Reveal Overlay */}
                      <div className="pointer-events-none absolute inset-0 flex flex-col justify-center bg-white/92 px-6 opacity-0 backdrop-blur-md transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 dark:bg-slate-900/94">
                        <div className="text-xs font-extrabold uppercase tracking-wider text-[#036486] dark:text-teal-300">
                          {uiLang === "vi" ? "Tính năng Cổng Chuyên gia DSS" : "Expert DSS Capabilities"}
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

                    {/* Compact touch-friendly bullet summary visible on narrow/touch screens */}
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
                          className="rounded-full bg-emerald-50 px-3 py-1.5 font-mono text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 dark:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          {t.try2026}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSwitchToDss(DSS_PRESET_QUERIES.nov2025)}
                          className="rounded-full bg-slate-100 px-3 py-1.5 font-mono text-xs font-bold text-slate-700 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {t.try2025}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSwitchToDss()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0284c7] px-5 py-2 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#036486]"
                      >
                        <span>{t.dssCardCta}</span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* 3. INTERACTIVE 1/3 + 2/3 AUTO-ROTATING SHOWCASE (YouPass #section-2) */}
            <InteractiveShowcaseSection {...sharedTabProps} />

            {/* 4. COMMUNITY BOT LIVE COUNTERS + QR + CITED Q1 FIGURES */}
            <BotAndFiguresStrip {...sharedTabProps} />
          </>
        )}

        {activeTab === "model" && <ModelPowerTabView {...sharedTabProps} />}
        {activeTab === "validation2026" && <Validation2026TabView {...sharedTabProps} />}
        {activeTab === "journey" && <JourneyTabView {...sharedTabProps} />}
        {activeTab === "bots" && <BotsTabView {...sharedTabProps} />}
      </main>

      {/* CLEAN 3-COLUMN FOOTER */}
      <footer className="border-t border-slate-200/90 bg-white py-10 dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-8 px-4 sm:px-6 md:grid-cols-3">
          <div>
            <div className="flex items-center gap-2">
              <BrandLogoMark size={28} />
              <span className="text-sm font-extrabold text-slate-900 dark:text-white">BaHa-FloodGuard v3.1</span>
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
                <button type="button" onClick={() => selectTab("validation2026")} className="hover:text-[#0284c7] hover:underline">
                  {HOME_TABS[2].label[uiLang]}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => selectTab("bots")} className="hover:text-[#0284c7] hover:underline">
                  {HOME_TABS[4].label[uiLang]}
                </button>
              </li>
            </ul>
          </div>
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wide text-slate-900 dark:text-white">
              {t.footerSourcesTitle}
            </div>
            <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              <li>EVN SCADA — Sông Ba Hạ &amp; Sông Hinh</li>
              <li>Open-Meteo Forecast, Marine &amp; GloFAS</li>
              <li>ESA Copernicus Sentinel-1 RTC &amp; GLO-30 DEM</li>
              <li>OpenStreetMap &amp; ESA WorldCover v200</li>
            </ul>
          </div>
        </div>
      </footer>

      {/* 300-DPI Q1 FIGURE LIGHTBOX MODAL */}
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
                  {lightboxFigure.code} · 300 DPI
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
            <div className="flex-1 overflow-auto bg-slate-50 p-4 dark:bg-slate-950">
              <img
                src={lightboxFigure.url}
                alt={lightboxFigure.title[uiLang]}
                className="mx-auto max-h-[72vh] w-auto rounded-xl border border-slate-200 bg-white object-contain shadow-sm"
              />
            </div>
            <div className="border-t border-slate-200 bg-white px-5 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <p className="font-medium">{lightboxFigure.caption[uiLang]}</p>
            </div>
          </div>
        </div>
      )}

      {/* QUICK HELP GLOSSARY MODAL */}
      <HelpGlossaryModal
        uiLang={uiLang}
        openTopicId={helpTopicId}
        onClose={() => setHelpTopicId(null)}
      />
    </div>
  );
}
