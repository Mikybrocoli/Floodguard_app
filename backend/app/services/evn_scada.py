"""Async live EVN SCADA reservoir feed for Sông Ba Hạ (27) and Sông Hinh (71)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
import math
import re
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.core import config as core_config
from app.core.config import EVN_SCADA_ENABLED

BASE_URL = "https://hochuathuydien.evn.com.vn/PageHoChuaThuyDienEmbedEVN.aspx"
LATEST_URL = f"{BASE_URL}?td=&vm=&lv=&hc=27-71"
TZ_ICT = timezone(timedelta(hours=7))
ROUTING_FACTOR = 0.96

RESERVOIRS: Dict[str, str] = {
    "Sông Ba Hạ": "27",
    "Sông Hinh": "71",
}

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
    "Referer": "https://hochuathuydien.evn.com.vn/",
}


class _ScadaTableParser(HTMLParser):
    """Extracts 11-column data rows from table.tblgridtd."""

    def __init__(self) -> None:
        super().__init__()
        self._table_depth = 0
        self._in_tr = False
        self._in_td = False
        self._current_row: List[List[str]] = []
        self._current_cell: List[str] = []
        self.rows: List[List[str]] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        attr_map = dict(attrs)
        if tag == "table":
            classes = (attr_map.get("class") or "").split()
            if "tblgridtd" in classes or self._table_depth > 0:
                self._table_depth += 1
        elif self._table_depth > 0:
            if tag == "tr":
                self._in_tr = True
                self._current_row = []
            elif tag == "td" and self._in_tr:
                self._in_td = True
                self._current_cell = []
            elif tag == "br" and self._in_td:
                self._current_cell.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if self._table_depth == 0:
            return
        if tag == "table":
            self._table_depth -= 1
        elif tag == "td" and self._in_td:
            raw_cell = "".join(self._current_cell)
            lines = [re.sub(r"\s+", " ", ln).strip() for ln in raw_cell.splitlines()]
            self._current_row.append("\n".join(ln for ln in lines if ln))
            self._in_td = False
        elif tag == "tr" and self._in_tr:
            if len(self._current_row) == 11:
                self.rows.append(self._current_row)
            self._in_tr = False

    def handle_data(self, data: str) -> None:
        if self._in_td:
            self._current_cell.append(data)


def _parse_number(value: str, as_int: bool = False) -> Optional[float | int]:
    cleaned = value.replace("\xa0", " ").strip()
    if not cleaned or cleaned in {"-", "--", "N/A"}:
        return None
    if "," in cleaned and "." in cleaned:
        cleaned = cleaned.replace(",", "")
    try:
        num = float(cleaned)
    except ValueError:
        return None
    if not math.isfinite(num):
        return None
    if as_int:
        return int(round(num))
    return num


def _parse_reservoir_cell(cell_text: str) -> Tuple[str, str]:
    lines = [ln.strip() for ln in cell_text.splitlines() if ln.strip()]
    joined = " ".join(lines)
    match = re.search(r"(Đồng bộ lúc:\s*.*)$", joined)
    if match:
        sync_info = match.group(1).strip()
        name = joined[: match.start()].strip()
    else:
        name = lines[0] if lines else joined
        sync_info = " ".join(lines[1:]).strip() if len(lines) > 1 else ""
    return name, sync_info


def _parse_obs_datetime(obs_raw: str, now_ict: datetime) -> Optional[str]:
    text = re.sub(r"\s+", " ", obs_raw.replace("\xa0", " ")).strip()
    ref_ict = now_ict.astimezone(TZ_ICT) if now_ict.tzinfo else now_ict.replace(tzinfo=TZ_ICT)
    for fmt in ("%d/%m/%Y %H:%M", "%d/%m %H:%M"):
        try:
            dt = datetime.strptime(text, fmt)
            if fmt == "%d/%m %H:%M":
                dt = dt.replace(year=ref_ict.year)
                dt_ict = dt.replace(tzinfo=TZ_ICT)
                if dt_ict > ref_ict + timedelta(days=2):
                    dt_ict = dt_ict.replace(year=ref_ict.year - 1)
                return dt_ict.isoformat()
            return dt.replace(tzinfo=TZ_ICT).isoformat()
        except ValueError:
            continue
    return None


def _match_reservoir(name: str) -> Optional[Tuple[str, str]]:
    normalized = re.sub(r"\s+", " ", name).strip().lower()
    for canonical, res_id in RESERVOIRS.items():
        if canonical.lower() in normalized:
            return res_id, canonical
    return None


def _empty_result(error: str, fetched_at: Optional[str] = None) -> Dict[str, Any]:
    return {
        "available": False,
        "sbh": None,
        "song_hinh": None,
        "total_release_m3s": None,
        "routed_confluence_m3s": None,
        "total_inflow_m3s": None,
        "latest_obs_time": None,
        "sync_info": None,
        "source_url": BASE_URL,
        "fetched_at": fetched_at or datetime.now(timezone.utc).isoformat(),
        "error": error,
    }


def parse_evn_scada_html(html_text: str, now_ict: Optional[datetime] = None) -> Dict[str, Any]:
    """Parse latest Sông Ba Hạ and Sông Hinh reservoir readings from EVN SCADA HTML."""
    fetched_at = datetime.now(timezone.utc).isoformat()
    ref_ict = now_ict if now_ict is not None else datetime.now(TZ_ICT)
    parser = _ScadaTableParser()
    parser.feed(html_text)

    found: Dict[str, Dict[str, Any]] = {}
    for row in parser.rows:
        raw_name, sync_info = _parse_reservoir_cell(row[0])
        matched = _match_reservoir(raw_name)
        if not matched:
            continue
        res_id, canonical_name = matched
        obs_raw = re.sub(r"\s+", " ", row[1]).strip()
        obs_iso = _parse_obs_datetime(obs_raw, ref_ict)
        record: Dict[str, Any] = {
            "reservoir_id": res_id,
            "reservoir_name": canonical_name,
            "obs_datetime_iso": obs_iso,
            "obs_time_raw": obs_raw,
            "sync_info": sync_info,
            "htl_m": _parse_number(row[2]),
            "hdbt_m": _parse_number(row[3]),
            "hc_m": _parse_number(row[4]),
            "qve_m3s": _parse_number(row[5]),
            "sum_qx_m3s": _parse_number(row[6]),
            "qxt_m3s": _parse_number(row[7]),
            "qxm_m3s": _parse_number(row[8]),
            "ncxs": _parse_number(row[9], as_int=True),
            "ncxm": _parse_number(row[10], as_int=True),
        }
        prev = found.get(res_id)
        if prev is None or (obs_iso and (not prev.get("obs_datetime_iso") or obs_iso > prev["obs_datetime_iso"])):
            found[res_id] = record

    sbh = found.get("27")
    song_hinh = found.get("71")

    valid_releases = [
        float(rec["sum_qx_m3s"])
        for rec in (sbh, song_hinh)
        if rec is not None and rec.get("sum_qx_m3s") is not None
    ]
    if not valid_releases:
        return _empty_result("missing_reservoir_release", fetched_at=fetched_at)

    sbh_qx = float(sbh["sum_qx_m3s"]) if (sbh and sbh.get("sum_qx_m3s") is not None) else 0.0
    sh_qx = float(song_hinh["sum_qx_m3s"]) if (song_hinh and song_hinh.get("sum_qx_m3s") is not None) else 0.0
    sbh_qve = float(sbh["qve_m3s"]) if (sbh and sbh.get("qve_m3s") is not None) else 0.0
    sh_qve = float(song_hinh["qve_m3s"]) if (song_hinh and song_hinh.get("qve_m3s") is not None) else 0.0

    total_release = round(max(0.0, sbh_qx + sh_qx), 2)
    routed_confluence = round(min(20000.0, max(0.0, ROUTING_FACTOR * total_release)), 2)
    total_inflow = round(max(0.0, sbh_qve + sh_qve), 2)

    obs_times = [rec["obs_datetime_iso"] for rec in (sbh, song_hinh) if rec and rec.get("obs_datetime_iso")]
    latest_obs_time = max(obs_times) if obs_times else None
    sync_infos = [rec["sync_info"] for rec in (sbh, song_hinh) if rec and rec.get("sync_info")]
    sync_info = sync_infos[0] if sync_infos else None

    warning: Optional[str] = None
    if sbh is None or sbh.get("sum_qx_m3s") is None:
        warning = "missing_sbh"
    elif song_hinh is None or song_hinh.get("sum_qx_m3s") is None:
        warning = "missing_song_hinh"

    return {
        "available": True,
        "sbh": sbh,
        "song_hinh": song_hinh,
        "total_release_m3s": total_release,
        "routed_confluence_m3s": routed_confluence,
        "total_inflow_m3s": total_inflow,
        "latest_obs_time": latest_obs_time,
        "sync_info": sync_info,
        "source_url": BASE_URL,
        "fetched_at": fetched_at,
        "error": warning,
    }


def build_evn_scada_from_history(
    history_rows: List[Dict[str, Any]],
    max_age_hours: float = 6.0,
    fallback_error: Optional[str] = None,
    now_utc: Optional[datetime] = None,
    max_obs_age_hours: float = 24.0,
) -> Optional[Dict[str, Any]]:
    """Reconstruct EVN SCADA live payload from fresh QC-passing scada_history rows."""
    if not history_rows:
        return None
    ref_utc = now_utc if now_utc is not None else datetime.now(timezone.utc)
    cutoff_utc = ref_utc - timedelta(hours=max(0.5, float(max_age_hours)))
    obs_cutoff_utc = ref_utc - timedelta(hours=max(float(max_age_hours), float(max_obs_age_hours)))

    latest_by_res: Dict[str, Tuple[datetime, Optional[datetime], Dict[str, Any]]] = {}
    for row in history_rows:
        if str(row.get("qc_flag", "OK")).upper() != "OK":
            continue
        res_id = str(row.get("reservoir_id", "")).strip()
        if res_id not in ("27", "71"):
            continue
        raw_obs = str(row.get("obs_datetime_iso") or "").strip()
        if not raw_obs:
            continue
        try:
            dt = datetime.fromisoformat(raw_obs.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=TZ_ICT)
            dt_utc = dt.astimezone(timezone.utc)
        except ValueError:
            continue

        raw_rec = str(row.get("recorded_at") or "").strip()
        rec_utc: Optional[datetime] = None
        if raw_rec:
            try:
                rec_dt = datetime.fromisoformat(raw_rec.replace("Z", "+00:00"))
                if rec_dt.tzinfo is None:
                    rec_dt = rec_dt.replace(tzinfo=timezone.utc)
                rec_utc = rec_dt.astimezone(timezone.utc)
            except ValueError:
                rec_utc = None

        if rec_utc is not None:
            if rec_utc < cutoff_utc or dt_utc < obs_cutoff_utc:
                continue
        elif dt_utc < cutoff_utc:
            continue

        prev = latest_by_res.get(res_id)
        if prev is None or dt_utc > prev[0] or (dt_utc == prev[0] and rec_utc is not None and (prev[1] is None or rec_utc > prev[1])):
            dt_ict = dt_utc.astimezone(TZ_ICT)
            rec: Dict[str, Any] = {
                "reservoir_id": res_id,
                "reservoir_name": str(row.get("reservoir_name") or ("Sông Ba Hạ" if res_id == "27" else "Sông Hinh")),
                "obs_datetime_iso": dt_ict.isoformat(),
                "obs_time_raw": dt_ict.strftime("%d/%m %H:%M"),
                "sync_info": f"Khôi phục từ Supabase ({dt_ict.strftime('%H:%M %d/%m')})",
                "htl_m": row.get("htl_m"),
                "hdbt_m": row.get("hdbt_m"),
                "hc_m": row.get("hc_m"),
                "qve_m3s": row.get("qve_m3s"),
                "sum_qx_m3s": row.get("sum_qx_m3s"),
                "qxt_m3s": row.get("qxt_m3s"),
                "qxm_m3s": row.get("qxm_m3s"),
                "ncxs": row.get("ncxs"),
                "ncxm": row.get("ncxm"),
            }
            latest_by_res[res_id] = (dt_utc, rec_utc, rec)

    if not latest_by_res:
        return None
    sbh = latest_by_res["27"][2] if "27" in latest_by_res else None
    song_hinh = latest_by_res["71"][2] if "71" in latest_by_res else None
    valid_releases = [
        float(rec["sum_qx_m3s"])
        for rec in (sbh, song_hinh)
        if rec is not None and rec.get("sum_qx_m3s") is not None
    ]
    if not valid_releases:
        return None

    sbh_qx = float(sbh["sum_qx_m3s"]) if (sbh and sbh.get("sum_qx_m3s") is not None) else 0.0
    sh_qx = float(song_hinh["sum_qx_m3s"]) if (song_hinh and song_hinh.get("sum_qx_m3s") is not None) else 0.0
    sbh_qve = float(sbh["qve_m3s"]) if (sbh and sbh.get("qve_m3s") is not None) else 0.0
    sh_qve = float(song_hinh["qve_m3s"]) if (song_hinh and song_hinh.get("qve_m3s") is not None) else 0.0

    total_release = round(max(0.0, sbh_qx + sh_qx), 2)
    routed_confluence = round(min(20000.0, max(0.0, ROUTING_FACTOR * total_release)), 2)
    total_inflow = round(max(0.0, sbh_qve + sh_qve), 2)
    newest_utc = max(item[0] for item in latest_by_res.values())
    newest_ict = newest_utc.astimezone(TZ_ICT)

    return {
        "available": True,
        "sbh": sbh,
        "song_hinh": song_hinh,
        "total_release_m3s": total_release,
        "routed_confluence_m3s": routed_confluence,
        "total_inflow_m3s": total_inflow,
        "latest_obs_time": newest_ict.isoformat(),
        "sync_info": f"Khôi phục từ Supabase ({newest_ict.strftime('%H:%M %d/%m')})",
        "source_url": BASE_URL,
        "source_mode": "supabase_history",
        "from_history": True,
        "fetched_at": ref_utc.isoformat(),
        "error": fallback_error,
    }


async def _fetch_from_url(client: httpx.AsyncClient, url: str) -> Dict[str, Any]:
    resp = await client.get(url, headers=HEADERS, timeout=core_config.EVN_SCADA_TIMEOUT_S)
    resp.raise_for_status()
    ctype = (resp.headers.get("content-type") or "").lower()
    if "application/json" in ctype:
        data = resp.json()
        if isinstance(data, dict) and data.get("available"):
            return data
        if isinstance(data, dict) and isinstance(data.get("html"), str):
            return parse_evn_scada_html(data["html"])
        return _empty_result("invalid_proxy_json")
    return parse_evn_scada_html(resp.text)


async def fetch_latest_evn_scada_safe(client: Optional[httpx.AsyncClient] = None) -> Dict[str, Any]:
    """Fetch and parse latest EVN SCADA reservoir data; never raises on network or parse failure."""
    if not EVN_SCADA_ENABLED:
        return _empty_result("disabled")
    proxy_url = (core_config.EVN_SCADA_PROXY_URL or "").strip()
    urls: List[str] = []
    if proxy_url.lower().startswith(("http://", "https://")):
        urls.append(proxy_url)
    if core_config.EVN_SCADA_DIRECT_FETCH:
        urls.append(LATEST_URL)
    if not urls:
        return _empty_result("direct_fetch_disabled")

    last_err = "unknown"
    try:
        if client is not None:
            for url in urls:
                try:
                    parsed = await _fetch_from_url(client, url)
                    if parsed.get("available"):
                        return parsed
                    last_err = str(parsed.get("error") or "unavailable")
                except Exception as exc:
                    last_err = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) and exc.response is not None else type(exc).__name__
            return _empty_result(last_err)
        async with httpx.AsyncClient(timeout=core_config.EVN_SCADA_TIMEOUT_S) as local_client:
            for url in urls:
                try:
                    parsed = await _fetch_from_url(local_client, url)
                    if parsed.get("available"):
                        return parsed
                    last_err = str(parsed.get("error") or "unavailable")
                except Exception as exc:
                    last_err = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) and exc.response is not None else type(exc).__name__
            return _empty_result(last_err)
    except Exception as exc:
        if isinstance(exc, httpx.HTTPStatusError) and exc.response is not None:
            return _empty_result(f"HTTP {exc.response.status_code}")
        return _empty_result(type(exc).__name__)
