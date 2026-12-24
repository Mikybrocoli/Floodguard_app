export type InfraState = "S0" | "S1" | "S2";
export type BaselineState = "S0" | "S1" | "S2";
export type EngineMode = "fast_lgbm" | "lsg_hybrid";

export interface CustomBarrierSpec {
  name: string;
  lat_start: number;
  lon_start: number;
  lat_end: number;
  lon_end: number;
  crest_rise_m: number;
  culvert_alpha: number;
}

export interface CustomBarrierImpactSummary {
  barrier_count: number;
  total_length_km: number;
  rasterized_600m_cells: number;
  affected_area_km2: number;
  p95_delta_h_m: number;
  max_delta_h_m: number;
  barriers: Array<Record<string, unknown>>;
}
export type OverlayMode =
  | "depth"
  | "delta_h"
  | "duration"
  | "nested_30m_hotspot"
  | `sar_${string}`;
export type BasemapMode = "dark" | "satellite" | "topo";
export type UiTheme = "dark" | "light";

export interface PresetScenario {
  id: string;
  name: string;
  subtitle: string;
  discharge_rate: number;
  rainfall_24h: number;
  tide_level: number;
  infra_state: InfraState;
  compare_baseline: BaselineState;
  badge: string;
}

export interface SarOverlayMeta {
  id: `sar_${string}`;
  label: string;
  url: string;
  date_ict: string;
  area_km2: number;
  stac_item_id?: string;
  corners_lonlat?: number[][];
}

export interface FieldCalibrationComparison {
  checkpoint_id: string;
  segment_index: number;
  modeled_delta_h_m: number;
  observed_delta_h_m: number;
  error_m: number;
}

export interface FieldCalibrationProfile {
  design_id: string;
  total_checkpoints: number;
  n_verified_surveys: number;
  n_verified_culverts: number;
  n_verified_hwm: number;
  ready_for_simulation: boolean;
  seg_alphas: number[];
  segment_sample_counts: number[];
  mae_m: number | null;
  rmse_m: number | null;
  mean_bias_m: number | null;
  comparisons: FieldCalibrationComparison[];
}

export interface StacSceneCandidate {
  item_id: string;
  datetime: string;
  platform: string;
  orbit_state: string;
  relative_orbit: number | null;
  has_vv_vh: boolean;
  already_ingested: boolean;
}

export interface Hotspot30mMeta {
  id: "nested_30m_hotspot";
  label: string;
  url: string;
  p95_delta_h_m: number;
  p99_delta_h_m: number;
  max_delta_h_m: number;
  center_checkpoint: string;
}

export interface KeyLocation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  zoom: number;
  category: string;
}

export interface DidRow {
  elevation_band_m: string;
  gap_pre_pp: number;
  gap_post2025_pp: number;
  did_pp: number;
  did_p_value: number;
  west_pre_pct: number;
  east_pre_pct: number;
  west_post2025_pct: number;
  east_post2025_pct: number;
}

export interface GapARow {
  culvert_alpha: number;
  regime_label: string;
  west_mean_delta_H_CT01_m?: number;
  west_p95_delta_H_CT01_m: number;
  hoa_thinh_p95_delta_H_CT01_m: number;
  west_p95_extra_stagnation_h: number;
  lateral_thrust_p95_kN_per_m: number;
}

export interface ParetoDesign {
  design_id: string;
  seg_alphas: number[];
  equivalent_added_opening_m: number;
  west_p95_delta_H_CT01_m: number;
  hoa_thinh_p95_delta_H_CT01_m: number;
}

export interface MultitemporalSarRow {
  date_ict: string;
  orbit: string;
  stage: string;
  flooded_area_km2: number;
  west_ct01_0_4km_flooded_km2: number;
  east_ct01_0_4km_flooded_km2: number;
}

export interface MetadataResponse {
  presets: PresetScenario[];
  sar_overlays: SarOverlayMeta[];
  hotspot_30m_meta: Hotspot30mMeta;
  key_locations: KeyLocation[];
  mesh_corners_lonlat: number[][];
  sar_corners_lonlat: number[][];
  patch30_corners_lonlat: number[][];
  did_stratification: DidRow[];
  subbasin_areas: Record<string, Record<string, number>>;
  nov2025_multitemporal_sar: MultitemporalSarRow[];
  ct01_radar_construction: {
    ct01_corridor_pixels: number;
    net_embankment_backscatter_shift_db: number;
    p_value: number;
  };
  gap_a_culvert_sensitivity: GapARow[];
  gap_c_nested_30m: {
    p95_delta_H_CT01_30m_m: number;
    p99_delta_H_CT01_30m_m: number;
    max_delta_H_CT01_30m_m: number;
    p95_delta_H_CT01_150m_same_zone_m: number;
    local_sar_csi_30m?: number;
    local_sar_csi_150m?: number;
  };
  gap_d_ood_superflood?: {
    n_train_pre2025_scenarios: number;
    n_test_superflood_scenarios: number;
    Pure_LightGBM: Record<string, number>;
    LSG_Physics_Guided_LightGBM: Record<string, number>;
    exact_nov2025_Q16100_S2_check?: Record<string, Record<string, number>>;
  };
  gap_e_pareto_front: {
    segment_names: string[];
    pareto_optimal_150m_front: ParetoDesign[];
    all_verified_150m_designs: ParetoDesign[];
  };
  surrogate_benchmark: Record<string, Record<string, number>>;
  duration_benchmark: Record<string, number>;
  lsg_available?: boolean;
  field_calibration?: FieldCalibrationProfile;
  telemetry_feed_configured?: boolean;
}

export interface ShapFeature {
  feature: string;
  mean_abs_shap_logodds: number;
  importance_pct: number;
}

export interface ShapExplainResponse {
  era_2021_pre_ct01: {
    ranking: ShapFeature[];
    grouped_pct: {
      natural_hydro_topographic_pct: number;
      transport_infrastructure_and_culverts_pct: number;
    };
    cv_xgb: Record<string, number>;
  };
  era_2025_post_ct01: {
    ranking: ShapFeature[];
    grouped_pct: {
      natural_hydro_topographic_pct: number;
      transport_infrastructure_and_culverts_pct: number;
    };
    cv_xgb: Record<string, number>;
    cross_era_transfer: Record<string, Record<string, number>>;
  };
}

export interface CrossSectionPoint {
  easting_km: number;
  lon: number;
  signed_dist_km: number;
  ground_m: number;
  stage_base_m: number;
  stage_active_m: number;
  delta_h_m: number;
  is_ct01: boolean;
  is_ql1a: boolean;
}

export interface CrossSectionResponse {
  latitude_deg: number;
  infra_state: string;
  compare_baseline: string;
  max_delta_h_m: number;
  points: CrossSectionPoint[];
}

export interface CorridorSegmentStatus {
  segment_name: string;
  status: "SAFE" | "CAUTION" | "IMPASSABLE";
  max_depth_m: number;
  mean_depth_m: number;
  impassable_pct: number;
  caution_pct: number;
}

export interface PredictFloodRequest {
  discharge_rate: number;
  rainfall_24h: number;
  tide_level: number;
  infra_state: InfraState;
  compare_baseline: BaselineState;
  cross_section_lat: number;
  engine_mode: EngineMode;
  culvert_alpha: number;
  retrofit_design_id?: string | null;
  downstream_rain_4zones_mm?: number[] | null;
  custom_barriers?: CustomBarrierSpec[];
}

export interface SyncStatus {
  data_version: number;
  last_synced_at: string;
  is_rebuilding: boolean;
  watched_files_count: number;
  last_changed_files: string[];
  last_sync_mode: string;
}

export interface PredictFloodResponse {
  data_version: number;
  inference_time_ms: number;
  speedup_vs_physics: number;
  engine_mode_used: string;
  effective_culvert_alpha: number;
  active_retrofit_design?: string | null;
  infra_state: string;
  compare_baseline: string;
  max_flood_depth_m: number;
  inundated_area_km2: number;
  baseline_inundated_area_km2: number;
  backwater_delta_H_mean_m: number;
  backwater_delta_H_p95_m: number;
  backwater_delta_H_max_m: number;
  hoa_thinh_p95_delta_H_m: number;
  stagnation_p95_hours: number;
  extra_stagnation_p95_hours: number;
  lateral_thrust_p95_kn_m: number;
  road_safe_pct: number;
  road_caution_pct: number;
  road_impassable_pct: number;
  alert_level: "LEVEL_1_NORMAL" | "LEVEL_2_WATCH" | "LEVEL_3_WARNING" | "LEVEL_4_EMERGENCY";
  alert_label_vi: string;
  recommended_actions: string[];
  estimated_exposed_households: number;
  cut_off_segments: CorridorSegmentStatus[];
  flooded_road_geojson: GeoJSON.FeatureCollection;
  depth_overlay_data_url: string;
  delta_h_overlay_data_url: string;
  duration_overlay_data_url: string;
  mesh_corners_lonlat: number[][];
  cross_section: CrossSectionResponse;
  custom_barrier_summary?: CustomBarrierImpactSummary | null;
  downstream_rain_mode?: "uniform" | "idw_4zone";
}

export interface PointInspectResponse {
  latitude_deg: number;
  longitude_deg: number;
  in_domain: boolean;
  in_active_floodplain: boolean;
  ground_elev_m: number;
  flood_depth_m: number;
  baseline_depth_m: number;
  water_surface_elev_m: number;
  delta_h_m: number;
  duration_hours: number;
  extra_duration_hours: number;
  signed_dist_ct01_km: number;
  side_of_ct01: "WEST_UPSTREAM" | "EAST_DOWNSTREAM" | "CORRIDOR";
  risk_tier: "SAFE" | "CAUTION" | "HIGH" | "EXTREME" | "NO_DATA" | "OUT_OF_DOMAIN";
  advisory_vi: string;
  nested_30m_available: boolean;
  nested_30m_delta_h_m?: number | null;
  nested_30m_dem_m?: number | null;
}

export interface LiveStationWeather {
  id: string;
  name: string;
  lat: number;
  lon: number;
  rain_last_24h_mm: number;
  rain_next_24h_mm: number;
  wind_max_kmh: number;
}

export interface EvnReservoirRecord {
  reservoir_id: string;
  reservoir_name: string;
  obs_datetime_iso: string | null;
  obs_time_raw: string;
  sync_info: string;
  htl_m: number | null;
  hdbt_m: number | null;
  hc_m: number | null;
  qve_m3s: number | null;
  sum_qx_m3s: number | null;
  qxt_m3s: number | null;
  qxm_m3s: number | null;
  ncxs: number | null;
  ncxm: number | null;
}

export interface EvnScadaLive {
  available: boolean;
  sbh: EvnReservoirRecord | null;
  song_hinh: EvnReservoirRecord | null;
  total_release_m3s: number | null;
  routed_confluence_m3s: number | null;
  total_inflow_m3s: number | null;
  latest_obs_time: string | null;
  sync_info: string | null;
  source_url?: string;
  fetched_at: string;
  error: string | null;
}

export interface LiveConditionsResponse {
  source_mode: "live_open_meteo" | "offline_fallback";
  fetched_at: string;
  valid_at: string | null;
  is_stale: boolean;
  source_note: string;
  provider: string;
  glofas_cung_son_m3s: number;
  glofas_tuy_hoa_m3s: number;
  effective_discharge_m3s?: number;
  discharge_source?: "evn_scada" | "glofas" | "offline_fallback";
  evn_scada?: EvnScadaLive | null;
  tide_msl_m?: number | null;
  tide_source?: string;
  stations: LiveStationWeather[];
  subzones_8?: SubzoneRainRow[];
  downstream_rain_4zones_next24h_mm?: number[] | null;
  downstream_rain_4zones_last24h_mm?: number[] | null;
  suggested_inputs: {
    discharge_rate: number;
    rainfall_24h: number;
    rainfall_last_24h?: number;
    tide_level: number;
  } | null;
}

export interface SubzoneRainRow {
  id: string;
  name: string;
  zone_group: "upstream" | "downstream";
  lat: number;
  lon: number;
  rain_last_24h_mm: number;
  rain_next_24h_mm: number;
}

export interface Paper2PredictabilityRegime {
  id: "ROUTING_0_2H" | "AUTOREGRESSIVE_3_12H" | "ENVELOPE_12_24H" | string;
  horizon_h: string;
  title_vi: string;
  summary_vi: string;
}

export interface Paper2PredictabilitySummary {
  decision: string;
  regimes: Paper2PredictabilityRegime[];
  s3_nwp_latency: {
    w6_cycles: number;
    w6_lag48_median_h: number;
    w6_lag48_max_h: number;
    w7_cycles: number;
    w7_lag48_median_h: number;
    w7_lag48_max_h: number;
    w7_delayed_cycles: number;
  };
  zero_s2_ood_16000: {
    pure_code_csi_015m: number;
    pure_geometry_csi_015m: number;
    lsg_conserved_csi_015m: number;
    lsg_raw_csi_015m: number;
  };
}

export interface ForecastEnvelopeRequest {
  sbh_release_m3s: number;
  sh_release_m3s: number;
  sbh_inflow_m3s?: number | null;
  sh_inflow_m3s?: number | null;
  inflow_trend_m3s_per_h?: number;
  rainfall_24h: number;
  downstream_rain_4zones_mm?: number[] | null;
  tide_level: number;
  infra_state: InfraState;
  culvert_alpha: number;
  scada_lag_h: number;
  custom_barriers?: CustomBarrierSpec[];
}

export interface ForecastHorizonPoint {
  lead_h: number;
  regime: "ROUTING_0_2H" | "AUTOREGRESSIVE_3_12H" | "ENVELOPE_12_24H" | string;
  regime_label_vi: string;
  hold_q_m3s: number;
  trend_q_m3s: number;
  balance_q_m3s: number;
  hold_area_km2: number;
  trend_area_km2: number;
  balance_area_km2: number;
  hold_max_depth_m: number;
  balance_max_depth_m: number;
  balance_alert_level: string;
}

export interface ForecastEnvelopeResponse {
  methodology_note_vi: string;
  nwp_latency_warning_vi: string;
  disclaimer_vi: string;
  scada_lag_h: number;
  short_lead_096_q_m3s: number;
  horizons: ForecastHorizonPoint[];
  balance_24h_prediction: PredictFloodResponse;
}

export interface FieldSurveyRecord {
  checkpoint_id: string;
  corridor_zone: string;
  latitude_deg: number;
  longitude_deg: number;
  dem_elev_m: number;
  modeled_delta_h_m: number;
  modeled_extra_duration_h: number;
  observed_chainage_km: string;
  structure_type: string;
  aperture_width_m: number | null;
  aperture_height_m: number | null;
  barrel_count: number | null;
  invert_elev_m: number | null;
  debris_blockage_pct: number | null;
  west_hwm_m: number | null;
  east_hwm_m: number | null;
  observed_delta_h_m: number | null;
  resident_duration_h: number | null;
  surveyor_name: string;
  notes: string;
  survey_status: "PENDING" | "VERIFIED";
  updated_at: string;
}

export interface FloodIncident {
  id: number;
  created_at: string;
  location_name: string;
  latitude_deg: number;
  longitude_deg: number;
  category: "FLOOD_DEPTH" | "CULVERT_CLOGGING" | "ROAD_CUTOFF" | "SLOPE_EMBANKMENT_DAMAGE";
  severity: "INFO" | "WARNING" | "CRITICAL";
  measured_depth_m: number | null;
  reporter_name: string;
  description: string;
  photo_url?: string;
  ai_triage_status?: "UNCHECKED" | "VALID" | "SPAM";
  ai_triage_reason?: string;
  status: "OPEN" | "VERIFIED" | "RESOLVED";
}

export interface OperationalBulletin {
  id: number;
  created_at: string;
  author: string;
  alert_level: string;
  title: string;
  message: string;
  discharge_rate: number;
  rainfall_24h: number;
  tide_level: number;
  infra_state: string;
  culvert_alpha: number;
  inundated_area_km2: number;
  west_p95_delta_h_m: number;
  road_impassable_pct: number;
  is_active: boolean;
}

export interface DamTelemetryRecord {
  id: number;
  recorded_at: string;
  expires_at: string;
  ttl_hours: number;
  discharge_rate: number;
  cung_son_level_m: number | null;
  rainfall_24h: number | null;
  tide_level: number | null;
  source_ref: string;
  operator: string;
  notes: string;
  use_field_verified_culverts?: boolean;
  is_active: boolean;
  is_expired: boolean;
  remaining_minutes: number;
}

export interface DamTelemetryCreate {
  discharge_rate: number;
  cung_son_level_m: number | null;
  rainfall_24h: number | null;
  tide_level: number | null;
  source_ref: string;
  operator: string;
  ttl_hours: number;
  notes: string;
  use_field_verified_culverts?: boolean;
}

export interface PublicUncertaintySummary {
  nominal_alpha: number;
  worst_case_alpha: number;
  nominal_area_km2: number;
  worst_case_area_km2: number;
  nominal_max_depth_m: number;
  worst_case_max_depth_m: number;
  nominal_road_impassable_pct: number;
  worst_case_road_impassable_pct: number;
  nominal_alert_level: string;
  worst_case_alert_level: string;
}

export interface PublicLiveStatusResponse {
  mode: "LIVE_OFFICIAL" | "BACKGROUND_WATCH";
  cadence_summary_vi: string;
  disclaimer_vi: string;
  live_conditions: LiveConditionsResponse;
  active_telemetry: DamTelemetryRecord | null;
  latest_telemetry: DamTelemetryRecord | null;
  active_bulletin: OperationalBulletin | null;
  open_incidents_count: number;
  uncertainty_summary: PublicUncertaintySummary | null;
  baseline_prediction: PredictFloodResponse | null;
  worst_case_prediction: PredictFloodResponse | null;
}

export interface OpsSummary {
  total_field_checkpoints: number;
  verified_field_checkpoints: number;
  open_incidents_count: number;
  total_incidents_count: number;
  active_bulletin: OperationalBulletin | null;
  active_telemetry?: DamTelemetryRecord | null;
  field_calibration?: FieldCalibrationProfile;
}

export interface DailyHistoryDay {
  date: string;
  rain_hoa_thinh_mm: number;
  rain_tuy_hoa_mm: number;
  rainfall_24h_mm: number;
  glofas_discharge_m3s: number;
  discharge_rate_m3s: number;
  discharge_source: string;
  tide_level_m: number;
  infra_state: InfraState;
  sar_overlay_id: string | null;
}

export interface DailyHistoryResponse {
  start_date: string;
  end_date: string;
  source_mode: "live_open_meteo" | "offline_fallback";
  provider: string;
  days: DailyHistoryDay[];
}

export interface LocationSearchItem {
  id: string;
  name: string;
  region: string;
  lat: number;
  lon: number;
  zoom: number;
  in_baha_domain: boolean;
  source?: string;
  score?: number;
}

export interface PointLiveWeather {
  location_name: string;
  lat: number;
  lon: number;
  in_baha_domain: boolean;
  source_mode: "live_open_meteo" | "offline_fallback";
  fetched_at: string;
  provider: string;
  temperature_c: number | null;
  humidity_pct: number | null;
  current_precip_mm: number | null;
  rain_last_24h_mm: number;
  rain_next_24h_mm: number;
  rain_measured_24h_mm?: number | null;
  rain_measured_source?: "vrain_api" | "operator_telemetry" | "unavailable";
  rain_measured_station?: string | null;
  wind_max_kmh: number;
  tide_msl_m: number | null;
  tide_level_m: number | null;
  glofas_discharge_m3s: number | null;
  source_note: string;
}

export interface TelegramBroadcastLog {
  id: number;
  sent_at: string;
  trigger_type: string;
  trigger_ref: string;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  summary: string;
}

export interface TelegramBotStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  transport: string;
  bot_username: string | null;
  last_error: string | null;
  gemini_fallback_enabled: boolean;
  early_rain_threshold_mm: number;
  cooldown_hours: number;
  active_subscribers: number;
  in_domain_subscribers: number;
  top_areas: { location_name: string; count: number }[];
  total_alerts_sent: number;
  total_broadcasts: number;
  last_broadcast: TelegramBroadcastLog | null;
}
