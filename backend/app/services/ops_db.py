"""Thread-safe SQLite WAL operational persistence for field surveys, flood incidents, and command bulletins."""

import csv
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import io
import json
import logging
import math
import re
import sqlite3
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, unquote, urlparse

from app.core.config import DATABASE_URL, OPS_DB_PATH, SPATIAL_DIR

logger = logging.getLogger(__name__)
_DSN_SPLIT_RE = re.compile(r"^(.*?)@([A-Za-z0-9.\-\[\]]+(?::\d+)?(?:/.*)?)$")

_WRITE_LOCK = threading.Lock()
_PG_POOL_LOCK = threading.Lock()
_PG_POOL: Any = None
_PG_POOL_MISSING_WARNED = False
_PG_RETURNING_ID_TABLES = (
    "flood_incidents",
    "operational_bulletins",
    "dam_telemetry",
    "telegram_alert_log",
    "zalo_alert_log",
)
_INSERT_TABLE_RE = re.compile(r"^\s*INSERT\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_]*)\b", re.IGNORECASE)
_RETURNING_OR_CONFLICT_RE = re.compile(r"\b(RETURNING|ON\s+CONFLICT)\b", re.IGNORECASE)

_PG_SCHEMA_STATEMENTS: List[str] = [
    """
    CREATE TABLE IF NOT EXISTS field_surveys (
        checkpoint_id TEXT PRIMARY KEY,
        corridor_zone TEXT NOT NULL,
        latitude_deg DOUBLE PRECISION NOT NULL,
        longitude_deg DOUBLE PRECISION NOT NULL,
        dem_elev_m DOUBLE PRECISION NOT NULL,
        modeled_delta_h_m DOUBLE PRECISION NOT NULL,
        modeled_extra_duration_h DOUBLE PRECISION NOT NULL,
        observed_chainage_km TEXT DEFAULT '',
        structure_type TEXT DEFAULT '',
        aperture_width_m DOUBLE PRECISION,
        aperture_height_m DOUBLE PRECISION,
        barrel_count INTEGER,
        invert_elev_m DOUBLE PRECISION,
        debris_blockage_pct DOUBLE PRECISION,
        west_hwm_m DOUBLE PRECISION,
        east_hwm_m DOUBLE PRECISION,
        observed_delta_h_m DOUBLE PRECISION,
        resident_duration_h DOUBLE PRECISION,
        surveyor_name TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        survey_status TEXT DEFAULT 'PENDING',
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS flood_incidents (
        id BIGSERIAL PRIMARY KEY,
        created_at TEXT NOT NULL,
        location_name TEXT NOT NULL,
        latitude_deg DOUBLE PRECISION NOT NULL,
        longitude_deg DOUBLE PRECISION NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        measured_depth_m DOUBLE PRECISION,
        reporter_name TEXT NOT NULL,
        description TEXT NOT NULL,
        photo_url TEXT DEFAULT '',
        ai_triage_status TEXT NOT NULL DEFAULT 'UNCHECKED',
        ai_triage_reason TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'OPEN'
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operational_bulletins (
        id BIGSERIAL PRIMARY KEY,
        created_at TEXT NOT NULL,
        author TEXT NOT NULL,
        alert_level TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        discharge_rate DOUBLE PRECISION NOT NULL,
        rainfall_24h DOUBLE PRECISION NOT NULL,
        tide_level DOUBLE PRECISION NOT NULL,
        infra_state TEXT NOT NULL,
        culvert_alpha DOUBLE PRECISION NOT NULL,
        inundated_area_km2 DOUBLE PRECISION NOT NULL,
        west_p95_delta_h_m DOUBLE PRECISION NOT NULL,
        road_impassable_pct DOUBLE PRECISION NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS field_survey_audit (
        id BIGSERIAL PRIMARY KEY,
        checkpoint_id TEXT NOT NULL,
        changed_at TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        reviewer_name TEXT,
        before_json TEXT NOT NULL,
        after_json TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS dam_telemetry (
        id BIGSERIAL PRIMARY KEY,
        recorded_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        ttl_hours DOUBLE PRECISION NOT NULL DEFAULT 6.0,
        discharge_rate DOUBLE PRECISION NOT NULL,
        cung_son_level_m DOUBLE PRECISION,
        rainfall_24h DOUBLE PRECISION,
        tide_level DOUBLE PRECISION,
        source_ref TEXT NOT NULL,
        operator TEXT NOT NULL,
        notes TEXT DEFAULT '',
        use_field_verified_culverts INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS telegram_subscriptions (
        chat_id BIGINT PRIMARY KEY,
        username TEXT DEFAULT '',
        display_name TEXT DEFAULT '',
        location_name TEXT NOT NULL,
        latitude_deg DOUBLE PRECISION NOT NULL,
        longitude_deg DOUBLE PRECISION NOT NULL,
        in_baha_domain INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_alert_at TEXT,
        last_alert_kind TEXT DEFAULT '',
        last_alert_tier TEXT DEFAULT '',
        last_alert_ref_id TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS telegram_alert_log (
        id BIGSERIAL PRIMARY KEY,
        sent_at TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        trigger_ref TEXT NOT NULL,
        recipient_count INTEGER NOT NULL,
        sent_count INTEGER NOT NULL,
        failed_count INTEGER NOT NULL,
        summary TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS zalo_subscriptions (
        chat_id TEXT PRIMARY KEY,
        display_name TEXT DEFAULT '',
        location_name TEXT NOT NULL,
        latitude_deg DOUBLE PRECISION NOT NULL,
        longitude_deg DOUBLE PRECISION NOT NULL,
        in_baha_domain INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_alert_at TEXT,
        last_alert_kind TEXT DEFAULT '',
        last_alert_tier TEXT DEFAULT '',
        last_alert_ref_id TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS zalo_alert_log (
        id BIGSERIAL PRIMARY KEY,
        sent_at TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        trigger_ref TEXT NOT NULL,
        recipient_count INTEGER NOT NULL,
        sent_count INTEGER NOT NULL,
        failed_count INTEGER NOT NULL,
        summary TEXT NOT NULL
    )
    """,
    "ALTER TABLE dam_telemetry ADD COLUMN IF NOT EXISTS use_field_verified_culverts INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE flood_incidents ADD COLUMN IF NOT EXISTS photo_url TEXT DEFAULT ''",
    "ALTER TABLE flood_incidents ADD COLUMN IF NOT EXISTS ai_triage_status TEXT NOT NULL DEFAULT 'UNCHECKED'",
    "ALTER TABLE flood_incidents ADD COLUMN IF NOT EXISTS ai_triage_reason TEXT DEFAULT ''",
    """
    CREATE TABLE IF NOT EXISTS scada_history (
        id BIGSERIAL PRIMARY KEY,
        reservoir_id TEXT NOT NULL,
        reservoir_name TEXT NOT NULL,
        obs_datetime_iso TEXT NOT NULL,
        htl_m DOUBLE PRECISION,
        hdbt_m DOUBLE PRECISION,
        hc_m DOUBLE PRECISION,
        qve_m3s DOUBLE PRECISION,
        sum_qx_m3s DOUBLE PRECISION,
        qxt_m3s DOUBLE PRECISION,
        qxm_m3s DOUBLE PRECISION,
        ncxs INTEGER,
        ncxm INTEGER,
        qc_flag TEXT NOT NULL DEFAULT 'OK',
        recorded_at TEXT NOT NULL,
        UNIQUE(reservoir_id, obs_datetime_iso)
    )
    """,
]


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_postgres() -> bool:
    return bool(DATABASE_URL and DATABASE_URL.lower().startswith(("postgres://", "postgresql://")))


class _PgRow(dict):
    """Dict-like row compatible with both string keys and sqlite3-style integer indexing."""

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


def _pg_row_factory(cursor: Any):
    desc = getattr(cursor, "description", None)
    if desc is None:
        return lambda _values: _PgRow()
    cols = [col.name if hasattr(col, "name") else col[0] for col in desc]

    def make_row(values: Any) -> _PgRow:
        return _PgRow(zip(cols, values))

    return make_row


def _translate_qmarks(sql: str) -> str:
    out: List[str] = []
    in_single = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            out.append(ch)
            if in_single and i + 1 < n and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_single = not in_single
        elif ch == "?" and not in_single:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _maybe_add_returning_id(sql: str) -> Tuple[str, bool]:
    match = _INSERT_TABLE_RE.match(sql)
    if not match:
        return sql, False
    table = match.group(1).lower()
    if table not in _PG_RETURNING_ID_TABLES or _RETURNING_OR_CONFLICT_RE.search(sql):
        return sql, False
    return f"{sql.rstrip().rstrip(';')} RETURNING id", True


class _PgCursor:
    def __init__(self, cursor: Any, returning_id: bool = False) -> None:
        self._cursor = cursor
        self.rowcount = getattr(cursor, "rowcount", -1)
        self.lastrowid: Optional[int] = None
        if returning_id:
            row = cursor.fetchone()
            if row is not None:
                self.lastrowid = row[0]

    def fetchone(self) -> Any:
        return self._cursor.fetchone()

    def fetchall(self) -> List[Any]:
        return self._cursor.fetchall()


class _PgConn:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def execute(self, sql: str, params: Any = None) -> _PgCursor:
        pg_sql = _translate_qmarks(sql)
        pg_sql, returning_id = _maybe_add_returning_id(pg_sql)
        cur = self._conn.cursor()
        if params is None:
            cur.execute(pg_sql)
        else:
            cur.execute(pg_sql, params)
        return _PgCursor(cur, returning_id=returning_id)

    def executemany(self, sql: str, seq_of_params: Any) -> _PgCursor:
        pg_sql = _translate_qmarks(sql)
        cur = self._conn.cursor()
        cur.executemany(pg_sql, seq_of_params)
        return _PgCursor(cur)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()

    def __enter__(self) -> "_PgConn":
        return self

    def __exit__(self, exc_type: Any, _exc_val: Any, _exc_tb: Any) -> None:
        if exc_type is not None:
            self.rollback()
        else:
            self.commit()


def _normalize_postgres_dsn(raw_dsn: str) -> str:
    dsn = (raw_dsn or "").strip().strip('"').strip("'").strip()
    if dsn.lower().startswith("postgres://"):
        dsn = "postgresql://" + dsn[len("postgres://"):]
    if "://" not in dsn:
        return dsn
    scheme, rest = dsn.split("://", 1)
    match = _DSN_SPLIT_RE.match(rest)
    if not match:
        return dsn
    userinfo, hostpart = match.group(1), match.group(2)
    if ":" not in userinfo:
        return dsn
    user, password = userinfo.split(":", 1)
    safe_user = quote(unquote(user), safe="._-")
    safe_password = quote(unquote(password), safe="")
    return f"{scheme}://{safe_user}:{safe_password}@{hostpart}"


def _connect_postgres() -> _PgConn:
    try:
        import psycopg
    except ImportError as exc:
        raise RuntimeError(
            "PostgreSQL DATABASE_URL is configured but psycopg is not installed. "
            "Install psycopg[binary]>=3.2.0 from backend/requirements.txt."
        ) from exc

    dsn = _normalize_postgres_dsn(DATABASE_URL)
    parsed = urlparse(dsn)
    host = (parsed.hostname or "").lower()
    extra_kwargs: Dict[str, Any] = {}
    if "sslmode=" not in dsn.lower() and host not in ("localhost", "127.0.0.1", "::1"):
        extra_kwargs["sslmode"] = "require"

    try:
        raw_conn = psycopg.connect(
            dsn,
            connect_timeout=10,
            row_factory=_pg_row_factory,
            prepare_threshold=None,
            **extra_kwargs,
        )
    except Exception as exc:
        msg = str(exc).lower()
        if "password authentication failed" in msg:
            logger.error(
                "PostgreSQL auth failed (host=%s, port=%s, user=%s). "
                "Check Supabase Session Pooler user format (postgres.<project-ref>), "
                "password without brackets/quotes, and allow 1-2 min after password reset.",
                parsed.hostname,
                parsed.port,
                parsed.username,
            )
        raise
    return _PgConn(raw_conn)


def _postgres_connect_kwargs() -> Tuple[str, Dict[str, Any]]:
    dsn = _normalize_postgres_dsn(DATABASE_URL)
    parsed = urlparse(dsn)
    host = (parsed.hostname or "").lower()
    extra_kwargs: Dict[str, Any] = {}
    if "sslmode=" not in dsn.lower() and host not in ("localhost", "127.0.0.1", "::1"):
        extra_kwargs["sslmode"] = "require"
    return dsn, extra_kwargs


def _get_pg_pool() -> Any:
    global _PG_POOL, _PG_POOL_MISSING_WARNED
    if _PG_POOL is not None:
        return _PG_POOL
    with _PG_POOL_LOCK:
        if _PG_POOL is not None:
            return _PG_POOL
        try:
            from psycopg_pool import ConnectionPool
        except ImportError:
            if not _PG_POOL_MISSING_WARNED:
                logger.warning("psycopg-pool is not installed; falling back to per-call PostgreSQL connections.")
                _PG_POOL_MISSING_WARNED = True
            return None
        dsn, extra_kwargs = _postgres_connect_kwargs()
        _PG_POOL = ConnectionPool(
            conninfo=dsn,
            min_size=1,
            max_size=4,
            open=True,
            kwargs={
                "connect_timeout": 10,
                "row_factory": _pg_row_factory,
                "prepare_threshold": None,
                **extra_kwargs,
            },
        )
        return _PG_POOL


def close_db_pool() -> None:
    global _PG_POOL
    with _PG_POOL_LOCK:
        pool = _PG_POOL
        _PG_POOL = None
    if pool is not None:
        try:
            pool.close()
        except Exception as exc:
            logger.warning("Error closing PostgreSQL pool: %s", exc)


@contextmanager
def _get_conn():
    if _is_postgres():
        pool = _get_pg_pool()
        if pool is not None:
            with pool.connection() as raw_conn:
                conn = _PgConn(raw_conn)
                with conn:
                    yield conn
            return
        conn = _connect_postgres()
        try:
            with conn:
                yield conn
        finally:
            conn.close()
        return

    OPS_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(OPS_DB_PATH), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def init_db() -> None:
    with _WRITE_LOCK:
        if _is_postgres():
            last_exc: Optional[Exception] = None
            for attempt in range(3):
                try:
                    _init_db_locked()
                    return
                except Exception as exc:
                    last_exc = exc
                    if attempt < 2:
                        delay_s = 1.5 * (attempt + 1)
                        logger.warning(
                            "PostgreSQL init_db attempt %d/3 failed (%s); retrying in %.1fs",
                            attempt + 1,
                            type(exc).__name__,
                            delay_s,
                        )
                        time.sleep(delay_s)
            assert last_exc is not None
            raise last_exc
        _init_db_locked()


def _init_db_locked() -> None:
    with _get_conn() as conn:
            if _is_postgres():
                conn.execute("SELECT pg_advisory_xact_lock(71558001)")
                for stmt in _PG_SCHEMA_STATEMENTS:
                    conn.execute(stmt)
            else:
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
                        photo_url TEXT DEFAULT '',
                        ai_triage_status TEXT NOT NULL DEFAULT 'UNCHECKED',
                        ai_triage_reason TEXT DEFAULT '',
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

                    CREATE TABLE IF NOT EXISTS field_survey_audit (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        checkpoint_id TEXT NOT NULL,
                        changed_at TEXT NOT NULL,
                        actor TEXT NOT NULL,
                        action TEXT NOT NULL,
                        reviewer_name TEXT,
                        before_json TEXT NOT NULL,
                        after_json TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS dam_telemetry (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        recorded_at TEXT NOT NULL,
                        expires_at TEXT NOT NULL,
                        ttl_hours REAL NOT NULL DEFAULT 6.0,
                        discharge_rate REAL NOT NULL,
                        cung_son_level_m REAL,
                        rainfall_24h REAL,
                        tide_level REAL,
                        source_ref TEXT NOT NULL,
                        operator TEXT NOT NULL,
                        notes TEXT DEFAULT '',
                        use_field_verified_culverts INTEGER NOT NULL DEFAULT 0,
                        is_active INTEGER NOT NULL DEFAULT 1
                    );

                    CREATE TABLE IF NOT EXISTS telegram_subscriptions (
                        chat_id INTEGER PRIMARY KEY,
                        username TEXT DEFAULT '',
                        display_name TEXT DEFAULT '',
                        location_name TEXT NOT NULL,
                        latitude_deg REAL NOT NULL,
                        longitude_deg REAL NOT NULL,
                        in_baha_domain INTEGER NOT NULL DEFAULT 1,
                        is_active INTEGER NOT NULL DEFAULT 1,
                        last_alert_at TEXT,
                        last_alert_kind TEXT DEFAULT '',
                        last_alert_tier TEXT DEFAULT '',
                        last_alert_ref_id TEXT DEFAULT '',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS telegram_alert_log (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        sent_at TEXT NOT NULL,
                        trigger_type TEXT NOT NULL,
                        trigger_ref TEXT NOT NULL,
                        recipient_count INTEGER NOT NULL,
                        sent_count INTEGER NOT NULL,
                        failed_count INTEGER NOT NULL,
                        summary TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS zalo_subscriptions (
                        chat_id TEXT PRIMARY KEY,
                        display_name TEXT DEFAULT '',
                        location_name TEXT NOT NULL,
                        latitude_deg REAL NOT NULL,
                        longitude_deg REAL NOT NULL,
                        in_baha_domain INTEGER NOT NULL DEFAULT 1,
                        is_active INTEGER NOT NULL DEFAULT 1,
                        last_alert_at TEXT,
                        last_alert_kind TEXT DEFAULT '',
                        last_alert_tier TEXT DEFAULT '',
                        last_alert_ref_id TEXT DEFAULT '',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS zalo_alert_log (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        sent_at TEXT NOT NULL,
                        trigger_type TEXT NOT NULL,
                        trigger_ref TEXT NOT NULL,
                        recipient_count INTEGER NOT NULL,
                        sent_count INTEGER NOT NULL,
                        failed_count INTEGER NOT NULL,
                        summary TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS scada_history (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        reservoir_id TEXT NOT NULL,
                        reservoir_name TEXT NOT NULL,
                        obs_datetime_iso TEXT NOT NULL,
                        htl_m REAL,
                        hdbt_m REAL,
                        hc_m REAL,
                        qve_m3s REAL,
                        sum_qx_m3s REAL,
                        qxt_m3s REAL,
                        qxm_m3s REAL,
                        ncxs INTEGER,
                        ncxm INTEGER,
                        qc_flag TEXT NOT NULL DEFAULT 'OK',
                        recorded_at TEXT NOT NULL,
                        UNIQUE(reservoir_id, obs_datetime_iso)
                    );
                    """
                )
                tel_cols = {r["name"] for r in conn.execute("PRAGMA table_info(dam_telemetry)").fetchall()}
                if "use_field_verified_culverts" not in tel_cols:
                    conn.execute("ALTER TABLE dam_telemetry ADD COLUMN use_field_verified_culverts INTEGER NOT NULL DEFAULT 0")
                inc_cols = {r["name"] for r in conn.execute("PRAGMA table_info(flood_incidents)").fetchall()}
                if "photo_url" not in inc_cols:
                    conn.execute("ALTER TABLE flood_incidents ADD COLUMN photo_url TEXT DEFAULT ''")
                if "ai_triage_status" not in inc_cols:
                    conn.execute("ALTER TABLE flood_incidents ADD COLUMN ai_triage_status TEXT NOT NULL DEFAULT 'UNCHECKED'")
                if "ai_triage_reason" not in inc_cols:
                    conn.execute("ALTER TABLE flood_incidents ADD COLUMN ai_triage_reason TEXT DEFAULT ''")
            _seed_field_surveys_if_empty(conn)
            # Earlier releases could auto-verify data. Preserve measurements, but
            # require review where no explicit verification audit exists.
            legacy_rows = conn.execute(
                "SELECT * FROM field_surveys s WHERE survey_status = 'VERIFIED' AND NOT EXISTS "
                "(SELECT 1 FROM field_survey_audit a WHERE a.checkpoint_id = s.checkpoint_id AND a.action = 'VERIFY')"
            ).fetchall()
            for row in legacy_rows:
                before = dict(row)
                after = {**before, "survey_status": "PENDING", "updated_at": _utc_now()}
                conn.execute("UPDATE field_surveys SET survey_status = ?, updated_at = ? WHERE checkpoint_id = ?",
                             (after["survey_status"], after["updated_at"], row["checkpoint_id"]))
                _record_survey_audit(conn, row["checkpoint_id"], "system", "REVIEW_REQUIRED", before, after)
            # Production starts without demonstration incidents or active alerts.
            # Retire only the exact legacy seeded bulletin; preserve operator bulletins.
            conn.execute(
                "UPDATE operational_bulletins SET is_active = 0 WHERE author = ? AND title IN (?, ?) AND message = ?",
                (
                    "Trung tâm Điều hành BaHa-FloodGuard",
                    "Kịch bản Tham chiếu Khẩn cấp: Đại hồng thủy 19/11/2025 (16.100 m³/s + CT.01)",
                    "Kịch bản Tham chiếu Khẩn cấp: Đại hồng thủy 19/11/2025 (18.133,43 m³/s hợp lưu VPMC + CT.01)",
                    "Hệ thống sẵn sàng vận hành thực tế: theo dõi 12 điểm cống CT.01, đồng bộ khí tượng Open-Meteo/GloFAS 15 phút và tiếp nhận báo cáo ngập hiện trường.",
                ),
            )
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


def _seed_field_surveys_if_empty(conn: Any) -> None:
    cp_path = SPATIAL_DIR / "survey_checkpoints.geojson"
    if not cp_path.exists():
        return
    cp_json = json.loads(cp_path.read_text(encoding="utf-8"))

    existing_ids = {
        str(r["checkpoint_id"]) for r in conn.execute("SELECT checkpoint_id FROM field_surveys").fetchall()
    }
    features = cp_json.get("features", [])
    missing_features = [
        f for f in features if str(f.get("properties", {}).get("checkpoint_id", "")) not in existing_ids
    ]
    if not missing_features:
        return

    metrics_path = SPATIAL_DIR / "research_metrics.json"
    existing_records: Dict[str, dict] = {}
    if metrics_path.exists():
        metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
        for rec in metrics.get("field_survey_records", []):
            cid = str(rec.get("checkpoint_id", "")).strip()
            if cid:
                existing_records[cid] = rec

    now = _utc_now()
    for feat in missing_features:
        props = feat.get("properties", {})
        coords = feat.get("geometry", {}).get("coordinates", [0.0, 0.0])
        cid = str(props.get("checkpoint_id", ""))
        rec = existing_records.get(cid, {})
        obs_dh = _to_float_or_none(rec.get("observed_delta_H_m"))
        w_hwm = _to_float_or_none(rec.get("west_HWM_Nov2025_m_above_ground"))
        e_hwm = _to_float_or_none(rec.get("east_HWM_Nov2025_m_above_ground"))
        status = "PENDING"  # Imported measurements still require an explicit review.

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
            ON CONFLICT(checkpoint_id) DO NOTHING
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


def _seed_incidents_if_empty(conn: Any) -> None:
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


def _seed_bulletins_if_empty(conn: Any) -> None:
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
            "Kịch bản Tham chiếu Khẩn cấp: Đại hồng thủy 19/11/2025 (18.133,43 m³/s hợp lưu VPMC + CT.01)",
            "Hệ thống sẵn sàng vận hành thực tế: theo dõi 12 điểm cống CT.01, đồng bộ khí tượng Open-Meteo/GloFAS 15 phút và tiếp nhận báo cáo ngập hiện trường.",
            18133.43,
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


def update_field_survey(checkpoint_id: str, payload: Dict[str, Any], actor: str = "operator") -> Optional[Dict[str, Any]]:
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

            merged["survey_status"] = "PENDING"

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
            updated = conn.execute("SELECT * FROM field_surveys WHERE checkpoint_id = ?", (checkpoint_id,)).fetchone()
            _record_survey_audit(conn, checkpoint_id, actor, "UPDATE", dict(cur), dict(updated))
            conn.commit()
            return dict(updated) if updated else None


def _record_survey_audit(conn, checkpoint_id, actor, action, before, after, reviewer_name=None):
    conn.execute(
        "INSERT INTO field_survey_audit (checkpoint_id, changed_at, actor, action, reviewer_name, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (checkpoint_id, _utc_now(), actor, action, reviewer_name,
         json.dumps(before, ensure_ascii=False), json.dumps(after, ensure_ascii=False)),
    )


def verify_field_survey(checkpoint_id: str, reviewer_name: str, actor: str) -> Optional[Dict[str, Any]]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            row = conn.execute("SELECT * FROM field_surveys WHERE checkpoint_id = ?", (checkpoint_id,)).fetchone()
            if row is None:
                return None
            before = dict(row)
            if not reviewer_name.strip() or not (before.get("surveyor_name") or "").strip() or before.get("observed_delta_h_m") is None:
                raise ValueError("Verification requires a reviewer, surveyor and observed water-level difference")
            conn.execute("UPDATE field_surveys SET survey_status = 'VERIFIED', updated_at = ? WHERE checkpoint_id = ?", (_utc_now(), checkpoint_id))
            after = dict(conn.execute("SELECT * FROM field_surveys WHERE checkpoint_id = ?", (checkpoint_id,)).fetchone())
            _record_survey_audit(conn, checkpoint_id, actor, "VERIFY", before, after, reviewer_name.strip())
            conn.commit()
            return after


def list_survey_history(checkpoint_id: str) -> List[Dict[str, Any]]:
    with _get_conn() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT * FROM field_survey_audit WHERE checkpoint_id = ? ORDER BY id DESC LIMIT 100", (checkpoint_id,)
        ).fetchall()]


def _csv_safe(value: Any) -> Any:
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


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
        writer.writerow([_csv_safe(value) for value in [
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
        ]])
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


def list_public_incidents() -> List[Dict[str, Any]]:
    # Allowlist public fields so future columns cannot expose reporter details.
    with _get_conn() as conn:
        rows = conn.execute(
            "SELECT id, created_at, latitude_deg, longitude_deg, category, severity, "
            "measured_depth_m, status FROM flood_incidents "
            "WHERE status = 'VERIFIED' ORDER BY id DESC LIMIT 200"
        ).fetchall()
    return [dict(
        dict(row),
        latitude_deg=round(float(row["latitude_deg"]), 3),
        longitude_deg=round(float(row["longitude_deg"]), 3),
        location_name="Báo cáo cộng đồng đã xác minh",
        reporter_name="Cộng đồng",
        description="Vị trí hiển thị đã làm tròn, chỉ dùng tham khảo khu vực.",
    ) for row in rows]


def create_incident(payload: Dict[str, Any]) -> Dict[str, Any]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now = _utc_now()
            cur = conn.execute(
                """
                INSERT INTO flood_incidents (
                    created_at, location_name, latitude_deg, longitude_deg, category,
                    severity, measured_depth_m, reporter_name, description, photo_url, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')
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
                    str(payload.get("photo_url") or "").strip()[:300],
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


def update_incident_ai_triage(
    incident_id: int,
    ai_triage_status: str,
    ai_triage_reason: str,
    auto_resolve: bool = False,
) -> Optional[Dict[str, Any]]:
    norm_status = str(ai_triage_status or "").strip().upper()
    if norm_status not in ("UNCHECKED", "VALID", "SPAM"):
        raise ValueError(f"Invalid ai_triage_status: {ai_triage_status}")
    clean_reason = str(ai_triage_reason or "").strip()[:400]
    with _WRITE_LOCK:
        with _get_conn() as conn:
            cur = conn.execute("SELECT id FROM flood_incidents WHERE id = ?", (incident_id,)).fetchone()
            if cur is None:
                return None
            if auto_resolve and norm_status == "SPAM":
                conn.execute(
                    "UPDATE flood_incidents SET ai_triage_status = ?, ai_triage_reason = ?, status = 'RESOLVED' WHERE id = ?",
                    (norm_status, clean_reason, incident_id),
                )
            else:
                conn.execute(
                    "UPDATE flood_incidents SET ai_triage_status = ?, ai_triage_reason = ? WHERE id = ?",
                    (norm_status, clean_reason, incident_id),
                )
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


def _format_telemetry_row(row: Any, now_utc: Optional[datetime] = None) -> Dict[str, Any]:
    now = now_utc or datetime.now(timezone.utc)
    d = dict(row)
    expires_dt = datetime.fromisoformat(d["expires_at"])
    if expires_dt.tzinfo is None:
        expires_dt = expires_dt.replace(tzinfo=timezone.utc)
    remaining_s = (expires_dt - now).total_seconds()
    is_expired = remaining_s <= 0
    d["is_active"] = bool(d["is_active"]) and not is_expired
    d["is_expired"] = is_expired
    d["use_field_verified_culverts"] = bool(d.get("use_field_verified_culverts", 0))
    d["remaining_minutes"] = max(0, int(remaining_s // 60)) if remaining_s > 0 else 0
    return d


def record_dam_telemetry(payload: Dict[str, Any], actor: str) -> Dict[str, Any]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now_dt = datetime.now(timezone.utc)
            ttl_h = float(payload.get("ttl_hours", 6.0))
            expires_dt = now_dt + timedelta(hours=ttl_h)
            conn.execute("UPDATE dam_telemetry SET is_active = 0 WHERE is_active = 1")
            cur = conn.execute(
                """
                INSERT INTO dam_telemetry (
                    recorded_at, expires_at, ttl_hours, discharge_rate,
                    cung_son_level_m, rainfall_24h, tide_level,
                    source_ref, operator, notes, use_field_verified_culverts, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                """,
                (
                    now_dt.isoformat(),
                    expires_dt.isoformat(),
                    ttl_h,
                    float(payload["discharge_rate"]),
                    _to_float_or_none(payload.get("cung_son_level_m")),
                    _to_float_or_none(payload.get("rainfall_24h")),
                    _to_float_or_none(payload.get("tide_level")),
                    str(payload["source_ref"]).strip(),
                    str(payload.get("operator") or actor).strip(),
                    str(payload.get("notes") or "").strip(),
                    1 if payload.get("use_field_verified_culverts") else 0,
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM dam_telemetry WHERE id = ?", (cur.lastrowid,)).fetchone()
            return _format_telemetry_row(row, now_utc=now_dt)


def get_active_dam_telemetry(
    now_utc: Optional[datetime] = None,
    conn: Any = None,
) -> Optional[Dict[str, Any]]:
    def _query(c: Any) -> Optional[Dict[str, Any]]:
        row = c.execute(
            "SELECT * FROM dam_telemetry WHERE is_active = 1 ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        formatted = _format_telemetry_row(row, now_utc=now_utc)
        return formatted if formatted["is_active"] else None

    if conn is not None:
        return _query(conn)
    with _get_conn() as c:
        return _query(c)


def list_dam_telemetry(limit: int = 20, now_utc: Optional[datetime] = None) -> List[Dict[str, Any]]:
    with _get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM dam_telemetry ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        return [_format_telemetry_row(r, now_utc=now_utc) for r in rows]


def clear_active_dam_telemetry() -> int:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            cur = conn.execute("UPDATE dam_telemetry SET is_active = 0 WHERE is_active = 1")
            conn.commit()
            return int(cur.rowcount or 0)


def _segment_index_for_lat(lat_deg: float) -> int:
    if lat_deg >= 13.075:
        return 0
    if lat_deg >= 13.025:
        return 1
    if lat_deg >= 12.975:
        return 2
    return 3


def compute_field_calibration_profile(conn: Any = None) -> Dict[str, Any]:
    """Aggregate VERIFIED field surveys into 4-segment CT.01 culvert ratios and HWM validation metrics."""
    if conn is not None:
        rows = [dict(r) for r in conn.execute("SELECT * FROM field_surveys ORDER BY checkpoint_id ASC").fetchall()]
    else:
        with _get_conn() as c:
            rows = [dict(r) for r in c.execute("SELECT * FROM field_surveys ORDER BY checkpoint_id ASC").fetchall()]

    verified = [r for r in rows if r.get("survey_status") == "VERIFIED"]
    seg_buckets: List[List[float]] = [[], [], [], []]
    hwm_errors: List[float] = []
    comparisons: List[Dict[str, Any]] = []
    n_verified_culverts = 0

    for r in verified:
        seg_idx = _segment_index_for_lat(float(r["latitude_deg"]))
        w_m = _to_float_or_none(r.get("aperture_width_m"))
        block_pct = _to_float_or_none(r.get("debris_blockage_pct"))
        if (w_m is not None and w_m > 0) or block_pct is not None:
            barrels = max(1, int(r.get("barrel_count") or 1))
            base_ratio = min(0.35, max(0.015, (w_m * barrels) / 150.0)) if (w_m is not None and w_m > 0) else 0.06
            block = min(95.0, max(0.0, block_pct or 0.0)) / 100.0
            eff_a = round(min(0.40, max(0.01, base_ratio * (1.0 - block))), 4)
            seg_buckets[seg_idx].append(eff_a)
            n_verified_culverts += 1

        obs_dh = _to_float_or_none(r.get("observed_delta_h_m"))
        if obs_dh is not None:
            mod_dh = float(r["modeled_delta_h_m"])
            err = round(mod_dh - obs_dh, 4)
            hwm_errors.append(err)
            comparisons.append({
                "checkpoint_id": r["checkpoint_id"],
                "segment_index": seg_idx,
                "modeled_delta_h_m": round(mod_dh, 3),
                "observed_delta_h_m": round(obs_dh, 3),
                "error_m": round(err, 3),
            })

    seg_alphas = [round(sum(b) / len(b), 4) if b else 0.06 for b in seg_buckets]
    mae_m = round(sum(abs(e) for e in hwm_errors) / len(hwm_errors), 4) if hwm_errors else None
    rmse_m = round(math.sqrt(sum(e * e for e in hwm_errors) / len(hwm_errors)), 4) if hwm_errors else None
    mean_bias_m = round(sum(hwm_errors) / len(hwm_errors), 4) if hwm_errors else None

    return {
        "design_id": "FIELD_VERIFIED",
        "total_checkpoints": len(rows),
        "n_verified_surveys": len(verified),
        "n_verified_culverts": n_verified_culverts,
        "n_verified_hwm": len(hwm_errors),
        "ready_for_simulation": len(verified) > 0 and n_verified_culverts > 0,
        "seg_alphas": seg_alphas,
        "segment_sample_counts": [len(b) for b in seg_buckets],
        "mae_m": mae_m,
        "rmse_m": rmse_m,
        "mean_bias_m": mean_bias_m,
        "comparisons": comparisons,
    }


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
            "active_telemetry": get_active_dam_telemetry(conn=conn),
            "field_calibration": compute_field_calibration_profile(conn=conn),
        }


# --- Telegram Bot Subscriptions & Alert Log ---


def _format_tg_sub_row(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["in_baha_domain"] = bool(d.get("in_baha_domain", 0))
    d["is_active"] = bool(d.get("is_active", 0))
    return d


def upsert_telegram_subscription(
    chat_id: int,
    location_name: str,
    latitude_deg: float,
    longitude_deg: float,
    in_baha_domain: bool,
    username: str = "",
    display_name: str = "",
) -> Dict[str, Any]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now = _utc_now()
            conn.execute(
                """
                INSERT INTO telegram_subscriptions (
                    chat_id, username, display_name, location_name,
                    latitude_deg, longitude_deg, in_baha_domain, is_active,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                ON CONFLICT(chat_id) DO UPDATE SET
                    username = excluded.username,
                    display_name = excluded.display_name,
                    location_name = excluded.location_name,
                    latitude_deg = excluded.latitude_deg,
                    longitude_deg = excluded.longitude_deg,
                    in_baha_domain = excluded.in_baha_domain,
                    is_active = 1,
                    updated_at = excluded.updated_at
                """,
                (
                    int(chat_id),
                    str(username or "").strip()[:80],
                    str(display_name or "").strip()[:120],
                    str(location_name or "Vị trí đã lưu").strip()[:160],
                    round(float(latitude_deg), 5),
                    round(float(longitude_deg), 5),
                    1 if in_baha_domain else 0,
                    now,
                    now,
                ),
            )
            conn.commit()
            row = conn.execute(
                "SELECT * FROM telegram_subscriptions WHERE chat_id = ?", (int(chat_id),)
            ).fetchone()
            return _format_tg_sub_row(row)


def get_telegram_subscription(chat_id: int) -> Optional[Dict[str, Any]]:
    with _get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM telegram_subscriptions WHERE chat_id = ?", (int(chat_id),)
        ).fetchone()
        return _format_tg_sub_row(row) if row is not None else None


def deactivate_telegram_subscription(chat_id: int) -> bool:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            cur = conn.execute(
                "UPDATE telegram_subscriptions SET is_active = 0, updated_at = ? WHERE chat_id = ? AND is_active = 1",
                (_utc_now(), int(chat_id)),
            )
            conn.commit()
            return int(cur.rowcount or 0) > 0


def list_active_telegram_subscriptions() -> List[Dict[str, Any]]:
    with _get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM telegram_subscriptions WHERE is_active = 1 ORDER BY updated_at DESC"
        ).fetchall()
        return [_format_tg_sub_row(r) for r in rows]


def mark_telegram_alert_sent(
    chat_id: int,
    kind: str,
    tier: str,
    ref_id: str,
    sent_at: Optional[str] = None,
) -> None:
    ts = sent_at or _utc_now()
    with _WRITE_LOCK:
        with _get_conn() as conn:
            conn.execute(
                """
                UPDATE telegram_subscriptions
                SET last_alert_at = ?, last_alert_kind = ?, last_alert_tier = ?,
                    last_alert_ref_id = ?, updated_at = ?
                WHERE chat_id = ?
                """,
                (ts, str(kind), str(tier), str(ref_id), ts, int(chat_id)),
            )
            conn.commit()


def log_telegram_broadcast(
    trigger_type: str,
    trigger_ref: str,
    recipient_count: int,
    sent_count: int,
    failed_count: int,
    summary: str,
) -> Dict[str, Any]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now = _utc_now()
            cur = conn.execute(
                """
                INSERT INTO telegram_alert_log (
                    sent_at, trigger_type, trigger_ref, recipient_count,
                    sent_count, failed_count, summary
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now,
                    str(trigger_type)[:64],
                    str(trigger_ref)[:120],
                    int(recipient_count),
                    int(sent_count),
                    int(failed_count),
                    str(summary)[:500],
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM telegram_alert_log WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)


def get_telegram_ops_stats() -> Dict[str, Any]:
    """Return aggregate non-PII Telegram subscription and alert statistics."""
    with _get_conn() as conn:
        active_subs = conn.execute(
            "SELECT COUNT(*) FROM telegram_subscriptions WHERE is_active = 1"
        ).fetchone()[0]
        in_domain_subs = conn.execute(
            "SELECT COUNT(*) FROM telegram_subscriptions WHERE is_active = 1 AND in_baha_domain = 1"
        ).fetchone()[0]
        area_rows = conn.execute(
            """
            SELECT location_name, COUNT(*) AS cnt
            FROM telegram_subscriptions
            WHERE is_active = 1
            GROUP BY location_name
            ORDER BY cnt DESC, location_name ASC
            LIMIT 5
            """
        ).fetchall()
        total_alerts_sent = conn.execute(
            "SELECT COALESCE(SUM(sent_count), 0) FROM telegram_alert_log"
        ).fetchone()[0]
        total_broadcasts = conn.execute(
            "SELECT COUNT(*) FROM telegram_alert_log"
        ).fetchone()[0]
        last_row = conn.execute(
            "SELECT id, sent_at, trigger_type, trigger_ref, recipient_count, sent_count, failed_count, summary "
            "FROM telegram_alert_log ORDER BY id DESC LIMIT 1"
        ).fetchone()
        return {
            "active_subscribers": int(active_subs),
            "in_domain_subscribers": int(in_domain_subs),
            "top_areas": [{"location_name": str(r["location_name"]), "count": int(r["cnt"])} for r in area_rows],
            "total_alerts_sent": int(total_alerts_sent),
            "total_broadcasts": int(total_broadcasts),
            "last_broadcast": dict(last_row) if last_row else None,
        }


# --- Zalo Bot Subscriptions & Alert Log ---


def _format_zalo_sub_row(row: Any) -> Dict[str, Any]:
    d = dict(row)
    d["chat_id"] = str(d.get("chat_id", ""))
    d["in_baha_domain"] = bool(d.get("in_baha_domain", 0))
    d["is_active"] = bool(d.get("is_active", 0))
    return d


def upsert_zalo_subscription(
    chat_id: str,
    location_name: str,
    latitude_deg: float,
    longitude_deg: float,
    in_baha_domain: bool,
    display_name: str = "",
) -> Dict[str, Any]:
    cid = str(chat_id).strip()
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now = _utc_now()
            conn.execute(
                """
                INSERT INTO zalo_subscriptions (
                    chat_id, display_name, location_name,
                    latitude_deg, longitude_deg, in_baha_domain, is_active,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
                ON CONFLICT(chat_id) DO UPDATE SET
                    display_name = excluded.display_name,
                    location_name = excluded.location_name,
                    latitude_deg = excluded.latitude_deg,
                    longitude_deg = excluded.longitude_deg,
                    in_baha_domain = excluded.in_baha_domain,
                    is_active = 1,
                    updated_at = excluded.updated_at
                """,
                (
                    cid,
                    str(display_name or "").strip()[:120],
                    str(location_name or "Vị trí đã lưu").strip()[:160],
                    round(float(latitude_deg), 5),
                    round(float(longitude_deg), 5),
                    1 if in_baha_domain else 0,
                    now,
                    now,
                ),
            )
            conn.commit()
            row = conn.execute(
                "SELECT * FROM zalo_subscriptions WHERE chat_id = ?", (cid,)
            ).fetchone()
            return _format_zalo_sub_row(row)


def get_zalo_subscription(chat_id: str) -> Optional[Dict[str, Any]]:
    cid = str(chat_id).strip()
    with _get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM zalo_subscriptions WHERE chat_id = ?", (cid,)
        ).fetchone()
        return _format_zalo_sub_row(row) if row is not None else None


def deactivate_zalo_subscription(chat_id: str) -> bool:
    cid = str(chat_id).strip()
    with _WRITE_LOCK:
        with _get_conn() as conn:
            cur = conn.execute(
                "UPDATE zalo_subscriptions SET is_active = 0, updated_at = ? WHERE chat_id = ? AND is_active = 1",
                (_utc_now(), cid),
            )
            conn.commit()
            return int(cur.rowcount or 0) > 0


def list_active_zalo_subscriptions() -> List[Dict[str, Any]]:
    with _get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM zalo_subscriptions WHERE is_active = 1 ORDER BY updated_at DESC"
        ).fetchall()
        return [_format_zalo_sub_row(r) for r in rows]


def mark_zalo_alert_sent(
    chat_id: str,
    kind: str,
    tier: str,
    ref_id: str,
    sent_at: Optional[str] = None,
) -> None:
    ts = sent_at or _utc_now()
    cid = str(chat_id).strip()
    with _WRITE_LOCK:
        with _get_conn() as conn:
            conn.execute(
                """
                UPDATE zalo_subscriptions
                SET last_alert_at = ?, last_alert_kind = ?, last_alert_tier = ?,
                    last_alert_ref_id = ?, updated_at = ?
                WHERE chat_id = ?
                """,
                (ts, str(kind), str(tier), str(ref_id), ts, cid),
            )
            conn.commit()


def log_zalo_broadcast(
    trigger_type: str,
    trigger_ref: str,
    recipient_count: int,
    sent_count: int,
    failed_count: int,
    summary: str,
) -> Dict[str, Any]:
    with _WRITE_LOCK:
        with _get_conn() as conn:
            now = _utc_now()
            cur = conn.execute(
                """
                INSERT INTO zalo_alert_log (
                    sent_at, trigger_type, trigger_ref, recipient_count,
                    sent_count, failed_count, summary
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now,
                    str(trigger_type)[:64],
                    str(trigger_ref)[:120],
                    int(recipient_count),
                    int(sent_count),
                    int(failed_count),
                    str(summary)[:500],
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM zalo_alert_log WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)


def get_zalo_ops_stats() -> Dict[str, Any]:
    """Return aggregate non-PII Zalo subscription and alert statistics."""
    with _get_conn() as conn:
        active_subs = conn.execute(
            "SELECT COUNT(*) FROM zalo_subscriptions WHERE is_active = 1"
        ).fetchone()[0]
        in_domain_subs = conn.execute(
            "SELECT COUNT(*) FROM zalo_subscriptions WHERE is_active = 1 AND in_baha_domain = 1"
        ).fetchone()[0]
        area_rows = conn.execute(
            """
            SELECT location_name, COUNT(*) AS cnt
            FROM zalo_subscriptions
            WHERE is_active = 1
            GROUP BY location_name
            ORDER BY cnt DESC, location_name ASC
            LIMIT 5
            """
        ).fetchall()
        total_alerts_sent = conn.execute(
            "SELECT COALESCE(SUM(sent_count), 0) FROM zalo_alert_log"
        ).fetchone()[0]
        total_broadcasts = conn.execute(
            "SELECT COUNT(*) FROM zalo_alert_log"
        ).fetchone()[0]
        last_row = conn.execute(
            "SELECT id, sent_at, trigger_type, trigger_ref, recipient_count, sent_count, failed_count, summary "
            "FROM zalo_alert_log ORDER BY id DESC LIMIT 1"
        ).fetchone()
        return {
            "active_subscribers": int(active_subs),
            "in_domain_subscribers": int(in_domain_subs),
            "top_areas": [{"location_name": str(r["location_name"]), "count": int(r["cnt"])} for r in area_rows],
            "total_alerts_sent": int(total_alerts_sent),
            "total_broadcasts": int(total_broadcasts),
            "last_broadcast": dict(last_row) if last_row else None,
        }


# --- EVN SCADA 72h History & Sensor QC ---

_SCADA_BOUNDS: Dict[str, Dict[str, float]] = {
    "27": {"htl_min": 80.0, "htl_max": 115.0, "q_max": 25000.0},   # Song Ba Ha
    "71": {"htl_min": 175.0, "htl_max": 220.0, "q_max": 8000.0},   # Song Hinh
}


def _qc_reservoir_sample(
    res_id: str,
    obs_iso: str,
    htl_m: Optional[float],
    qve_m3s: Optional[float],
    sum_qx_m3s: Optional[float],
    prev_ok_row: Optional[Dict[str, Any]],
) -> str:
    b = _SCADA_BOUNDS.get(str(res_id))
    if b:
        if htl_m is not None and not (b["htl_min"] <= float(htl_m) <= b["htl_max"]):
            return "OUT_OF_RANGE"
        for qv in (qve_m3s, sum_qx_m3s):
            if qv is not None and not (0.0 <= float(qv) <= b["q_max"]):
                return "OUT_OF_RANGE"
    if prev_ok_row is not None and htl_m is not None and prev_ok_row.get("htl_m") is not None:
        try:
            dt_cur = datetime.fromisoformat(obs_iso.replace("Z", "+00:00"))
            dt_prev = datetime.fromisoformat(str(prev_ok_row["obs_datetime_iso"]).replace("Z", "+00:00"))
            if dt_cur.tzinfo is None:
                dt_cur = dt_cur.replace(tzinfo=timezone(timedelta(hours=7)))
            if dt_prev.tzinfo is None:
                dt_prev = dt_prev.replace(tzinfo=timezone(timedelta(hours=7)))
            gap_h = abs((dt_cur - dt_prev).total_seconds()) / 3600.0
            if gap_h <= 3.0 and abs(float(htl_m) - float(prev_ok_row["htl_m"])) > 8.0:
                return "SUSPECT_SPIKE"
        except (TypeError, ValueError):
            pass
    return "OK"


def record_scada_snapshot(evn_data: Dict[str, Any]) -> int:
    """Persist Sông Ba Hạ (27) & Sông Hinh (71) readings with QC flags; prune rows > 14 days old."""
    if not evn_data or not evn_data.get("available"):
        return 0
    recs = [evn_data.get("sbh"), evn_data.get("song_hinh")]
    inserted = 0
    now_iso = _utc_now()
    cutoff_iso = (datetime.now(timezone.utc) - timedelta(days=14)).isoformat()
    with _WRITE_LOCK:
        with _get_conn() as conn:
            for rec in recs:
                if not rec or not rec.get("obs_datetime_iso"):
                    continue
                res_id = str(rec.get("reservoir_id", "")).strip()
                obs_iso = str(rec["obs_datetime_iso"]).strip()
                if not res_id or not obs_iso:
                    continue
                prev = conn.execute(
                    "SELECT obs_datetime_iso, htl_m FROM scada_history "
                    "WHERE reservoir_id = ? AND qc_flag = 'OK' AND obs_datetime_iso < ? "
                    "ORDER BY obs_datetime_iso DESC LIMIT 1",
                    (res_id, obs_iso),
                ).fetchone()
                prev_d = dict(prev) if prev is not None else None
                htl = _to_float_or_none(rec.get("htl_m"))
                qve = _to_float_or_none(rec.get("qve_m3s"))
                sum_qx = _to_float_or_none(rec.get("sum_qx_m3s"))
                qc_flag = _qc_reservoir_sample(res_id, obs_iso, htl, qve, sum_qx, prev_d)
                cur = conn.execute(
                    """
                    INSERT INTO scada_history (
                        reservoir_id, reservoir_name, obs_datetime_iso,
                        htl_m, hdbt_m, hc_m, qve_m3s, sum_qx_m3s, qxt_m3s, qxm_m3s,
                        ncxs, ncxm, qc_flag, recorded_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(reservoir_id, obs_datetime_iso) DO UPDATE SET
                        reservoir_name = excluded.reservoir_name,
                        htl_m = excluded.htl_m,
                        hdbt_m = excluded.hdbt_m,
                        hc_m = excluded.hc_m,
                        qve_m3s = excluded.qve_m3s,
                        sum_qx_m3s = excluded.sum_qx_m3s,
                        qxt_m3s = excluded.qxt_m3s,
                        qxm_m3s = excluded.qxm_m3s,
                        ncxs = excluded.ncxs,
                        ncxm = excluded.ncxm,
                        qc_flag = excluded.qc_flag,
                        recorded_at = excluded.recorded_at
                    """,
                    (
                        res_id,
                        str(rec.get("reservoir_name", res_id)),
                        obs_iso,
                        htl,
                        _to_float_or_none(rec.get("hdbt_m")),
                        _to_float_or_none(rec.get("hc_m")),
                        qve,
                        sum_qx,
                        _to_float_or_none(rec.get("qxt_m3s")),
                        _to_float_or_none(rec.get("qxm_m3s")),
                        _to_int_or_none(rec.get("ncxs")),
                        _to_int_or_none(rec.get("ncxm")),
                        qc_flag,
                        now_iso,
                    ),
                )
                if cur.rowcount and cur.rowcount > 0:
                    inserted += int(cur.rowcount)
            conn.execute("DELETE FROM scada_history WHERE recorded_at < ?", (cutoff_iso,))
            conn.commit()
    return inserted


def list_scada_history(hours: int = 72, reservoir_id: Optional[str] = None) -> List[Dict[str, Any]]:
    safe_h = max(1, min(336, int(hours)))
    cutoff_utc = datetime.now(timezone.utc) - timedelta(hours=safe_h)
    with _get_conn() as conn:
        if reservoir_id:
            rows = conn.execute(
                "SELECT * FROM scada_history WHERE reservoir_id = ? ORDER BY obs_datetime_iso ASC",
                (str(reservoir_id),),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM scada_history ORDER BY obs_datetime_iso ASC"
            ).fetchall()
    out: List[Dict[str, Any]] = []
    for r in rows:
        d = dict(r)
        raw_ts = str(d.get("obs_datetime_iso") or "")
        try:
            dt = datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone(timedelta(hours=7)))
            if dt.astimezone(timezone.utc) < cutoff_utc:
                continue
        except ValueError:
            continue
        out.append(d)
    return out
