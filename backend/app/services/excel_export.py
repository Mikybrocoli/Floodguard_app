"""Zero-dependency stdlib OOXML (.xlsx) workbook generator for BaHa-FloodGuard reports.

Uses only Python stdlib (zipfile + xml.sax.saxutils) so no openpyxl/xlsxwriter install is needed.
Neutralizes formula injection on text cells matching ops_db._csv_safe.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import io
import math
from typing import Any, Dict, List, Sequence, Tuple
from xml.sax.saxutils import escape
import zipfile

_TZ_ICT = timezone(timedelta(hours=7))


def _col_letter(idx_1based: int) -> str:
    chars: List[str] = []
    n = idx_1based
    while n > 0:
        n, rem = divmod(n - 1, 26)
        chars.append(chr(65 + rem))
    return "".join(reversed(chars))


def _safe_str(val: Any) -> str:
    s = "" if val is None else str(val)
    if s.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + s
    # Strip ASCII control chars disallowed in XML 1.0
    return "".join(ch for ch in s if ch in ("\t", "\n", "\r") or ord(ch) >= 0x20)


def _sheet_xml(rows: Sequence[Sequence[Any]]) -> str:
    max_cols = max((len(r) for r in rows), default=1)
    widths = [12.0] * max_cols
    for r in rows:
        for ci, val in enumerate(r):
            txt = "" if val is None else str(val)
            widths[ci] = min(48.0, max(widths[ci], len(txt) + 3.0))

    cols_xml = "".join(
        f'<col min="{i}" max="{i}" width="{w:.1f}" customWidth="1"/>'
        for i, w in enumerate(widths, start=1)
    )
    row_parts: List[str] = []
    for ri, row in enumerate(rows, start=1):
        style_attr = ' s="1"' if ri == 1 else ""
        cells: List[str] = []
        for ci, val in enumerate(row, start=1):
            ref = f"{_col_letter(ci)}{ri}"
            if val is None or val == "":
                cells.append(f'<c r="{ref}"{style_attr}/>')
            elif isinstance(val, bool):
                cells.append(f'<c r="{ref}" t="inlineStr"{style_attr}><is><t>{"Có" if val else "Không"}</t></is></c>')
            elif isinstance(val, (int, float)) and math.isfinite(float(val)):
                cells.append(f'<c r="{ref}"{style_attr}><v>{val}</v></c>')
            else:
                cells.append(
                    f'<c r="{ref}" t="inlineStr"{style_attr}><is><t>{escape(_safe_str(val))}</t></is></c>'
                )
        row_parts.append(f'<row r="{ri}">{"".join(cells)}</row>')

    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<cols>{cols_xml}</cols>"
        f'<sheetData>{"".join(row_parts)}</sheetData>'
        "</worksheet>"
    )


def _build_xlsx(sheets: Sequence[Tuple[str, Sequence[Sequence[Any]]]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        content_types = [
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
            '<Default Extension="xml" ContentType="application/xml"/>',
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
        ]
        wb_sheets = []
        wb_rels = []
        for idx, (title, rows) in enumerate(sheets, start=1):
            safe_title = escape(_safe_str(title)[:31])
            content_types.append(
                f'<Override PartName="/xl/worksheets/sheet{idx}.xml" '
                'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            )
            wb_sheets.append(f'<sheet name="{safe_title}" sheetId="{idx}" r:id="rId{idx}"/>')
            wb_rels.append(
                f'<Relationship Id="rId{idx}" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
                f'Target="worksheets/sheet{idx}.xml"/>'
            )
            zf.writestr(f"xl/worksheets/sheet{idx}.xml", _sheet_xml(rows).encode("utf-8"))

        content_types.append("</Types>")
        style_rid = f"rId{len(sheets) + 1}"
        wb_rels.append(
            f'<Relationship Id="{style_rid}" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
            'Target="styles.xml"/>'
        )

        zf.writestr("[Content_Types].xml", "".join(content_types).encode("utf-8"))
        zf.writestr(
            "_rels/.rels",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
                'Target="xl/workbook.xml"/>'
                "</Relationships>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "xl/workbook.xml",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                f'<sheets>{"".join(wb_sheets)}</sheets>'
                "</workbook>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                f'{"".join(wb_rels)}'
                "</Relationships>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "xl/styles.xml",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                '<fonts count="2">'
                '<font><sz val="11"/><name val="Calibri"/></font>'
                '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
                "</fonts>"
                '<fills count="3">'
                '<fill><patternFill patternType="none"/></fill>'
                '<fill><patternFill patternType="gray125"/></fill>'
                '<fill><patternFill patternType="solid"><fgColor rgb="FF0369A1"/><bgColor indexed="64"/></patternFill></fill>'
                "</fills>"
                '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
                '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                '<cellXfs count="2">'
                '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
                '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
                "</cellXfs>"
                "</styleSheet>"
            ).encode("utf-8"),
        )
    return buf.getvalue()


def build_operational_report_xlsx(
    pred: Any,
    params: Dict[str, Any],
    live: Dict[str, Any],
    surveys: List[Dict[str, Any]],
    scada_history: List[Dict[str, Any]],
) -> bytes:
    now_ict = datetime.now(_TZ_ICT).strftime("%Y-%m-%d %H:%M ICT")

    # Sheet 1: Scenario Overview
    s1_rows: List[Sequence[Any]] = [
        ["Chỉ tiêu", "Giá trị", "Đơn vị / Ghi chú"],
        ["Thời điểm xuất báo cáo", now_ict, "UTC+07:00"],
        ["Mức cảnh báo", pred.alert_label_vi, pred.alert_level],
        ["Phiên bản mô hình LSG", getattr(pred, "lsg_version", "lsg_v1_600m_8h"), pred.engine_mode_used],
        ["Phiên bản dữ liệu", pred.data_version, "Auto-Sync"],
        ["Lưu lượng hợp lưu Q", params.get("discharge_rate"), "m³/s"],
        ["Mưa 24h", params.get("rainfall_24h"), "mm"],
        ["Triều cửa Đà Diễn", params.get("tide_level"), "m"],
        ["Trạng thái hạ tầng", pred.infra_state, f"So với {pred.compare_baseline}"],
        ["Khẩu độ cống CT.01 (α)", pred.effective_culvert_alpha, pred.active_retrofit_design or "Chuẩn / Tùy chỉnh"],
        ["Nền lòng sông hiệu chỉnh", getattr(pred, "channel_profile_used", "c4_d35_n025"), "C4_d35_n025 (mặc định)" if getattr(pred, "channel_profile_used", "c4_d35_n025") == "c4_d35_n025" else "paper1_base"],
        ["Tầng L1 FIRO (xả đón lũ)", getattr(pred, "l1_tier_applied", None) or "Tắt", f"Q đỉnh hiệu dụng: {getattr(pred, 'effective_peak_discharge_m3s', params.get('discharge_rate'))} m³/s"],
        ["Cảnh báo ngưỡng hồ L1", getattr(pred, "operational_envelope_warning_vi", None) or "Trong ngưỡng vận hành", "OK" if getattr(pred, "operational_envelope_ok", True) else "Ngoài ngưỡng"],
        ["L2 Cống 4 đoạn CT.01", ", ".join(f"{a * 100:.2f}%" for a in getattr(pred, "seg_alphas_applied", [])) if getattr(pred, "seg_alphas_applied", None) else "Đồng đều / Chuẩn", "Tuy An / Phú Hòa / Hòa Thịnh / Đông Hòa"],
        ["L2 Đường sắt α / QL.1A α", f"{getattr(pred, 'rail_alpha_applied', 0.06) * 100:.2f}% / {getattr(pred, 'ql1a_alpha_applied', 0.06) * 100:.2f}%", "QL.25/29 khóa cứng 6%"],
        ["L3 Tràn ruộng sự cố CT.01", "Bật" if getattr(pred, "l3_floodway_applied", False) else "Tắt", getattr(pred, "l3_status_note_vi", None) or ""],
        ["Diện tích ngập đất liền ròng (h ≥ 0,15 m)", pred.inundated_area_km2, "km² (đã tách sông, hồ, ao & bãi bồi)"],
        ["Chênh lệch diện ngập so với đối chứng", getattr(pred, "inundated_area_delta_km2", 0.0), f"km² (so với {pred.compare_baseline})"],
        ["Diện tích ngập gộp lưới 150 m", getattr(pred, "gross_active_floodplain_wet_km2", pred.inundated_area_km2), "km² (toàn bộ active_fp ≥ 0,15 m)"],
        ["Mặt nước sông, hồ, ao thường xuyên nội địa (đã tách)", getattr(pred, "permanent_water_inland_km2", 26.82), f"km² ({getattr(pred, 'permanent_water_wc80_inland_km2', 21.29)} WC80 + {getattr(pred, 'permanent_water_osm_river_km2', 5.53)} OSM)"],
        ["Bãi bồi lòng sông / nhánh sông hẹp ướt (đã tách)", getattr(pred, "riverbed_sandbar_wet_km2", 0.0), "km² (trong các ô active_fp bị ướt)"],
        ["Biển Đông / cửa sông (đã tách)", getattr(pred, "ocean_area_km2", 109.60), "km² (ocean_mask ≤ 0,35 m)"],
        ["Đất ven bờ trong ô hỗn hợp 150 m (chú thích)", getattr(pred, "mixed_bank_excluded_land_km2", 25.76), "km² (ngoài active_fp do pool_any)"],
        ["Ghi chú đối soát mặt nước", getattr(pred, "area_accounting_note_vi", ""), "Minh bạch ranh giới nước–đất"],
        ["Độ sâu cực đại", pred.max_flood_depth_m, "m"],
        ["Số hộ ảnh hưởng ước tính", pred.estimated_exposed_households, "hộ (≥ 0,5 m)"],
        ["Dềnh Tây 0–5 km (p95 ΔH)", pred.backwater_delta_H_p95_m, "m"],
        ["Giảm ngập Tây 0–5 km (p05 ΔH)", getattr(pred, "delta_H_p05_m", 0.0), "m (giá trị âm = giảm ngập)"],
        ["Giảm ngập Đông CT.01 (p05 ΔH)", getattr(pred, "east_delta_H_p05_m", 0.0), "m (giá trị âm = giảm ngập)"],
        ["ΔH trung bình toàn đồng bằng", getattr(pred, "all_floodplain_delta_H_mean_m", 0.0), "m"],
        ["Dềnh Dải Tây phía Nam (p95 ΔH)", getattr(pred, "southern_west_strip_p95_delta_H_m", pred.hoa_thinh_p95_delta_H_m), "m (lat < 13,00°N)"],
        ["Dềnh Kết nối D8 Tây (p95 ΔH)", getattr(pred, "d8_connected_p95_delta_H_m", 0.0), "m"],
        ["Dềnh Xã Hòa Thịnh chính thức (p95 ΔH)", getattr(pred, "hoa_thinh_commune_p95_delta_H_m", 0.0), "m (ranh giới 2025)"],
        ["Ngâm lũ p95", pred.stagnation_p95_hours, "giờ"],
        ["Áp lực ngang CT.01 (p95)", pred.lateral_thrust_p95_kn_m, "kN/m"],
        ["Tỷ lệ đường chia cắt (≥ 0,30 m)", pred.road_impassable_pct, "%"],
    ]
    cb_sum = getattr(pred, "custom_barrier_summary", None)
    if cb_sum is not None:
        s1_rows.extend([
            ["Công trình tự vẽ (số tuyến)", cb_sum.barrier_count, f"Tổng dài {cb_sum.total_length_km:.2f} km"],
            ["Diện tích vùng ảnh hưởng công trình mới (ΔH ≥ 3 cm)", cb_sum.affected_area_km2, f"km² (lưới {cb_sum.coarse_grid_m:.0f} m)"],
            ["Tác động riêng công trình mới (p95 / max ΔH)", f"+{cb_sum.p95_delta_h_m:.3f} / +{cb_sum.max_delta_h_m:.3f}", "m (so với cùng nền không vẽ)"],
        ])
    for idx, act in enumerate(pred.recommended_actions, start=1):
        s1_rows.append([f"Khuyến nghị {idx}", act, "Hành động PCTT"])

    if warm := getattr(pred, "warm_start_info", None):
        s1_rows.extend([
            ["Nền nước đầu kỳ SCADA", warm.status, warm.version],
            ["Thời gian mô phỏng trước dự báo", warm.antecedent_hours, "giờ"],
            ["Mốc dữ liệu cuối kỳ", warm.observed_until, "UTC"],
        ])

    # Sheet 2: Road Segments
    s2_rows: List[Sequence[Any]] = [
        ["Phân đoạn hành lang", "Trạng thái", "Sâu cực đại (m)", "Sâu trung bình (m)", "Cảnh báo (%)", "Chia cắt ≥0,30m (%)"],
    ]
    for seg in pred.cut_off_segments:
        s2_rows.append([
            seg.segment_name,
            seg.status,
            seg.max_depth_m,
            seg.mean_depth_m,
            seg.caution_pct,
            seg.impassable_pct,
        ])

    # Sheet 3: Reservoirs & 8 Rainfall Subzones
    s3_rows: List[Sequence[Any]] = [
        ["Loại", "Mã / Tên", "Vùng", "Mưa 24h qua (mm)", "Mưa 24h tới (mm)", "Mực nước (m)", "Q về (m³/s)", "Q xả (m³/s)", "Ghi chú / Thời điểm"],
    ]
    evn = (live or {}).get("evn_scada") or {}
    for key in ("sbh", "song_hinh"):
        rec = evn.get(key)
        if rec:
            s3_rows.append([
                "Hồ chứa EVN",
                rec.get("reservoir_name", key),
                "Thượng nguồn",
                "",
                "",
                rec.get("htl_m"),
                rec.get("qve_m3s"),
                rec.get("sum_qx_m3s"),
                f"{rec.get('obs_time_raw', '')} | Định tuyến: {evn.get('routing_method', 'fallback_096_factor')}",
            ])
    for sz in (live or {}).get("subzones_8") or []:
        s3_rows.append([
            "Tiểu vùng mưa",
            sz.get("name", sz.get("id")),
            "Thượng nguồn" if sz.get("zone_group") == "upstream" else "Hạ du",
            sz.get("rain_last_24h_mm"),
            sz.get("rain_next_24h_mm"),
            "",
            "",
            "",
            f"{sz.get('lat')}, {sz.get('lon')}",
        ])
    for row in (scada_history or [])[:60]:
        s3_rows.append([
            "Lịch sử SCADA",
            row.get("reservoir_name"),
            row.get("reservoir_id"),
            "",
            "",
            row.get("htl_m"),
            row.get("qve_m3s"),
            row.get("sum_qx_m3s"),
            f"{row.get('obs_datetime_iso', '')} | QC={row.get('qc_flag', 'OK')}",
        ])

    # Sheet 4: 16 Field Survey Checkpoints
    s4_rows: List[Sequence[Any]] = [
        ["Mã điểm", "Phân vùng", "Vĩ độ", "Kinh độ", "DEM (m)", "ΔH Mô hình (m)", "ΔH Thực đo (m)", "Rộng (m)", "Tắc rác (%)", "Trạng thái", "Ghi chú"],
    ]
    for sv in surveys:
        s4_rows.append([
            sv.get("checkpoint_id"),
            sv.get("corridor_zone"),
            sv.get("latitude_deg"),
            sv.get("longitude_deg"),
            sv.get("dem_elev_m"),
            sv.get("modeled_delta_h_m"),
            sv.get("observed_delta_h_m"),
            sv.get("aperture_width_m"),
            sv.get("debris_blockage_pct"),
            sv.get("survey_status"),
            sv.get("notes") or "",
        ])

    return _build_xlsx([
        ("Tong_Quan_Kich_Ban", s1_rows),
        ("Giao_Thong_CT01_QL1A", s2_rows),
        ("Ho_Chua_Va_Mua_8Vung", s3_rows),
        ("Khao_Sat_16_Diem_HWM", s4_rows),
    ])
