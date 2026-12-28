"""Paper 2 predictability summary and multi-horizon conditional forecast envelope service."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

from app.core.config import BASE_DIR, evaluate_operational_alert
from app.models.surrogate_engine import SurrogateEngine
from app.schemas.flood import (
    ForecastEnvelopeRequest,
    ForecastEnvelopeResponse,
    ForecastHorizonPoint,
    PredictFloodRequest,
)

RESEARCH_RESULTS_DIR = BASE_DIR.parent.parent / "results"
HORIZONS = (1, 3, 6, 12, 24)


def _read_optional_json(name: str) -> Dict[str, Any] | None:
    path = RESEARCH_RESULTS_DIR / name
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except Exception:
        return None


def load_paper2_defense_cba_summary(eng: Optional[SurrogateEngine] = None) -> Dict[str, Any]:
    """Join the lightweight hydraulic, Pareto and economic results by design ID."""
    data = eng.research_metrics.get("paper2_defense_cba", {}) if eng else {}
    configs = data.get("culvert_configs", {})
    cba = data.get("cba", {})
    portfolios = []
    for row in data.get("tier_a_designs", []):
        config = configs.get(row.get("l2_config"), {})
        portfolios.append({
            **row, **config, **cba.get("designs", {}).get(row["design_id"], {}),
            "l3_floodway": row.get("l3_config") == "l3_4km_080",
        })
    pareto = data.get("pareto", {}).get("zrt_major_operational_equiv_cost", {})
    lead_times = ("lead_0h", "lead_18h", "lead_30h", "lead_42h")
    return {
        "available": bool(portfolios),
        "c4_available": bool(eng and eng.c4_available),
        "channel_calibration": data.get("stage0_calibration", {}),
        "empirical_storage_2020_2025": data.get("empirical_storage_2020_2025", {}),
        "l1_storm_h_tiers": data.get("l1_analysis", {}).get("storms", {}).get("Storm_H", {}).get("tiers", {}),
        "l3_summary": data.get("l3_configs", {}).get("l3_4km_080", {}),
        "portfolios": portfolios,
        "pareto_frontier": pareto.get("frontier_ids") or pareto.get("frontier", []),
        "knee_point": pareto.get("knee_point"),
        "firo_uncertainty": {
            "lead_time_summary": {
                storm: {
                    strategy: {lead: leads[lead] for lead in lead_times if lead in leads}
                    for strategy, leads in strategies.items()
                }
                for storm, strategies in data.get("lead_time_summary", {}).items()
            },
            "trigger_curve": data.get("trigger_curve", {}),
        },
        "cba_assumptions": cba.get("assumptions", {}),
        "baseline_storm_h_damage_musd": cba.get("baseline_Storm_H_damage_MUSD"),
    }


def load_paper2_predictability_summary() -> Dict[str, Any]:
    """Return locked Paper 2 predictability limits, NWP S3 latencies, and zero-S2 ablations."""
    p2_summary = _read_optional_json("paper2_multizone_ood_2025_2026_results.json")
    p2_ablation = _read_optional_json("paper2_phase1_projection_ablation.json")
    p2_v2 = _read_optional_json("paper2_phase0d_v2_audit.json")

    if p2_v2 and "nwp" in p2_v2:
        w6_nwp = p2_v2["nwp"]["windows"]["W6"]
        w7_nwp = p2_v2["nwp"]["windows"]["W7"]
        s3_latency = {
            "w6_cycles": w6_nwp["cycles"],
            "w6_lag48_median_h": round(w6_nwp["lag48_h"]["median"], 3),
            "w6_lag48_max_h": round(w6_nwp["lag48_h"]["max"], 3),
            "w7_cycles": w7_nwp["cycles"],
            "w7_lag48_median_h": round(w7_nwp["lag48_h"]["median"], 3),
            "w7_lag48_max_h": round(w7_nwp["lag48_h"]["max"], 3),
            "w7_delayed_cycles": w7_nwp["delayed_cycles"],
        }
    else:
        s3_latency = {
            "w6_cycles": 82,
            "w6_lag48_median_h": 7.012,
            "w6_lag48_max_h": 7.570,
            "w7_cycles": 26,
            "w7_lag48_median_h": 7.569,
            "w7_lag48_max_h": 25.209,
            "w7_delayed_cycles": 3,
        }

    if p2_ablation and "phase1b" in p2_ablation:
        c16 = p2_ablation["phase1b"]["cases"]["joint_ood"]
        zero_s2_ood = {
            "pure_code_csi_015m": round(c16["S2_pure_code_locked"]["csi_015m"], 4),
            "pure_geometry_csi_015m": round(c16["S2_pure_geometry_locked"]["csi_015m"], 4),
            "lsg_conserved_csi_015m": round(c16["S2_locked_conserved"]["csi_015m"], 4),
            "lsg_raw_csi_015m": round(c16["S2_unprojected_raw"]["csi_015m"], 4),
        }
    else:
        zero_s2_ood = {
            "pure_code_csi_015m": 0.3335,
            "pure_geometry_csi_015m": 0.3409,
            "lsg_conserved_csi_015m": 0.0570,
            "lsg_raw_csi_015m": 0.2717,
        }

    return {
        "decision": p2_summary.get("decision") if p2_summary else "Research evaluation only. Operational warning time remains unidentified.",
        "regimes": [
            {
                "id": "ROUTING_0_2H",
                "horizon_h": "0–2 h",
                "title_vi": "Chặng truyền sóng cửa đập (0–2 giờ)",
                "summary_vi": "Dòng chảy phụ thuộc nước đã xả khỏi Sông Ba Hạ và Sông Hinh (0,96 × tổng xả đạt MAE 1h = 97,84 m³/s khi lag 0h; 326,59 m³/s khi lag 1h).",
            },
            {
                "id": "AUTOREGRESSIVE_3_12H",
                "horizon_h": "3–12 h",
                "title_vi": "Chặng sườn lũ lên & trí nhớ đồng bằng (3–12 giờ)",
                "summary_vi": "Trên lũ 2026 (W7), ΔQ-LightGBM chỉ dùng SCADA cải thiện 18,3–20,0% sườn lũ lên (3–6h SBH) và giảm trễ đỉnh 2–3 giờ; bộ giải 600 m + LSG_raw giữ tín hiệu công trình mới.",
            },
            {
                "id": "ENVELOPE_12_24H",
                "horizon_h": "12–24 h",
                "title_vi": "Chặng phân kỳ vận hành hồ & độ trễ NWP (12–24 giờ)",
                "summary_vi": "Thắng bản đồ tĩnh +3,70 đến +6,89 điểm % CSI ở hạn 24h, nhưng bị giới hạn bởi biên độ mở cửa xả hồ và độ trễ công bố bản tin ECMWF IFS (7,0–7,6 h thực tế, tới 25,21 h).",
            },
        ],
        "s3_nwp_latency": s3_latency,
        "zero_s2_ood_16000": zero_s2_ood,
    }


def _regime_for_lead(lead_h: int) -> tuple[str, str]:
    if lead_h <= 2:
        return "ROUTING_0_2H", "0–2 h: Sóng đã xả từ đập"
    if lead_h <= 12:
        return "AUTOREGRESSIVE_3_12H", "3–12 h: Sườn lũ lên & trí nhớ thủy lực"
    return "ENVELOPE_12_24H", "12–24 h: Dải vận hành hồ chứa"


def compute_forecast_envelope(req: ForecastEnvelopeRequest, eng: SurrogateEngine) -> ForecastEnvelopeResponse:
    """Evaluate 1/3/6/12/24 h flood inundation envelope across Hold, Trend, and Balance trajectories."""
    total_release = float(req.sbh_release_m3s + req.sh_release_m3s)
    short_lead_q = round(min(20000.0, 0.96 * total_release), 2)

    sbh_in = float(req.sbh_inflow_m3s) if req.sbh_inflow_m3s is not None else float(req.sbh_release_m3s)
    sh_in = float(req.sh_inflow_m3s) if req.sh_inflow_m3s is not None else float(req.sh_release_m3s)
    inflow_total = sbh_in + sh_in
    rain_mean = (
        float(np.mean(req.downstream_rain_4zones_mm))
        if req.downstream_rain_4zones_mm is not None and len(req.downstream_rain_4zones_mm) == 4
        else float(req.rainfall_24h)
    )

    has_custom = bool(req.custom_barriers)
    # Use carved 300 m LSG-v3 hybrid when custom barriers, 4-zone rain, or non-nominal culverts are present
    step_engine = (
        "lsg_hybrid"
        if (has_custom or req.downstream_rain_4zones_mm is not None or abs(req.culvert_alpha - 0.06) > 1e-4)
        else "fast_lgbm"
    )
    compare_base = req.infra_state if has_custom else ("S1" if req.infra_state == "S2" else "S0")

    horizons: List[ForecastHorizonPoint] = []
    q_balance_24 = short_lead_q
    for h in HORIZONS:
        # Hold: constant last observed dam release (no unverified gate anticipation)
        q_hold = short_lead_q
        # Trend: 1-h routing delay + geometric decay delta(k) = 0.5^k matching Paper 2 Sec 3.3 & 4.1
        damped_delta = float(req.inflow_trend_m3s_per_h) * sum(0.5**k for k in range(max(0, h - 1)))
        q_trend = round(min(20000.0, max(0.0, short_lead_q + 0.96 * damped_delta)), 2)
        # Balance: conditional pass-through equilibrium with routed inflow (c_inter = 0.00; mesh rain applied on 2D grid)
        alpha_blend = min(1.0, max(0.0, (h - 1) / 5.0))
        q_inflow_routed = 0.96 * inflow_total
        q_bal = round(min(20000.0, max(0.0, (1.0 - alpha_blend) * short_lead_q + alpha_blend * q_inflow_routed)), 2)
        if h == 24:
            q_balance_24 = q_bal

        # Scale effective 24h rain cumulatively across forecast window [0, h] relative to 24h total
        rain_frac = min(1.0, 0.20 + 0.80 * (h / 24.0))
        r_step = round(rain_mean * rain_frac, 1)
        rain4_step = (
            [round(float(x) * rain_frac, 1) for x in req.downstream_rain_4zones_mm]
            if req.downstream_rain_4zones_mm is not None
            else None
        )

        # Evaluate Hold and Balance (reuse grid if discharges are identical)
        h_hold, _, _, _, _, _, _, _ = eng.predict_grids(
            q_hold, r_step, req.tide_level, req.infra_state, compare_base,
            step_engine, req.culvert_alpha, None, None, rain4_step, req.custom_barriers,
        )
        area_hold = round(float(eng.land_frac[eng.active_fp & (h_hold >= 0.15)].sum() * eng.cell_area_km2), 2)
        max_hold = round(float(h_hold[eng.active_fp].max()), 2) if eng.active_fp.any() else 0.0

        if abs(q_trend - q_hold) < 5.0:
            area_trend = area_hold
        else:
            h_trend, _, _, _, _, _, _, _ = eng.predict_grids(
                q_trend, r_step, req.tide_level, req.infra_state, compare_base,
                step_engine, req.culvert_alpha, None, None, rain4_step, req.custom_barriers,
            )
            area_trend = round(float(eng.land_frac[eng.active_fp & (h_trend >= 0.15)].sum() * eng.cell_area_km2), 2)

        if abs(q_bal - q_hold) < 5.0:
            area_bal, max_bal = area_hold, max_hold
        else:
            h_bal, _, _, _, _, _, _, _ = eng.predict_grids(
                q_bal, r_step, req.tide_level, req.infra_state, compare_base,
                step_engine, req.culvert_alpha, None, None, rain4_step, req.custom_barriers,
            )
            area_bal = round(float(eng.land_frac[eng.active_fp & (h_bal >= 0.15)].sum() * eng.cell_area_km2), 2)
            max_bal = round(float(h_bal[eng.active_fp].max()), 2) if eng.active_fp.any() else 0.0

        bal_alert, _, _ = evaluate_operational_alert(q_bal, area_bal, 0.0, 0.0, 0.0, req.infra_state)
        reg_id, reg_vi = _regime_for_lead(h)
        horizons.append(
            ForecastHorizonPoint(
                lead_h=h,
                regime=reg_id,  # type: ignore[arg-type]
                regime_label_vi=reg_vi,
                hold_q_m3s=round(q_hold, 2),
                trend_q_m3s=q_trend,
                balance_q_m3s=q_bal,
                hold_area_km2=area_hold,
                trend_area_km2=area_trend,
                balance_area_km2=area_bal,
                hold_max_depth_m=max_hold,
                balance_max_depth_m=max_bal,
                balance_alert_level=bal_alert,  # type: ignore[arg-type]
            )
        )

    bal_req = PredictFloodRequest(
        discharge_rate=q_balance_24,
        rainfall_24h=round(rain_mean, 1),
        tide_level=req.tide_level,
        infra_state=req.infra_state,
        compare_baseline=compare_base,  # type: ignore[arg-type]
        engine_mode=step_engine,  # type: ignore[arg-type]
        culvert_alpha=req.culvert_alpha,
        downstream_rain_4zones_mm=req.downstream_rain_4zones_mm,
        custom_barriers=req.custom_barriers,
    )
    balance_24h_pred = eng.predict_scenario(bal_req)

    engine_note_vi = (
        "bộ giải 300 m + LSG-v3"
        if step_engine == "lsg_hybrid"
        else "bộ suy luận nhanh fast_lgbm (chuyển sang LSG-v3 khi có công trình mới/mưa 4 vùng/cống khác chuẩn)"
    )
    return ForecastEnvelopeResponse(
        methodology_note_vi=(
            f"Dự báo điều kiện Paper 2 (trễ SCADA {req.scada_lag_h} h): Hạn 0–2 h dùng truyền sóng xả đập "
            f"0,96 × (SBH + SH) = {short_lead_q:,.2f} m³/s; hạn 3–24 h biểu diễn dải giữa Giữ xả (Hold) "
            f"và Xả cân bằng nước về (Balance, Q_xả = Q̂_về), chạy trên {engine_note_vi}."
        ),
        nwp_latency_warning_vi=(
            "Lưu ý bản tin mưa ECMWF IFS 0.25°: độ trễ phát hành thực tế trên AWS S3 là 6,45–7,57 giờ "
            "(từng ghi nhận trễ bù tới +25,21 giờ ngày 30/11/2026); không giả định có ngay sau 4–6 giờ."
        ),
        disclaimer_vi=(
            "Chỉ tiêu nghiên cứu & tham khảo sàng lọc (Paper 2: operational warning time remains unidentified). "
            "Chưa có chuỗi mực nước giờ trạm và bản vẽ hoàn công cống; luôn tuân thủ lệnh sơ tán của Ban Chỉ huy PCTT."
        ),
        scada_lag_h=req.scada_lag_h,
        short_lead_096_q_m3s=short_lead_q,
        horizons=horizons,
        balance_24h_prediction=balance_24h_pred,
    )
