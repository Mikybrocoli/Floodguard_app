"""Thread-safe SQLite WAL operational persistence for field surveys, flood incidents, and command bulletins."""

import csv
from datetime import datetime, timezone
import io
import json
import sqlite3
import threading
from typing import Any, Dict, List, Optional

from app.core.config import OPS_DB_PATH, SPATIAL_DIR

_WRITE_LOCK = threading.Lock()


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_conn() -> sqlite3.Connection:
    OPS_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(OPS_DB_PATH), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


def init_db() -> None:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS field_surveys (
                    checkpoint_id TEXT PRIMARY KEY,
                    corridor_zone TEXT NOT NULL,
                    latitude_deg REAL NOT NULL,
                    longitude_deg REAL NOT NULL,
                    dem_elev_m REAL NOT NULL,
                    modeled_delta_h_m REAL NOT NULL,
                    modeled_extra_duration_h REAL NOT NULL,
                    observed_chainage_km TEXT DEFAULT '',
                    structure_type TEXT DEFAULT '',
                    aperture_width_m REAL,
                    aperture_height_m REAL,
                    barrel_count INTEGER,
                    invert_elev_m REAL,
                    debris_blockage_pct REAL,
                    west_hwm_m REAL,
                    east_hwm_m REAL,
                    observed_delta_h_m REAL,
                    resident_duration_h REAL,
                    surveyor_name TEXT DEFAULT '',
                    notes TEXT DEFAULT '',
                    survey_status TEXT DEFAULT 'PENDING',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS flood_incidents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    location_name TEXT NOT NULL,
                    latitude_deg REAL NOT NULL,
                    longitude_deg REAL NOT NULL,
                    category TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    measured_depth_m REAL,
                    reporter_name TEXT NOT NULL,
                    description TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'OPEN'
                );

                CREATE TABLE IF NOT EXISTS operational_bulletins (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    author TEXT NOT NULL,
                    alert_level TEXT NOT NULL,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    discharge_rate REAL NOT NULL,
                    rainfall_24h REAL NOT NULL,
                    tide_level REAL NOT NULL,
                    infra_state TEXT NOT NULL,
                    culvert_alpha REAL NOT NULL,
                    inundated_area_km2 REAL NOT NULL,
                    west_p95_delta_h_m REAL NOT NULL,
                    road_impassable_pct REAL NOT NULL,
                    is_active INTEGER NOT NULL DEFAULT 1
                );
                """
            )
            _seed_field_surveys_if_empty(conn)
            _seed_incidents_if_empty(conn)
            _seed_bulletins_if_empty(conn)
            conn.commit()


def _to_float_or_none(v: Any) -> Optional[float]:
    if v is None or str(v).strip() == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _to_int_or_none(v: Any) -> Optional[int]:
    if v is None or str(v).strip() == "":
        return None
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def _seed_field_surveys_if_empty(conn: sqlite3.Connection) -> None:
    count = conn.execute("SELECT COUNT(*) FROM field_surveys").fetchone()[0]
    if count > 0:
        return

    cp_path = SPATIAL_DIR / "survey_checkpoints.geojson"
    if not cp_path.exists():
        return
    cp_json = json.loads(cp_path.read_text(encoding="utf-8"))

    metrics_path = SPATIAL_DIR / "research_metrics.json"
    existing_records: Dict[str, dict] = {}
    if metrics_path.exists():
        metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
        for rec in metrics.get("field_survey_records", []):
            cid = str(rec.get("checkpoint_id", "")).strip()
            if cid:
                existing_records[cid] = rec

    now = _utc_now()
    for feat in cp_json.get("features", []):
        props = feat.get("properties", {})
        coords = feat.get("geometry", {}).get("coordinates", [0.0, 0.0])
        cid = str(props.get("checkpoint_id", ""))
        rec = existing_records.get(cid, {})
        obs_dh = _to_float_or_none(rec.get("observed_delta_H_m"))
        w_hwm = _to_float_or_none(rec.get("west_HWM_Nov2025_m_above_ground"))
        e_hwm = _to_float_or_none(rec.get("east_HWM_Nov2025_m_above_ground"))
        status = "VERIFIED" if (obs_dh is not None or (w_hwm is not None and e_hwm is not None)) else "PENDING"

        conn.execute(
            """
            INSERT INTO field_surveys (
                checkpoint_id, corridor_zone, latitude_deg, longitude_deg, dem_elev_m,
                modeled_delta_h_m, modeled_extra_duration_h, observed_chainage_km,
                structure_type, aperture_width_m, aperture_height_m, barrel_count,
                invert_elev_m, debris_blockage_pct, west_hwm_m, east_hwm_m,
                observed_delta_h_m, resident_duration_h, surveyor_name, notes,
                survey_status, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cid,
                str(props.get("corridor_zone", "")),
                float(coords[1]),
                float(coords[0]),
                float(props.get("dem_elev_m", 0.0)),
                float(props.get("modeled_ct01_backwater_Q16100_m", 0.0)),
                float(props.get("modeled_extra_stagnation_h", 0.0)),
                str(rec.get("observed_chainage_Km", "")),
                str(rec.get("structure_type_box_pipe_bridge", "")),
                _to_float_or_none(rec.get("aperture_width_B_m")),
                _to_float_or_none(rec.get("aperture_height_H_m")),
                _to_int_or_none(rec.get("barrel_count")),
                _to_float_or_none(rec.get("invert_elev_m_MSL")),
                _to_float_or_none(rec.get("debris_blockage_pct")),
                w_hwm,
                e_hwm,
                obs_dh,
                _to_float_or_none(rec.get("resident_flood_duration_hours")),
                "",
                str(rec.get("notes_and_photo_id", "")),
                status,
                now,
            ),
        )


def _seed_incidents_if_empty(conn: sqlite3.Connection) -> None:
    count = conn.execute("SELECT COUNT(*) FROM flood_incidents").fetchone()[0]
    if count > 0:
        return
    seeds = [
        (
            "2025-11-19T14:30:00+00:00",
            "Xã Hòa Thịnh (Bờ Tây CT.01 — Nút giao QL.29)",
            13.000356,
            109.29382,
            "FLOOD_DEPTH",
            "CRITICAL",
            2.4,
            "Ban Chỉ huy PCTT Đắk Lắk (Lịch sử 19/11/2025)",
            "Ngập sâu >4.800 nhà tới mái (1–3+ m) khi Sông Ba Hạ xả 16.100 m³/s kết hợp mưa 488,3 mm; điểm nóng dềnh nước CT01-CP-07.",
            "VERIFIED",
        ),
        (
            "2025-11-20T01:00:00+00:00",
            "Hành lang CT.01 Đoạn Hòa Thịnh – Đông Hòa",
            12.968014,
            109.324456,
            "SLOPE_EMBANKMENT_DAMAGE",
            "CRITICAL",
            1.8,
            "Ban QLDA 7 / Báo cáo hiện trường",
            "Thấm bão hòa nền đắp, nứt dọc mặt đường >30 cm và xô dịch nền về phía Đông dưới áp lực thủy tĩnh ngang cực đại ~11,89 kN/m.",
            "VERIFIED",
        ),
        (
            "2026-11-12T08:00:00+00:00",
            "CT.01 Km1287–Km1288 (Ô Loan) & Cầu Suối Máng Km1285+260",
            13.210,
            109.268,
            "SLOPE_EMBANKMENT_DAMAGE",
            "WARNING",
            0.4,
            "Tổ tuần tra CT.01 (12/11/2026)",
            "Sạt lở ta-luy dương đất đá phủ 1,3 m mặt đường và xói tứ nón Cầu Suối Máng trong đợt xả 1.372–1.840 m³/s.",
            "VERIFIED",
        ),
    ]
    conn.executemany(
        """
        INSERT INTO flood_incidents (
            created_at, location_name, latitude_deg, longitude_deg, category,
            severity, measured_depth_m, reporter_name, description, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        seeds,
    )


def _seed_bulletins_if_empty(conn: sqlite3.Connection) -> None:
    count = conn.execute("SELECT COUNT(*) FROM operational_bulletins").fetchone()[0]
    if count > 0:
        return
    conn.execute(
        """
        INSERT INTO operational_bulletins (
            created_at, author, alert_level, title, message,
            discharge_rate, rainfall_24h, tide_level, infra_state,
            culvert_alpha, inundated_area_km2, west_p95_delta_h_m,
            road_impassable_pct, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        """,
        (
            _utc_now(),
            "Trung tâm Điều hành BaHa-FloodGuard",
            "LEVEL_4_EMERGENCY",
            "Kịch bản Tham chiếu Khẩn cấp: Đại hồng thủy 19/11/2025 (16.100 m³/s + CT.01)",
            "Hệ thống sẵn sàng vận hành thực tế: theo dõi 12 điểm cống CT.01, đồng bộ khí tượng Open-Meteo/GloFAS 15 phút và tiếp nhận báo cáo ngập hiện trường.",
            16100.0,
            260.0,
            1.9,
            "S2",
            0.06,
            138.06,
            0.093,
            24.9,
        ),
    )


def list_field_surveys() -> List[Dict[str, Any]]:
    with _get_conn() as conn:
        rows = conn.execute("SELECT * FROM field_surveys ORDER BY checkpoint_id ASC").fetchall()
        return [dict(r) for r in rows]


def update_field_survey(checkpoint_id: str, payload: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            cur = conn.execute("SELECT * FROM field_surveys WHERE checkpoint_id = ?", (checkpoint_id,)).fetchone()
            if cur is None:
                return None

            merged = dict(cur)
            for k, v in payload.items():
                if v is not None:
                    merged[k] = v

            w_hwm = merged.get("west_hwm_m")
            e_hwm = merged.get("east_hwm_m")
            if payload.get("observed_delta_h_m") is None and w_hwm is not None and e_hwm is not None:
                merged["observed_delta_h_m"] = round(float(w_hwm) - float(e_hwm), 3)

            if payload.get("survey_status") is None:
                if merged.get("observed_delta_h_m") is not None or merged.get("structure_type"):
                    merged["survey_status"] = "VERIFIED"

            merged["updated_at"] = _utc_now()
            conn.execute(
                """
                UPDATE field_surveys SET
                    observed_chainage_km = ?,
                    structure_type = ?,
                    aperture_width_m = ?,
                    aperture_height_m = ?,
                    barrel_count = ?,
                    invert_elev_m = ?,
                    debris_blockage_pct = ?,
                    west_hwm_m = ?,
                    east_hwm_m = ?,
                    observed_delta_h_m = ?,
                    resident_duration_h = ?,
                    surveyor_name = ?,
                    notes = ?,
                    survey_status = ?,
                    updated_at = ?
                WHERE checkpoint_id = ?
                """,
                (
                    merged["observed_chainage_km"],
                    merged["structure_type"],
                    merged["aperture_width_m"],
                    merged["aperture_height_m"],
                    merged["barrel_count"],
                    merged["invert_elev_m"],
                    merged["debris_blockage_pct"],
                    merged["west_hwm_m"],
                    merged["east_hwm_m"],
                    merged["observed_delta_h_m"],
                    merged["resident_duration_h"],
                    merged["surveyor_name"],
                    merged["notes"],
                    merged["survey_status"],
                    merged["updated_at"],
                    checkpoint_id,
                ),
            )
            conn.commit()
            updated = conn.execute("SELECT * FROM field_surveys WHERE checkpoint_id = ?", (checkpoint_id,)).fetchone()
            return dict(updated) if updated else None


def export_field_surveys_csv() -> str:
    rows = list_field_surveys()
    buf = io.StringIO()
    headers = [
        "checkpoint_id",
        "corridor_zone",
        "latitude_deg",
        "longitude_deg",
        "dem_elev_m",
        "modeled_delta_H_CT01_m",
        "modeled_extra_duration_h",
        "observed_chainage_Km",
        "structure_type_box_pipe_bridge",
        "aperture_width_B_m",
        "aperture_height_H_m",
        "barrel_count",
        "invert_elev_m_MSL",
        "debris_blockage_pct",
        "west_HWM_Nov2025_m_above_ground",
        "east_HWM_Nov2025_m_above_ground",
        "observed_delta_H_m",
        "resident_flood_duration_hours",
        "notes_and_photo_id",
    ]
    writer = csv.writer(buf)
    writer.writerow(headers)
    for r in rows:
        writer.writerow([
            r["checkpoint_id"],
            r["corridor_zone"],
            r["latitude_deg"],
            r["longitude_deg"],
            r["dem_elev_m"],
            r["modeled_delta_h_m"],
            r["modeled_extra_duration_h"],
            r["observed_chainage_km"] or "",
            r["structure_type"] or "",
            "" if r["aperture_width_m"] is None else r["aperture_width_m"],
            "" if r["aperture_height_m"] is None else r["aperture_height_m"],
            "" if r["barrel_count"] is None else r["barrel_count"],
            "" if r["invert_elev_m"] is None else r["invert_elev_m"],
            "" if r["debris_blockage_pct"] is None else r["debris_blockage_pct"],
            "" if r["west_hwm_m"] is None else r["west_hwm_m"],
            "" if r["east_hwm_m"] is None else r["east_hwm_m"],
            "" if r["observed_delta_h_m"] is None else r["observed_delta_h_m"],
            "" if r["resident_duration_h"] is None else r["resident_duration_h"],
            r["notes"] or "",
        ])
    return buf.getvalue()


def list_incidents(status: Optional[str] = None) -> List[Dict[str, Any]]:
    with _get_conn() as conn:
        if status:
            rows = conn.execute(
                "SELECT * FROM flood_incidents WHERE status = ? ORDER BY id DESC", (status,)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM flood_incidents ORDER BY id DESC").fetchall()
        return [dict(r) for r in rows]


def create_incident(payload: Dict[str, Any]) -> Dict[str, Any]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now = _utc_now()
            cur = conn.execute(
                """
                INSERT INTO flood_incidents (
                    created_at, location_name, latitude_deg, longitude_deg, category,
                    severity, measured_depth_m, reporter_name, description, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')
                """,
                (
                    now,
                    payload["location_name"],
                    payload["latitude_deg"],
                    payload["longitude_deg"],
                    payload["category"],
                    payload["severity"],
                    payload.get("measured_depth_m"),
                    payload["reporter_name"],
                    payload["description"],
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM flood_incidents WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)


def update_incident_status(incident_id: int, status: str) -> Optional[Dict[str, Any]]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            cur = conn.execute("SELECT id FROM flood_incidents WHERE id = ?", (incident_id,)).fetchone()
            if cur is None:
                return None
            conn.execute("UPDATE flood_incidents SET status = ? WHERE id = ?", (status, incident_id))
            conn.commit()
            row = conn.execute("SELECT * FROM flood_incidents WHERE id = ?", (incident_id,)).fetchone()
            return dict(row) if row else None


def list_bulletins(limit: int = 20) -> List[Dict[str, Any]]:
    with _get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM operational_bulletins ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["is_active"] = bool(d["is_active"])
            out.append(d)
        return out


def create_bulletin(payload: Dict[str, Any]) -> Dict[str, Any]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now = _utc_now()
            conn.execute("UPDATE operational_bulletins SET is_active = 0")
            cur = conn.execute(
                """
                INSERT INTO operational_bulletins (
                    created_at, author, alert_level, title, message,
                    discharge_rate, rainfall_24h, tide_level, infra_state,
                    culvert_alpha, inundated_area_km2, west_p95_delta_h_m,
                    road_impassable_pct, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                """,
                (
                    now,
                    payload["author"],
                    payload["alert_level"],
                    payload["title"],
                    payload["message"],
                    payload["discharge_rate"],
                    payload["rainfall_24h"],
                    payload["tide_level"],
                    payload["infra_state"],
                    payload["culvert_alpha"],
                    payload["inundated_area_km2"],
                    payload["west_p95_delta_h_m"],
                    payload["road_impassable_pct"],
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM operational_bulletins WHERE id = ?", (cur.lastrowid,)).fetchone()
            d = dict(row)
            d["is_active"] = bool(d["is_active"])
            return d


def get_ops_summary() -> Dict[str, Any]:
    with _get_conn() as conn:
        total_surveys = conn.execute("SELECT COUNT(*) FROM field_surveys").fetchone()[0]
        verified_surveys = conn.execute(
            "SELECT COUNT(*) FROM field_surveys WHERE survey_status = 'VERIFIED'"
        ).fetchone()[0]
        open_incidents = conn.execute(
            "SELECT COUNT(*) FROM flood_incidents WHERE status = 'OPEN'"
        ).fetchone()[0]
        total_incidents = conn.execute("SELECT COUNT(*) FROM flood_incidents").fetchone()[0]
        active_b = conn.execute(
            "SELECT * FROM operational_bulletins WHERE is_active = 1 ORDER BY id DESC LIMIT 1"
        ).fetchone()
        active_dict = dict(active_b) if active_b else None
        if active_dict is not None:
            active_dict["is_active"] = bool(active_dict["is_active"])
        return {
            "total_field_checkpoints": total_surveys,
            "verified_field_checkpoints": verified_surveys,
            "open_incidents_count": open_incidents,
            "total_incidents_count": total_incidents,
            "active_bulletin": active_dict,
        }
