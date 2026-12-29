"""Paper 2 predictability summary and multi-horizon conditional forecast envelope service."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

from app.core.config import BASE_DIR, SPATIAL_DIR, evaluate_operational_alert
from app.models.surrogate_engine import SurrogateEngine
from app.services import warm_start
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
        "stage1_ladder": data.get("stage1_ladder", {}),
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


def _read_bundled_predictability() -> Optional[Dict[str, Any]]:
    path = SPATIAL_DIR / "paper2_predictability_bundle.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except Exception:
        return None


def load_paper2_predictability_summary() -> Dict[str, Any]:
    """Return locked Paper 2 predictability limits, NWP S3 latencies, and zero-S2 ablations."""
    bundle = _read_bundled_predictability()
    p2_summary = None if (bundle and "decision" in bundle) else _read_optional_json("paper2_multizone_ood_2025_2026_results.json")
    p2_ablation = None if (bundle and "joint_ood" in bundle) else _read_optional_json("paper2_phase1_projection_ablation.json")
    p2_v2 = None if (bundle and "nwp_windows" in bundle) else _read_optional_json("paper2_phase0d_v2_audit.json")

    if bundle and "nwp_windows" in bundle:
        w6_nwp = bundle["nwp_windows"]["W6"]
        w7_nwp = bundle["nwp_windows"]["W7"]
        s3_latency = {
            "w6_cycles": w6_nwp["cycles"],
            "w6_lag48_median_h": round(w6_nwp["lag48_h"]["median"], 3),
            "w6_lag48_max_h": round(w6_nwp["lag48_h"]["max"], 3),
            "w7_cycles": w7_nwp["cycles"],
            "w7_lag48_median_h": round(w7_nwp["lag48_h"]["median"], 3),
            "w7_lag48_max_h": round(w7_nwp["lag48_h"]["max"], 3),
            "w7_delayed_cycles": w7_nwp["delayed_cycles"],
        }
    elif p2_v2 and "nwp" in p2_v2:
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

    if bundle and "joint_ood" in bundle:
        c16 = bundle["joint_ood"]
        zero_s2_ood = {
            "pure_code_csi_015m": round(c16["S2_pure_code_locked"]["csi_015m"], 4),
            "pure_geometry_csi_015m": round(c16["S2_pure_geometry_locked"]["csi_015m"], 4),
            "lsg_conserved_csi_015m": round(c16["S2_locked_conserved"]["csi_015m"], 4),
            "lsg_raw_csi_015m": round(c16["S2_unprojected_raw"]["csi_015m"], 4),
        }
    elif p2_ablation and "phase1b" in p2_ablation:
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

    decision_text = (
        bundle["decision"]
        if (bundle and bundle.get("decision"))
        else (
            p2_summary.get("decision")
            if p2_summary
            else "Research evaluation only. Operational warning time remains unidentified."
        )
    )

    return {
        "decision": decision_text,
        "regimes": [
            {
                "id": "ROUTING_0_2H",
                "horizon_h": "0–2 h",
                "title_vi": "Nước đã xả từ đập chảy xuống (0–2 giờ)",
                "summary_vi": "Lượng nước về hạ du phụ thuộc chủ yếu vào nước vừa xả khỏi 2 hồ Sông Ba Hạ và Sông Hinh (sai số 1 giờ khoảng 98 m³/s khi số liệu kịp thời, ~327 m³/s khi trễ 1 giờ).",
            },
            {
                "id": "AUTOREGRESSIVE_3_12H",
                "horizon_h": "3–12 h",
                "title_vi": "Lũ đang lên & độ đọng nước đồng bằng (3–12 giờ)",
                "summary_vi": "Trong đợt lũ 11/2026, mô hình AI dự báo giúp tăng độ chính xác 18–20% khi lũ đang lên (3–6 giờ) và báo sớm đỉnh lũ hơn 2–3 giờ.",
            },
            {
                "id": "ENVELOPE_12_24H",
                "horizon_h": "12–24 h",
                "title_vi": "Biên độ xả đập & độ trễ tin mưa (12–24 giờ)",
                "summary_vi": "Chính xác hơn bản đồ cố định khoảng +3,7 đến +6,9 điểm %, nhưng phụ thuộc nhiều vào lịch mở cửa xả của hồ và độ trễ phát hành tin dự báo mưa quốc tế (7,0–7,6 giờ, có lúc tới 25,2 giờ).",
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
    step_engine = req.engine_mode or (
        "lsg_hybrid"
        if (has_custom or req.downstream_rain_4zones_mm is not None or abs(req.culvert_alpha - 0.06) > 1e-4)
        else "fast_lgbm"
    )
    compare_base = req.compare_baseline or (req.infra_state if has_custom else ("S1" if req.infra_state == "S2" else "S0"))
    scenario_options = dict(
        infra_state=req.infra_state,
        compare_baseline=compare_base,
        engine_mode=step_engine,
        culvert_alpha=req.culvert_alpha,
        retrofit_design_id=req.retrofit_design_id,
        seg_alphas=req.seg_alphas,
        channel_profile=req.channel_profile,
        l1_tier=req.l1_tier,
        rail_alpha=req.rail_alpha,
        ql1a_alpha=req.ql1a_alpha,
        l3_floodway=req.l3_floodway,
        custom_barriers=req.custom_barriers,
    )

    if req.init_state_mode == "warm_live":
        scenario_options.update(init_state_mode="warm_live", warm_start_version=(
            req.warm_start_version or warm_start.manager.get(eng.warm_mesh_id).summary()["version"]
        ))

    def forecast_depth(q: float, rain: float, rain4: Optional[List[float]]) -> np.ndarray:
        return eng.predict_grids(
            q, rain, tide=req.tide_level,
            downstream_rain_4zones_mm=rain4,
            **scenario_options,
        )[0]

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
        h_hold = forecast_depth(q_hold, r_step, rain4_step)
        area_hold = round(float(eng.land_frac[eng.active_fp & (h_hold >= 0.15)].sum() * eng.cell_area_km2), 2)
        max_hold = round(float(h_hold[eng.active_fp].max()), 2) if eng.active_fp.any() else 0.0

        if abs(q_trend - q_hold) < 5.0:
            area_trend = area_hold
        else:
            h_trend = forecast_depth(q_trend, r_step, rain4_step)
            area_trend = round(float(eng.land_frac[eng.active_fp & (h_trend >= 0.15)].sum() * eng.cell_area_km2), 2)

        if abs(q_bal - q_hold) < 5.0:
            area_bal, max_bal = area_hold, max_hold
        else:
            h_bal = forecast_depth(q_bal, r_step, rain4_step)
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
        downstream_rain_4zones_mm=req.downstream_rain_4zones_mm,
        **scenario_options,
    )
    balance_24h_pred = eng.predict_scenario(bal_req)

    engine_note_vi = (
        "chế độ mô phỏng dòng chảy chi tiết"
        if balance_24h_pred.engine_mode_used == "lsg_hybrid"
        else "chế độ Nhanh (AI; tự chuyển sang chi tiết khi bạn vẽ công trình mới, nhập mưa riêng 4 vùng hoặc đổi độ mở cống)"
    )
    return ForecastEnvelopeResponse(
        methodology_note_vi=(
            f"Dự báo tham khảo trong 1–24 giờ tới (độ trễ số liệu hồ {req.scada_lag_h} giờ): "
            f"2 giờ đầu ước tính từ lượng nước đang xả (~{short_lead_q:,.0f} m³/s); "
            f"3–24 giờ sau thể hiện khoảng giữa 'Giữ nguyên mức xả' và 'Xả bằng lượng nước về hồ', chạy bằng {engine_note_vi}."
        ),
        nwp_latency_warning_vi=(
            "Lưu ý bản tin dự báo mưa quốc tế: thường được phát hành chậm khoảng 6,5–7,6 giờ "
            "(từng chậm tới hơn 25 giờ ngày 30/11/2026), nên không nên giả định luôn có ngay tức thì."
        ),
        disclaimer_vi=(
            "Số liệu chỉ mang tính tham khảo nghiên cứu (chưa xác định chính thức thời gian cảnh báo sớm vận hành). "
            "Luôn tuân theo lệnh sơ tán và thông báo của Ban Chỉ huy Phòng chống thiên tai địa phương."
        ),
        scada_lag_h=req.scada_lag_h,
        short_lead_096_q_m3s=short_lead_q,
        horizons=horizons,
        balance_24h_prediction=balance_24h_pred,
    )
