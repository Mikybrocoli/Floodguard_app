import type {
  CrossSectionResponse,
  FieldSurveyRecord,
  FloodIncident,
  LiveConditionsResponse,
  MetadataResponse,
  OperationalBulletin,
  OpsSummary,
  PointInspectResponse,
  PredictFloodRequest,
  PredictFloodResponse,
  ShapExplainResponse,
  SyncStatus,
} from "../types/flood";

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export function getMetadata(): Promise<MetadataResponse> {
  return fetchJson<MetadataResponse>("/api/metadata");
}

export function getShapExplain(): Promise<ShapExplainResponse> {
  return fetchJson<ShapExplainResponse>("/api/shap-explain");
}

export function getSpatialLayer(
  name: "corridors" | "bridges_culverts" | "survey_checkpoints"
): Promise<GeoJSON.FeatureCollection> {
  return fetchJson<GeoJSON.FeatureCollection>(`/api/spatial/${name}`);
}

export function predictFlood(
  payload: PredictFloodRequest,
  signal?: AbortSignal
): Promise<PredictFloodResponse> {
  return fetchJson<PredictFloodResponse>("/api/predict-flood", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function getSyncStatus(): Promise<SyncStatus> {
  return fetchJson<SyncStatus>("/api/sync-status");
}

export function triggerManualSync(forceFull = false): Promise<SyncStatus & { updated: boolean }> {
  return fetchJson<SyncStatus & { updated: boolean }>(`/api/reload-research-data?force_full=${forceFull}`, {
    method: "POST",
  });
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
    culvert_alpha: String(params.culvert_alpha),
  });
  if (params.retrofit_design_id) {
    q.set("retrofit_design_id", params.retrofit_design_id);
  }
  return fetchJson<CrossSectionResponse>(`/api/cross-section?${q.toString()}`, { signal });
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
    culvert_alpha: String(params.culvert_alpha),
  });
  if (params.retrofit_design_id) {
    q.set("retrofit_design_id", params.retrofit_design_id);
  }
  return fetchJson<PointInspectResponse>(`/api/point-inspect?${q.toString()}`, { signal });
}

export function getLiveConditions(forceRefresh = false): Promise<LiveConditionsResponse> {
  return fetchJson<LiveConditionsResponse>(`/api/live-conditions?force_refresh=${forceRefresh}`);
}

export function buildGeoJsonExportUrl(params: Omit<PredictFloodRequest, "cross_section_lat">): string {
  const q = new URLSearchParams({
    discharge_rate: String(params.discharge_rate),
    rainfall_24h: String(params.rainfall_24h),
    tide_level: String(params.tide_level),
    infra_state: params.infra_state,
    compare_baseline: params.compare_baseline,
    engine_mode: params.engine_mode,
    culvert_alpha: String(params.culvert_alpha),
  });
  if (params.retrofit_design_id) {
    q.set("retrofit_design_id", params.retrofit_design_id);
  }
  return `/api/export/scenario.geojson?${q.toString()}`;
}

export function getOpsSummary(): Promise<OpsSummary> {
  return fetchJson<OpsSummary>("/api/ops/summary");
}

export function getFieldSurveys(): Promise<{ items: FieldSurveyRecord[] }> {
  return fetchJson<{ items: FieldSurveyRecord[] }>("/api/ops/field-surveys");
}

export function updateFieldSurvey(
  checkpointId: string,
  payload: Partial<FieldSurveyRecord>
): Promise<FieldSurveyRecord> {
  return fetchJson<FieldSurveyRecord>(`/api/ops/field-surveys/${checkpointId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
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
