"""Pydantic v2 request and response schemas for BaHa-FloodGuard Production API (v3.1.0)."""

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

AlertLevel = Literal["LEVEL_1_NORMAL", "LEVEL_2_WATCH", "LEVEL_3_WARNING", "LEVEL_4_EMERGENCY"]
HazardTier = Literal["SAFE", "CAUTION_VEHICLES", "DANGER_PEDESTRIANS", "EXTREME_STRUCTURAL"]


class CustomBarrierSpec(BaseModel):
    model_config = {"extra": "forbid"}
    name: str = Field("Công trình mới", min_length=1, max_length=120)
    lat_start: float = Field(..., ge=12.88, le=13.18)
    lon_start: float = Field(..., ge=108.95, le=109.42)
    lat_end: float = Field(..., ge=12.88, le=13.18)
    lon_end: float = Field(..., ge=108.95, le=109.42)
    crest_rise_m: float = Field(3.0, ge=0.5, le=6.0)
    culvert_alpha: float = Field(0.06, ge=0.01, le=0.40)


class CustomBarrierImpactSummary(BaseModel):
    barrier_count: int
    total_length_km: float
    rasterized_600m_cells: int
    coarse_grid_m: float = 600.0
    affected_area_km2: float
    p95_delta_h_m: float
    max_delta_h_m: float
    barriers: List[CustomBarrierSpec]


class WarmStartSummary(BaseModel):
    status: str
    version: str
    antecedent_hours: float
    observed_until: Optional[str] = None


class PredictFloodRequest(BaseModel):
    init_state_mode: Literal["cold", "warm_live"] = "cold"
    warm_start_version: Optional[str] = Field(None, max_length=80)
    discharge_rate: float = Field(18133.43, ge=0.0, le=20000.0, description="VPMC-routed Ba River confluence discharge (SBH + Song Hinh, m3/s)")
    rainfall_24h: float = Field(260.0, ge=0.0, le=600.0, description="24-hour floodplain rainfall (mm)")
    tide_level: float = Field(1.9, ge=0.0, le=3.0, description="East Sea coastal tide level (m)")
    infra_state: Literal["S0", "S1", "S2"] = Field("S2", description="S0=1993 Natural, S1=2021 QL1A, S2=2025 QL1A+CT01")
    compare_baseline: Literal["S0", "S1", "S2"] = Field("S1", description="Counterfactual baseline for ΔH & ΔT")
    infrastructure_active: Optional[bool] = Field(None, description="Legacy Stage 1 alias (maps true->S2, false->S0)")
    cross_section_lat: float = Field(13.0004, ge=12.89, le=13.17, description="Latitude for West-East transect")
    engine_mode: Literal["fast_lgbm", "lsg_hybrid"] = Field(
        "fast_lgbm", description="fast_lgbm (12h pure-geometry LightGBM) or lsg_hybrid (carved 300m 2D Physics + 150m LSG-v3 Residual)"
    )
    culvert_alpha: float = Field(0.06, ge=0.01, le=0.40, description="CT.01 culvert opening ratio (Gap A)")
    retrofit_design_id: Optional[str] = Field(None, description="Optional Gap E design ID (P-01..P-12 + uniform_P-02/04/07)")
    seg_alphas: Optional[List[float]] = Field(None, description="Optional 4-segment CT.01 opening ratios")
    downstream_rain_4zones_mm: Optional[List[float]] = Field(
        None,
        description="Optional 4-zone 24h downstream rain [Cung_Son, Tuy_Hoa, Hoa_Thinh, O_Loan] in mm",
    )
    custom_barriers: Optional[List[CustomBarrierSpec]] = Field(
        None,
        max_length=5,
        description="Optional newly constructed road/dike barriers evaluated on carved 300m 2D physics + 150m LSG-v3",
    )

    channel_profile: Literal["paper1_base", "c4_d35_n025"] = Field("c4_d35_n025", description="Channel conveyance profile: calibrated C4_d35_n025 (default)")
    l1_tier: Optional[Literal["L1_low", "L1_med", "L1_high"]] = Field(None, description="Optional Layer 1 mass-conserving reservoir pre-release tier")
    rail_alpha: float = Field(0.06, ge=0.01, le=0.40, description="North-South Railway culvert opening ratio (L2)")
    ql1a_alpha: float = Field(0.06, ge=0.01, le=0.40, description="QL.1A culvert opening ratio (L2; QL.25/29 stays locked at 0.06)")
    l3_floodway: bool = Field(False, description="Enable Layer 3 CT.01 cropland fuse-plug floodways (28 safe cells, +0.8 m crest)")

    @field_validator("downstream_rain_4zones_mm")
    @classmethod
    def validate_downstream_rain(cls, v: Optional[List[float]]) -> Optional[List[float]]:
        if v is None:
            return None
        if len(v) != 4:
            raise ValueError("downstream_rain_4zones_mm must contain exactly 4 zone totals")
        for item in v:
            if not (0.0 <= item <= 600.0):
                raise ValueError("each zone rainfall must be within [0.0, 600.0] mm")
        return v

    @field_validator("seg_alphas")
    @classmethod
    def validate_seg_alphas(cls, v: Optional[List[float]]) -> Optional[List[float]]:
        if v is None:
            return None
        if len(v) != 4:
            raise ValueError("seg_alphas must contain exactly 4 segment opening ratios")
        for item in v:
            if not (0.01 <= item <= 0.50):
                raise ValueError("each segment opening ratio must be within [0.01, 0.50]")
        return v


class CorridorSegmentStatus(BaseModel):
    segment_name: str
    status: Literal["SAFE", "CAUTION", "IMPASSABLE"]
    max_depth_m: float
    mean_depth_m: float
    impassable_pct: float
    caution_pct: float


class CrossSectionPoint(BaseModel):
    easting_km: float
    lon: float
    signed_dist_km: float
    ground_m: float
    stage_base_m: float
    stage_active_m: float
    delta_h_m: float
    is_ct01: bool
    is_ql1a: bool


class CrossSectionResponse(BaseModel):
    latitude_deg: float
    infra_state: str
    compare_baseline: str
    max_delta_h_m: float
    min_delta_h_m: float = 0.0
    points: List[CrossSectionPoint]


class PredictFloodResponse(BaseModel):
    warm_start_info: Optional[WarmStartSummary] = None
    channel_profile_used: Literal["paper1_base", "c4_d35_n025"] = "c4_d35_n025"
    l1_tier_applied: Optional[str] = None
    effective_peak_discharge_m3s: Optional[float] = None
    rail_alpha_applied: float = 0.06
    ql1a_alpha_applied: float = 0.06
    l3_floodway_applied: bool = False
    seg_alphas_applied: Optional[List[float]] = None
    l3_overtopped_faces: Optional[int] = None
    l3_total_faces: Optional[int] = None
    l3_max_head_m: Optional[float] = None
    l3_status_note_vi: Optional[str] = None
    operational_envelope_ok: bool = True
    operational_envelope_warning_vi: Optional[str] = None
    data_version: int = 0
    inference_time_ms: float
    speedup_vs_physics: float
    engine_mode_used: str
    effective_culvert_alpha: float
    active_retrofit_design: Optional[str] = None
    infra_state: str
    compare_baseline: str
    max_flood_depth_m: float
    inundated_area_km2: float
    baseline_inundated_area_km2: float
    inundated_area_delta_km2: float = 0.0
    gross_active_floodplain_wet_km2: float = 0.0
    permanent_water_inland_km2: float = 26.82
    permanent_water_wc80_inland_km2: float = 21.29
    permanent_water_osm_river_km2: float = 5.53
    permanent_water_upland_km2: float = 2.94
    ocean_area_km2: float = 109.60
    riverbed_sandbar_wet_km2: float = 0.0
    mixed_bank_excluded_land_km2: float = 25.76
    area_accounting_note_vi: str = ""
    backwater_delta_H_mean_m: float
    backwater_delta_H_p95_m: float
    backwater_delta_H_max_m: float
    delta_H_p05_m: float = 0.0
    east_delta_H_p05_m: float = 0.0
    all_floodplain_delta_H_mean_m: float = 0.0
    hoa_thinh_p95_delta_H_m: float
    southern_west_strip_p95_delta_H_m: float = 0.0
    d8_connected_p95_delta_H_m: float = 0.0
    hoa_thinh_commune_p95_delta_H_m: float = 0.0
    lsg_version: str = "lsg_v3_carved_300m_12h"
    stagnation_p95_hours: float
    extra_stagnation_p95_hours: float
    extra_stagnation_p05_hours: float = 0.0
    lateral_thrust_p95_kn_m: float
    road_safe_pct: float
    road_caution_pct: float
    road_impassable_pct: float
    alert_level: AlertLevel
    alert_label_vi: str
    recommended_actions: List[str]
    estimated_exposed_households: int
    cut_off_segments: List[CorridorSegmentStatus]
    flooded_road_geojson: Dict[str, Any]
    depth_overlay_data_url: str
    delta_h_overlay_data_url: str
    duration_overlay_data_url: str
    hazard_overlay_data_url: str = ""
    arrival_overlay_data_url: str = ""
    max_flow_hazard_index: float = 0.0
    high_hazard_area_km2: float = 0.0
    mesh_corners_lonlat: List[List[float]]
    cross_section: CrossSectionResponse
    custom_barrier_summary: Optional[CustomBarrierImpactSummary] = None
    downstream_rain_mode: Literal["uniform", "idw_4zone"] = "uniform"


class PointInspectResponse(BaseModel):
    latitude_deg: float
    longitude_deg: float
    in_domain: bool
    in_active_floodplain: bool
    ground_elev_m: float
    flood_depth_m: float
    baseline_depth_m: float
    water_surface_elev_m: float
    delta_h_m: float
    duration_hours: float
    extra_duration_hours: float
    signed_dist_ct01_km: float
    side_of_ct01: Literal["WEST_UPSTREAM", "EAST_DOWNSTREAM", "CORRIDOR"]
    risk_tier: Literal["SAFE", "CAUTION", "HIGH", "EXTREME", "PERMANENT_WATER", "NO_DATA", "OUT_OF_DOMAIN"]
    surface_type: Literal[
        "LAND_FLOODPLAIN",
        "PERMANENT_WATER",
        "MIXED_WATER_BANK",
        "RIVERBED_SANDBAR",
        "OCEAN_ESTUARY",
        "UPLAND_HIGH",
        "OUT_OF_DOMAIN",
    ] = "LAND_FLOODPLAIN"
    permanent_water_pct: float = 0.0
    riverbed_sandbar_pct: float = 0.0
    advisory_vi: str
    nested_30m_available: bool = False
    nested_30m_delta_h_m: Optional[float] = None
    nested_30m_dem_m: Optional[float] = None
    arrival_time_hours: Optional[float] = None
    rise_rate_m_per_h: Optional[float] = None
    flow_hazard_index: float = 0.0
    hazard_tier: HazardTier = "SAFE"
    hazard_advice_vi: str = ""
    hazard_advice_en: str = ""


class FieldSurveyUpdate(BaseModel):
    model_config = {"extra": "forbid"}
    observed_chainage_km: Optional[str] = Field(None, max_length=120)
    structure_type: Optional[str] = Field(None, max_length=160)
    aperture_width_m: Optional[float] = Field(None, ge=0.0, le=500.0)
    aperture_height_m: Optional[float] = Field(None, ge=0.0, le=50.0)
    barrel_count: Optional[int] = Field(None, ge=0, le=50)
    invert_elev_m: Optional[float] = Field(None, ge=-10.0, le=100.0)
    debris_blockage_pct: Optional[float] = Field(None, ge=0.0, le=100.0)
    west_hwm_m: Optional[float] = Field(None, ge=0.0, le=20.0)
    east_hwm_m: Optional[float] = Field(None, ge=0.0, le=20.0)
    observed_delta_h_m: Optional[float] = Field(None, ge=-5.0, le=10.0)
    resident_duration_h: Optional[float] = Field(None, ge=0.0, le=240.0)
    surveyor_name: Optional[str] = Field(None, max_length=120)
    notes: Optional[str] = Field(None, max_length=1000)


class FieldSurveyVerification(BaseModel):
    reviewer_name: str = Field(..., min_length=2, max_length=120)
    model_config = {"extra": "forbid"}


class IncidentCreate(BaseModel):
    location_name: str = Field(..., min_length=2, max_length=160)
    latitude_deg: float = Field(..., ge=-90.0, le=90.0)
    longitude_deg: float = Field(..., ge=-180.0, le=180.0)
    category: Literal["FLOOD_DEPTH", "CULVERT_CLOGGING", "ROAD_CUTOFF", "SLOPE_EMBANKMENT_DAMAGE"]
    severity: Literal["INFO", "WARNING", "CRITICAL"]
    measured_depth_m: Optional[float] = Field(None, ge=0.0, le=15.0)
    reporter_name: str = Field(..., min_length=2, max_length=100)
    description: str = Field(..., min_length=4, max_length=1000)


class IncidentStatusPatch(BaseModel):
    status: Literal["OPEN", "VERIFIED", "RESOLVED"]


class IncidentAiFilterRequest(BaseModel):
    model_config = {"extra": "forbid"}
    only_unchecked: bool = True
    auto_resolve_spam: bool = False
    max_items: int = Field(20, ge=1, le=50)


class BulletinCreate(BaseModel):
    author: str = Field(..., min_length=2, max_length=100)
    alert_level: AlertLevel
    title: str = Field(..., min_length=4, max_length=200)
    message: str = Field(..., min_length=5, max_length=1500)
    discharge_rate: float = Field(..., ge=0.0, le=20000.0)
    rainfall_24h: float = Field(..., ge=0.0, le=600.0)
    tide_level: float = Field(..., ge=0.0, le=3.0)
    infra_state: Literal["S0", "S1", "S2"]
    culvert_alpha: float = Field(0.06, ge=0.01, le=0.40)
    inundated_area_km2: float = Field(..., ge=0.0, le=500.0)
    west_p95_delta_h_m: float = Field(..., ge=-2.0, le=10.0)
    road_impassable_pct: float = Field(..., ge=0.0, le=100.0)


class DamTelemetryCreate(BaseModel):
    model_config = {"extra": "forbid"}
    discharge_rate: float = Field(..., ge=0.0, le=20000.0)
    cung_son_level_m: Optional[float] = Field(None, ge=0.0, le=60.0)
    rainfall_24h: Optional[float] = Field(None, ge=0.0, le=600.0)
    tide_level: Optional[float] = Field(None, ge=0.0, le=3.0)
    source_ref: str = Field(..., min_length=3, max_length=200)
    operator: str = Field("Trực ban Chỉ huy PCTT", min_length=2, max_length=100)
    ttl_hours: float = Field(6.0, ge=0.5, le=24.0)
    notes: str = Field("", max_length=500)
    use_field_verified_culverts: bool = False


class DamTelemetryRecord(BaseModel):
    id: int
    recorded_at: str
    expires_at: str
    ttl_hours: float
    discharge_rate: float
    cung_son_level_m: Optional[float] = None
    rainfall_24h: Optional[float] = None
    tide_level: Optional[float] = None
    source_ref: str
    operator: str
    notes: str
    use_field_verified_culverts: bool = False
    is_active: bool
    is_expired: bool
    remaining_minutes: int


class StacIngestRequest(BaseModel):
    model_config = {"extra": "forbid"}
    item_id: str = Field(..., min_length=6, max_length=120, pattern=r"^[A-Za-z0-9._-]+$")


class PublicUncertaintySummary(BaseModel):
    nominal_alpha: float
    worst_case_alpha: float
    nominal_area_km2: float
    worst_case_area_km2: float
    nominal_max_depth_m: float
    worst_case_max_depth_m: float
    nominal_road_impassable_pct: float
    worst_case_road_impassable_pct: float
    nominal_alert_level: str
    worst_case_alert_level: str


class PublicLiveStatusResponse(BaseModel):
    mode: Literal["LIVE_OFFICIAL", "BACKGROUND_WATCH"]
    cadence_summary_vi: str
    disclaimer_vi: str
    live_conditions: Dict[str, Any]
    active_telemetry: Optional[DamTelemetryRecord] = None
    latest_telemetry: Optional[DamTelemetryRecord] = None
    active_bulletin: Optional[Dict[str, Any]] = None
    open_incidents_count: int = 0
    uncertainty_summary: Optional[PublicUncertaintySummary] = None
    baseline_prediction: Optional[PredictFloodResponse] = None
    worst_case_prediction: Optional[PredictFloodResponse] = None


class ExpertAuthRequest(BaseModel):
    model_config = {"extra": "forbid"}
    password: str = Field(..., min_length=1, max_length=200)


class ForecastEnvelopeRequest(BaseModel):
    init_state_mode: Literal["cold", "warm_live"] = "cold"
    warm_start_version: Optional[str] = Field(None, max_length=80)
    sbh_release_m3s: float = Field(1316.0, ge=0.0, le=20000.0)
    sh_release_m3s: float = Field(1209.6, ge=0.0, le=5000.0)
    sbh_inflow_m3s: Optional[float] = Field(None, ge=0.0, le=20000.0)
    sh_inflow_m3s: Optional[float] = Field(None, ge=0.0, le=5000.0)
    inflow_trend_m3s_per_h: float = Field(0.0, ge=-3000.0, le=3000.0)
    rainfall_24h: float = Field(150.0, ge=0.0, le=600.0)
    downstream_rain_4zones_mm: Optional[List[float]] = None
    tide_level: float = Field(1.5, ge=0.0, le=3.0)
    infra_state: Literal["S0", "S1", "S2"] = "S2"
    compare_baseline: Optional[Literal["S0", "S1", "S2"]] = None
    engine_mode: Optional[Literal["fast_lgbm", "lsg_hybrid"]] = None
    culvert_alpha: float = Field(0.06, ge=0.01, le=0.40)
    retrofit_design_id: Optional[str] = None
    seg_alphas: Optional[List[float]] = None
    channel_profile: Literal["paper1_base", "c4_d35_n025"] = "c4_d35_n025"
    l1_tier: Optional[Literal["L1_low", "L1_med", "L1_high"]] = None
    rail_alpha: float = Field(0.06, ge=0.01, le=0.40)
    ql1a_alpha: float = Field(0.06, ge=0.01, le=0.40)
    l3_floodway: bool = False
    scada_lag_h: int = Field(1, ge=0, le=3)
    custom_barriers: Optional[List[CustomBarrierSpec]] = Field(None, max_length=5)

    @field_validator("seg_alphas")
    @classmethod
    def validate_envelope_segments(cls, v: Optional[List[float]]) -> Optional[List[float]]:
        return PredictFloodRequest.validate_seg_alphas(v)

    @field_validator("downstream_rain_4zones_mm")
    @classmethod
    def validate_envelope_rain(cls, v: Optional[List[float]]) -> Optional[List[float]]:
        if v is None:
            return None
        if len(v) != 4:
            raise ValueError("downstream_rain_4zones_mm must contain exactly 4 zone totals")
        for item in v:
            if not (0.0 <= item <= 600.0):
                raise ValueError("each zone rainfall must be within [0.0, 600.0] mm")
        return v


class ForecastHorizonPoint(BaseModel):
    lead_h: int
    regime: Literal["ROUTING_0_2H", "AUTOREGRESSIVE_3_12H", "ENVELOPE_12_24H"]
    regime_label_vi: str
    hold_q_m3s: float
    trend_q_m3s: float
    balance_q_m3s: float
    hold_area_km2: float
    trend_area_km2: float
    balance_area_km2: float
    hold_max_depth_m: float
    balance_max_depth_m: float
    balance_alert_level: AlertLevel


class ForecastEnvelopeResponse(BaseModel):
    methodology_note_vi: str
    nwp_latency_warning_vi: str
    disclaimer_vi: str
    scada_lag_h: int
    short_lead_096_q_m3s: float
    horizons: List[ForecastHorizonPoint]
    balance_24h_prediction: PredictFloodResponse


class AssistantChatHistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(..., min_length=1, max_length=600)


class AssistantChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=600)
    portal: Literal["citizen", "dss"] = "citizen"
    lang: Literal["vi", "en"] = "vi"
    group_title: Optional[str] = Field(default=None, max_length=160)
    step_title: Optional[str] = Field(default=None, max_length=160)
    step_summary: Optional[str] = Field(default=None, max_length=400)
    live_mode: Optional[str] = Field(default=None, max_length=40)
    ui_context: Optional[str] = Field(default=None, max_length=400)
    history: List[AssistantChatHistoryItem] = Field(default_factory=list, max_length=6)


class AssistantChatResponse(BaseModel):
    reply: str
    source: Literal["gemini", "fallback"]
    suggested_followups: List[str] = Field(default_factory=list)
