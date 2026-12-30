import { enrichLiveConditionsFromBrowser, enrichPointWeatherFromBrowser } from "./browserWeatherFallback";
import type {
  ChannelProfile,
  CrossSectionResponse,
  DailyHistoryResponse,
  DamTelemetryCreate,
  DamTelemetryRecord,
  FieldCalibrationProfile,
  FieldSurveyRecord,
  FloodIncident,
  LiveConditionsResponse,
  LocationSearchItem,
  MetadataResponse,
  MonitoringStationsResponse,
  OperationalBulletin,
  OpsSummary,
  PointInspectResponse,
  PointLiveWeather,
  PredictFloodRequest,
  PredictFloodResponse,
  PublicLiveStatusResponse,
  SarOverlayMeta,
  ShapExplainResponse,
  ForecastEnvelopeRequest,
  ForecastEnvelopeResponse,
  Holdout2026ValidationReport,
  Paper2DefenseParams,
  Paper2DefensePortfolioSummary,
  Paper2PredictabilitySummary,
  StacSceneCandidate,
  SyncStatus,
  WarmStartSummary,
  TelegramBotStatus,
  ZaloBotStatus,
} from "../types/flood";

const DEFAULT_FETCH_TIMEOUT_MS = 25_000;
const PREDICT_FAST_TIMEOUT_MS = 35_000;
const PREDICT_LSG_TIMEOUT_MS = 65_000;
const FORECAST_ENVELOPE_TIMEOUT_MS = 180_000;

const RAW_APP_SCOPE = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_SCOPE
  ?.trim()
  .toLowerCase();
export const IS_PAPER1_ONLY: boolean = RAW_APP_SCOPE === "paper1";
export const DEFAULT_CHANNEL_PROFILE: ChannelProfile = IS_PAPER1_ONLY ? "paper1_base" : "c4_d35_n025";

export interface RetryInfo {
  attempt: number;
  maxAttempts: number;
  waitMs: number;
}

export function willUsePhysicsEngine(
  params: Pick<
    PredictFloodRequest,
    "init_state_mode" | "engine_mode" | "infra_state" | "culvert_alpha" | "retrofit_design_id" | "downstream_rain_4zones_mm" | "custom_barriers"
  > & Paper2DefenseParams
): boolean {
  const isS1OrS2 = params.infra_state === "S1" || params.infra_state === "S2";
  const isS2 = params.infra_state === "S2";
  return (
    params.init_state_mode === "warm_live" || params.engine_mode === "lsg_hybrid" ||
    params.l1_tier != null ||
    (isS2 && params.l3_floodway === true) ||
    (isS1OrS2 && params.rail_alpha != null && Math.abs(params.rail_alpha - 0.06) > 1e-4) ||
    (isS1OrS2 && params.ql1a_alpha != null && Math.abs(params.ql1a_alpha - 0.06) > 1e-4) ||
    (isS2 && Array.isArray(params.seg_alphas) && params.seg_alphas.length === 4 && params.seg_alphas.some((a) => Math.abs(a - 0.06) > 1e-4)) ||
    (isS2 && typeof params.retrofit_design_id === "string" && /^D\d\d_/.test(params.retrofit_design_id) && params.retrofit_design_id !== "D00_B0") ||
    (isS2 && Math.abs(params.culvert_alpha - 0.06) > 1e-4) ||
    (isS2 && Boolean(params.retrofit_design_id && params.retrofit_design_id !== "P-01" && params.retrofit_design_id !== "D00_B0")) ||
    (Array.isArray(params.downstream_rain_4zones_mm) && params.downstream_rain_4zones_mm.length === 4) ||
    (Array.isArray(params.custom_barriers) && params.custom_barriers.length > 0)
  );
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function formatHttpError(status: number, bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return `HTTP ${status}`;
  if (/^\s*<!doctype\s+html|^\s*<html|<head[\s>]|<style[\s>]/i.test(trimmed)) {
    if (status === 502 || status === 503 || status === 504) {
      return `HTTP ${status}: Máy chủ backend đang quá tải hoặc vừa khởi động lại, vui lòng thử lại sau ít giây.`;
    }
    return `HTTP ${status}: Máy chủ trả về trang lỗi HTML.`;
  }
  try {
    const parsed = JSON.parse(trimmed) as { detail?: unknown };
    if (typeof parsed?.detail === "string" && parsed.detail.trim()) {
      return `HTTP ${status}: ${parsed.detail}`;
    }
  } catch {
    // Non-JSON error body; fall through to bounded snippet.
  }
  const snippet = trimmed.length > 240 ? `${trimmed.slice(0, 240)}...` : trimmed;
  return `HTTP ${status}: ${snippet}`;
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  retryOpts?: { maxRetries?: number; onRetry?: (info: RetryInfo) => void }
): Promise<T> {
  const maxRetries = retryOpts?.maxRetries ?? 0;
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const extSignal = init?.signal;
    const onExtAbort = () => ctrl.abort(extSignal?.reason);
    if (extSignal) {
      if (extSignal.aborted) {
        ctrl.abort(extSignal.reason);
      } else {
        extSignal.addEventListener("abort", onExtAbort, { once: true });
      }
    }
    const timer = window.setTimeout(() => ctrl.abort(new DOMException("Request timed out", "TimeoutError")), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      if (res.status === 429 && attempt < maxRetries) {
        const rawRa = Number(res.headers.get("Retry-After"));
        const headerMs = Number.isFinite(rawRa) && rawRa > 0 ? rawRa * 1000 : 0;
        const backoffMs = 2500 * (attempt + 1);
        const waitMs = Math.min(10_000, Math.max(1500, headerMs, backoffMs));
        retryOpts?.onRetry?.({ attempt: attempt + 1, maxAttempts: maxRetries, waitMs });
        window.clearTimeout(timer);
        extSignal?.removeEventListener("abort", onExtAbort);
        await sleepWithSignal(waitMs, extSignal ?? undefined);
        continue;
      }
      if (!res.ok) {
        const text = await res.text();
        throw new Error(formatHttpError(res.status, text));
      }
      return (await res.json()) as Promise<T>;
    } finally {
      window.clearTimeout(timer);
      extSignal?.removeEventListener("abort", onExtAbort);
    }
  }
}

export function getMetadata(): Promise<MetadataResponse> {
  return fetchJson<MetadataResponse>("/api/metadata");
}

export function getShapExplain(): Promise<ShapExplainResponse> {
  return fetchJson<ShapExplainResponse>("/api/shap-explain");
}

export function getSpatialLayer(
  name: "corridors" | "bridges_culverts" | "survey_checkpoints" | "admin_boundaries"
): Promise<GeoJSON.FeatureCollection> {
  return fetchJson<GeoJSON.FeatureCollection>(`/api/spatial/${name}`);
}

export function getMonitoringStations(hours = 72, signal?: AbortSignal): Promise<MonitoringStationsResponse> {
  return fetchJson<MonitoringStationsResponse>(`/api/monitoring/stations?hours=${hours}`, { signal });
}

export function predictFlood(
  payload: PredictFloodRequest,
  signal?: AbortSignal,
  onRetry?: (info: RetryInfo) => void
): Promise<PredictFloodResponse> {
  const timeoutMs = willUsePhysicsEngine(payload) ? PREDICT_LSG_TIMEOUT_MS : PREDICT_FAST_TIMEOUT_MS;
  return fetchJson<PredictFloodResponse>(
    "/api/predict-flood",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    },
    timeoutMs,
    { maxRetries: 3, onRetry }
  );
}

export function getSyncStatus(): Promise<SyncStatus> {
  return fetchJson<SyncStatus>("/api/sync-status");
}

export function getWarmStartStatus(signal: AbortSignal): Promise<WarmStartSummary> {
  return fetchJson("/api/warm-start/status", { signal });
}

export function triggerManualSync(apiKey: string, forceFull = false): Promise<SyncStatus & { updated: boolean }> {
  return fetchJson<SyncStatus & { updated: boolean }>(`/api/reload-research-data?force_full=${forceFull}`, {
    method: "POST",
    headers: { "X-API-Key": apiKey },
  });
}

export function readPaper2ShareParams(q: URLSearchParams): Required<Paper2DefenseParams> {
  if (IS_PAPER1_ONLY) {
    return {
      channel_profile: "paper1_base",
      l1_tier: null,
      rail_alpha: 0.06,
      ql1a_alpha: 0.06,
      l3_floodway: false,
      seg_alphas: null,
    };
  }
  const tier = q.get("l1");
  const ch = q.get("ch");
  const alpha = (key: string) => {
    const raw = q.get(key)?.trim();
    const value = raw ? Number(raw) : NaN;
    return Number.isFinite(value) ? Math.min(0.40, Math.max(0.01, value)) : 0.06;
  };
  let seg_alphas: number[] | null = null;
  const rawSa = q.get("sa")?.trim();
  if (rawSa) {
    const parts = rawSa.split(",").map((s) => Number(s.trim()));
    if (parts.length === 4 && parts.every((v) => Number.isFinite(v) && v >= 0.01 && v <= 0.50)) {
      seg_alphas = parts.map((v) => Number(v.toFixed(5)));
    }
  }
  return {
    channel_profile: ch === "paper1_base" ? "paper1_base" : "c4_d35_n025",
    l1_tier: tier === "L1_low" || tier === "L1_med" || tier === "L1_high" ? tier : null,
    rail_alpha: alpha("ra"),
    ql1a_alpha: alpha("qa"),
    l3_floodway: q.get("l3") === "true" || q.get("l3") === "1",
    seg_alphas,
  };
}

function appendPaper2Params(q: URLSearchParams, params: Paper2DefenseParams): void {
  if (params.channel_profile && params.channel_profile !== "c4_d35_n025") q.set("channel_profile", params.channel_profile);
  if (params.l1_tier) q.set("l1_tier", params.l1_tier);
  if (params.rail_alpha != null && params.rail_alpha !== 0.06) q.set("rail_alpha", String(params.rail_alpha));
  if (params.ql1a_alpha != null && params.ql1a_alpha !== 0.06) q.set("ql1a_alpha", String(params.ql1a_alpha));
  if (params.l3_floodway) q.set("l3_floodway", "true");
  if (Array.isArray(params.seg_alphas) && params.seg_alphas.length === 4 && params.seg_alphas.every(Number.isFinite)) {
    q.set("seg_alphas_json", JSON.stringify(params.seg_alphas));
  }
}

// The DSS report modal supplies the legacy fields. Its active scenario is mirrored in the share URL.
function reportDefenseParams(params: Paper2DefenseParams): Paper2DefenseParams {
  if (IS_PAPER1_ONLY) {
    return {
      channel_profile: "paper1_base",
      l1_tier: null,
      rail_alpha: 0.06,
      ql1a_alpha: 0.06,
      l3_floodway: false,
      seg_alphas: null,
    };
  }
  if (typeof window === "undefined" || window.location.pathname !== "/dss" ||
      ["channel_profile", "l1_tier", "rail_alpha", "ql1a_alpha", "l3_floodway", "seg_alphas"].some(key => key in params)) return params;
  return readPaper2ShareParams(new URLSearchParams(window.location.search));
}

function appendSpatialOverrides(
  q: URLSearchParams,
  params: Pick<PredictFloodRequest, "downstream_rain_4zones_mm" | "custom_barriers">
): void {
  if (Array.isArray(params.downstream_rain_4zones_mm) && params.downstream_rain_4zones_mm.length === 4) {
    q.set("downstream_rain_4zones_json", JSON.stringify(params.downstream_rain_4zones_mm));
  }
  if (Array.isArray(params.custom_barriers) && params.custom_barriers.length > 0) {
    q.set("custom_barriers_json", JSON.stringify(params.custom_barriers));
  }
}

export function getCrossSection(
  lat: number,
  params: Omit<PredictFloodRequest, "cross_section_lat">,
  signal?: AbortSignal
): Promise<CrossSectionResponse> {
  const q = new URLSearchParams({
    lat: String(lat),
    discharge_rate: String(params.discharge_rate),
    rainfall_24h: String(params.rainfall_24h),
    tide_level: String(params.tide_level),
    infra_state: params.infra_state,
    compare_baseline: params.compare_baseline,
    engine_mode: params.engine_mode,
    ...(params.init_state_mode === "warm_live" && { init_state_mode: "warm_live" }),
    ...(params.warm_start_version && { warm_start_version: params.warm_start_version }),
    culvert_alpha: String(params.culvert_alpha),
  });
  if (params.retrofit_design_id) {
    q.set("retrofit_design_id", params.retrofit_design_id);
  }
  appendSpatialOverrides(q, params);
  appendPaper2Params(q, params);
  const timeoutMs = willUsePhysicsEngine(params) ? PREDICT_LSG_TIMEOUT_MS : PREDICT_FAST_TIMEOUT_MS;
  return fetchJson<CrossSectionResponse>(`/api/cross-section?${q.toString()}`, { signal }, timeoutMs, {
    maxRetries: 2,
  });
}

export function inspectPoint(
  lat: number,
  lon: number,
  params: Omit<PredictFloodRequest, "cross_section_lat">,
  signal?: AbortSignal
): Promise<PointInspectResponse> {
  const q = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    discharge_rate: String(params.discharge_rate),
    rainfall_24h: String(params.rainfall_24h),
    tide_level: String(params.tide_level),
    infra_state: params.infra_state,
    compare_baseline: params.compare_baseline,
    engine_mode: params.engine_mode,
    ...(params.init_state_mode === "warm_live" && { init_state_mode: "warm_live" }),
    ...(params.warm_start_version && { warm_start_version: params.warm_start_version }),
    culvert_alpha: String(params.culvert_alpha),
  });
  if (params.retrofit_design_id) {
    q.set("retrofit_design_id", params.retrofit_design_id);
  }
  appendSpatialOverrides(q, params);
  appendPaper2Params(q, params);
  const timeoutMs = willUsePhysicsEngine(params) ? PREDICT_LSG_TIMEOUT_MS : PREDICT_FAST_TIMEOUT_MS;
  return fetchJson<PointInspectResponse>(`/api/point-inspect?${q.toString()}`, { signal }, timeoutMs, {
    maxRetries: 2,
  });
}

export async function getLiveConditions(forceRefresh = false): Promise<LiveConditionsResponse> {
  const res = await fetchJson<LiveConditionsResponse>(`/api/live-conditions?force_refresh=${forceRefresh}`);
  return enrichLiveConditionsFromBrowser(res);
}

export function getDailyHistory(
  startDate?: string,
  endDate?: string,
  signal?: AbortSignal
): Promise<DailyHistoryResponse> {
  const q = new URLSearchParams();
  if (startDate) q.set("start_date", startDate);
  if (endDate) q.set("end_date", endDate);
  const suffix = q.toString() ? `?${q.toString()}` : "";
  return fetchJson<DailyHistoryResponse>(`/api/daily-history${suffix}`, { signal });
}

export async function getPublicLiveStatus(forceRefresh = false): Promise<PublicLiveStatusResponse> {
  const res = await fetchJson<PublicLiveStatusResponse>(`/api/public/live-status?force_refresh=${forceRefresh}`);
  if (!res.live_conditions) return res;
  const enriched = await enrichLiveConditionsFromBrowser(res.live_conditions);
  return enriched === res.live_conditions ? res : { ...res, live_conditions: enriched };
}

export function getDamTelemetry(limit = 20): Promise<{ active: DamTelemetryRecord | null; items: DamTelemetryRecord[] }> {
  return fetchJson<{ active: DamTelemetryRecord | null; items: DamTelemetryRecord[] }>(`/api/ops/telemetry?limit=${limit}`);
}

export function recordDamTelemetry(payload: DamTelemetryCreate, apiKey: string): Promise<DamTelemetryRecord> {
  return fetchJson<DamTelemetryRecord>("/api/ops/telemetry", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify(payload),
  });
}

export function clearActiveDamTelemetry(apiKey: string): Promise<{ cleared: number }> {
  return fetchJson<{ cleared: number }>("/api/ops/telemetry/active", {
    method: "DELETE",
    headers: { "X-API-Key": apiKey },
  });
}

export function buildGeoJsonExportUrl(params: Omit<PredictFloodRequest, "cross_section_lat">, dataVersion: number): string {
  const q = new URLSearchParams({
    discharge_rate: String(params.discharge_rate),
    rainfall_24h: String(params.rainfall_24h),
    tide_level: String(params.tide_level),
    infra_state: params.infra_state,
    compare_baseline: params.compare_baseline,
    engine_mode: params.engine_mode,
    ...(params.init_state_mode === "warm_live" && { init_state_mode: "warm_live" }),
    ...(params.warm_start_version && { warm_start_version: params.warm_start_version }),
    culvert_alpha: String(params.culvert_alpha),
  });
  if (params.retrofit_design_id) {
    q.set("retrofit_design_id", params.retrofit_design_id);
  }
  appendSpatialOverrides(q, params);
  appendPaper2Params(q, reportDefenseParams(params));
  if (Number.isInteger(dataVersion) && dataVersion >= 1) {
    q.set("data_version", String(dataVersion));
  }
  return `/api/export/scenario.geojson?${q.toString()}`;
}

export function buildExcelReportUrl(params: Omit<PredictFloodRequest, "cross_section_lat">, dataVersion: number): string {
  const q = new URLSearchParams({
    discharge_rate: String(params.discharge_rate),
    rainfall_24h: String(params.rainfall_24h),
    tide_level: String(params.tide_level),
    infra_state: params.infra_state,
    compare_baseline: params.compare_baseline,
    engine_mode: params.engine_mode,
    ...(params.init_state_mode === "warm_live" && { init_state_mode: "warm_live" }),
    ...(params.warm_start_version && { warm_start_version: params.warm_start_version }),
    culvert_alpha: String(params.culvert_alpha),
  });
  if (params.retrofit_design_id) {
    q.set("retrofit_design_id", params.retrofit_design_id);
  }
  appendSpatialOverrides(q, params);
  appendPaper2Params(q, reportDefenseParams(params));
  if (Number.isInteger(dataVersion) && dataVersion >= 1) {
    q.set("data_version", String(dataVersion));
  }
  return `/api/export/report.xlsx?${q.toString()}`;
}

export function getOpsSummary(): Promise<OpsSummary> {
  return fetchJson<OpsSummary>("/api/ops/summary");
}

export function getTelegramBotStatus(): Promise<TelegramBotStatus> {
  return fetchJson<TelegramBotStatus>("/api/ops/telegram/status");
}

export function getZaloBotStatus(): Promise<ZaloBotStatus> {
  return fetchJson<ZaloBotStatus>("/api/ops/zalo/status");
}

export function getFieldSurveys(): Promise<{ items: FieldSurveyRecord[] }> {
  return fetchJson<{ items: FieldSurveyRecord[] }>("/api/ops/field-surveys");
}

export function updateFieldSurvey(
  checkpointId: string,
  payload: Partial<FieldSurveyRecord>,
  apiKey: string
): Promise<FieldSurveyRecord> {
  return fetchJson<FieldSurveyRecord>(`/api/ops/field-surveys/${checkpointId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify(payload),
  });
}

export function verifyFieldSurvey(checkpointId: string, reviewerName: string, apiKey: string): Promise<FieldSurveyRecord> {
  return fetchJson<FieldSurveyRecord>(`/api/ops/field-surveys/${checkpointId}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({ reviewer_name: reviewerName }),
  });
}

export function getIncidents(status?: string): Promise<{ items: FloodIncident[] }> {
  const suffix = status ? `?status=${encodeURIComponent(status)}` : "";
  return fetchJson<{ items: FloodIncident[] }>(`/api/ops/incidents${suffix}`);
}

export function createIncident(payload: {
  location_name: string;
  latitude_deg: number;
  longitude_deg: number;
  category: FloodIncident["category"];
  severity: FloodIncident["severity"];
  measured_depth_m: number | null;
  reporter_name: string;
  description: string;
}): Promise<FloodIncident> {
  return fetchJson<FloodIncident>("/api/ops/incidents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function updateIncidentStatus(
  id: number,
  status: FloodIncident["status"],
  apiKey: string
): Promise<FloodIncident> {
  return fetchJson<FloodIncident>(`/api/ops/incidents/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({ status }),
  });
}

export function runIncidentAiFilter(
  apiKey: string,
  opts?: { only_unchecked?: boolean; auto_resolve_spam?: boolean; max_items?: number }
): Promise<{
  scanned: number;
  valid_count: number;
  spam_count: number;
  failed_count: number;
  items: FloodIncident[];
}> {
  return fetchJson(
    "/api/ops/incidents/ai-filter",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: JSON.stringify({
        only_unchecked: opts?.only_unchecked ?? false,
        auto_resolve_spam: opts?.auto_resolve_spam ?? false,
        max_items: opts?.max_items ?? 20,
      }),
    },
    60_000
  );
}

export function getBulletins(): Promise<{ items: OperationalBulletin[] }> {
  return fetchJson<{ items: OperationalBulletin[] }>("/api/ops/bulletins");
}

export function createBulletin(
  payload: Omit<OperationalBulletin, "id" | "created_at" | "is_active">,
  apiKey: string
): Promise<OperationalBulletin> {
  return fetchJson<OperationalBulletin>("/api/ops/bulletins", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify(payload),
  });
}

export function getFieldCalibration(): Promise<FieldCalibrationProfile> {
  return fetchJson<FieldCalibrationProfile>("/api/ops/field-calibration");
}

export function getTelemetryDraftFeed(apiKey: string): Promise<{
  configured: boolean;
  draft: {
    discharge_rate?: number | null;
    cung_son_level_m?: number | null;
    rainfall_24h?: number | null;
    tide_level?: number | null;
    source_ref?: string;
    notes?: string;
  } | null;
  note?: string;
}> {
  return fetchJson("/api/ops/telemetry/draft-feed", {
    headers: { "X-API-Key": apiKey },
  });
}

export function searchSentinel1Stac(
  apiKey: string,
  daysBack = 45,
  limit = 8
): Promise<{ provider: string; count: number; scenes: StacSceneCandidate[] }> {
  return fetchJson(`/api/ops/sar/stac-search?days_back=${daysBack}&limit=${limit}`, {
    headers: { "X-API-Key": apiKey },
  });
}

export function ingestSentinel1Stac(
  itemId: string,
  apiKey: string
): Promise<{ ingested: SarOverlayMeta; data_version: number }> {
  return fetchJson(
    "/api/ops/sar/stac-ingest",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: JSON.stringify({ item_id: itemId }),
    },
    60_000
  );
}

export function verifyExpertPassword(password: string): Promise<{ authorized: boolean }> {
  return fetchJson<{ authorized: boolean }>("/api/auth/verify-expert", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
}

export async function getLiveWeatherAt(
  lat: number,
  lon: number,
  name = "",
  signal?: AbortSignal
): Promise<PointLiveWeather> {
  const q = new URLSearchParams({ lat: String(lat), lon: String(lon) });
  if (name) q.set("name", name);
  const res = await fetchJson<PointLiveWeather>(`/api/live-weather-at?${q.toString()}`, { signal });
  return enrichPointWeatherFromBrowser(res, signal);
}

export function searchLocationsNlp(
  query: string,
  limit = 6,
  signal?: AbortSignal
): Promise<{ query: string; items: LocationSearchItem[] }> {
  const q = new URLSearchParams({ q: query, limit: String(limit) });
  return fetchJson<{ query: string; items: LocationSearchItem[] }>(`/api/locations/search?${q.toString()}`, { signal });
}

export function getPaper2DefensePortfolios(signal?: AbortSignal): Promise<Paper2DefensePortfolioSummary> {
  return fetchJson<Paper2DefensePortfolioSummary>("/api/paper2/defense-portfolios", { signal });
}

export function getPaper2Predictability(signal?: AbortSignal): Promise<Paper2PredictabilitySummary> {
  return fetchJson<Paper2PredictabilitySummary>("/api/paper2/predictability", { signal });
}

export function postForecastEnvelope(
  payload: ForecastEnvelopeRequest,
  signal?: AbortSignal
): Promise<ForecastEnvelopeResponse> {
  return fetchJson<ForecastEnvelopeResponse>(
    "/api/paper2/forecast-envelope",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    },
    FORECAST_ENVELOPE_TIMEOUT_MS,
    { maxRetries: 2 }
  );
}

export interface AssistantChatHistoryItem {
  role: "user" | "assistant";
  text: string;
}

export interface AssistantChatRequest {
  message: string;
  portal: "citizen" | "dss";
  lang: "vi" | "en";
  group_title?: string;
  step_title?: string;
  step_summary?: string;
  live_mode?: string;
  ui_context?: string;
  history?: AssistantChatHistoryItem[];
}

export interface AssistantChatResponse {
  reply: string;
  source: "gemini" | "fallback";
  suggested_followups: string[];
}

export function askTutorialAssistant(
  payload: AssistantChatRequest,
  signal?: AbortSignal
): Promise<AssistantChatResponse> {
  return fetchJson<AssistantChatResponse>(
    "/api/assistant/chat",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    },
    15_000
  );
}

export function getHoldout2026Validation(
  signal?: AbortSignal
): Promise<Holdout2026ValidationReport> {
  return fetchJson<Holdout2026ValidationReport>(
    "/api/validation/holdout-2026",
    { signal }
  );
}
