import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  BellRing,
  ChevronDown,
  ChevronUp,
  Droplets,
  Globe,
  LocateFixed,
  Moon,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BrandLogoMark, BrandWordmark } from "./BrandLogo";
import type { UiLang } from "../i18n";
import {
  createIncident,
  getIncidents,
  getMetadata,
  getMonitoringStations,
  getPublicLiveStatus,
  getSpatialLayer,
  inspectPoint,
  searchLocationsNlp,
} from "../services/api";
import type {
  BasemapMode,
  FloodIncident,
  LocationSearchItem,
  MonitoringStationsResponse,
  PointInspectResponse,
  PublicLiveStatusResponse,
  SelectedMonitoringStation,
  UiTheme,
} from "../types/flood";
import { MapView } from "./MapView";
import { StationChartModal } from "./StationChartModal";

interface Props {
  uiTheme: UiTheme;
  uiLang: UiLang;
  basemapMode: BasemapMode;
  onChangeTheme: (theme: UiTheme) => void;
  onChangeLang: (lang: UiLang) => void;
  onChangeBasemap: (mode: BasemapMode) => void;
  onSwitchToDss: () => void;
}

function playCitizenChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const beep = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };
    beep(880, now, 0.22);
    beep(1175, now + 0.24, 0.3);
  } catch {
    // Ignore Web Audio restrictions
  }
}

export function CitizenView({
  uiTheme,
  uiLang,
  basemapMode,
  onChangeTheme,
  onChangeLang,
  onChangeBasemap,
  onSwitchToDss,
}: Props) {
  const locale = uiLang === "en" ? "en-US" : "vi-VN";
  const [publicStatus, setPublicStatus] = useState<PublicLiveStatusResponse | null>(null);
  const [monitoringStations, setMonitoringStations] = useState<MonitoringStationsResponse | null>(null);
  const [corridors, setCorridors] = useState<GeoJSON.FeatureCollection | null>(null);
  const [adminBoundaries, setAdminBoundaries] = useState<GeoJSON.FeatureCollection | null>(null);
  const [permanentWaterCorners, setPermanentWaterCorners] = useState<number[][] | undefined>(undefined);
  const [incidents, setIncidents] = useState<FloodIncident[]>([]);
  const [selectedStation, setSelectedStation] = useState<SelectedMonitoringStation | null>(null);

  const [panelOpen, setPanelOpen] = useState<boolean>(() =>
    window.matchMedia("(min-width: 768px)").matches
  );
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("baha_alert_audio_enabled") === "1";
    } catch {
      return false;
    }
  });
  const alertsRef = useRef<HTMLDivElement | null>(null);
  const lastAlertSigRef = useRef<string>("");

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<LocationSearchItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  const [flyToTarget, setFlyToTarget] = useState<{ lat: number; lon: number; zoom: number; seq: number } | null>(null);
  const [userLocation, setUserLocation] = useState<{ lat: number; lon: number; accuracy?: number } | null>(null);
  const [locatingUser, setLocatingUser] = useState(false);
  const [inspectedPoint, setInspectedPoint] = useState<PointInspectResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quick citizen flood report state
  const [reportFormOpen, setReportFormOpen] = useState(false);
  const [repLoc, setRepLoc] = useState("");
  const [repDepth, setRepDepth] = useState("0.35");
  const [repName, setRepName] = useState("");
  const [repDesc, setRepDesc] = useState("");
  const [repSubmitting, setRepSubmitting] = useState(false);
  const [repFeedback, setRepFeedback] = useState<string | null>(null);

  const loadData = useCallback((force = false) => {
    setRefreshing(true);
    return Promise.all([
      getPublicLiveStatus(force),
      getMonitoringStations(72),
      getIncidents(),
    ])
      .then(([pub, mon, inc]) => {
        setPublicStatus(pub);
        setMonitoringStations(mon);
        setIncidents(inc.items);
        setErrorMsg(null);
      })
      .catch((err: Error) => {
        setErrorMsg(err.message);
      })
      .finally(() => setRefreshing(false));
  }, []);

  useEffect(() => {
    loadData(false);
    Promise.all([
      getSpatialLayer("corridors"),
      getSpatialLayer("admin_boundaries"),
      getMetadata().catch(() => null),
    ])
      .then(([cor, adm, meta]) => {
        setCorridors(cor);
        setAdminBoundaries(adm);
        if (meta?.permanent_water_meta?.corners_lonlat?.length === 4) {
          setPermanentWaterCorners(meta.permanent_water_meta.corners_lonlat);
        } else if (meta?.mesh_corners_lonlat?.length === 4) {
          setPermanentWaterCorners(meta.mesh_corners_lonlat);
        }
      })
      .catch(() => {});

    const timer = window.setInterval(() => loadData(false), 60_000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  useEffect(() => {
    if (!alertsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (alertsRef.current && !alertsRef.current.contains(e.target as Node)) {
        setAlertsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAlertsOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [alertsOpen]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      searchLocationsNlp(q, 6, ctrl.signal)
        .then((res) => {
          setSearchResults(res.items);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 220);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [searchQuery]);

  const isOfficialLive = publicStatus?.mode === "LIVE_OFFICIAL";
  const evn = publicStatus?.live_conditions.evn_scada;
  const activeTel = publicStatus?.active_telemetry;
  const uncertainty = publicStatus?.uncertainty_summary;

  const alertItems: Array<{ id: string; severity: string; title: string; detail: string }> = [];
  if (isOfficialLive && activeTel) {
    alertItems.push({
      id: `tel-${activeTel.id}`,
      severity: "WARNING",
      title: uiLang === "vi" ? "Cảnh báo xả đập chính thức" : "Official Dam Release Alert",
      detail: `Q = ${activeTel.discharge_rate.toLocaleString(locale)} m³/s · ${activeTel.source_ref}`,
    });
  }
  if (publicStatus?.active_bulletin) {
    alertItems.push({
      id: `bul-${publicStatus.active_bulletin.id}`,
      severity: "INFO",
      title: publicStatus.active_bulletin.title,
      detail: publicStatus.active_bulletin.message,
    });
  }
  for (const sa of monitoringStations?.active_station_alerts ?? []) {
    alertItems.push({
      id: `st-${sa.station_id}-${sa.severity}`,
      severity: sa.severity,
      title: sa.name,
      detail: sa.message,
    });
  }
  const critInc = incidents.find((i) => i.status === "OPEN" && i.severity === "CRITICAL");
  if (critInc) {
    alertItems.push({
      id: `inc-${critInc.id}`,
      severity: "CRITICAL",
      title: critInc.location_name,
      detail: critInc.description,
    });
  }

  const critSig = alertItems
    .filter((i) => i.severity === "CRITICAL" || i.severity === "WARNING")
    .map((i) => i.id)
    .sort()
    .join("|");

  useEffect(() => {
    if (!critSig) {
      lastAlertSigRef.current = "";
      return;
    }
    if (lastAlertSigRef.current && critSig !== lastAlertSigRef.current && audioEnabled) {
      playCitizenChime();
    }
    lastAlertSigRef.current = critSig;
  }, [critSig, audioEnabled]);

  const handleInspect = useCallback(
    (lat: number, lon: number) => {
      if (!isOfficialLive || !activeTel) {
        setInspectedPoint({
          latitude_deg: lat,
          longitude_deg: lon,
          in_domain: lat >= 12.88 && lat <= 13.18 && lon >= 108.95 && lon <= 109.42,
          in_active_floodplain: false,
          ground_elev_m: 0,
          flood_depth_m: 0,
          baseline_depth_m: 0,
          water_surface_elev_m: 0,
          delta_h_m: 0,
          duration_hours: 0,
          extra_duration_hours: 0,
          signed_dist_ct01_km: 0,
          side_of_ct01: "WEST_UPSTREAM",
          risk_tier: "SAFE",
          advisory_vi:
            uiLang === "vi"
              ? "Đang ở chế độ Theo dõi nền (chưa có công điện xả lũ khẩn). Xem biểu đồ trạm đo hoặc báo cáo ngập nếu tại chỗ đang có nước."
              : "Background watch mode (no active emergency dam release dispatch). Check station charts or report flooding if observed locally.",
          nested_30m_available: false,
        });
        return;
      }
      setInspectLoading(true);
      inspectPoint(lat, lon, {
        discharge_rate: activeTel.discharge_rate,
        rainfall_24h: activeTel.rainfall_24h ?? 0,
        tide_level: activeTel.tide_level ?? 1.4,
        infra_state: "S2",
        compare_baseline: "S1",
        engine_mode: "lsg_hybrid",
        culvert_alpha: 0.06,
        retrofit_design_id: activeTel.use_field_verified_culverts ? "FIELD_VERIFIED" : null,
      })
        .then((res) => setInspectedPoint(res))
        .catch((err: Error) => setErrorMsg(err.message))
        .finally(() => setInspectLoading(false));
    },
    [isOfficialLive, activeTel, uiLang]
  );

  const handleLocateUser = () => {
    if (!navigator.geolocation) {
      setErrorMsg(uiLang === "vi" ? "Trình duyệt không hỗ trợ định vị GPS." : "Geolocation is not supported.");
      return;
    }
    setLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lon = Number(pos.coords.longitude.toFixed(5));
        setUserLocation({ lat, lon, accuracy: pos.coords.accuracy });
        setFlyToTarget((prev) => ({ lat, lon, zoom: 13.5, seq: (prev?.seq ?? 0) + 1 }));
        handleInspect(lat, lon);
        setPanelOpen(true);
        setLocatingUser(false);
      },
      () => {
        setErrorMsg(uiLang === "vi" ? "Không lấy được vị trí GPS. Hãy cấp quyền hoặc tìm địa danh." : "Could not get GPS position.");
        setLocatingUser(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetLat = inspectedPoint?.latitude_deg ?? userLocation?.lat ?? 13.0004;
    const targetLon = inspectedPoint?.longitude_deg ?? userLocation?.lon ?? 109.2938;
    setRepSubmitting(true);
    setRepFeedback(null);
    try {
      await createIncident({
        location_name: repLoc.trim() || (uiLang === "vi" ? "Báo cáo người dân" : "Citizen report"),
        latitude_deg: targetLat,
        longitude_deg: targetLon,
        category: "FLOOD_DEPTH",
        severity: Number(repDepth) >= 0.6 ? "CRITICAL" : "WARNING",
        measured_depth_m: repDepth ? Number(repDepth) : null,
        reporter_name: repName.trim() || (uiLang === "vi" ? "Người dân địa phương" : "Local resident"),
        description: repDesc.trim(),
      });
      setRepLoc("");
      setRepDesc("");
      setRepFeedback(uiLang === "vi" ? "Đã gửi báo cáo ngập lên bản đồ trực ban." : "Flood report submitted to operations map.");
      try {
        window.localStorage.setItem("baha_incident_submitted", String(Date.now()));
      } catch {
        // Ignore storage errors
      }
      loadData(false);
    } catch (err) {
      setRepFeedback((err as Error).message);
    } finally {
      setRepSubmitting(false);
    }
  };

  const toggleAudio = () => {
    setAudioEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("baha_alert_audio_enabled", next ? "1" : "0");
      } catch {
        // Ignore
      }
      if (next) playCitizenChime();
      return next;
    });
  };

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--popup-bg)] text-[var(--popup-text)]">
      {/* Citizen Top Header */}
      <header className="z-30 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-[var(--popup-border)] bg-[var(--popup-bg)] px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2.5">
          <BrandLogoMark size={30} className="h-[26px] w-[26px] sm:h-[30px] sm:w-[30px]" />
          <div>
            <div className="text-sm font-bold leading-tight tracking-tight">
              <BrandWordmark />
            </div>
            <div className="text-[11px] text-[var(--popup-muted)]">
              {uiLang === "vi" ? "Cổng cảnh báo người dân" : "Citizen Flood Watch"}
            </div>
          </div>
          <span
            className={`ml-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              isOfficialLive
                ? "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200"
                : "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${isOfficialLive ? "animate-pulse bg-rose-500" : "bg-emerald-500"}`} />
            {isOfficialLive
              ? uiLang === "vi" ? "Cảnh báo xả đập Live" : "Live Dam Alert"
              : uiLang === "vi" ? "Theo dõi nền" : "Background Watch"}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => loadData(true)}
            title={uiLang === "vi" ? "Làm mới dữ liệu" : "Refresh data"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--popup-border)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin text-sky-500" : ""}`} />
          </button>

          <div ref={alertsRef} className="relative">
            <button
              type="button"
              onClick={() => setAlertsOpen((v) => !v)}
              aria-expanded={alertsOpen}
              title={uiLang === "vi" ? "Thông báo cảnh báo" : "Alert notifications"}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--popup-border)] hover:bg-black/5 dark:hover:bg-white/10"
            >
              {alertItems.some((a) => a.severity === "CRITICAL") ? (
                <BellRing className="h-4 w-4 text-rose-500" />
              ) : (
                <Bell className="h-4 w-4" />
              )}
              {alertItems.length > 0 && (
                <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[10px] font-bold text-white">
                  {alertItems.length}
                </span>
              )}
            </button>
            {alertsOpen && (
              <div className="map-surface absolute right-0 top-11 z-40 w-80 max-w-[calc(100vw-24px)] p-2.5 text-xs">
                <div className="mb-2 flex items-center justify-between border-b border-[var(--popup-border)] pb-1.5">
                  <span className="font-semibold">{uiLang === "vi" ? "Cảnh báo hiện hành" : "Active Alerts"}</span>
                  <button
                    type="button"
                    onClick={toggleAudio}
                    className="inline-flex items-center gap-1 rounded border border-[var(--popup-border)] px-1.5 py-0.5 text-[11px]"
                  >
                    {audioEnabled ? <Volume2 className="h-3.5 w-3.5 text-emerald-500" /> : <VolumeX className="h-3.5 w-3.5" />}
                    <span>{audioEnabled ? "ON" : "OFF"}</span>
                  </button>
                </div>
                {alertItems.length === 0 ? (
                  <p className="py-2 text-center text-[var(--popup-muted)]">
                    {uiLang === "vi" ? "Hiện chưa có cảnh báo khẩn." : "No active emergency alerts."}
                  </p>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto">
                    {alertItems.map((it) => (
                      <div key={it.id} className="rounded-md border border-[var(--popup-border)] p-2">
                        <div className="font-semibold">{it.title}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--popup-muted)]">{it.detail}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onChangeLang(uiLang === "vi" ? "en" : "vi")}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[var(--popup-border)] px-2 text-xs font-mono font-semibold hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Globe className="h-3.5 w-3.5" />
            <span>{uiLang.toUpperCase()}</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTheme(uiTheme === "dark" ? "light" : "dark")}
            title={uiTheme === "dark" ? "Sáng" : "Tối"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--popup-border)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            {uiTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onSwitchToDss}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-sky-500"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {uiLang === "vi" ? "Chế độ Chuyên gia (/dss)" : "Expert Mode (/dss)"}
            </span>
          </button>
        </div>
      </header>

      {/* Full-Height Map Stage + Floating Citizen Card */}
      <div className="relative min-h-0 flex-1">
        <div className="map-stage h-full w-full">
          <MapView
            uiLang={uiLang}
            metadata={null}
            prediction={isOfficialLive ? publicStatus?.baseline_prediction ?? null : null}
            corridors={corridors}
            adminBoundaries={adminBoundaries}
            bridgesCulverts={null}
            checkpoints={null}
            monitoringStations={monitoringStations}
            fieldSurveys={[]}
            incidents={incidents}
            overlayMode="depth"
            basemapMode={basemapMode}
            overlayOpacity={0.78}
            crossSectionLat={13.0004}
            showCheckpoints={false}
            showCulverts={false}
            showRoadStatus={Boolean(isOfficialLive)}
            showIncidents={true}
            showAdminBoundary={true}
            showStations={true}
            showPermanentWater={true}
            permanentWaterFallbackCorners={permanentWaterCorners}
            userLocation={userLocation}
            locatingUser={locatingUser}
            flyToTarget={flyToTarget}
            inspectedPoint={inspectedPoint}
            inspectLoading={inspectLoading}
            onChangeBasemap={onChangeBasemap}
            onSelectCrossSectionLat={() => {}}
            onInspectPoint={(lat, lon) => {
              handleInspect(lat, lon);
              setPanelOpen(true);
            }}
            onClearInspectedPoint={() => setInspectedPoint(null)}
            onReportIncidentAtPoint={(lat, lon) => {
              setInspectedPoint((prev) =>
                prev ?? {
                  latitude_deg: lat,
                  longitude_deg: lon,
                  in_domain: true,
                  in_active_floodplain: false,
                  ground_elev_m: 0,
                  flood_depth_m: 0,
                  baseline_depth_m: 0,
                  water_surface_elev_m: 0,
                  delta_h_m: 0,
                  duration_hours: 0,
                  extra_duration_hours: 0,
                  signed_dist_ct01_km: 0,
                  side_of_ct01: "WEST_UPSTREAM",
                  risk_tier: "SAFE",
                  advisory_vi: "",
                  nested_30m_available: false,
                }
              );
              setPanelOpen(true);
              setReportFormOpen(true);
            }}
            onSelectStation={(st) => setSelectedStation(st)}
            onLocateUser={handleLocateUser}
          />
        </div>

        {/* Floating Citizen Card */}
        <aside className="map-surface absolute left-3 top-14 z-20 flex max-h-[calc(100%-76px)] w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden text-xs">
          <div className="flex items-center justify-between border-b border-[var(--popup-border)] px-3 py-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              {uiLang === "vi" ? "Tra cứu an toàn khu vực" : "Local Flood Safety Check"}
            </span>
            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
              aria-label={uiLang === "vi" ? (panelOpen ? "Thu gọn" : "Mở rộng") : (panelOpen ? "Collapse" : "Expand")}
            >
              {panelOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>

          {panelOpen && (
            <div className="space-y-3 overflow-y-auto p-3">
              {errorMsg && (
                <div className="flex items-center justify-between gap-2 rounded border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-200">
                  <span>{errorMsg}</span>
                  <button type="button" onClick={() => setErrorMsg(null)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Search + GPS */}
              <div className="relative flex gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--popup-muted)]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
                    placeholder={uiLang === "vi" ? "Tìm xã, thôn, cầu, Quốc lộ..." : "Search commune, village, bridge..."}
                    className="w-full rounded-lg border border-[var(--popup-border)] bg-transparent py-2 pl-8 pr-2 text-xs focus:border-sky-500 focus:outline-none"
                  />
                  {searchOpen && searchResults.length > 0 && (
                    <div className="map-surface absolute left-0 right-0 top-10 z-30 max-h-52 overflow-y-auto p-1">
                      {searchResults.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            setSearchQuery(item.name);
                            setFlyToTarget((prev) => ({ lat: item.lat, lon: item.lon, zoom: item.zoom || 13, seq: (prev?.seq ?? 0) + 1 }));
                            handleInspect(item.lat, item.lon);
                          }}
                          className="flex w-full flex-col rounded px-2 py-1.5 text-left hover:bg-sky-500/10"
                        >
                          <span className="font-medium">{item.name}</span>
                          <span className="text-[11px] text-[var(--popup-muted)]">{item.region}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleLocateUser}
                  disabled={locatingUser}
                  title={uiLang === "vi" ? "Định vị GPS của tôi" : "Use my GPS"}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--popup-border)] hover:bg-sky-500/10 disabled:opacity-50"
                >
                  <LocateFixed className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                </button>
              </div>

              {/* Official EVN SCADA Summary */}
              {evn?.available && (
                <div className="rounded-lg border border-[var(--popup-border)] bg-sky-500/5 p-2.5">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      <Droplets className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                      {uiLang === "vi" ? "Lưu lượng xả hồ chứa (EVN)" : "EVN Reservoir Release"}
                    </span>
                    <span className="font-mono text-sky-700 dark:text-sky-300">
                      {evn.routed_confluence_m3s?.toLocaleString(locale, { maximumFractionDigits: 0 }) ?? "—"} m³/s
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--popup-muted)]">
                    <span>
                      {evn.routing_method === "vpmc_4reach"
                        ? uiLang === "vi" ? "Định tuyến: VPMC 4 đoạn" : "Routing: 4-Reach VPMC"
                        : uiLang === "vi" ? "Hệ số dự phòng: 0,96×" : "Fallback factor: 0.96×"}
                    </span>
                    {monitoringStations?.reservoirs?.[0] && (
                      <button
                        type="button"
                        onClick={() => setSelectedStation(monitoringStations.reservoirs[0])}
                        className="font-medium text-sky-600 hover:underline dark:text-sky-400"
                      >
                        {uiLang === "vi" ? "Xem biểu đồ 72h" : "72h Chart"}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Active Official Bulletin */}
              {publicStatus?.active_bulletin && (
                <div className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-2.5">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>{publicStatus.active_bulletin.title}</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed">{publicStatus.active_bulletin.message}</p>
                </div>
              )}

              {/* Uncertainty Band when LIVE_OFFICIAL */}
              {isOfficialLive && uncertainty && (
                <div className="rounded-lg border border-rose-400/50 bg-rose-500/10 p-2.5">
                  <div className="font-semibold text-rose-800 dark:text-rose-200">
                    {uiLang === "vi"
                      ? "Khoảng bất định khẩu độ cống (α=6% vs α=2%)"
                      : "Culvert Uncertainty Band (α=6% vs α=2%)"}
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div>
                      <div className="text-[var(--popup-muted)]">Chuẩn (α=6%)</div>
                      <div className="font-semibold">{uncertainty.nominal_area_km2.toFixed(1)} km²</div>
                      <div>Max {uncertainty.nominal_max_depth_m.toFixed(2)} m</div>
                    </div>
                    <div>
                      <div className="text-[var(--popup-muted)]">Tắc cống (α=2%)</div>
                      <div className="font-semibold text-rose-700 dark:text-rose-300">{uncertainty.worst_case_area_km2.toFixed(1)} km²</div>
                      <div>Max {uncertainty.worst_case_max_depth_m.toFixed(2)} m</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Point Safety Card */}
              {inspectedPoint && (
                <div className="rounded-lg border border-[var(--popup-border)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">
                      {inspectedPoint.latitude_deg.toFixed(4)}°N, {inspectedPoint.longitude_deg.toFixed(4)}°E
                    </span>
                    <button type="button" onClick={() => setInspectedPoint(null)}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {inspectedPoint.surface_type && inspectedPoint.surface_type !== "LAND_FLOODPLAIN" && (
                    <div className="mt-1 inline-flex items-center gap-1.5 rounded border border-sky-300 bg-sky-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-200">
                      <span>
                        {inspectedPoint.surface_type === "PERMANENT_WATER"
                          ? (uiLang === "vi" ? "Mặt sông / hồ thường xuyên" : "Permanent river / lake")
                          : inspectedPoint.surface_type === "OCEAN_ESTUARY"
                            ? (uiLang === "vi" ? "Biển / cửa sông" : "Ocean / estuary")
                            : inspectedPoint.surface_type === "MIXED_WATER_BANK"
                              ? (uiLang === "vi" ? "Ven sông / hồ hỗn hợp" : "Mixed riverbank / shore")
                              : inspectedPoint.surface_type === "RIVERBED_SANDBAR"
                                ? (uiLang === "vi" ? "Bãi bồi / lòng sông" : "Dry riverbed / sandbar")
                                : (uiLang === "vi" ? "Đồi núi cao" : "High upland")}
                      </span>
                      {(inspectedPoint.permanent_water_pct ?? 0) > 0 && (
                        <span className="font-mono">{inspectedPoint.permanent_water_pct?.toFixed(0)}%</span>
                      )}
                    </div>
                  )}
                  {isOfficialLive && inspectedPoint.in_active_floodplain && (
                    <div className="mt-1.5 grid grid-cols-2 gap-2 font-mono text-[11px]">
                      <span>Sâu ngập: <b>{inspectedPoint.flood_depth_m.toFixed(2)} m</b></span>
                      <span>Dềnh ΔH: <b>{inspectedPoint.delta_h_m >= 0 ? "+" : ""}{inspectedPoint.delta_h_m.toFixed(3)} m</b></span>
                    </div>
                  )}
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--popup-muted)]">
                    {inspectedPoint.advisory_vi}
                  </p>
                </div>
              )}

              {/* Quick Citizen Flood Report */}
              <div className="border-t border-[var(--popup-border)] pt-2">
                <button
                  type="button"
                  onClick={() => setReportFormOpen((v) => !v)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{uiLang === "vi" ? "Báo cáo ngập tại đây" : "Report Flooding Here"}</span>
                </button>
                {reportFormOpen && (
                  <form onSubmit={handleSubmitReport} className="mt-2 space-y-2">
                    <input
                      type="text"
                      required
                      value={repLoc}
                      onChange={(e) => setRepLoc(e.target.value)}
                      placeholder={uiLang === "vi" ? "Địa điểm (thôn, đường, cầu...)" : "Location name"}
                      className="w-full rounded border border-[var(--popup-border)] bg-transparent px-2 py-1.5 text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="10"
                        value={repDepth}
                        onChange={(e) => setRepDepth(e.target.value)}
                        placeholder={uiLang === "vi" ? "Độ sâu (m)" : "Depth (m)"}
                        className="rounded border border-[var(--popup-border)] bg-transparent px-2 py-1.5 font-mono text-xs"
                      />
                      <input
                        type="text"
                        value={repName}
                        onChange={(e) => setRepName(e.target.value)}
                        placeholder={uiLang === "vi" ? "Tên người gửi" : "Your name"}
                        className="rounded border border-[var(--popup-border)] bg-transparent px-2 py-1.5 text-xs"
                      />
                    </div>
                    <textarea
                      rows={2}
                      required
                      value={repDesc}
                      onChange={(e) => setRepDesc(e.target.value)}
                      placeholder={uiLang === "vi" ? "Tình trạng thực tế (ngập đường, nước chảy xiết...)" : "Describe flood condition"}
                      className="w-full rounded border border-[var(--popup-border)] bg-transparent px-2 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={repSubmitting}
                      className="w-full rounded bg-sky-600 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {repSubmitting
                        ? uiLang === "vi" ? "Đang gửi..." : "Submitting..."
                        : uiLang === "vi" ? "Gửi báo cáo cộng đồng" : "Submit Report"}
                    </button>
                    {repFeedback && (
                      <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">{repFeedback}</p>
                    )}
                  </form>
                )}
              </div>

              {/* PCTT Safety Disclaimer */}
              {publicStatus?.disclaimer_vi && (
                <p className="border-t border-[var(--popup-border)] pt-2 text-[11px] leading-snug text-[var(--popup-muted)]">
                  {publicStatus.disclaimer_vi}
                </p>
              )}
            </div>
          )}
        </aside>
      </div>

      <StationChartModal
        uiLang={uiLang}
        station={selectedStation}
        allRainSubzones={monitoringStations?.rain_subzones ?? []}
        onClose={() => setSelectedStation(null)}
      />
    </div>
  );
}
