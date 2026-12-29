"""Push live EVN SCADA HTML from a Vietnam-IP host to the deployed BaHa-FloodGuard server."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
import time
from typing import Any, Dict, Optional

import httpx

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core import config as core_config  # noqa: E402
from app.services import evn_scada  # noqa: E402

DEFAULT_TARGET_URL = "https://miky-floodguard-app-bxya.onrender.com"


def _summarize_parsed(parsed: Dict[str, Any]) -> Dict[str, Any]:
    def _res_summary(rec: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        if not rec:
            return None
        return {
            "name": rec.get("reservoir_name"),
            "obs_time": rec.get("obs_time_raw"),
            "htl_m": rec.get("htl_m"),
            "hdbt_m": rec.get("hdbt_m"),
            "qve_m3s": rec.get("qve_m3s"),
            "sum_qx_m3s": rec.get("sum_qx_m3s"),
            "sync_info": rec.get("sync_info"),
        }

    return {
        "available": parsed.get("available"),
        "latest_obs_time": parsed.get("latest_obs_time"),
        "total_release_m3s": parsed.get("total_release_m3s"),
        "routed_confluence_m3s": parsed.get("routed_confluence_m3s"),
        "sbh": _res_summary(parsed.get("sbh")),
        "song_hinh": _res_summary(parsed.get("song_hinh")),
    }


def _fetch_evn_html(timeout_s: float) -> str:
    with httpx.Client(timeout=timeout_s, headers=evn_scada.HEADERS) as client:
        resp = client.get(evn_scada.LATEST_URL)
        resp.raise_for_status()
        return resp.text


def _push_html(target_url: str, api_key: str, raw_html: str) -> Dict[str, Any]:
    endpoint = f"{target_url.rstrip('/')}/api/ops/scada/ingest"
    headers = {"X-API-Key": api_key, "Content-Type": "application/json"}
    payload = {"html": raw_html}
    last_exc: Optional[Exception] = None
    for attempt in range(2):
        try:
            with httpx.Client(timeout=30.0) as client:
                resp = client.post(endpoint, headers=headers, json=payload)
            if resp.status_code in (502, 503) and attempt == 0:
                time.sleep(2.0)
                continue
            resp.raise_for_status()
            return resp.json()
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(2.0)
                continue
            raise
    raise RuntimeError(f"Failed to push SCADA payload: {last_exc}")


def run_once(target_url: str, api_key: str, dry_run: bool, timeout_s: float) -> int:
    raw_html = _fetch_evn_html(timeout_s)
    parsed = evn_scada.parse_evn_scada_html(raw_html)
    if not parsed.get("available"):
        print(
            json.dumps(
                {"ok": False, "stage": "parse", "error": parsed.get("error") or "unavailable"},
                ensure_ascii=False,
            ),
            file=sys.stderr,
        )
        return 1

    summary = _summarize_parsed(parsed)
    if dry_run:
        print(json.dumps({"ok": True, "dry_run": True, "parsed": summary}, ensure_ascii=False, indent=2))
        return 0

    if not api_key:
        print(
            "Missing BAHA_OPERATOR_API_KEY (set in .env, environment, or pass --api-key).",
            file=sys.stderr,
        )
        return 2

    res = _push_html(target_url, api_key, raw_html)
    print(
        json.dumps(
            {
                "ok": bool(res.get("ok")),
                "inserted": res.get("inserted"),
                "total_release_m3s": res.get("total_release_m3s"),
                "routed_confluence_m3s": res.get("routed_confluence_m3s"),
                "latest_obs_time": res.get("latest_obs_time"),
                "target": target_url.rstrip("/"),
            },
            ensure_ascii=False,
        )
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Fetch live EVN SCADA HTML from Vietnam and push to /api/ops/scada/ingest."
    )
    parser.add_argument(
        "--target",
        default=(os.getenv("BAHA_SYNC_TARGET_URL", "").strip() or DEFAULT_TARGET_URL),
        help="Target BaHa-FloodGuard base URL.",
    )
    parser.add_argument(
        "--api-key",
        default="",
        help="Operator X-API-Key (defaults to BAHA_OPERATOR_API_KEY from env/.env).",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="Run a single sync (default).")
    mode.add_argument("--loop", action="store_true", help="Continuously sync on an interval.")
    parser.add_argument("--interval", type=int, default=600, help="Seconds between syncs in --loop mode.")
    parser.add_argument("--timeout", type=float, default=core_config.EVN_SCADA_TIMEOUT_S, help="EVN HTTP timeout (s).")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and parse EVN SCADA without pushing.")
    args = parser.parse_args()

    api_key = args.api_key.strip() or core_config.OPERATOR_API_KEY.strip()
    if not args.loop:
        return run_once(args.target, api_key, args.dry_run, max(2.0, float(args.timeout)))

    interval_s = max(60, int(args.interval))
    try:
        while True:
            try:
                run_once(args.target, api_key, args.dry_run, max(2.0, float(args.timeout)))
            except Exception as exc:
                print(
                    json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False),
                    file=sys.stderr,
                )
            time.sleep(interval_s)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
