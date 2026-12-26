import type {
  LiveConditionsResponse,
  LiveStationWeather,
  PointLiveWeather,
  SubzoneRainRow,
} from "../types/flood";

interface PointMeta {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

interface SubzoneMeta extends PointMeta {
  zone_group: "upstream" | "downstream";
}

interface OpenMeteoHourlyPayload {
  current?: {
    temperature_2m?: number | null;
    relative_humidity_2m?: number | null;
    precipitation?: number | null;
  };
  hourly?: {
    time?: number[];
    precipitation?: Array<number | null>;
    wind_speed_10m?: Array<number | null>;
  };
}

interface OpenMeteoMarinePayload {
  error?: boolean;
  hourly?: {
    time?: number[];
    sea_level_height_msl?: Array<number | null>;
  };
}

interface OpenMeteoFloodPayload {
  error?: boolean;
  daily?: {
    time?: string[];
    river_discharge?: Array<number | null>;
  };
}

const STATIONS: PointMeta[] = [
  { id: "Song_Ba_Ha_Dam", name: "Đập Thủy điện Sông Ba Hạ", lat: 13.025, lon: 108.905 },
  { id: "Cung_Son", name: "Trạm Thủy văn Củng Sơn", lat: 13.048, lon: 109.054 },
  { id: "Hoa_Thinh", name: "Xã Hòa Thịnh (Điểm nóng Tây CT.01)", lat: 12.946, lon: 109.205 },
  { id: "Tuy_Hoa", name: "TP. Tuy Hòa (Hạ lưu Đà Rằng)", lat: 13.095, lon: 109.305 },
];

const SUBZONES_8: SubzoneMeta[] = [
  { id: "An_Khe", name: "Thượng nguồn An Khê", zone_group: "upstream", lat: 14.0067, lon: 108.6967 },
  { id: "Ayun_Pa", name: "Thượng nguồn Ayun Pa", zone_group: "upstream", lat: 13.40025, lon: 108.43503 },
  { id: "Krong_Pa_Phu_Tuc", name: "Thượng nguồn Krông Pa", zone_group: "upstream", lat: 13.1977, lon: 108.6855 },
  { id: "Song_Hinh_Ea_MDoal", name: "Thượng nguồn Sông Hinh", zone_group: "upstream", lat: 12.7833, lon: 108.8744 },
  { id: "Cung_Son", name: "Hạ du Củng Sơn – Sơn Hòa", zone_group: "downstream", lat: 13.048, lon: 109.054 },
  { id: "Tuy_Hoa", name: "Bắc sông Ba (Phú Hòa – Tuy Hòa)", zone_group: "downstream", lat: 13.095, lon: 109.305 },
  { id: "Hoa_Thinh", name: "Nam sông Ba (Hòa Thịnh – Đông Hòa)", zone_group: "downstream", lat: 12.946, lon: 109.205 },
  { id: "O_Loan", name: "Ven biển Ô Loan", zone_group: "downstream", lat: 13.2867, lon: 109.27097 },
];

const CORE_IDS = new Set(STATIONS.map((s) => s.id));
const EXTRA_SUBZONES = SUBZONES_8.filter((s) => !CORE_IDS.has(s.id));
const ALL_WEATHER_POINTS: PointMeta[] = [...STATIONS, ...EXTRA_SUBZONES];

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function needsBrowserWeatherEnrichment(sourceMode: string, provider?: string): boolean {
  const p = provider || "";
  return (
    sourceMode === "offline_fallback" ||
    p.includes("MET Norway") ||
    p.includes("chưa cập nhật mưa")
  );
}

async function fetchJsonSafe<T>(url: string, signal?: AbortSignal, timeoutMs = 8000): Promise<T | null> {
  const ctrl = new AbortController();
  const onExtAbort = () => ctrl.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) return null;
    signal.addEventListener("abort", onExtAbort, { once: true });
  }
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    if (!ctype.includes("application/json")) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", onExtAbort);
  }
}

function computeRainWindows(
  hourly: OpenMeteoHourlyPayload["hourly"] | undefined,
  anchorSec: number
): { rainLast24: number; rainNext24: number; windMax: number } | null {
  const times = hourly?.time;
  const rain = hourly?.precipitation;
  const wind = hourly?.wind_speed_10m;
  if (!times || !rain || !wind || times.length !== rain.length || times.length !== wind.length) {
    return null;
  }
  const samples = new Map<number, [number | null, number | null]>();
  for (let i = 0; i < times.length; i++) {
    samples.set(Math.trunc(times[i]), [rain[i], wind[i]]);
  }
  let rainLast24 = 0;
  for (let ts = anchorSec - 23 * 3600; ts <= anchorSec; ts += 3600) {
    const pair = samples.get(ts);
    const val = pair?.[0];
    if (val == null || !Number.isFinite(val)) return null;
    rainLast24 += val;
  }
  let rainNext24 = 0;
  let windMax = 0;
  for (let ts = anchorSec + 3600; ts <= anchorSec + 24 * 3600; ts += 3600) {
    const pair = samples.get(ts);
    const r = pair?.[0];
    const w = pair?.[1];
    if (r == null || w == null || !Number.isFinite(r) || !Number.isFinite(w)) return null;
    rainNext24 += r;
    if (w > windMax) windMax = w;
  }
  return { rainLast24: round1(rainLast24), rainNext24: round1(rainNext24), windMax: round1(windMax) };
}

function buildHourlySeries(
  hourly: OpenMeteoHourlyPayload["hourly"] | undefined,
  anchorSec: number
): Array<{ time_ict: string; rain_mm: number }> {
  const times = hourly?.time || [];
  const rain = hourly?.precipitation || [];
  const samples = new Map<number, number | null>();
  for (let i = 0; i < times.length; i++) {
    samples.set(Math.trunc(times[i]), rain[i] ?? null);
  }
  const out: Array<{ time_ict: string; rain_mm: number }> = [];
  for (let ts = anchorSec - 23 * 3600; ts <= anchorSec; ts += 3600) {
    const raw = samples.get(ts);
    const val = raw != null && Number.isFinite(raw) ? raw : 0;
    const ictDate = new Date((ts + 7 * 3600) * 1000);
    const hh = String(ictDate.getUTCHours()).padStart(2, "0");
    const mm = String(ictDate.getUTCMinutes()).padStart(2, "0");
    out.push({ time_ict: `${hh}:${mm}`, rain_mm: round1(val) });
  }
  return out;
}

function extractGlofasDischarge(item: OpenMeteoFloodPayload | undefined, localDay: string): number | null {
  if (!item || item.error) return null;
  const times = item.daily?.time || [];
  const vals = item.daily?.river_discharge || [];
  const idx = times.indexOf(localDay);
  if (idx >= 0 && idx < vals.length) {
    const v = vals[idx];
    if (v != null && Number.isFinite(v)) return v;
  }
  for (let i = vals.length - 1; i >= 0; i--) {
    const v = vals[i];
    if (v != null && Number.isFinite(v)) return v;
  }
  return null;
}

function extractTide(
  marine: OpenMeteoMarinePayload | null,
  anchorSec: number
): { tideMsl: number | null; tideLevel: number | null } {
  if (!marine || marine.error) return { tideMsl: null, tideLevel: null };
  const times = marine.hourly?.time || [];
  const levels = marine.hourly?.sea_level_height_msl || [];
  let bestVal: number | null = null;
  let bestDist = Infinity;
  for (let i = 0; i < times.length && i < levels.length; i++) {
    const lvl = levels[i];
    const tVal = times[i];
    if (lvl == null || !Number.isFinite(lvl) || !Number.isFinite(tVal)) continue;
    const dist = Math.abs(Math.trunc(tVal) - anchorSec);
    if (dist < bestDist) {
      bestDist = dist;
      bestVal = lvl;
    }
  }
  if (bestVal == null || bestDist > 6 * 3600) return { tideMsl: null, tideLevel: null };
  return {
    tideMsl: round3(bestVal),
    tideLevel: round2(Math.min(2.5, Math.max(0.5, 1.4 + bestVal))),
  };
}

function getLocalDayIct(now: Date): string {
  const ict = new Date(now.getTime() + 7 * 3600 * 1000);
  return ict.toISOString().slice(0, 10);
}

export async function enrichLiveConditionsFromBrowser(
  serverRes: LiveConditionsResponse
): Promise<LiveConditionsResponse> {
  if (!needsBrowserWeatherEnrichment(serverRes.source_mode, serverRes.provider)) {
    return serverRes;
  }

  const now = new Date();
  const anchor = new Date(now);
  anchor.setUTCMinutes(0, 0, 0);
  const anchorSec = Math.floor(anchor.getTime() / 1000);
  const localDay = getLocalDayIct(now);

  const lats = ALL_WEATHER_POINTS.map((p) => p.lat).join(",");
  const lons = ALL_WEATHER_POINTS.map((p) => p.lon).join(",");
  const batchUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
    "&hourly=precipitation,wind_speed_10m&past_days=2&forecast_days=2&timeformat=unixtime&timezone=GMT";
  const floodUrl =
    "https://flood-api.open-meteo.com/v1/flood?latitude=13.048,13.095&longitude=109.054,109.305" +
    "&daily=river_discharge,river_discharge_max&past_days=1&forecast_days=2&timezone=Asia%2FBangkok";
  const marineUrl =
    "https://marine-api.open-meteo.com/v1/marine?latitude=13.095&longitude=109.35" +
    "&hourly=sea_level_height_msl&past_days=1&forecast_days=1&timeformat=unixtime&timezone=GMT";

  const [wxBatch, floodRaw, marineJson] = await Promise.all([
    fetchJsonSafe<OpenMeteoHourlyPayload[]>(batchUrl),
    fetchJsonSafe<OpenMeteoFloodPayload[] | OpenMeteoFloodPayload>(floodUrl),
    fetchJsonSafe<OpenMeteoMarinePayload>(marineUrl),
  ]);

  if (!Array.isArray(wxBatch) || wxBatch.length !== ALL_WEATHER_POINTS.length) {
    return serverRes;
  }

  const stations: LiveStationWeather[] = [];
  const hourlyMap = new Map<string, { last24: number; next24: number; hourly: Array<{ time_ict: string; rain_mm: number }> }>();
  for (let i = 0; i < STATIONS.length; i++) {
    const st = STATIONS[i];
    const win = computeRainWindows(wxBatch[i]?.hourly, anchorSec);
    if (!win) return serverRes;
    stations.push({
      id: st.id,
      name: st.name,
      lat: st.lat,
      lon: st.lon,
      rain_last_24h_mm: win.rainLast24,
      rain_next_24h_mm: win.rainNext24,
      wind_max_kmh: win.windMax,
    });
    hourlyMap.set(st.id, {
      last24: win.rainLast24,
      next24: win.rainNext24,
      hourly: buildHourlySeries(wxBatch[i]?.hourly, anchorSec),
    });
  }

  for (let j = 0; j < EXTRA_SUBZONES.length; j++) {
    const sz = EXTRA_SUBZONES[j];
    const item = wxBatch[STATIONS.length + j];
    const win = computeRainWindows(item?.hourly, anchorSec);
    if (win) {
      hourlyMap.set(sz.id, {
        last24: win.rainLast24,
        next24: win.rainNext24,
        hourly: buildHourlySeries(item?.hourly, anchorSec),
      });
    }
  }

  const cungSonFallback = hourlyMap.get("Cung_Son") ?? { last24: 0, next24: 0, hourly: [] };
  const subzones_8: SubzoneRainRow[] = SUBZONES_8.map((sz) => {
    const src = hourlyMap.get(sz.id) ?? cungSonFallback;
    return {
      id: sz.id,
      name: sz.name,
      zone_group: sz.zone_group,
      lat: sz.lat,
      lon: sz.lon,
      rain_last_24h_mm: src.last24,
      rain_next_24h_mm: src.next24,
      hourly_24h: src.hourly,
    };
  });

  const subNext = new Map(subzones_8.map((s) => [s.id, s.rain_next_24h_mm]));
  const subLast = new Map(subzones_8.map((s) => [s.id, s.rain_last_24h_mm]));
  const downstream4Next = [
    subNext.get("Cung_Son") ?? 0,
    subNext.get("Tuy_Hoa") ?? 0,
    subNext.get("Hoa_Thinh") ?? 0,
    subNext.get("O_Loan") ?? 0,
  ];
  const downstream4Last = [
    subLast.get("Cung_Son") ?? 0,
    subLast.get("Tuy_Hoa") ?? 0,
    subLast.get("Hoa_Thinh") ?? 0,
    subLast.get("O_Loan") ?? 0,
  ];

  const floodList = Array.isArray(floodRaw) ? floodRaw : floodRaw ? [floodRaw] : [];
  const qCsBrowser = extractGlofasDischarge(floodList[0], localDay);
  const qThBrowser = extractGlofasDischarge(floodList[1], localDay);

  const hasServerEvn = Boolean(serverRes.evn_scada?.available);
  let dischargeSource: LiveConditionsResponse["discharge_source"];
  let effectiveQ: number;
  let qCs: number;

  if (hasServerEvn) {
    dischargeSource = "evn_scada";
    effectiveQ = serverRes.effective_discharge_m3s ?? serverRes.evn_scada?.routed_confluence_m3s ?? 0;
    qCs = qCsBrowser ?? serverRes.glofas_cung_son_m3s ?? effectiveQ;
  } else if (qCsBrowser != null) {
    dischargeSource = "glofas";
    qCs = qCsBrowser;
    effectiveQ = qCsBrowser;
  } else {
    dischargeSource = serverRes.discharge_source ?? "offline_fallback";
    qCs = serverRes.glofas_cung_son_m3s ?? 0;
    effectiveQ = qCs;
  }
  const qTh = qThBrowser ?? round1(qCs * 1.12);

  const { tideMsl, tideLevel } = extractTide(marineJson, anchorSec);
  const serverAge = now.getTime() - Date.parse(serverRes.fetched_at);
  const serverTide = serverRes.suggested_inputs?.tide_level;
  const hasServerTide = serverRes.source_mode === "live_open_meteo" && !serverRes.is_stale &&
    serverAge >= 0 && serverAge <= 20 * 60_000 && serverRes.tide_source === "open_meteo_marine" &&
    serverTide != null && Number.isFinite(serverTide);
  const effectiveTide = tideLevel ?? (hasServerTide ? serverTide : 1.4);
  const tideSource = tideLevel != null ? "open_meteo_marine_browser" : hasServerTide ? "open_meteo_marine" : "fallback_1.4m";
  const hoaThinhNext = stations[2].rain_next_24h_mm;
  const hoaThinhPast = stations[2].rain_last_24h_mm;

  const qNote = hasServerEvn
    ? `Lưu lượng xả đập thực tế từ EVN SCADA (${effectiveQ.toFixed(1)} m³/s)`
    : dischargeSource === "glofas" ? "Lưu lượng sông mô phỏng ngày từ GloFAS" : "Chưa có số liệu lưu lượng mới";
  const tideNote = tideLevel != null ? "triều từ Open-Meteo trên trình duyệt"
    : hasServerTide ? "triều từ Open-Meteo trên máy chủ" : "triều tham chiếu 1,4 m";

  return {
    ...serverRes,
    source_mode: "live_open_meteo",
    fetched_at: now.toISOString(),
    valid_at: anchor.toISOString(),
    is_stale: false,
    provider: hasServerEvn
      ? "EVN SCADA + Open-Meteo Trực tiếp (Trình duyệt)"
      : "Open-Meteo Trực tiếp (Trình duyệt)",
    source_note: `${qNote}; mưa/gió từ Open-Meteo trên trình duyệt; ${tideNote}.`,
    glofas_cung_son_m3s: round1(qCs),
    glofas_tuy_hoa_m3s: round1(qTh),
    effective_discharge_m3s: round1(effectiveQ),
    discharge_source: dischargeSource,
    tide_msl_m: tideMsl ?? (hasServerTide ? serverRes.tide_msl_m : null) ?? null,
    tide_source: tideSource,
    stations,
    subzones_8,
    downstream_rain_4zones_next24h_mm: downstream4Next,
    downstream_rain_4zones_last24h_mm: downstream4Last,
    suggested_inputs: {
      discharge_rate: round1(Math.min(20000, Math.max(0, effectiveQ))),
      rainfall_24h: round1(Math.min(500, Math.max(0, hoaThinhNext))),
      rainfall_last_24h: round1(Math.min(500, Math.max(0, hoaThinhPast))),
      tide_level: effectiveTide,
    },
  };
}

export async function enrichPointWeatherFromBrowser(
  serverRes: PointLiveWeather,
  signal?: AbortSignal
): Promise<PointLiveWeather> {
  if (!needsBrowserWeatherEnrichment(serverRes.source_mode, serverRes.provider)) {
    return serverRes;
  }

  const now = new Date();
  const anchor = new Date(now);
  anchor.setUTCMinutes(0, 0, 0);
  const anchorSec = Math.floor(anchor.getTime() / 1000);
  const localDay = getLocalDayIct(now);
  const latStr = serverRes.lat.toFixed(4);
  const lonStr = serverRes.lon.toFixed(4);

  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${latStr}&longitude=${lonStr}` +
    "&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m" +
    "&hourly=precipitation,wind_speed_10m&past_days=2&forecast_days=2&timeformat=unixtime&timezone=GMT";
  const marineUrl =
    `https://marine-api.open-meteo.com/v1/marine?latitude=${latStr}&longitude=${lonStr}` +
    "&hourly=sea_level_height_msl&past_days=1&forecast_days=1&timeformat=unixtime&timezone=GMT";
  const floodUrl =
    `https://flood-api.open-meteo.com/v1/flood?latitude=${latStr}&longitude=${lonStr}` +
    "&daily=river_discharge&past_days=1&forecast_days=2&timezone=Asia%2FBangkok";

  const [wData, mData, fData] = await Promise.all([
    fetchJsonSafe<OpenMeteoHourlyPayload>(weatherUrl, signal),
    fetchJsonSafe<OpenMeteoMarinePayload>(marineUrl, signal),
    fetchJsonSafe<OpenMeteoFloodPayload>(floodUrl, signal),
  ]);

  if (!wData) return serverRes;
  const win = computeRainWindows(wData.hourly, anchorSec);
  if (!win) return serverRes;

  const cur = wData.current || {};
  const { tideMsl, tideLevel } = extractTide(mData, anchorSec);
  const qGlofas = extractGlofasDischarge(fData ?? undefined, localDay);

  return {
    ...serverRes,
    source_mode: "live_open_meteo",
    fetched_at: now.toISOString(),
    provider: "Open-Meteo Trực tiếp (Trình duyệt)",
    temperature_c: cur.temperature_2m != null && Number.isFinite(cur.temperature_2m) ? round1(cur.temperature_2m) : serverRes.temperature_c,
    humidity_pct: cur.relative_humidity_2m != null && Number.isFinite(cur.relative_humidity_2m) ? Math.round(cur.relative_humidity_2m) : serverRes.humidity_pct,
    current_precip_mm: cur.precipitation != null && Number.isFinite(cur.precipitation) ? round1(cur.precipitation) : serverRes.current_precip_mm,
    rain_last_24h_mm: win.rainLast24,
    rain_next_24h_mm: win.rainNext24,
    wind_max_kmh: win.windMax,
    tide_msl_m: tideMsl ?? serverRes.tide_msl_m,
    tide_level_m: tideLevel ?? serverRes.tide_level_m,
    glofas_discharge_m3s: qGlofas != null ? round1(qGlofas) : serverRes.glofas_discharge_m3s,
    rain_measured_24h_mm: serverRes.rain_measured_24h_mm,
    rain_measured_source: serverRes.rain_measured_source,
    rain_measured_station: serverRes.rain_measured_station,
    source_note: `Dữ liệu thời tiết lấy trực tiếp từ Open-Meteo trên trình duyệt tại ${serverRes.location_name}.`,
  };
}
