"""Embedded Zalo Bot service (Long Polling + Webhook) with full Telegram Bot parity."""

import asyncio
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
import html
import ipaddress
import logging
import re
import secrets
import time
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set, Tuple
from urllib.parse import urlencode, urlparse

import httpx

from app.bot.flood_formatter import (
    ALERT_ORDER,
    QUICK_PLACE_IDS,
    REPORT_BUTTON_TEXT,
    RISK_ORDER,
    build_basin_overview_reply,
    fmt_vi,
    format_bulletin_alert,
    format_early_rain_alert,
    format_report_draft_preview,
    format_report_submitted_reply,
    get_quick_place_by_id,
    inspect_location_two_tier,
    render_map_for_mode,
)
from app.bot.gemini_fallback import ask_gemini_fallback
from app.bot.telegram_service import TelegramBotService
from app.core import config
from app.services import evn_scada, live_weather, ops_db, photo_storage

logger = logging.getLogger(__name__)

_ICT = timezone(timedelta(hours=7))
_MAX_MESSAGE_CHARS = 1900
_MAX_PHOTO_BYTES = 4 * 1024 * 1024
_SEEN_IDS_LIMIT = 512
_STATE_LIMIT = 512
_REPORT_SESSION_TTL_S = 900.0
_DRAFT_CONFIRM_TTL_S = 1800.0
_GPS_MEMORY_TTL_S = 1800.0
_EPHEMERAL_MAP_TTL_S = 900.0
_EPHEMERAL_MAP_MAX = 64
_REPORT_RATE_WINDOW_S = 600.0
_REPORT_RATE_MAX = 8

ApiCaller = Callable[[str, Dict[str, Any]], Awaitable[Any]]
PhotoCaller = Callable[[str, bytes, str, str], Awaitable[Any]]
FileDownloader = Callable[[str], Awaitable[Optional[bytes]]]

_BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")


class ZaloBlockedError(Exception):
    """Raised when Zalo indicates the recipient blocked or cannot receive messages from the bot."""


class ZaloApiError(Exception):
    def __init__(self, status_code: int, message: str):
        super().__init__(f"Zalo API {status_code}: {message}")
        self.status_code = status_code


def _html_to_plain(text: str) -> str:
    """Convert Telegram-style HTML snippets from flood_formatter into clean plain text for Zalo."""
    if not text:
        return ""
    s = _BR_RE.sub("\n", str(text))
    s = _TAG_RE.sub("", s)
    s = html.unescape(s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def _split_chunks(text: str, limit: int = _MAX_MESSAGE_CHARS) -> List[str]:
    """Split text into chunks of at most `limit` characters, preferring line breaks."""
    clean = (text or "").strip()
    if not clean:
        return []
    if len(clean) <= limit:
        return [clean]
    chunks: List[str] = []
    remaining = clean
    while len(remaining) > limit:
        cut = remaining.rfind("\n", 0, limit)
        if cut < limit // 3:
            cut = remaining.rfind(" ", 0, limit)
        if cut <= 0:
            cut = limit
        chunks.append(remaining[:cut].rstrip())
        remaining = remaining[cut:].lstrip()
    if remaining:
        chunks.append(remaining)
    return chunks


def _is_safe_public_url(url: str) -> bool:
    try:
        parsed = urlparse((url or "").strip())
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.lower().strip(".")
    if host == "localhost" or host.endswith(".local"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    except ValueError:
        pass
    return True


def _default_quick_places() -> List[Dict[str, Any]]:
    places: List[Dict[str, Any]] = []
    for pid in QUICK_PLACE_IDS:
        p = get_quick_place_by_id(pid)
        if p is not None:
            places.append({"id": str(p["id"]), "name": str(p["name"]), "lat": float(p["lat"]), "lon": float(p["lon"])})
    return places


def _format_quick_places_text(places: List[Dict[str, Any]], header: str = "Chọn nhanh địa điểm (nhắn số tương ứng):") -> str:
    lines = [header]
    for idx, p in enumerate(places, start=1):
        lines.append(f"{idx}. {p['name']}")
    return "\n".join(lines)


def _interactive_map_link(lat: float, lon: float, name: str) -> str:
    base = config.PUBLIC_BASE_URL
    if not base.startswith("https://"):
        return ""
    q = urlencode({"lat": f"{lat:.5f}", "lon": f"{lon:.5f}", "label": name[:80]})
    return f"{base}/tg-map?{q}"


def _extract_photo_url_from_event(root: Dict[str, Any], msg: Dict[str, Any]) -> Optional[str]:
    for candidate in (
        msg.get("photo_url"),
        msg.get("image_url"),
        root.get("photo_url"),
        root.get("image_url"),
    ):
        if isinstance(candidate, str) and candidate.strip().startswith(("http://", "https://")):
            return candidate.strip()

    photo_obj = msg.get("photo")
    if isinstance(photo_obj, str) and photo_obj.strip().startswith(("http://", "https://")):
        return photo_obj.strip()
    if isinstance(photo_obj, dict):
        for k in ("url", "photo_url", "href", "src"):
            val = photo_obj.get(k)
            if isinstance(val, str) and val.strip().startswith(("http://", "https://")):
                return val.strip()
    if isinstance(photo_obj, list):
        for item in reversed(photo_obj):
            if isinstance(item, str) and item.strip().startswith(("http://", "https://")):
                return item.strip()
            if isinstance(item, dict):
                for k in ("url", "photo_url", "href", "src"):
                    val = item.get(k)
                    if isinstance(val, str) and val.strip().startswith(("http://", "https://")):
                        return val.strip()

    attachments = msg.get("attachments") or root.get("attachments")
    if isinstance(attachments, list):
        for att in attachments:
            if not isinstance(att, dict):
                continue
            payload = att.get("payload") if isinstance(att.get("payload"), dict) else {}
            for val in (payload.get("url"), payload.get("thumbnail"), att.get("url")):
                if isinstance(val, str) and val.strip().startswith(("http://", "https://")):
                    return val.strip()
    return None


def _extract_location_from_event(root: Dict[str, Any], msg: Dict[str, Any]) -> Optional[Tuple[float, float]]:
    loc = msg.get("location") if isinstance(msg.get("location"), dict) else (
        root.get("location") if isinstance(root.get("location"), dict) else None
    )
    if loc is None:
        return None
    lat_raw = loc.get("latitude") if "latitude" in loc else loc.get("lat")
    lon_raw = loc.get("longitude") if "longitude" in loc else loc.get("lon")
    if lat_raw is None or lon_raw is None:
        return None
    try:
        lat_v, lon_v = float(lat_raw), float(lon_raw)
    except (TypeError, ValueError):
        return None
    if -90.0 <= lat_v <= 90.0 and -180.0 <= lon_v <= 180.0:
        return (round(lat_v, 6), round(lon_v, 6))
    return None


class ZaloBotService:
    def __init__(
        self,
        api_caller: Optional[ApiCaller] = None,
        photo_caller: Optional[PhotoCaller] = None,
        file_downloader: Optional[FileDownloader] = None,
    ) -> None:
        self._custom_api_caller = api_caller
        self._custom_photo_caller = photo_caller
        self._custom_file_downloader = file_downloader
        self._client: Optional[httpx.AsyncClient] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._stop_event: Optional[asyncio.Event] = None
        self._init_retry_task: Optional[asyncio.Task] = None
        self._poll_task: Optional[asyncio.Task] = None
        self._rain_task: Optional[asyncio.Task] = None
        self._bg_tasks: Set[asyncio.Task] = set()
        self._seen_message_ids: "OrderedDict[str, float]" = OrderedDict()
        self._label_cache: "OrderedDict[Tuple[float, float], str]" = OrderedDict()
        self._last_gps: "OrderedDict[str, Tuple[float, float, float]]" = OrderedDict()
        self._last_location: "OrderedDict[str, Tuple[float, float, str, float]]" = OrderedDict()
        self._quick_choices: "OrderedDict[str, List[Dict[str, Any]]]" = OrderedDict()
        self._report_sessions: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
        self._pending_confirmations: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
        self._active_draft_by_chat: Dict[str, str] = {}
        self._ephemeral_maps: "OrderedDict[str, Tuple[bytes, float]]" = OrderedDict()
        self._report_rate_log: Dict[str, List[float]] = {}
        self.is_running: bool = False
        self.bot_id: Optional[str] = None
        self.bot_username: Optional[str] = None
        self.bot_name: Optional[str] = None
        self.last_error: Optional[str] = None

    def _endpoint(self, method: str) -> str:
        return f"{config.ZALO_API_BASE_URL}/bot{config.ZALO_BOT_TOKEN}/{method}"

    def _record_message_id(self, message_id: str) -> bool:
        """Return True if message_id is new, False if already processed recently."""
        mid = str(message_id or "").strip()
        if not mid:
            return True
        if mid in self._seen_message_ids:
            self._seen_message_ids.move_to_end(mid)
            return False
        self._seen_message_ids[mid] = time.monotonic()
        while len(self._seen_message_ids) > _SEEN_IDS_LIMIT:
            self._seen_message_ids.popitem(last=False)
        return True

    def _remember_label(self, lat: float, lon: float, name: str) -> None:
        key = (round(float(lat), 4), round(float(lon), 4))
        self._label_cache[key] = name.strip()[:120]
        self._label_cache.move_to_end(key)
        while len(self._label_cache) > _STATE_LIMIT:
            self._label_cache.popitem(last=False)

    def _recall_label(self, lat: float, lon: float) -> str:
        key = (round(float(lat), 4), round(float(lon), 4))
        cached = self._label_cache.get(key)
        if cached:
            return cached
        place = next(
            (p for p in live_weather._LOCAL_PLACES if round(float(p["lat"]), 4) == key[0] and round(float(p["lon"]), 4) == key[1]),
            None,
        )
        if place:
            return str(place["name"])
        return f"Vị trí ({lat:.4f}, {lon:.4f})"

    def _remember_gps(self, chat_id: str, lat: float, lon: float) -> None:
        cid = str(chat_id)
        self._last_gps[cid] = (float(lat), float(lon), time.monotonic())
        self._last_gps.move_to_end(cid)
        while len(self._last_gps) > _STATE_LIMIT:
            self._last_gps.popitem(last=False)

    def _get_recent_gps(self, chat_id: str) -> Optional[Tuple[float, float]]:
        cid = str(chat_id)
        item = self._last_gps.get(cid)
        if item is None:
            return None
        lat, lon, ts = item
        if (time.monotonic() - ts) > _GPS_MEMORY_TTL_S:
            self._last_gps.pop(cid, None)
            return None
        return lat, lon

    def _remember_location(self, chat_id: str, lat: float, lon: float, name: str) -> None:
        cid = str(chat_id)
        self._remember_label(lat, lon, name)
        self._last_location[cid] = (float(lat), float(lon), str(name)[:120], time.monotonic())
        self._last_location.move_to_end(cid)
        while len(self._last_location) > _STATE_LIMIT:
            self._last_location.popitem(last=False)

    def _get_recent_location(self, chat_id: str) -> Optional[Tuple[float, float, str]]:
        cid = str(chat_id)
        item = self._last_location.get(cid)
        if item is None:
            return None
        lat, lon, name, ts = item
        if (time.monotonic() - ts) > _GPS_MEMORY_TTL_S:
            self._last_location.pop(cid, None)
            return None
        return lat, lon, name

    def _set_quick_choices(self, chat_id: str, places: List[Dict[str, Any]]) -> None:
        cid = str(chat_id)
        self._quick_choices[cid] = list(places)
        self._quick_choices.move_to_end(cid)
        while len(self._quick_choices) > _STATE_LIMIT:
            self._quick_choices.popitem(last=False)

    def _set_report_session(self, chat_id: str, data: Dict[str, Any]) -> None:
        cid = str(chat_id)
        self._report_sessions[cid] = {**data, "created_at": time.monotonic()}
        self._report_sessions.move_to_end(cid)
        while len(self._report_sessions) > _STATE_LIMIT:
            self._report_sessions.popitem(last=False)

    def _get_report_session(self, chat_id: str) -> Optional[Dict[str, Any]]:
        cid = str(chat_id)
        sess = self._report_sessions.get(cid)
        if sess is None:
            return None
        if (time.monotonic() - float(sess.get("created_at", 0.0))) > _REPORT_SESSION_TTL_S:
            self._report_sessions.pop(cid, None)
            return None
        return sess

    def _prune_pending_confirmations(self) -> None:
        now = time.monotonic()
        expired = [k for k, v in self._pending_confirmations.items() if (now - float(v.get("created_at", 0.0))) > _DRAFT_CONFIRM_TTL_S]
        for k in expired:
            removed = self._pending_confirmations.pop(k, None)
            if removed is not None:
                owner = str(removed.get("chat_id", ""))
                if self._active_draft_by_chat.get(owner) == k:
                    self._active_draft_by_chat.pop(owner, None)

    def _store_pending_confirmation(self, draft: Dict[str, Any]) -> str:
        self._prune_pending_confirmations()
        draft_id = secrets.token_hex(6)
        cid = str(draft["chat_id"])
        self._pending_confirmations[draft_id] = {**draft, "created_at": time.monotonic()}
        self._pending_confirmations.move_to_end(draft_id)
        self._active_draft_by_chat[cid] = draft_id
        while len(self._pending_confirmations) > _STATE_LIMIT:
            old_k, old_v = self._pending_confirmations.popitem(last=False)
            owner = str(old_v.get("chat_id", ""))
            if self._active_draft_by_chat.get(owner) == old_k:
                self._active_draft_by_chat.pop(owner, None)
        return draft_id

    def _get_active_draft(self, chat_id: str) -> Optional[Tuple[str, Dict[str, Any]]]:
        self._prune_pending_confirmations()
        cid = str(chat_id)
        did = self._active_draft_by_chat.get(cid)
        if not did:
            return None
        draft = self._pending_confirmations.get(did)
        if draft is None or str(draft.get("chat_id", "")) != cid:
            self._active_draft_by_chat.pop(cid, None)
            return None
        return did, draft

    def _clear_active_draft(self, chat_id: str, draft_id: Optional[str] = None) -> bool:
        cid = str(chat_id)
        target_id = draft_id or self._active_draft_by_chat.get(cid)
        if not target_id:
            return False
        removed = self._pending_confirmations.pop(target_id, None) is not None
        if self._active_draft_by_chat.get(cid) == target_id:
            self._active_draft_by_chat.pop(cid, None)
        return removed

    def store_ephemeral_map_png(self, png_bytes: bytes) -> str:
        now = time.monotonic()
        expired = [k for k, (_, ts) in self._ephemeral_maps.items() if (now - ts) > _EPHEMERAL_MAP_TTL_S]
        for k in expired:
            self._ephemeral_maps.pop(k, None)
        token = secrets.token_hex(12)
        self._ephemeral_maps[token] = (bytes(png_bytes), now)
        self._ephemeral_maps.move_to_end(token)
        while len(self._ephemeral_maps) > _EPHEMERAL_MAP_MAX:
            self._ephemeral_maps.popitem(last=False)
        return token

    def get_ephemeral_map_png(self, token: str) -> Optional[bytes]:
        entry = self._ephemeral_maps.get(token)
        if entry is None:
            return None
        png, ts = entry
        if (time.monotonic() - ts) > _EPHEMERAL_MAP_TTL_S:
            self._ephemeral_maps.pop(token, None)
            return None
        return png

    def _check_and_record_report_rate(self, chat_id: str) -> bool:
        now = time.monotonic()
        cid = str(chat_id)
        recent = [t for t in self._report_rate_log.get(cid, []) if (now - t) <= _REPORT_RATE_WINDOW_S]
        if len(recent) >= _REPORT_RATE_MAX:
            self._report_rate_log[cid] = recent
            return False
        recent.append(now)
        self._report_rate_log[cid] = recent
        return True

    def _ensure_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(
                timeout=httpx.Timeout(config.ZALO_POLL_TIMEOUT_S + 15.0, connect=10.0),
                transport=httpx.AsyncHTTPTransport(local_address="0.0.0.0", retries=2),
            )
        return self._client

    async def _call_api(self, method: str, payload: Dict[str, Any]) -> Any:
        if self._custom_api_caller is not None:
            return await self._custom_api_caller(method, payload)
        if not config.ZALO_BOT_TOKEN:
            raise ZaloApiError(400, "Missing Zalo bot token")
        client = self._ensure_client()
        resp = await client.post(self._endpoint(method), json=payload)
        if resp.status_code == 403:
            raise ZaloBlockedError("User blocked or disallowed bot")
        if resp.status_code >= 400:
            raise ZaloApiError(resp.status_code, resp.text[:200])
        data = resp.json()
        if not data.get("ok"):
            err_code = int(data.get("error_code", resp.status_code) or 0)
            desc = str(data.get("description", "unknown error"))
            if err_code == 403:
                raise ZaloBlockedError(desc)
            raise ZaloApiError(err_code, desc)
        return data.get("result")

    async def _send_chat_action(self, chat_id: str, action: str = "typing") -> None:
        try:
            await self._call_api("sendChatAction", {"chat_id": str(chat_id), "action": action})
        except Exception:
            pass

    async def _send_message(self, chat_id: str, text: str) -> None:
        plain = _html_to_plain(text)
        chunks = _split_chunks(plain, limit=_MAX_MESSAGE_CHARS)
        for chunk in chunks:
            await self._call_api("sendMessage", {"chat_id": str(chat_id), "text": chunk})

    async def _send_photo(self, chat_id: str, png_bytes: bytes, filename: str, caption: str) -> Any:
        clean_caption = _html_to_plain(caption)[:_MAX_MESSAGE_CHARS]
        if self._custom_photo_caller is not None:
            return await self._custom_photo_caller(str(chat_id), png_bytes, filename, clean_caption)
        if not config.ZALO_BOT_TOKEN:
            raise ZaloApiError(400, "Missing Zalo bot token")
        client = self._ensure_client()

        # Prefer public HTTPS URL as documented by Zalo Bot sendPhoto API.
        if config.PUBLIC_BASE_URL.startswith("https://"):
            token = self.store_ephemeral_map_png(png_bytes)
            photo_url = f"{config.PUBLIC_BASE_URL}/api/bot/zalo/map-image/{token}.png"
            try:
                return await self._call_api(
                    "sendPhoto",
                    {"chat_id": str(chat_id), "photo": photo_url, "caption": clean_caption},
                )
            except Exception as exc:
                logger.warning("Zalo sendPhoto via HTTPS URL failed (%s); falling back to multipart", exc)

        resp = await client.post(
            self._endpoint("sendPhoto"),
            data={"chat_id": str(chat_id), "caption": clean_caption},
            files={"photo": (filename, png_bytes, "image/png")},
        )
        if resp.status_code == 403:
            raise ZaloBlockedError("User blocked bot")
        if resp.status_code >= 400:
            raise ZaloApiError(resp.status_code, resp.text[:200])
        data = resp.json()
        if not data.get("ok"):
            raise ZaloApiError(int(data.get("error_code", 400) or 400), str(data.get("description", "sendPhoto failed")))
        return data.get("result")

    async def _download_photo_from_url(self, photo_url: str) -> Optional[bytes]:
        if self._custom_file_downloader is not None:
            data = await self._custom_file_downloader(photo_url)
            if not data or len(data) > _MAX_PHOTO_BYTES:
                return None
            return bytes(data)
        if not _is_safe_public_url(photo_url):
            logger.warning("Blocked unsafe Zalo photo URL host")
            return None
        client = self._ensure_client()
        try:
            current_url = photo_url
            for _ in range(3):
                resp = await client.get(current_url, follow_redirects=False, timeout=15.0)
                if resp.status_code in (301, 302, 303, 307, 308):
                    loc = resp.headers.get("location", "").strip()
                    if not loc or not _is_safe_public_url(loc):
                        return None
                    current_url = loc
                    continue
                if resp.status_code != 200:
                    return None
                if len(resp.content) > _MAX_PHOTO_BYTES:
                    return None
                return resp.content or None
            return None
        except Exception as exc:
            logger.warning("Failed downloading Zalo citizen photo (%s)", type(exc).__name__)
            return None

    async def _try_initialize(self) -> bool:
        try:
            me = await self._call_api("getMe", {})
            if isinstance(me, dict):
                self.bot_id = str(me.get("id") or "") or None
                self.bot_username = str(me.get("account_name") or "") or None
                self.bot_name = str(me.get("display_name") or "") or None
        except Exception as exc:
            self.last_error = f"{type(exc).__name__}: {exc}".rstrip(": ")
            logger.warning("Zalo bot failed to initialize: %s", self.last_error)
            self.is_running = False
            return False

        self.is_running = True
        self.last_error = None
        self._poll_task = asyncio.create_task(self._poll_loop(), name="zalo-poll-loop")
        self._rain_task = asyncio.create_task(self._early_rain_watch_loop(), name="zalo-rain-watch")
        logger.info(
            "Zalo bot started in Long Polling mode (%s / %s)",
            self.bot_name or "unknown",
            self.bot_username or "unknown",
        )
        return True

    async def _init_retry_loop(self, initial_delay_s: float = 5.0) -> None:
        delay = initial_delay_s
        while self._stop_event is not None and not self._stop_event.is_set() and not self.is_running:
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=delay)
                break
            except asyncio.TimeoutError:
                pass
            if await self._try_initialize():
                break
            delay = min(60.0, delay * 2.0)

    async def start(self) -> None:
        if self.is_running or (self._init_retry_task is not None and not self._init_retry_task.done()):
            return
        if not config.ZALO_ENABLED or not config.ZALO_BOT_TOKEN:
            self.is_running = False
            self.bot_id = None
            self.bot_username = None
            self.bot_name = None
            return
        self._loop = asyncio.get_running_loop()
        self._stop_event = asyncio.Event()
        if not await self._try_initialize():
            self._init_retry_task = asyncio.create_task(self._init_retry_loop(), name="zalo-init-retry")

    async def stop(self) -> None:
        self.is_running = False
        if self._stop_event is not None:
            self._stop_event.set()
        for task in (self._init_retry_task, self._poll_task, self._rain_task):
            if task is not None:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
        self._init_retry_task = None
        self._poll_task = None
        self._rain_task = None
        for task in list(self._bg_tasks):
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        self._bg_tasks.clear()
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _poll_loop(self) -> None:
        backoff_s = 2.0
        while self._stop_event is not None and not self._stop_event.is_set():
            try:
                res = await self._call_api(
                    "getUpdates",
                    {"timeout": str(max(1, config.ZALO_POLL_TIMEOUT_S))},
                )
                backoff_s = 2.0
                self.last_error = None
                if isinstance(res, dict) and res:
                    await self.handle_update(res)
                elif isinstance(res, list):
                    for upd in res:
                        if isinstance(upd, dict):
                            await self.handle_update(upd)
            except asyncio.CancelledError:
                break
            except ZaloApiError as exc:
                if exc.status_code == 408:
                    # Normal idle long-poll timeout on Zalo Bot API.
                    backoff_s = 2.0
                    continue
                self.last_error = str(exc)
                wait_s = 15.0 if exc.status_code == 409 else backoff_s
                logger.warning("Zalo polling error (%s); retrying in %.0fs", exc, wait_s)
                await asyncio.sleep(wait_s)
                backoff_s = min(30.0, backoff_s * 1.8)
            except Exception as exc:
                self.last_error = type(exc).__name__
                logger.warning("Zalo polling transient error (%s); retrying in %.0fs", type(exc).__name__, backoff_s)
                await asyncio.sleep(backoff_s)
                backoff_s = min(30.0, backoff_s * 1.8)

    async def _early_rain_watch_loop(self) -> None:
        while self._stop_event is not None and not self._stop_event.is_set():
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=max(60, config.ZALO_RAIN_WATCH_INTERVAL_S))
                break
            except asyncio.TimeoutError:
                try:
                    await self.check_and_notify_early_rain()
                except Exception as exc:
                    logger.warning("Zalo early rain watch check failed: %s", exc)

    def _spawn_bg(self, coro: Awaitable[Any]) -> None:
        task = asyncio.create_task(coro)
        self._bg_tasks.add(task)

        def _done(t: asyncio.Task) -> None:
            self._bg_tasks.discard(t)
            if not t.cancelled() and t.exception() is not None:
                logger.warning("Zalo background task failed: %s", t.exception())

        task.add_done_callback(_done)

    def schedule_telemetry_alert(self, telemetry: Dict[str, Any]) -> None:
        if not self.is_running and self._custom_api_caller is None:
            return
        try:
            running_loop = asyncio.get_running_loop()
            running_loop.create_task(self.broadcast_telemetry_alert(telemetry))
        except RuntimeError:
            if self._loop is not None and self._loop.is_running():
                self._loop.call_soon_threadsafe(lambda: self._spawn_bg(self.broadcast_telemetry_alert(telemetry)))

    def schedule_bulletin_alert(self, bulletin: Dict[str, Any]) -> None:
        if not self.is_running and self._custom_api_caller is None:
            return
        try:
            running_loop = asyncio.get_running_loop()
            running_loop.create_task(self.broadcast_bulletin_alert(bulletin))
        except RuntimeError:
            if self._loop is not None and self._loop.is_running():
                self._loop.call_soon_threadsafe(lambda: self._spawn_bg(self.broadcast_bulletin_alert(bulletin)))

    def should_send_alert(
        self,
        sub: Dict[str, Any],
        kind: str,
        tier: str,
        ref_id: str,
        now_utc: Optional[datetime] = None,
    ) -> bool:
        last_at_raw = sub.get("last_alert_at")
        if not last_at_raw:
            return True
        if sub.get("last_alert_kind") == kind and sub.get("last_alert_ref_id") == ref_id:
            return False
        if kind in ("OFFICIAL_TELEMETRY", "OFFICIAL_BULLETIN"):
            return True

        now = now_utc or datetime.now(timezone.utc)
        try:
            last_dt = datetime.fromisoformat(str(last_at_raw).replace("Z", "+00:00"))
            if last_dt.tzinfo is None:
                last_dt = last_dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return True

        elapsed_h = (now - last_dt).total_seconds() / 3600.0
        if elapsed_h >= config.ZALO_ALERT_COOLDOWN_H:
            return True

        prev_tier = str(sub.get("last_alert_tier") or "")
        prev_rank = ALERT_ORDER.get(prev_tier, RISK_ORDER.get(prev_tier, 0))
        new_rank = ALERT_ORDER.get(tier, RISK_ORDER.get(tier, 0))
        return new_rank > prev_rank

    async def _build_live_context_for_gemini(self) -> str:
        live = await live_weather.get_live_conditions()
        active_tel = ops_db.get_active_dam_telemetry()
        parts = []
        if active_tel is not None:
            parts.append(
                f"Chế độ LIVE_OFFICIAL: Xả đập Sông Ba Hạ {fmt_vi(active_tel['discharge_rate'], 0)} m³/s "
                f"(nguồn: {active_tel['source_ref']})."
            )
        else:
            parts.append("Hệ thống chưa ghi nhận công điện xả đập đang hiệu lực.")
        if live.get("is_stale") or live.get("source_mode") == "offline_fallback":
            parts.append("Chưa có dữ liệu thời tiết và thủy văn cập nhật.")
            return " ".join(parts)
        if live.get("valid_at"):
            parts.append(f"Thời điểm dữ liệu: {live['valid_at']}.")
        if active_tel is None:
            scada_src: Optional[Dict[str, Any]] = None
            evn_live = live.get("evn_scada") or {}
            if evn_live.get("available"):
                scada_src = evn_live
            else:
                try:
                    scada_src = evn_scada.build_evn_scada_from_history(
                        ops_db.list_scada_history(hours=336),
                        max_age_hours=336.0,
                    )
                except Exception:
                    scada_src = None
            if scada_src is not None:
                sbh = scada_src.get("sbh") or {}
                sh = scada_src.get("song_hinh") or {}
                parts.append(
                    f"EVN SCADA gần nhất: SBH xả {fmt_vi(float(sbh.get('sum_qx_m3s') or 0.0), 1)} m³/s, "
                    f"Sông Hinh xả {fmt_vi(float(sh.get('sum_qx_m3s') or 0.0), 1)} m³/s, "
                    f"hợp lưu {fmt_vi(float(scada_src.get('routed_confluence_m3s') or 0.0), 1)} m³/s."
                )
        for st in live.get("stations", [])[:4]:
            parts.append(f"Mưa 24h tới {st['name']}: {fmt_vi(st['rain_next_24h_mm'], 1)} mm.")
        return " ".join(parts)

    @staticmethod
    def _extract_event(
        update: Dict[str, Any],
    ) -> Tuple[str, str, str, str, Optional[str], Optional[Tuple[float, float]]]:
        """Return (chat_id, display_name, text, message_id, photo_url, location_pair)."""
        root = update.get("result") if isinstance(update.get("result"), dict) else update
        msg = root.get("message") if isinstance(root.get("message"), dict) else {}
        chat = root.get("chat") if isinstance(root.get("chat"), dict) else (msg.get("chat") if isinstance(msg.get("chat"), dict) else {})
        sender = root.get("sender") if isinstance(root.get("sender"), dict) else (msg.get("from") if isinstance(msg.get("from"), dict) else {})

        chat_id = str(chat.get("id") or sender.get("id") or "").strip()
        display_name = str(sender.get("display_name") or sender.get("name") or "").strip()
        text = str(msg.get("text") or msg.get("caption") or root.get("text") or root.get("caption") or "").strip()
        message_id = str(msg.get("message_id") or root.get("message_id") or "").strip()
        photo_url = _extract_photo_url_from_event(root, msg)
        location_pair = _extract_location_from_event(root, msg)
        return chat_id, display_name, text, message_id, photo_url, location_pair

    @staticmethod
    def _welcome_text() -> str:
        return "\n".join([
            "👋 Chào mừng đến với BaHa-FloodGuard Bot (Zalo)",
            "Hệ thống tra cứu tình trạng ngập hiện tại & tiếp nhận báo cáo hiện trường hạ du Thủy điện Sông Ba Hạ.",
            "",
            "Bạn có thể sử dụng ngay:",
            "1️⃣ Gõ tên xã/câu hỏi (vd: Hòa Thịnh có ngập không? hoặc Vì sao Hòa Thịnh hay ngập?)",
            "2️⃣ Dán tọa độ (vd: 13.085, 109.305) hoặc link Google Maps để xem độ sâu & bản đồ 6 km",
            "3️⃣ Gõ /baocao <mô tả> hoặc gửi ảnh hiện trường để báo ngập lên WebGIS chuyên gia",
            "",
            "Lệnh hỗ trợ: /ngap • /bando • /tongquan • /baocao • /huybaocao • /dangky Hòa Thịnh • /nha • /huy • /trogiup",
        ])

    @staticmethod
    def _location_shortcuts_footer(has_extras: bool = False) -> str:
        base = "👉 Thao tác nhanh: nhắn \"bando\" (ảnh bản đồ 6 km) • \"baocao\" (báo ngập tại đây) • \"dangky\" (nhận cảnh báo tự động)."
        return base if not has_extras else base

    @staticmethod
    def _build_reporter_label(display_name: str) -> str:
        clean_name = " ".join((display_name or "").split()).strip()[:60]
        if clean_name:
            return f"{clean_name} (Zalo)"
        return "Người dân qua Zalo"

    def _build_draft_dict(
        self,
        chat_id: str,
        lat: float,
        lon: float,
        location_name: str,
        description_text: str,
        image_bytes: Optional[bytes],
        display_name: str,
    ) -> Dict[str, Any]:
        clean_desc = " ".join((description_text or "").split()).strip()
        parsed = TelegramBotService._parse_report_locally(clean_desc)
        desc_parts = []
        if clean_desc:
            desc_parts.append(clean_desc[:750])
        if image_bytes:
            desc_parts.append("Có ảnh chụp hiện trường")
        if not desc_parts:
            desc_parts.append("Báo cáo ngập từ người dân qua Zalo")
        desc_parts.append("[Nguồn: Zalo]")

        payload = {
            "location_name": (location_name or "Vị trí hiện trường")[:160],
            "latitude_deg": round(float(lat), 5),
            "longitude_deg": round(float(lon), 5),
            "category": parsed["category"],
            "severity": parsed["severity"],
            "measured_depth_m": parsed["measured_depth_m"],
            "reporter_name": self._build_reporter_label(display_name),
            "description": " • ".join(desc_parts)[:1000],
        }
        return {
            "chat_id": str(chat_id),
            "payload": payload,
            "description_text": clean_desc,
            "has_image": bool(image_bytes),
            "image_bytes": image_bytes,
            "display_name": display_name,
        }

    async def _send_or_update_draft_preview(self, draft: Dict[str, Any], draft_id: Optional[str] = None) -> str:
        cid = str(draft["chat_id"])
        lat = float(draft["payload"]["latitude_deg"])
        lon = float(draft["payload"]["longitude_deg"])
        self._remember_label(lat, lon, draft["payload"]["location_name"])
        if draft_id and draft_id in self._pending_confirmations:
            self._pending_confirmations[draft_id] = {**draft, "created_at": time.monotonic()}
            self._active_draft_by_chat[cid] = draft_id
            used_id = draft_id
        else:
            used_id = self._store_pending_confirmation(draft)
        preview_html, _ = format_report_draft_preview(draft, used_id)
        plain = _html_to_plain(preview_html)
        controls = (
            "\n\n👉 Nhắn \"duyet\" để gửi lên WebGIS • \"them anh\" (hoặc gửi ảnh luôn) "
            "• \"them mo ta\" • \"huy\" để hủy."
        )
        await self._send_message(cid, plain + controls)
        return used_id

    async def _confirm_pending_draft(self, chat_id: str, draft_id: str) -> None:
        cid = str(chat_id)
        draft = self._pending_confirmations.get(draft_id)
        if (
            draft is None
            or str(draft.get("chat_id", "")) != cid
            or (time.monotonic() - float(draft.get("created_at", 0.0))) > _DRAFT_CONFIRM_TTL_S
        ):
            self._clear_active_draft(cid, draft_id)
            await self._send_message(cid, "⏳ Bản nháp báo cáo này đã hết hạn hoặc đã được xử lý.")
            return
        if not self._check_and_record_report_rate(cid):
            await self._send_message(
                cid,
                "⚠️ Bạn đã gửi nhiều báo cáo liên tiếp trong 10 phút qua. Vui lòng đợi ít phút trước khi gửi tiếp.",
            )
            return
        self._clear_active_draft(cid, draft_id)
        self._report_sessions.pop(cid, None)
        payload = dict(draft["payload"])
        img_bytes = draft.get("image_bytes")
        if isinstance(img_bytes, (bytes, bytearray)) and len(img_bytes) > 0:
            payload["photo_url"] = await photo_storage.save_incident_photo(bytes(img_bytes), ext="jpg")
        saved = ops_db.create_incident(payload)
        await self._send_message(cid, format_report_submitted_reply(saved))

    async def _process_flood_report_input(
        self,
        chat_id: str,
        text: str,
        image_bytes: Optional[bytes],
        display_name: str,
        preset_lat: Optional[float] = None,
        preset_lon: Optional[float] = None,
        preset_name: Optional[str] = None,
    ) -> None:
        cid = str(chat_id)
        clean_text = " ".join((text or "").split()).strip()
        if not clean_text and not image_bytes:
            return

        resolved_lat: Optional[float] = preset_lat
        resolved_lon: Optional[float] = preset_lon
        resolved_name: str = preset_name or ""

        if resolved_lat is None or resolved_lon is None:
            if clean_text:
                parsed_coords = TelegramBotService._parse_gps_from_text(clean_text)
                if parsed_coords is not None:
                    resolved_lat, resolved_lon = parsed_coords
                    resolved_name = resolved_name or "Vị trí GPS của bạn"

        if resolved_lat is None or resolved_lon is None:
            if clean_text:
                matches = await live_weather.search_locations_nlp(clean_text, limit=1)
                if matches and float(matches[0].get("score", 0.0)) >= 0.65:
                    top = matches[0]
                    resolved_lat = float(top["lat"])
                    resolved_lon = float(top["lon"])
                    resolved_name = str(top["name"])

        if resolved_lat is None or resolved_lon is None:
            recent_gps = self._get_recent_gps(cid)
            if recent_gps is not None:
                resolved_lat, resolved_lon = recent_gps
                resolved_name = resolved_name or self._recall_label(resolved_lat, resolved_lon)

        if resolved_lat is None or resolved_lon is None:
            self._set_report_session(
                cid,
                {
                    "mode": "awaiting_location",
                    "raw_text": clean_text,
                    "image_bytes": image_bytes,
                    "display_name": display_name,
                },
            )
            await self._send_message(
                cid,
                "📍 Mình đã ghi nhận nội dung báo cáo nhưng chưa rõ vị trí.\n"
                "Hãy dán tọa độ (vd: 13.085, 109.305), link Google Maps hoặc nhắn tên xã/khu vực (vd: Hòa Thịnh, Tuy Hòa, Đông Hòa).\n"
                "(Gõ /huybaocao để hủy.)",
            )
            return

        draft = self._build_draft_dict(
            chat_id=cid,
            lat=resolved_lat,
            lon=resolved_lon,
            location_name=resolved_name or self._recall_label(resolved_lat, resolved_lon),
            description_text=clean_text,
            image_bytes=image_bytes,
            display_name=display_name,
        )
        await self._send_or_update_draft_preview(draft)

    async def _handle_gps_coordinates(
        self,
        chat_id: str,
        lat: float,
        lon: float,
        display_name: str,
    ) -> None:
        cid = str(chat_id)
        self._remember_gps(cid, lat, lon)
        self._remember_location(cid, lat, lon, "Vị trí GPS của bạn")

        sess = self._get_report_session(cid)
        if sess is not None and sess.get("mode") == "awaiting_location":
            self._report_sessions.pop(cid, None)
            draft = self._build_draft_dict(
                chat_id=cid,
                lat=lat,
                lon=lon,
                location_name="Vị trí GPS của bạn",
                description_text=str(sess.get("raw_text") or ""),
                image_bytes=sess.get("image_bytes"),
                display_name=str(sess.get("display_name") or display_name),
            )
            await self._send_or_update_draft_preview(draft)
            return

        await self._send_location_report(cid, lat, lon, "Vị trí GPS của bạn", with_map=False)

    async def _resolve_location(self, query_text: str) -> Optional[Tuple[float, float, str]]:
        gps = TelegramBotService._parse_gps_from_text(query_text)
        if gps is not None:
            return (gps[0], gps[1], f"Vị trí ({gps[0]:.4f}, {gps[1]:.4f})")
        results = await live_weather.search_locations_nlp(query_text, limit=1)
        if not results or float(results[0].get("score", 0.0)) < 0.65:
            return None
        top = results[0]
        return (float(top["lat"]), float(top["lon"]), str(top["name"]))

    async def _send_quick_places(self, chat_id: str, header: str = "Chọn nhanh địa điểm (nhắn số tương ứng):") -> None:
        places = _default_quick_places()
        self._set_quick_choices(chat_id, places)
        await self._send_message(chat_id, _format_quick_places_text(places, header=header))

    async def _send_map_photo(self, chat_id: str, lat: float, lon: float, name: str) -> None:
        try:
            png_bytes, caption, _ = await render_map_for_mode(lat, lon, name, mode_token="current")
            link = _interactive_map_link(lat, lon, name)
            full_caption = f"{caption}\nBản đồ zoom tương tác: {link}" if link else caption
            await self._send_photo(chat_id, png_bytes, "baha_flood_map.png", full_caption)
        except Exception as exc:
            logger.warning("Zalo map photo send skipped for %s: %s", chat_id, exc)
            link = _interactive_map_link(lat, lon, name)
            if link:
                await self._send_message(chat_id, f"🗺️ Mở bản đồ ngập tương tác tại {name}: {link}")
            else:
                await self._send_message(chat_id, "⚠️ Tạm thời chưa gửi được ảnh bản đồ ngập. Vui lòng thử lại sau ít phút.")

    async def _send_location_report(
        self,
        chat_id: str,
        lat: float,
        lon: float,
        name: str,
        with_map: bool = False,
        extra_places: Optional[List[Dict[str, Any]]] = None,
    ) -> None:
        self._remember_location(chat_id, lat, lon, name)
        res = await inspect_location_two_tier(lat, lon, name)
        msg_text = _html_to_plain(res["text"])
        if extra_places:
            self._set_quick_choices(chat_id, extra_places)
            msg_text += "\n\n" + _format_quick_places_text(extra_places, header="Địa điểm gần giống (nhắn số để xem):")
        msg_text += "\n\n" + self._location_shortcuts_footer(has_extras=bool(extra_places))
        await self._send_message(chat_id, msg_text)
        if with_map:
            await self._send_map_photo(chat_id, lat, lon, name)

    async def handle_update(self, update: Dict[str, Any]) -> None:
        if not isinstance(update, dict):
            return
        if isinstance(update.get("result"), list):
            for item in update["result"]:
                if isinstance(item, dict):
                    await self.handle_update(item)
            return

        chat_id, display_name, text, message_id, photo_url, location_pair = self._extract_event(update)
        if not chat_id:
            return
        if not text and not photo_url and location_pair is None:
            return
        if not self._record_message_id(message_id):
            return

        # 1. Native location payload (if supported by Zalo client/event)
        if location_pair is not None:
            await self._send_chat_action(chat_id, "typing")
            await self._handle_gps_coordinates(chat_id, location_pair[0], location_pair[1], display_name)
            return

        # 2. Citizen photo report (or attaching photo to active draft/session)
        if photo_url:
            await self._send_chat_action(chat_id, "typing")
            photo_bytes = await self._download_photo_from_url(photo_url)
            if not photo_bytes:
                await self._send_message(
                    chat_id,
                    "⚠️ Không tải được ảnh hiện trường (hoặc ảnh quá 4 MB). Bạn hãy gửi lại ảnh nhẹ hơn hoặc gửi mô tả bằng chữ qua /baocao.",
                )
                return

            sess = self._get_report_session(chat_id)
            if sess is not None and sess.get("mode") == "add_photo":
                draft_id = str(sess.get("draft_id") or "")
                old_draft = self._pending_confirmations.get(draft_id)
                self._report_sessions.pop(chat_id, None)
                if old_draft is not None and str(old_draft.get("chat_id", "")) == chat_id:
                    combined_desc = " ".join(x for x in (old_draft.get("description_text"), text) if x).strip()
                    updated = self._build_draft_dict(
                        chat_id=chat_id,
                        lat=float(old_draft["payload"]["latitude_deg"]),
                        lon=float(old_draft["payload"]["longitude_deg"]),
                        location_name=str(old_draft["payload"]["location_name"]),
                        description_text=combined_desc,
                        image_bytes=photo_bytes,
                        display_name=display_name or str(old_draft.get("display_name") or ""),
                    )
                    await self._send_or_update_draft_preview(updated, draft_id=draft_id)
                    return

            # If user has an active draft and directly sends a photo without pressing "them anh", attach it!
            active = self._get_active_draft(chat_id)
            if active is not None and not sess:
                draft_id, old_draft = active
                combined_desc = " ".join(x for x in (old_draft.get("description_text"), text) if x).strip()
                updated = self._build_draft_dict(
                    chat_id=chat_id,
                    lat=float(old_draft["payload"]["latitude_deg"]),
                    lon=float(old_draft["payload"]["longitude_deg"]),
                    location_name=str(old_draft["payload"]["location_name"]),
                    description_text=combined_desc,
                    image_bytes=photo_bytes,
                    display_name=display_name or str(old_draft.get("display_name") or ""),
                )
                await self._send_or_update_draft_preview(updated, draft_id=draft_id)
                return

            preset_lat = sess.get("lat") if sess and sess.get("mode") == "awaiting_content" else None
            preset_lon = sess.get("lon") if sess and sess.get("mode") == "awaiting_content" else None
            preset_name = sess.get("location_name") if sess and sess.get("mode") == "awaiting_content" else None
            self._report_sessions.pop(chat_id, None)

            await self._process_flood_report_input(
                chat_id=chat_id,
                text=text,
                image_bytes=photo_bytes,
                display_name=display_name,
                preset_lat=preset_lat,
                preset_lon=preset_lon,
                preset_name=preset_name,
            )
            return

        if not text:
            return

        await self._send_chat_action(chat_id, "typing")
        norm = live_weather._strip_vi_accents(text).lower().strip()
        first_tok = text.split(None, 1)[0]
        cmd = first_tok.split("@")[0].lower() if text.startswith("/") else ""
        arg = text[len(first_tok) :].strip() if text.startswith("/") else ""

        # 3. Cancel report session / pending draft
        if cmd == "/huybaocao":
            removed_s = self._report_sessions.pop(chat_id, None) is not None
            removed_d = self._clear_active_draft(chat_id)
            await self._send_message(
                chat_id,
                "❌ Đã hủy thao tác/bản nháp báo cáo ngập. Chưa có dữ liệu nào được gửi lên WebGIS."
                if (removed_s or removed_d)
                else "Hiện không có phiên báo cáo nào đang mở.",
            )
            return

        # 4. Welcome / Help
        if cmd in ("/start", "/trogiup", "/help") or norm in ("menu", "huong dan", "tro giup", "hi", "hello", "xin chao"):
            self._report_sessions.pop(chat_id, None)
            await self._send_message(chat_id, self._welcome_text())
            await self._send_quick_places(chat_id)
            return

        # 5. Basin overview
        if cmd == "/tongquan" or norm == "tong quan":
            self._report_sessions.pop(chat_id, None)
            overview = await build_basin_overview_reply()
            await self._send_message(chat_id, overview["text"])
            await self._send_quick_places(chat_id)
            return

        # 6. Unsubscribe
        if cmd == "/huy" or norm in ("huy dang ky", "huy canh bao"):
            self._report_sessions.pop(chat_id, None)
            removed = ops_db.deactivate_zalo_subscription(chat_id)
            await self._send_message(
                chat_id,
                "🔕 Đã hủy đăng ký cảnh báo tự động cho tài khoản Zalo này. Bạn vẫn có thể hỏi tra cứu bất kỳ lúc nào."
                if removed
                else "Tài khoản này hiện chưa đăng ký nhận cảnh báo tự động.",
            )
            return

        # 7. Saved home status
        if cmd == "/nha" or norm == "nha":
            self._report_sessions.pop(chat_id, None)
            sub = ops_db.get_zalo_subscription(chat_id)
            if not sub or not sub.get("is_active"):
                await self._send_message(
                    chat_id,
                    "Bạn chưa đăng ký vị trí nhà nhận cảnh báo. Hãy gửi tọa độ hoặc gõ: /dangky Hòa Thịnh",
                )
                return
            lat_s, lon_s, name_s = float(sub["latitude_deg"]), float(sub["longitude_deg"]), str(sub["location_name"])
            self._remember_location(chat_id, lat_s, lon_s, name_s)
            res = await inspect_location_two_tier(lat_s, lon_s, name_s)
            out = f"🏠 Vị trí đã lưu: {name_s}\n\n{_html_to_plain(res['text'])}\n\n👉 Nhắn \"bando\" (xem bản đồ 6 km) • \"baocao\" (báo ngập) • /huy (hủy đăng ký)."
            await self._send_message(chat_id, out)
            await self._send_map_photo(chat_id, lat_s, lon_s, name_s)
            return

        # 8. Subscribe (command or contextual shortcut "dangky")
        if cmd == "/dangky" or norm in ("dangky", "dang ky", "dang ky canh bao"):
            self._report_sessions.pop(chat_id, None)
            if not arg:
                recent = self._get_recent_location(chat_id)
                if recent is not None:
                    lat_r, lon_r, name_r = recent
                    in_dom = live_weather._in_baha_domain(lat_r, lon_r)
                    ops_db.upsert_zalo_subscription(
                        chat_id=chat_id,
                        location_name=name_r,
                        latitude_deg=lat_r,
                        longitude_deg=lon_r,
                        in_baha_domain=in_dom,
                        display_name=display_name,
                    )
                    await self._send_message(
                        chat_id,
                        f"✅ Đã lưu vị trí {name_r} để nhận cảnh báo tự động khi có công điện xả đập, bản tin khẩn hoặc mưa lớn ≥ {fmt_vi(config.ZALO_EARLY_RAIN_MM, 0)} mm/24h.\nGửi /nha để kiểm tra lại hoặc /huy để dừng nhận tin.",
                    )
                    return
                await self._send_message(
                    chat_id,
                    "Hãy gõ kèm tên xã (vd: /dangky Hòa Thịnh) hoặc dán tọa độ (vd: /dangky 12.978, 109.245).",
                )
                return
            loc = await self._resolve_location(arg)
            if loc is None:
                await self._send_message(chat_id, f"Chưa tìm thấy địa điểm '{arg}'.")
                await self._send_quick_places(chat_id)
                return
            lat, lon, name = loc
            self._remember_location(chat_id, lat, lon, name)
            in_dom = live_weather._in_baha_domain(lat, lon)
            ops_db.upsert_zalo_subscription(
                chat_id=chat_id,
                location_name=name,
                latitude_deg=lat,
                longitude_deg=lon,
                in_baha_domain=in_dom,
                display_name=display_name,
            )
            await self._send_message(
                chat_id,
                f"✅ Đã đăng ký nhận cảnh báo tự động cho {name}.\n"
                f"Bot sẽ tự nhắn khi có công điện xả đập/bản tin mới hoặc khi mưa dự báo ≥ {fmt_vi(config.ZALO_EARLY_RAIN_MM, 0)} mm/24h.\n"
                "Gửi /nha để xem nhanh hoặc /huy để dừng nhận tin.",
            )
            return

        # 9. Map view (command or contextual shortcut "bando")
        if cmd == "/bando" or norm in ("bando", "ban do", "xem ban do"):
            if arg:
                loc = await self._resolve_location(arg)
                if loc is None:
                    await self._send_message(chat_id, f"Chưa tìm thấy địa điểm '{arg}' để vẽ bản đồ.")
                    await self._send_quick_places(chat_id)
                    return
                lat, lon, name = loc
                self._remember_location(chat_id, lat, lon, name)
            else:
                recent = self._get_recent_location(chat_id)
                if recent is None:
                    await self._send_message(chat_id, "Bạn chưa chọn địa điểm nào. Hãy nhắn /bando Hòa Thịnh hoặc tra cứu tên xã trước nhé.")
                    await self._send_quick_places(chat_id)
                    return
                lat, lon, name = recent
            await self._send_map_photo(chat_id, lat, lon, name)
            return

        # 10. Flood lookup command (/ngap)
        if cmd == "/ngap":
            self._report_sessions.pop(chat_id, None)
            if not arg:
                await self._send_quick_places(chat_id, header="Gõ tên xã sau /ngap (vd: /ngap Hòa Thịnh) hoặc chọn nhanh số:")
                return
            await self._answer_place_query(chat_id, arg, allow_gemini=False, send_map=True)
            return

        # 11. Flood report command or contextual "baocao"
        if cmd == "/baocao" or text == REPORT_BUTTON_TEXT or norm in ("baocao", "bao cao", "bao cao ngap"):
            if not arg or text == REPORT_BUTTON_TEXT or norm in ("baocao", "bao cao", "bao cao ngap"):
                recent = self._get_recent_location(chat_id) if not cmd else None
                if recent is not None:
                    lat_r, lon_r, name_r = recent
                    self._set_report_session(chat_id, {"mode": "awaiting_content", "lat": lat_r, "lon": lon_r, "location_name": name_r})
                    await self._send_message(
                        chat_id,
                        f"📣 Báo cáo ngập tại: {name_r}\n"
                        "Hãy gửi mô tả tình trạng ngập / tắc cống / sạt lở và/hoặc ảnh chụp hiện trường.\n"
                        "(Gõ /huybaocao nếu muốn hủy.)",
                    )
                else:
                    self._set_report_session(chat_id, {"mode": "awaiting_content"})
                    await self._send_message(
                        chat_id,
                        "📣 BÁO CÁO NGẬP LỤT / SỰ CỐ HIỆN TRƯỜNG\n"
                        "Hãy gửi mô tả tình trạng ngập (vd: Hòa Thịnh nước ngập hơn 1 mét) "
                        "và/hoặc ảnh chụp hiện trường — mọi báo cáo sẽ được gửi trực tiếp lên WebGIS chuyên gia.\n"
                        "(Gõ /huybaocao nếu muốn thoát.)",
                    )
                return
            self._report_sessions.pop(chat_id, None)
            await self._process_flood_report_input(
                chat_id=chat_id,
                text=arg,
                image_bytes=None,
                display_name=display_name,
            )
            return

        # 12. Active report session state machine
        sess = self._get_report_session(chat_id)
        if sess is not None and not text.startswith("/"):
            if norm in ("huy", "huy bao cao", "thoat"):
                self._report_sessions.pop(chat_id, None)
                self._clear_active_draft(chat_id)
                await self._send_message(chat_id, "❌ Đã hủy thao tác báo cáo ngập.")
                return

            mode = sess.get("mode")
            if mode == "awaiting_location":
                gps_coords = TelegramBotService._parse_gps_from_text(text)
                if gps_coords is not None:
                    await self._handle_gps_coordinates(chat_id, gps_coords[0], gps_coords[1], display_name)
                    return
                matches = await live_weather.search_locations_nlp(text, limit=1)
                if not matches or float(matches[0].get("score", 0.0)) < 0.50:
                    await self._send_message(
                        chat_id,
                        "Mình chưa tìm thấy địa điểm này. Hãy dán tọa độ / link Google Maps (vd: 13.085, 109.305), "
                        "nhắn rõ tên xã (vd: Hòa Thịnh, Đông Hòa, Tuy Hòa), hoặc gõ /huybaocao.",
                    )
                    return
                top = matches[0]
                self._report_sessions.pop(chat_id, None)
                draft = self._build_draft_dict(
                    chat_id=chat_id,
                    lat=float(top["lat"]),
                    lon=float(top["lon"]),
                    location_name=str(top["name"]),
                    description_text=str(sess.get("raw_text") or ""),
                    image_bytes=sess.get("image_bytes"),
                    display_name=str(sess.get("display_name") or display_name),
                )
                await self._send_or_update_draft_preview(draft)
                return

            if mode == "add_text":
                draft_id = str(sess.get("draft_id") or "")
                old_draft = self._pending_confirmations.get(draft_id)
                self._report_sessions.pop(chat_id, None)
                if old_draft is not None and str(old_draft.get("chat_id", "")) == chat_id:
                    combined_desc = " ".join(x for x in (old_draft.get("description_text"), text) if x).strip()
                    updated = self._build_draft_dict(
                        chat_id=chat_id,
                        lat=float(old_draft["payload"]["latitude_deg"]),
                        lon=float(old_draft["payload"]["longitude_deg"]),
                        location_name=str(old_draft["payload"]["location_name"]),
                        description_text=combined_desc,
                        image_bytes=old_draft.get("image_bytes"),
                        display_name=display_name or str(old_draft.get("display_name") or ""),
                    )
                    await self._send_or_update_draft_preview(updated, draft_id=draft_id)
                    return

            self._report_sessions.pop(chat_id, None)
            await self._process_flood_report_input(
                chat_id=chat_id,
                text=text,
                image_bytes=None,
                display_name=display_name,
                preset_lat=sess.get("lat"),
                preset_lon=sess.get("lon"),
                preset_name=sess.get("location_name"),
            )
            return

        # 13. Pending draft confirmation actions ("duyet", "them anh", "them mo ta", "huy")
        active = self._get_active_draft(chat_id)
        if active is not None and not text.startswith("/"):
            draft_id, _ = active
            if norm in ("duyet", "ok", "gui", "xac nhan", "dong y", "duyet gui"):
                await self._confirm_pending_draft(chat_id, draft_id)
                return
            if norm in ("them anh", "gui anh", "doi anh"):
                self._set_report_session(chat_id, {"mode": "add_photo", "draft_id": draft_id})
                await self._send_message(chat_id, "📷 Hãy gửi ảnh chụp hiện trường ngay bên dưới (gõ /huybaocao nếu không muốn thêm).")
                return
            if norm in ("them mo ta", "nhap mo ta", "bo sung mo ta", "sua mo ta"):
                self._set_report_session(chat_id, {"mode": "add_text", "draft_id": draft_id})
                await self._send_message(chat_id, "📝 Hãy nhập mô tả tình trạng ngập (vd: nước ngập hơn 1 mét, đường bị chia cắt).")
                return
            if norm in ("huy", "huy bao cao", "bo", "khong"):
                self._clear_active_draft(chat_id, draft_id)
                self._report_sessions.pop(chat_id, None)
                await self._send_message(chat_id, "❌ Đã hủy bản nháp báo cáo ngập. Chưa có dữ liệu nào được gửi lên WebGIS.")
                return

        # 14. Numbered quick place selection (e.g. "1".."6")
        if re.fullmatch(r"[1-9]", text.strip()):
            idx = int(text.strip()) - 1
            choices = self._quick_choices.get(chat_id) or _default_quick_places()
            if 0 <= idx < len(choices):
                chosen = choices[idx]
                await self._send_location_report(
                    chat_id,
                    float(chosen["lat"]),
                    float(chosen["lon"]),
                    str(chosen["name"]),
                    with_map=False,
                )
                return

        # 15. Coordinates or Google Maps link pasted directly
        if not text.startswith("/"):
            gps_coords = TelegramBotService._parse_gps_from_text(text)
            if gps_coords is not None:
                await self._handle_gps_coordinates(chat_id, gps_coords[0], gps_coords[1], display_name)
                return

        # 16. Natural Vietnamese flood report detection
        if not text.startswith("/") and TelegramBotService._looks_like_flood_report(text):
            await self._process_flood_report_input(
                chat_id=chat_id,
                text=text,
                image_bytes=None,
                display_name=display_name,
            )
            return

        # 17. Place lookup or Gemini AI fallback
        await self._answer_place_query(chat_id, text, allow_gemini=True, send_map=False)

    async def _answer_place_query(
        self,
        chat_id: str,
        query_text: str,
        allow_gemini: bool,
        send_map: bool = False,
    ) -> None:
        wants_explanation = allow_gemini and bool(
            re.search(
                r"\b(vi sao|tai sao|ly do|nguyen nhan|giai thich|nghia la gi)\b",
                live_weather._strip_vi_accents(query_text),
            )
        )
        items = [] if wants_explanation else await live_weather.search_locations_nlp(query_text, limit=3)
        if items and float(items[0].get("score", 0.0)) >= 0.65:
            top = items[0]
            extras = [
                {"id": str(it["id"]), "name": str(it["name"]), "lat": float(it["lat"]), "lon": float(it["lon"])}
                for it in items[1:3]
                if it.get("source") == "local_nlp"
            ]
            await self._send_location_report(
                chat_id,
                float(top["lat"]),
                float(top["lon"]),
                str(top["name"]),
                with_map=send_map,
                extra_places=extras or None,
            )
            return

        if allow_gemini:
            live_ctx = await self._build_live_context_for_gemini()
            gem_ans = await ask_gemini_fallback(query_text, live_ctx)
            if gem_ans:
                await self._send_message(chat_id, f"🤖 {gem_ans}")
                await self._send_quick_places(chat_id)
                return
            await self._send_message(
                chat_id,
                "Phần hỏi đáp AI tạm thời chưa trả lời được. Bạn vẫn có thể tra cứu khu vực "
                "bằng tên xã, dán tọa độ/link Google Maps hoặc nhắn /tongquan để xem bản tin lưu vực.",
            )
            await self._send_quick_places(chat_id)
            return

        await self._send_message(
            chat_id,
            "Mình chưa nhận diện được địa điểm bạn hỏi. Hãy gõ tên xã rõ hơn (vd: Hòa Thịnh, Tuy Hòa, Phú Thứ, Đông Hòa), dán tọa độ, hoặc chọn nhanh bên dưới:",
        )
        await self._send_quick_places(chat_id)

    async def broadcast_telemetry_alert(self, telemetry: Dict[str, Any]) -> Dict[str, Any]:
        subs = ops_db.list_active_zalo_subscriptions()
        if not subs:
            return {"recipients": 0, "sent": 0, "failed": 0}
        ref_id = f"tel:{telemetry.get('id', 'manual')}"
        sent = 0
        failed = 0
        for sub in subs:
            cid = str(sub["chat_id"])
            try:
                res = await inspect_location_two_tier(
                    sub["latitude_deg"], sub["longitude_deg"], sub["location_name"]
                )
                tier = str(res["risk_tier"])
                if not self.should_send_alert(sub, "OFFICIAL_TELEMETRY", tier, ref_id):
                    continue
                self._remember_location(cid, float(sub["latitude_deg"]), float(sub["longitude_deg"]), str(sub["location_name"]))
                text_out = _html_to_plain(res["text"]) + "\n\n" + self._location_shortcuts_footer()
                await self._send_message(cid, text_out)
                ops_db.mark_zalo_alert_sent(cid, "OFFICIAL_TELEMETRY", tier, ref_id)
                sent += 1
            except ZaloBlockedError:
                ops_db.deactivate_zalo_subscription(cid)
                failed += 1
            except Exception as exc:
                logger.warning("Zalo telemetry alert send failed for chat %s: %s", cid, exc)
                failed += 1
            await asyncio.sleep(0.05)

        summary = f"Công điện Q={fmt_vi(float(telemetry.get('discharge_rate', 0)), 0)} m³/s"
        ops_db.log_zalo_broadcast("OFFICIAL_TELEMETRY", ref_id, len(subs), sent, failed, summary)
        return {"recipients": len(subs), "sent": sent, "failed": failed}

    async def broadcast_bulletin_alert(self, bulletin: Dict[str, Any]) -> Dict[str, Any]:
        subs = ops_db.list_active_zalo_subscriptions()
        if not subs:
            return {"recipients": 0, "sent": 0, "failed": 0}
        ref_id = f"bul:{bulletin.get('id', 'manual')}"
        tier = str(bulletin.get("alert_level") or "LEVEL_2_WATCH")
        sent = 0
        failed = 0
        for sub in subs:
            cid = str(sub["chat_id"])
            if not self.should_send_alert(sub, "OFFICIAL_BULLETIN", tier, ref_id):
                continue
            try:
                home_note = ""
                if sub["in_baha_domain"]:
                    home_note = (
                        f"🏠 Vị trí theo dõi của bạn: {sub['location_name']} — gửi /nha để xem độ sâu ước tính tại nhà."
                    )
                text, _ = format_bulletin_alert(bulletin, home_note=home_note)
                await self._send_message(cid, text)
                ops_db.mark_zalo_alert_sent(cid, "OFFICIAL_BULLETIN", tier, ref_id)
                sent += 1
            except ZaloBlockedError:
                ops_db.deactivate_zalo_subscription(cid)
                failed += 1
            except Exception as exc:
                logger.warning("Zalo bulletin alert send failed for chat %s: %s", cid, exc)
                failed += 1
            await asyncio.sleep(0.05)

        summary = str(bulletin.get("title") or "Bản tin điều hành mới")
        ops_db.log_zalo_broadcast("OFFICIAL_BULLETIN", ref_id, len(subs), sent, failed, summary)
        return {"recipients": len(subs), "sent": sent, "failed": failed}

    async def check_and_notify_early_rain(self, now_utc: Optional[datetime] = None) -> Dict[str, Any]:
        subs = ops_db.list_active_zalo_subscriptions()
        if not subs:
            return {"recipients": 0, "sent": 0, "failed": 0}
        now = now_utc or datetime.now(timezone.utc)
        today_ict = now.astimezone(_ICT).date().isoformat()
        ref_id = f"rain:{today_ict}"
        sent = 0
        failed = 0
        for sub in subs:
            cid = str(sub["chat_id"])
            try:
                wx = await live_weather.get_live_weather_at(
                    sub["latitude_deg"], sub["longitude_deg"], name=sub["location_name"]
                )
                rain_next = float(wx.get("rain_next_24h_mm", 0.0))
                if rain_next < config.ZALO_EARLY_RAIN_MM:
                    continue
                if not self.should_send_alert(sub, "EARLY_RAIN", "EARLY_RAIN", ref_id, now_utc=now):
                    continue
                self._remember_location(cid, float(sub["latitude_deg"]), float(sub["longitude_deg"]), str(sub["location_name"]))
                text, _ = format_early_rain_alert(
                    sub["location_name"], sub["latitude_deg"], sub["longitude_deg"], rain_next, float(wx.get("wind_max_kmh", 0.0))
                )
                await self._send_message(cid, _html_to_plain(text) + "\n\n👉 Nhắn \"bando\" (xem bản đồ 6 km) • \"baocao\" (báo ngập) • /huy (hủy nhận cảnh báo).")
                ops_db.mark_zalo_alert_sent(cid, "EARLY_RAIN", "EARLY_RAIN", ref_id, sent_at=now.isoformat())
                sent += 1
            except ZaloBlockedError:
                ops_db.deactivate_zalo_subscription(cid)
                failed += 1
            except Exception as exc:
                logger.warning("Zalo early rain alert failed for chat %s: %s", cid, exc)
                failed += 1
            await asyncio.sleep(0.05)

        if sent > 0 or failed > 0:
            ops_db.log_zalo_broadcast(
                "EARLY_RAIN",
                ref_id,
                len(subs),
                sent,
                failed,
                f"Cảnh báo sớm mưa ≥ {fmt_vi(config.ZALO_EARLY_RAIN_MM, 0)} mm/24h",
            )
        return {"recipients": len(subs), "sent": sent, "failed": failed}

    def get_status(self) -> Dict[str, Any]:
        stats = ops_db.get_zalo_ops_stats()
        return {
            "configured": bool(config.ZALO_BOT_TOKEN),
            "enabled": bool(config.ZALO_ENABLED),
            "running": bool(self.is_running),
            "transport": "long_polling",
            "bot_id": self.bot_id,
            "bot_username": self.bot_username,
            "bot_name": self.bot_name,
            "last_error": self.last_error,
            "gemini_fallback_enabled": bool(config.GEMINI_API_KEY),
            "early_rain_threshold_mm": float(config.ZALO_EARLY_RAIN_MM),
            "cooldown_hours": float(config.ZALO_ALERT_COOLDOWN_H),
            **stats,
        }
