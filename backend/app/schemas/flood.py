"""Pydantic v2 request and response schemas for BaHa-FloodGuard Production API (v3.0)."""

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator


class PredictFloodRequest(BaseModel):
    discharge_rate: float = Field(16100.0, ge=500.0, le=18000.0, description="Song Ba Ha release discharge (m3/s)")
    rainfall_24h: float = Field(260.0, ge=0.0, le=600.0, description="24-hour floodplain rainfall (mm)")
    tide_level: float = Field(1.9, ge=0.0, le=3.0, description="East Sea coastal tide level (m)")
    infra_state: Literal["S0", "S1", "S2"] = Field("S2", description="S0=1993 Natural, S1=2021 QL1A, S2=2025 QL1A+CT01")
    compare_baseline: Literal["S0", "S1"] = Field("S1", description="Counterfactual baseline for ΔH & ΔT")
    infrastructure_active: Optional[bool] = Field(None, description="Legacy Stage 1 alias (maps true->S2, false->S0)")
    cross_section_lat: float = Field(13.0004, ge=12.89, le=13.17, description="Latitude for West-East transect")
    engine_mode: Literal["fast_lgbm", "lsg_hybrid"] = Field(
        "fast_lgbm", description="fast_lgbm (~50ms) or lsg_hybrid (600m 2D Physics + 150m Residual LightGBM)"
    )
    culvert_alpha: float = Field(0.06, ge=0.01, le=0.40, description="CT.01 culvert opening ratio (Gap A)")
    retrofit_design_id: Optional[str] = Field(None, description="Optional Gap E design ID (P-01..P-07)")
    seg_alphas: Optional[List[float]] = Field(None, description="Optional 4-segment CT.01 opening ratios")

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
    points: List[CrossSectionPoint]


class PredictFloodResponse(BaseModel):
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
    backwater_delta_H_mean_m: float
    backwater_delta_H_p95_m: float
    backwater_delta_H_max_m: float
    hoa_thinh_p95_delta_H_m: float
    stagnation_p95_hours: float
    extra_stagnation_p95_hours: float
    lateral_thrust_p95_kn_m: float
    road_safe_pct: float
    road_caution_pct: float
    road_impassable_pct: float
    alert_level: str
    alert_label_vi: str
    recommended_actions: List[str]
    estimated_exposed_households: int
    cut_off_segments: List[CorridorSegmentStatus]
    flooded_road_geojson: Dict[str, Any]
    depth_overlay_data_url: str
    delta_h_overlay_data_url: str
    duration_overlay_data_url: str
    mesh_corners_lonlat: List[List[float]]
    cross_section: CrossSectionResponse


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
    risk_tier: Literal["SAFE", "CAUTION", "HIGH", "EXTREME"]
    advisory_vi: str
    nested_30m_available: bool = False
    nested_30m_delta_h_m: Optional[float] = None
    nested_30m_dem_m: Optional[float] = None


class FieldSurveyUpdate(BaseModel):
    observed_chainage_km: Optional[str] = None
    structure_type: Optional[str] = None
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
    survey_status: Optional[Literal["PENDING", "VERIFIED"]] = None


class IncidentCreate(BaseModel):
    location_name: str = Field(..., min_length=2, max_length=160)
    latitude_deg: float = Field(..., ge=12.75, le=13.35)
    longitude_deg: float = Field(..., ge=108.85, le=109.55)
    category: Literal["FLOOD_DEPTH", "CULVERT_CLOGGING", "ROAD_CUTOFF", "SLOPE_EMBANKMENT_DAMAGE"]
    severity: Literal["INFO", "WARNING", "CRITICAL"]
    measured_depth_m: Optional[float] = Field(None, ge=0.0, le=15.0)
    reporter_name: str = Field(..., min_length=2, max_length=100)
    description: str = Field(..., min_length=4, max_length=1000)


class IncidentStatusPatch(BaseModel):
    status: Literal["OPEN", "VERIFIED", "RESOLVED"]


class BulletinCreate(BaseModel):
    author: str = Field(..., min_length=2, max_length=100)
    alert_level: Literal["LEVEL_1_NORMAL", "LEVEL_2_WATCH", "LEVEL_3_WARNING", "LEVEL_4_EMERGENCY"]
    title: str = Field(..., min_length=4, max_length=200)
    message: str = Field(..., min_length=5, max_length=1500)
    discharge_rate: float = Field(..., ge=500.0, le=18000.0)
    rainfall_24h: float = Field(..., ge=0.0, le=600.0)
    tide_level: float = Field(..., ge=0.0, le=3.0)
    infra_state: Literal["S0", "S1", "S2"]
    culvert_alpha: float = Field(0.06, ge=0.01, le=0.40)
    inundated_area_km2: float = Field(..., ge=0.0, le=500.0)
    west_p95_delta_h_m: float = Field(..., ge=-2.0, le=10.0)
    road_impassable_pct: float = Field(..., ge=0.0, le=100.0)
