export type InfraState = "S0" | "S1" | "S2";
export type BaselineState = "S0" | "S1" | "S2";
export type EngineMode = "fast_lgbm" | "lsg_hybrid";
export type ChannelProfile = "paper1_base" | "c4_d35_n025";
export type L1Tier = "L1_low" | "L1_med" | "L1_high";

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
  coarse_grid_m?: number;
  affected_area_km2: number;
  p95_delta_h_m: number;
  max_delta_h_m: number;
  barriers: Array<Record<string, unknown>>;
}
export type HazardTier = "SAFE" | "CAUTION_VEHICLES" | "DANGER_PEDESTRIANS" | "EXTREME_STRUCTURAL";

export type OverlayMode =
  | "depth"
  | "delta_h"
  | "duration"
  | "hazard"
  | "arrival"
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

export interface PermanentWaterMeta {
  url: string;
  corners_lonlat: number[][];
  inland_water_km2: number;
  wc80_inland_km2: number;
  osm_river_km2: number;
  upland_water_km2: number;
  ocean_km2: number;
  mixed_bank_excluded_land_km2: number;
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

export interface CulvertZoneMetric {
  cells?: number;
  cells_fixed_hmax?: number;
  p95_dh_m?: number;
  p95_dh_cm?: number;
  mean_dh_m?: number;
  change_vs_p01_pct?: number;
  hmax_p95_dh_cm?: number;
  hmax_change_vs_p01_pct?: number;
  peak_inst_p95_dh_cm?: number;
  peak_inst_change_vs_p01_pct?: number;
  nov21_overpass_p95_dh_cm?: number;
}

export interface Culvert12hRow {
  sim_hours: number;
  q_m3s: number;
  rain_mm: number;
  tide_m: number;
  design: string;
  alphas: number[];
  added_span_m: number;
  zones: Record<"west_5km" | "southern_west_strip" | "d8_connected_W" | "hoa_thinh_commune", CulvertZoneMetric>;
}

export interface Culvert125hRow {
  design: string;
  alphas: number[];
  added_span_m: number;
  nov21_csi_s2: number;
  nov21_pod_s2: number;
  zones: Record<"west_5km" | "southern_west_strip" | "d8_connected_W" | "hoa_thinh_commune", CulvertZoneMetric>;
}

export interface LsgV3ModelMetric {
  n_test_scenarios: number;
  mae_all_m: number;
  rmse_all_m: number;
  mae_wet_ge015_m: number;
  nse_all: number;
  nse_wet: number;
  csi_015m: number;
  total_latency_ms: number;
  speedup_vs_150m_physics: number;
  s2_minus_s1_west_p95_true_m?: number;
  s2_minus_s1_west_p95_pred_m?: number;
  s2_minus_s1_recovery_pct?: number;
}

export interface LsgV3Benchmark {
  metadata?: {
    sim_hours?: number;
    coarse_grid_m?: number;
    n_scenarios?: number;
    n_active_cells?: number;
    training_cell_coverage_pct?: number;
    coarse_grid_ablation_nov2025?: {
      legacy_600m_uncarved?: { nse: number; recovery_pct: number; s2_minus_s1_p95_m: number };
      carved_300m_continuity?: { nse: number; recovery_pct: number; s2_minus_s1_p95_m: number };
    };
  };
  regime_a_unseen36_12h?: Record<string, LsgV3ModelMetric>;
  regime_b_discharge_ood_gt9500_12h?: Record<string, LsgV3ModelMetric>;
  regime_c_exact_nov2025_18133_12h?: Record<string, LsgV3ModelMetric>;
  regime_d_strict_zero_s2_ood_12h?: Record<string, LsgV3ModelMetric>;
  lsg_v3_top15_features?: Array<{ feature: string; importance_pct: number }>;
}

export interface WorldCoverGroupMetric {
  n_valid_px: number;
  obs_wet_pct: number;
  pred_wet_pct: number;
  csi: number;
  pod: number;
  precision: number;
  share_of_total_fp_pct: number;
  support_area_km2: number;
  csi_s1?: number;
  csi_sbh_only?: number;
}

export interface WorldCoverAudit {
  denominator_reconciliation?: Record<string, Record<string, number>>;
  worldcover_aggregated_breakdown?: Record<string, WorldCoverGroupMetric>;
  vpmc_125h_invariance_audit?: Record<string, {
    description: string;
    q_peak_m3s: number;
    nov21_csi_all_valid_s2: number;
    peak_inst_west_5km_p95_dh_cm?: number;
    peak_inst_d8_p95_dh_cm?: number;
  }>;
}

export interface DidValidStat {
  point_pp: number;
  block_se_pp: number;
  block_p_value: number;
  ci95_pp: number[];
  n_blocks: number;
}

export interface CorrectedRtcAudit {
  timeline?: Record<string, { observed_km2: number; common_km2: number; commune_observed_km2: number; commune_valid_km2: number }>;
  shared_wet_21_and_28_km2?: number;
  dry_season?: { net_db: number; ci95_db: number[]; corridor_n: number; control_n: number };
  did_valid?: Array<{
    band_label: string;
    valid_w_e: number[];
    placebo?: DidValidStat;
    vs_2021?: DidValidStat;
    vs_mean20_21?: DidValidStat;
    vs_five?: DidValidStat;
  }>;
}

export interface Ct01SeparationAudit {
  linear_redundancy_ols?: Record<string, { r2_linear: number; vif: number }>;
  nonlinear_oos_m2_predicting_ct01?: { pooled_r2: number; implied_nonlinear_vif: number; rmse: number };
  within_2025_contrasts?: Record<string, { auc_a: number; auc_b: number; delta_auc: { point: number; p_value: number; ci95: number[] } }>;
  sar_rtc_3zone_did?: Record<string, Record<string, unknown>>;
  physics_2d_3zone_all_fp?: Record<string, Record<string, { mean_dh_m?: number; p95_dh_m?: number; max_dh_m?: number; wet_delta_pp?: number }>>;
}

export interface ScadaHistoryPoint {
  reservoir_id: string;
  reservoir_name: string;
  obs_datetime_iso: string;
  htl_m: number | null;
  hdbt_m: number | null;
  hc_m: number | null;
  qve_m3s: number | null;
  sum_qx_m3s: number | null;
  qxt_m3s: number | null;
  qxm_m3s: number | null;
  ncxs: number | null;
  ncxm: number | null;
  qc_flag: "OK" | "SUSPECT_SPIKE" | "OUT_OF_RANGE" | string;
}

export interface MonitoringReservoir {
  id: string;
  reservoir_id: string;
  station_type: "reservoir";
  name: string;
  lat: number;
  lon: number;
  mnc_m: number;
  mndbt_m: number;
  datum: string;
  status: "ONLINE" | "OFFLINE" | "WATCH" | "ALERT" | string;
  qc_flag: string;
  latest: EvnReservoirRecord | null;
  routing_method: string;
  routed_confluence_m3s: number | null;
  vpmc_tau_h: number | null;
  history: ScadaHistoryPoint[];
}

export interface MonitoringRiverGauge {
  id: string;
  code: string;
  station_type: "river_gauge";
  name: string;
  lat: number;
  lon: number;
  bd1_m: number;
  bd2_m: number;
  bd3_m: number;
  peak_1993_m: number;
  peak_2025_m: number;
  datum: string;
  status: "MODEL_PROXY" | "ONLINE" | "BD1" | "BD2" | "BD3" | string;
  current_stage_m: number | null;
  stage_source: string | null;
  routed_discharge_m3s: number | null;
  datum_note: string;
}

export interface HourlyRainPoint {
  time_ict: string;
  rain_mm: number;
}

export interface MonitoringRainStation extends SubzoneRainRow {
  station_type: "rain_station";
  status: "ONLINE" | "OFFLINE" | "ALERT" | string;
}

export type SelectedMonitoringStation =
  | MonitoringReservoir
  | MonitoringRiverGauge
  | MonitoringRainStation;

export interface MonitoringStationsResponse {
  fetched_at: string;
  source_mode: "live_open_meteo" | "offline_fallback";
  hours: number;
  reservoirs: MonitoringReservoir[];
  river_gauges: MonitoringRiverGauge[];
  rain_subzones: MonitoringRainStation[];
  active_station_alerts: Array<{
    station_id: string;
    name: string;
    severity: "INFO" | "WARNING" | "CRITICAL" | string;
    message: string;
  }>;
}

export interface MetadataResponse {
  warm_start_available?: boolean;
  c4_available?: boolean;
  presets: PresetScenario[];
  sar_overlays: SarOverlayMeta[];
  hotspot_30m_meta: Hotspot30mMeta;
  permanent_water_meta?: PermanentWaterMeta;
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
  lsg_version?: string;
  field_calibration?: FieldCalibrationProfile;
  telemetry_feed_configured?: boolean;
  corrected_rtc_audit?: CorrectedRtcAudit;
  ct01_separation_audit?: Ct01SeparationAudit;
  worldcover_vpmc_audit?: WorldCoverAudit;
  culvert_12h_warmstart?: {
    metadata?: Record<string, unknown>;
    part1_12h_q18133?: Culvert12hRow[];
    part2_125h_warmstart_verification?: Culvert125hRow[];
  };
  lsg_v3_benchmark?: LsgV3Benchmark;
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
  min_delta_h_m?: number;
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

export interface Paper2DefenseParams {
  channel_profile?: ChannelProfile;
  l1_tier?: L1Tier | null;
  rail_alpha?: number;
  ql1a_alpha?: number;
  l3_floodway?: boolean;
  seg_alphas?: number[] | null;
}

export type InitStateMode = "cold" | "warm_live";
export interface WarmStartSummary {
  status: string;
  version: string;
  antecedent_hours: number;
  observed_until: string | null;
}

export interface PredictFloodRequest extends Paper2DefenseParams {
  init_state_mode?: InitStateMode;
  warm_start_version?: string;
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
  c4_available?: boolean;
  data_version: number;
  last_synced_at: string;
  is_rebuilding: boolean;
  watched_files_count: number;
  last_changed_files: string[];
  last_sync_mode: string;
}

export interface PredictFloodResponse {
  warm_start_info?: WarmStartSummary | null;
  channel_profile_used?: ChannelProfile;
  l1_tier_applied?: L1Tier | string | null;
  effective_peak_discharge_m3s?: number | null;
  rail_alpha_applied?: number;
  ql1a_alpha_applied?: number;
  l3_floodway_applied?: boolean;
  seg_alphas_applied?: number[] | null;
  l3_overtopped_faces?: number | null;
  l3_total_faces?: number | null;
  l3_max_head_m?: number | null;
  l3_status_note_vi?: string | null;
  operational_envelope_ok?: boolean;
  operational_envelope_warning_vi?: string | null;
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
  inundated_area_delta_km2?: number;
  gross_active_floodplain_wet_km2?: number;
  permanent_water_inland_km2?: number;
  permanent_water_wc80_inland_km2?: number;
  permanent_water_osm_river_km2?: number;
  permanent_water_upland_km2?: number;
  ocean_area_km2?: number;
  riverbed_sandbar_wet_km2?: number;
  mixed_bank_excluded_land_km2?: number;
  area_accounting_note_vi?: string;
  backwater_delta_H_mean_m: number;
  backwater_delta_H_p95_m: number;
  backwater_delta_H_max_m: number;
  delta_H_p05_m?: number;
  east_delta_H_p05_m?: number;
  all_floodplain_delta_H_mean_m?: number;
  hoa_thinh_p95_delta_H_m: number;
  southern_west_strip_p95_delta_H_m?: number;
  d8_connected_p95_delta_H_m?: number;
  hoa_thinh_commune_p95_delta_H_m?: number;
  lsg_version?: string;
  stagnation_p95_hours: number;
  extra_stagnation_p95_hours: number;
  extra_stagnation_p05_hours?: number;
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
  hazard_overlay_data_url?: string;
  arrival_overlay_data_url?: string;
  max_flow_hazard_index?: number;
  high_hazard_area_km2?: number;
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
  risk_tier: "SAFE" | "CAUTION" | "HIGH" | "EXTREME" | "PERMANENT_WATER" | "NO_DATA" | "OUT_OF_DOMAIN";
  surface_type?: "LAND_FLOODPLAIN" | "PERMANENT_WATER" | "MIXED_WATER_BANK" | "RIVERBED_SANDBAR" | "OCEAN_ESTUARY" | "UPLAND_HIGH" | "OUT_OF_DOMAIN";
  permanent_water_pct?: number;
  riverbed_sandbar_pct?: number;
  advisory_vi: string;
  nested_30m_available: boolean;
  nested_30m_delta_h_m?: number | null;
  nested_30m_dem_m?: number | null;
  arrival_time_hours?: number | null;
  rise_rate_m_per_h?: number | null;
  flow_hazard_index?: number;
  hazard_tier?: HazardTier;
  hazard_advice_vi?: string;
  hazard_advice_en?: string;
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
  routing_method?: "vpmc_4reach" | "fallback_096_factor" | string;
  vpmc_tau_sbh_h?: number | null;
  vpmc_tau_sh_h?: number | null;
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
  hourly_24h?: HourlyRainPoint[];
}

export interface Paper2PredictabilityRegime {
  id: "ROUTING_0_2H" | "AUTOREGRESSIVE_3_12H" | "ENVELOPE_12_24H" | string;
  horizon_h: string;
  title_vi: string;
  summary_vi: string;
}

type BcrQuantiles = [number, number, number];

export interface Paper2ZoneEquity {
  Zone_W_BuiltUp?: number;
  Zone_M_BuiltUp?: number;
  Zone_E_BuiltUp?: number;
  hoa_thinh_total?: number;
  crop_total?: number;
  all_built_plus_crop?: number;
}

export interface Paper2FiroZoneMetrics {
  dose_change_pct?: number;
  dh_mean_cm?: number;
  new_wet_pct?: number;
  zone_mean_pass?: boolean;
  no_local_increase?: boolean;
}

export interface Paper2RiskTransferRow {
  zone_mean_pass?: boolean;
  no_local_increase?: boolean;
  ddose_by_zone_mh?: Record<string, number>;
}

export interface Paper2DefensePortfolioItem {
  design_id: string;
  label: string;
  l1_tier: L1Tier | null;
  l2_config: string;
  l3_config: string | null;
  l3_floodway: boolean;
  rail_alpha?: number;
  ql1a_alpha?: number;
  ct01_alphas?: number[];
  operational_envelope: boolean;
  E_dose_red_pct: number;
  CAPEX_MUSD_central?: number;
  NPV30_gated_MUSD_p50?: number | null;
  Delta_EAD_gated_MUSD_yr?: number | null;
  Zone_Equity_Storm_H_MUSD?: Paper2ZoneEquity | null;
  BCR_gated_p10_p50_p90?: BcrQuantiles | null;
  forecast_BCR_common_D08_rule?: Partial<Record<`sigma_${10 | 20 | 30}pct`, {
    Q_trigger_m3s: number;
    p10_p50_p90_by_delay_h: Partial<Record<0 | 12 | 24, BcrQuantiles>>;
  }>> | null;
}

interface ChannelCalibrationCandidate {
  nov21_all_valid_bias: number;
  nov21_all_valid_csi: number;
  channel_box_wc80: {
    peak_lag_h_vs_0300: number;
    variants: { original: { delta_error_rmse_m: number } };
  };
}

export interface Paper2DefensePortfolioSummary {
  available: boolean;
  c4_available: boolean;
  channel_calibration: {
    selected_b0_cal?: string;
    candidates?: Partial<Record<"C0_uncal" | "C4_d35_n025", ChannelCalibrationCandidate>>;
  };
  stage1_ladder?: {
    risk_transfer_audit?: Record<string, Paper2RiskTransferRow>;
  } | null;
  empirical_storage_2020_2025: Record<string, unknown>;
  l1_storm_h_tiers: Record<string, Record<string, number>>;
  l3_summary: Record<string, unknown>;
  portfolios: Paper2DefensePortfolioItem[];
  pareto_frontier: (string | { design_id: string })[];
  knee_point: { design_id: string; chord_distance_norm: number } | null;
  firo_uncertainty: {
    lead_time_summary: Record<string, Record<string, Partial<Record<
      `lead_${0 | 18 | 30 | 42}h`, Record<string, Paper2FiroZoneMetrics>
    >>>>;
    trigger_curve: Record<string, unknown>;
  };
  cba_assumptions: Record<string, unknown>;
  baseline_storm_h_damage_musd: { All_BuiltUp?: number; Total_Crop?: number } | null;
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

export interface ForecastEnvelopeRequest extends Omit<PredictFloodRequest, "discharge_rate" | "cross_section_lat" | "engine_mode" | "compare_baseline"> {
  sbh_release_m3s: number;
  sh_release_m3s: number;
  sbh_inflow_m3s?: number | null;
  sh_inflow_m3s?: number | null;
  inflow_trend_m3s_per_h?: number;
  engine_mode?: EngineMode;
  compare_baseline?: BaselineState;
  scada_lag_h: number;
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

export interface ZaloBotStatus extends TelegramBotStatus {
  bot_id?: string | null;
  bot_name?: string | null;
}

export interface HoldoutSarMetrics {
  csi: number;
  pod: number;
  far: number;
  precision: number;
  f1: number;
  accuracy: number;
  balanced_accuracy: number;
  obs_area_km2?: number;
  pred_area_km2?: number;
  support_area_km2?: number;
  area_agreement_pct?: number;
  n_events?: number;
}

export interface HoldoutSarEventRow {
  event_id: string;
  split: string;
  overpass_ict?: string;
  infra_state: string;
  q_m3s: number;
  r_24h_mm: number;
  tide_m: number;
  sar_file: string;
  all_valid: HoldoutSarMetrics;
  open_sar: HoldoutSarMetrics;
}

export interface HoldoutPhysicsFidelityRow {
  scenario_id: string;
  label_vi: string;
  q_m3s: number;
  r_24h_mm: number;
  tide_m: number;
  engine_mode: "fast_lgbm" | "lsg_hybrid";
  nse: number;
  r2: number;
  mae_all_m: number;
  mae_wet_ge015_m: number;
  rmse_all_m: number;
  csi_015m: number;
  f1_015m: number;
  pod_015m: number;
  physics_150m_ms: number;
  surrogate_ms: number;
  speedup_x: number;
}

export interface Holdout2026ValidationReport {
  schema: "baha.holdout_2026_validation.v1";
  provenance: {
    generated_at_utc: string;
    training_cutoff_year: number;
    w7_2026_used_to_fit: boolean;
    model_modified: boolean;
    engine_version: string;
    c4_available: boolean;
    training_data_scope_vi: string;
    training_data_scope_en: string;
    nov2026_forcing_summary: Record<string, number>;
    frozen_artifacts: Array<{
      relative_path: string;
      size_bytes: number;
      mtime_utc: string;
      sha256: string;
    }>;
  };
  pillar_a_sar_12h_comparison: {
    depth_threshold_m: number;
    profiles: Record<
      string,
      {
        label: string;
        modes: Record<
          string,
          {
            events_le2025: HoldoutSarEventRow[];
            summary_le2025: Record<string, { all_valid: HoldoutSarMetrics; open_sar: HoldoutSarMetrics }>;
            events_2026_rtc_v1: HoldoutSarEventRow[];
            summary_2026_rtc_v1: {
              mean: { all_valid: HoldoutSarMetrics; open_sar: HoldoutSarMetrics };
              delta_vs_le2025_all9: { all_valid: Record<string, number>; open_sar: Record<string, number> };
            };
            events_2026_dry2026_core: HoldoutSarEventRow[];
            summary_2026_dry2026_core: {
              mean: { all_valid: HoldoutSarMetrics; open_sar: HoldoutSarMetrics };
            };
          }
        >;
      }
    >;
  };
  pillar_b_warmstart_multiday_2026: {
    profiles: Record<
      string,
      Array<{
        case_id: string;
        label: string;
        sim_hours: number;
        metrics_rtc_v1: { all_valid: HoldoutSarMetrics; open_sar: HoldoutSarMetrics };
        metrics_dry2026_core: { all_valid: HoldoutSarMetrics; open_sar: HoldoutSarMetrics };
      }>
    >;
    reference_nov2025_125h_warmstart: Record<string, HoldoutSarMetrics>;
  };
  pillar_c_physics_150m_fidelity_2026: {
    profiles: Record<string, HoldoutPhysicsFidelityRow[]>;
    reference_le2025_unseen36: Record<string, Record<string, number>>;
  };
  pillar_d_inflow_and_gauge_2026: Record<string, unknown>;
  web_highlights: {
    headline_cards: Array<{
      id: string;
      title_vi: string;
      title_en: string;
      value: string;
      delta: string;
      detail_vi: string;
      detail_en: string;
    }>;
    takeaways_vi: string[];
    takeaways_en: string[];
    limitations_vi: string[];
    limitations_en: string[];
  };
}
