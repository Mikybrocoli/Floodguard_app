"""Embedded Telegram Long Polling Bot service for BaHa-FloodGuard."""

import asyncio
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
import html
import json
import logging
import re
import secrets
import time
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set, Tuple
import unicodedata

import httpx

from app.bot.flood_formatter import (
    ALERT_ORDER,
    REPORT_BUTTON_TEXT,
    RISK_ORDER,
    build_basin_overview_reply,
    build_gps_reply_keyboard,
    build_quick_places_keyboard,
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
from app.core import config
from app.services import evn_scada, live_weather, ops_db, photo_storage

logger = logging.getLogger(__name__)

_ICT = timezone(timedelta(hours=7))
_MAX_PHOTO_BYTES = 4 * 1024 * 1024
_REPORT_SESSION_TTL_S = 900.0
_DRAFT_CONFIRM_TTL_S = 1800.0
_GPS_MEMORY_TTL_S = 1800.0
_REPORT_RATE_WINDOW_S = 600.0
_REPORT_RATE_MAX = 8

_BOT_COMMANDS = [
    {"command": "start", "description": "Bắt đầu & chọn nhanh địa điểm"},
    {"command": "ngap", "description": "Tra cứu tình trạng ngập hiện tại"},
    {"command": "baocao", "description": "Báo cáo ngập/tắc cống/sạt lở lên WebGIS"},
    {"command": "tongquan", "description": "Tổng quan mưa lũ toàn lưu vực"},
    {"command": "dangky", "description": "Đăng ký nhận cảnh báo tự động"},
    {"command": "nha", "description": "Xem tình hình vị trí nhà đã lưu"},
    {"command": "huy", "description": "Hủy nhận cảnh báo tự động"},
    {"command": "trogiup", "description": "Hướng dẫn sử dụng"},
]

ApiCaller = Callable[[str, Dict[str, Any]], Awaitable[Dict[str, Any]]]
PhotoCaller = Callable[..., Awaitable[Dict[str, Any]]]
MediaEditor = Callable[[int, int, bytes, str, str, Optional[Dict[str, Any]]], Awaitable[Dict[str, Any]]]
FileDownloader = Callable[[str], Awaitable[Optional[bytes]]]


class TelegramBlockedError(Exception):
    """Raised when Telegram returns HTTP 403 because the user blocked the bot."""


class TelegramApiError(Exception):
    def __init__(self, status_code: int, message: str):
        super().__init__(f"Telegram API {status_code}: {message}")
        self.status_code = status_code


class TelegramBotService:
    def __init__(
        self,
        api_caller: Optional[ApiCaller] = None,
        photo_caller: Optional[PhotoCaller] = None,
        media_editor: Optional[MediaEditor] = None,
        file_downloader: Optional[FileDownloader] = None,
    ) -> None:
        self._custom_api_caller = api_caller
        self._custom_photo_caller = photo_caller
        self._custom_media_editor = media_editor
        self._custom_file_downloader = file_downloader
        self._client: Optional[httpx.AsyncClient] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._stop_event: Optional[asyncio.Event] = None
        self._init_retry_task: Optional[asyncio.Task] = None
        self._poll_task: Optional[asyncio.Task] = None
        self._rain_task: Optional[asyncio.Task] = None
        self._bg_tasks: Set[asyncio.Task] = set()
        self._update_offset: int = 0
        self._label_cache: "OrderedDict[Tuple[float, float], str]" = OrderedDict()
        self._last_gps: "OrderedDict[int, Tuple[float, float, float]]" = OrderedDict()
        self._report_sessions: "OrderedDict[int, Dict[str, Any]]" = OrderedDict()
        self._pending_confirmations: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
        self._report_rate_log: Dict[int, List[float]] = {}
        self.is_running: bool = False
        self.bot_username: Optional[str] = None
        self.last_error: Optional[str] = None

    def _remember_label(self, lat: float, lon: float, name: str) -> None:
        key = (round(float(lat), 4), round(float(lon), 4))
        self._label_cache[key] = name.strip()[:120]
        self._label_cache.move_to_end(key)
        while len(self._label_cache) > 512:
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

    def _remember_gps(self, chat_id: int, lat: float, lon: float) -> None:
        cid = int(chat_id)
        self._last_gps[cid] = (float(lat), float(lon), time.monotonic())
        self._last_gps.move_to_end(cid)
        while len(self._last_gps) > 512:
            self._last_gps.popitem(last=False)

    def _get_recent_gps(self, chat_id: int) -> Optional[Tuple[float, float]]:
        item = self._last_gps.get(int(chat_id))
        if item is None:
            return None
        lat, lon, ts = item
        if (time.monotonic() - ts) > _GPS_MEMORY_TTL_S:
            self._last_gps.pop(int(chat_id), None)
            return None
        return lat, lon

    def _set_report_session(self, chat_id: int, data: Dict[str, Any]) -> None:
        cid = int(chat_id)
        self._report_sessions[cid] = {**data, "created_at": time.monotonic()}
        self._report_sessions.move_to_end(cid)
        while len(self._report_sessions) > 512:
            self._report_sessions.popitem(last=False)

    def _get_report_session(self, chat_id: int) -> Optional[Dict[str, Any]]:
        cid = int(chat_id)
        sess = self._report_sessions.get(cid)
        if sess is None:
            return None
        if (time.monotonic() - float(sess.get("created_at", 0.0))) > _REPORT_SESSION_TTL_S:
            self._report_sessions.pop(cid, None)
            return None
        return sess

    def _store_pending_confirmation(self, draft: Dict[str, Any]) -> str:
        now = time.monotonic()
        expired = [k for k, v in self._pending_confirmations.items() if (now - float(v.get("created_at", 0.0))) > _DRAFT_CONFIRM_TTL_S]
        for k in expired:
            self._pending_confirmations.pop(k, None)
        draft_id = secrets.token_hex(6)
        self._pending_confirmations[draft_id] = {**draft, "created_at": now}
        self._pending_confirmations.move_to_end(draft_id)
        while len(self._pending_confirmations) > 512:
            self._pending_confirmations.popitem(last=False)
        return draft_id

    def _check_and_record_report_rate(self, chat_id: int) -> bool:
        now = time.monotonic()
        cid = int(chat_id)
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
                timeout=httpx.Timeout(config.TELEGRAM_POLL_TIMEOUT_S + 15.0, connect=10.0),
                transport=httpx.AsyncHTTPTransport(local_address="0.0.0.0", retries=2),
            )
        return self._client

    async def _call_api(self, method: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        if self._custom_api_caller is not None:
            return await self._custom_api_caller(method, payload)
        if not config.TELEGRAM_BOT_TOKEN:
            raise TelegramApiError(400, "Missing bot token")
        client = self._ensure_client()
        url = f"https://api.telegram.org/bot{config.TELEGRAM_BOT_TOKEN}/{method}"
        resp = await client.post(url, json=payload)
        if resp.status_code == 403:
            raise TelegramBlockedError("User blocked bot")
        if resp.status_code >= 400:
            raise TelegramApiError(resp.status_code, resp.text[:200])
        data = resp.json()
        if not data.get("ok"):
            err_code = int(data.get("error_code", resp.status_code))
            if err_code == 403:
                raise TelegramBlockedError("User blocked bot")
            raise TelegramApiError(err_code, str(data.get("description", "unknown error")))
        return data.get("result")

    async def _send_photo(
        self,
        chat_id: int,
        png_bytes: bytes,
        filename: str,
        caption: str,
        reply_markup: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        if self._custom_photo_caller is not None:
            try:
                return await self._custom_photo_caller(chat_id, png_bytes, filename, caption, reply_markup)
            except TypeError:
                return await self._custom_photo_caller(chat_id, png_bytes, filename, caption)
        if not config.TELEGRAM_BOT_TOKEN:
            raise TelegramApiError(400, "Missing bot token")
        client = self._ensure_client()
        url = f"https://api.telegram.org/bot{config.TELEGRAM_BOT_TOKEN}/sendPhoto"
        form_data: Dict[str, str] = {"chat_id": str(chat_id), "caption": caption[:1024]}
        if reply_markup is not None:
            form_data["reply_markup"] = json.dumps(reply_markup, ensure_ascii=False)
        resp = await client.post(
            url,
            data=form_data,
            files={"photo": (filename, png_bytes, "image/png")},
        )
        if resp.status_code == 403:
            raise TelegramBlockedError("User blocked bot")
        if resp.status_code >= 400:
            raise TelegramApiError(resp.status_code, resp.text[:200])
        data = resp.json()
        if not data.get("ok"):
            raise TelegramApiError(int(data.get("error_code", 400)), str(data.get("description", "sendPhoto failed")))
        return data.get("result")

    async def _edit_photo_media(
        self,
        chat_id: int,
        message_id: int,
        png_bytes: bytes,
        filename: str,
        caption: str,
        reply_markup: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        if self._custom_media_editor is not None:
            return await self._custom_media_editor(chat_id, message_id, png_bytes, filename, caption, reply_markup)
        if not config.TELEGRAM_BOT_TOKEN:
            raise TelegramApiError(400, "Missing bot token")
        client = self._ensure_client()
        url = f"https://api.telegram.org/bot{config.TELEGRAM_BOT_TOKEN}/editMessageMedia"
        media_obj = {"type": "photo", "media": "attach://photo", "caption": caption[:1024]}
        form_data: Dict[str, str] = {
            "chat_id": str(chat_id),
            "message_id": str(message_id),
            "media": json.dumps(media_obj, ensure_ascii=False),
        }
        if reply_markup is not None:
            form_data["reply_markup"] = json.dumps(reply_markup, ensure_ascii=False)
        resp = await client.post(
            url,
            data=form_data,
            files={"photo": (filename, png_bytes, "image/png")},
        )
        if resp.status_code == 403:
            raise TelegramBlockedError("User blocked bot")
        if resp.status_code >= 400:
            raise TelegramApiError(resp.status_code, resp.text[:200])
        data = resp.json()
        if not data.get("ok"):
            desc = str(data.get("description", "editMessageMedia failed"))
            if "message is not modified" in desc.lower():
                return {}
            raise TelegramApiError(int(data.get("error_code", 400)), desc)
        return data.get("result")

    async def _download_telegram_photo(self, photo_sizes: List[Dict[str, Any]]) -> Optional[bytes]:
        if not photo_sizes:
            return None
        eligible = [p for p in photo_sizes if isinstance(p, dict) and p.get("file_id") and int(p.get("file_size") or 0) <= _MAX_PHOTO_BYTES]
        chosen = eligible[-1] if eligible else photo_sizes[-1]
        file_id = str(chosen.get("file_id") or "")
        if not file_id:
            return None
        if self._custom_file_downloader is not None:
            raw = await self._custom_file_downloader(file_id)
            return raw if (raw and len(raw) <= _MAX_PHOTO_BYTES) else None
        if not config.TELEGRAM_BOT_TOKEN:
            return None
        client = self._ensure_client()
        info = await self._call_api("getFile", {"file_id": file_id})
        file_path = str((info or {}).get("file_path") or "").lstrip("/")
        if not file_path:
            return None
        file_url = f"https://api.telegram.org/file/bot{config.TELEGRAM_BOT_TOKEN}/{file_path}"
        resp = await client.get(file_url)
        resp.raise_for_status()
        if len(resp.content) > _MAX_PHOTO_BYTES:
            return None
        return resp.content

    async def _send_message(
        self,
        chat_id: int,
        text: str,
        reply_markup: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "chat_id": int(chat_id),
            "text": text[:4096],
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        return await self._call_api("sendMessage", payload)

    async def _try_initialize(self) -> bool:
        try:
            me = await self._call_api("getMe", {})
            self.bot_username = str(me.get("username") or "") if isinstance(me, dict) else None
        except Exception as exc:
            self.last_error = f"{type(exc).__name__}: {exc}".rstrip(": ")
            logger.warning("Telegram bot failed to initialize: %s", self.last_error)
            self.is_running = False
            return False

        try:
            await self._call_api("setMyCommands", {"commands": _BOT_COMMANDS})
        except Exception as exc:
            logger.warning("Telegram bot setMyCommands failed (non-fatal): %s: %s", type(exc).__name__, exc)

        self.is_running = True
        self.last_error = None
        self._poll_task = asyncio.create_task(self._poll_loop(), name="telegram-poll-loop")
        self._rain_task = asyncio.create_task(self._early_rain_watch_loop(), name="telegram-rain-watch")
        logger.info("Telegram bot started in Long Polling mode (@%s)", self.bot_username or "unknown")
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
        if not config.TELEGRAM_ENABLED or not config.TELEGRAM_BOT_TOKEN:
            self.is_running = False
            self.bot_username = None
            return
        self._loop = asyncio.get_running_loop()
        self._stop_event = asyncio.Event()
        if not await self._try_initialize():
            self._init_retry_task = asyncio.create_task(self._init_retry_loop(), name="telegram-init-retry")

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
                updates = await self._call_api(
                    "getUpdates",
                    {
                        "offset": self._update_offset,
                        "timeout": config.TELEGRAM_POLL_TIMEOUT_S,
                        "allowed_updates": ["message", "callback_query"],
                    },
                )
                backoff_s = 2.0
                self.last_error = None
                if isinstance(updates, list):
                    for upd in updates:
                        uid = upd.get("update_id")
                        if isinstance(uid, int) and uid >= self._update_offset:
                            self._update_offset = uid + 1
                        try:
                            await self.handle_update(upd)
                        except Exception as exc:
                            logger.warning("Failed handling Telegram update %s: %s", uid, exc)
            except asyncio.CancelledError:
                break
            except TelegramApiError as exc:
                self.last_error = str(exc)
                wait_s = 15.0 if exc.status_code == 409 else backoff_s
                logger.warning("Telegram polling error (%s); retrying in %.0fs", exc, wait_s)
                await asyncio.sleep(wait_s)
                backoff_s = min(30.0, backoff_s * 1.8)
            except Exception as exc:
                self.last_error = f"{type(exc).__name__}"
                logger.warning("Telegram polling transient error (%s); retrying in %.0fs", type(exc).__name__, backoff_s)
                await asyncio.sleep(backoff_s)
                backoff_s = min(30.0, backoff_s * 1.8)

    async def _early_rain_watch_loop(self) -> None:
        while self._stop_event is not None and not self._stop_event.is_set():
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=max(60, config.TELEGRAM_RAIN_WATCH_INTERVAL_S))
                break
            except asyncio.TimeoutError:
                try:
                    await self.check_and_notify_early_rain()
                except Exception as exc:
                    logger.warning("Early rain watch check failed: %s", exc)

    def _spawn_bg(self, coro: Awaitable[Any]) -> None:
        task = asyncio.create_task(coro)
        self._bg_tasks.add(task)

        def _done(t: asyncio.Task) -> None:
            self._bg_tasks.discard(t)
            if not t.cancelled() and t.exception() is not None:
                logger.warning("Telegram background task failed: %s", t.exception())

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
        if elapsed_h >= config.TELEGRAM_ALERT_COOLDOWN_H:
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
    def _parse_gps_from_text(text: str) -> Optional[Tuple[float, float]]:
        """Extract (lat, lon) from Google Maps links or standalone coordinate text."""
        clean = unicodedata.normalize("NFC", " ".join((text or "").split())).strip()
        if not clean:
            return None

        def _valid_pair(lat_s: str, lon_s: str) -> Optional[Tuple[float, float]]:
            try:
                lat_v, lon_v = float(lat_s), float(lon_s)
            except ValueError:
                return None
            if -90.0 <= lat_v <= 90.0 and -180.0 <= lon_v <= 180.0:
                return (round(lat_v, 6), round(lon_v, 6))
            return None

        for m_url in re.finditer(
            r"(?:https?://)?(?:www\.)?(?:google\.com/maps|maps\.google\.[a-z.]+)\S*",
            clean,
            re.IGNORECASE,
        ):
            url = m_url.group(0)
            for pat in (
                r"!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)",
                r"[?&](?:q|query|ll)=(-?\d{1,2}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)",
                r"@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)",
            ):
                m_coord = re.search(pat, url, re.IGNORECASE)
                if m_coord:
                    pair = _valid_pair(m_coord.group(1), m_coord.group(2))
                    if pair is not None:
                        return pair

        m_raw = re.match(
            r"^\s*(?:(?:gps|toa\s*do|tọa\s*độ)\s*[:=]?\s*)?(-?\d{1,2}\.\d{2,})\s*[,;\s]\s*(-?\d{1,3}\.\d{2,})\s*$",
            clean,
            re.IGNORECASE,
        )
        if m_raw:
            return _valid_pair(m_raw.group(1), m_raw.group(2))
        return None

    async def _handle_gps_coordinates(
        self,
        cid: int,
        lat: float,
        lon: float,
        username: str,
        display_name: str,
    ) -> None:
        self._remember_gps(cid, lat, lon)
        self._remember_label(lat, lon, "Vị trí GPS của bạn")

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
                username=str(sess.get("username") or username),
                display_name=str(sess.get("display_name") or display_name),
            )
            await self._send_or_update_draft_preview(draft)
            return

        res = await inspect_location_two_tier(lat, lon, "Vị trí GPS của bạn")
        await self._send_message(cid, res["text"], reply_markup=res["reply_markup"])

    @staticmethod
    def _looks_like_flood_report(text: str) -> bool:
        norm = live_weather._strip_vi_accents(text)
        if not norm or "?" in text:
            return False
        if re.search(
            r"\b(co ngap khong|ngap khong|co mua khong|bao nhieu|du bao|vi sao|tai sao|ly do|nguyen nhan|giai thich|nhu the nao|the nao)\b",
            norm,
        ):
            return False
        return bool(
            re.search(
                r"\b(bao cao|dang ngap|bi ngap|ngap sau|ngap ngang|ngap hon|ngap toi|nuoc vao nha|nuoc tran|tac cong|nghet cong|sat lo|nut duong|nut nen|chia cat|khong qua duoc|khong di duoc)\b",
                norm,
            )
        )

    @staticmethod
    def _parse_report_locally(text: str) -> Dict[str, Any]:
        """Deterministic Vietnamese parser (never fails or blocks citizen reports)."""
        clean = " ".join((text or "").split()).strip()
        raw_low = unicodedata.normalize("NFD", clean.replace("đ", "d").replace("Đ", "D"))
        raw_low = "".join(ch for ch in raw_low if unicodedata.category(ch) != "Mn").lower()
        raw_low = re.sub(r"(\d),(\d)", r"\1.\2", raw_low)

        depth_m: Optional[float] = None
        m_depth = re.search(r"(\d+(?:\.\d+)?)\s*(cm|centimet|xang|m\b|met\b)", raw_low)
        if m_depth:
            val = float(m_depth.group(1))
            unit = m_depth.group(2)
            if unit in ("cm", "centimet", "xang"):
                val /= 100.0
            if 0.0 <= val <= 15.0:
                depth_m = round(val, 2)
        elif "ngap mai" in raw_low or "toi noc" in raw_low:
            depth_m = 2.5
        elif "ngang bung" in raw_low or "that lung" in raw_low or "ngang nguc" in raw_low:
            depth_m = 1.0
        elif "yen xe" in raw_low:
            depth_m = 0.7
        elif "dau goi" in raw_low:
            depth_m = 0.5
        elif "nua banh" in raw_low:
            depth_m = 0.35
        elif "mat ca" in raw_low:
            depth_m = 0.15

        if re.search(r"\b(tac cong|nghet cong|rac cong|nghen cong)\b", raw_low):
            category = "CULVERT_CLOGGING"
        elif re.search(r"\b(sat lo|nut duong|nut nen|xoi lo|ta luy)\b", raw_low):
            category = "SLOPE_EMBANKMENT_DAMAGE"
        elif re.search(r"\b(cat duong|chia cat|khong qua duoc|khong di duoc)\b", raw_low):
            category = "ROAD_CUTOFF"
        else:
            category = "FLOOD_DEPTH"

        if (depth_m is not None and depth_m >= 0.50) or re.search(
            r"\b(ngap mai|cau cuu|chia cat|cat duong|sat lo|nuoc vao nha|nguy hiem|ngap hon)\b",
            raw_low,
        ):
            severity = "CRITICAL"
        elif (depth_m is not None and depth_m >= 0.15) or re.search(
            r"\b(ngap|tac cong|nuoc tran|lu|lut)\b",
            raw_low,
        ):
            severity = "WARNING"
        else:
            severity = "INFO"

        return {
            "category": category,
            "severity": severity,
            "measured_depth_m": depth_m,
        }

    @staticmethod
    def _build_reporter_label(username: str, display_name: str) -> str:
        clean_name = " ".join(display_name.split()).strip()[:60]
        if clean_name:
            return f"{clean_name} (Telegram)"
        clean_user = username.strip().lstrip("@")[:40]
        if clean_user:
            return f"@{clean_user} (Telegram)"
        return "Người dân qua Telegram"

    def _build_draft_dict(
        self,
        chat_id: int,
        lat: float,
        lon: float,
        location_name: str,
        description_text: str,
        image_bytes: Optional[bytes],
        username: str,
        display_name: str,
    ) -> Dict[str, Any]:
        clean_desc = " ".join((description_text or "").split()).strip()
        parsed = self._parse_report_locally(clean_desc)
        desc_parts = []
        if clean_desc:
            desc_parts.append(clean_desc[:750])
        if image_bytes:
            desc_parts.append("Có ảnh chụp hiện trường")
        if not desc_parts:
            desc_parts.append("Báo cáo ngập từ người dân qua Telegram")
        desc_parts.append("[Nguồn: Telegram]")

        payload = {
            "location_name": (location_name or "Vị trí hiện trường")[:160],
            "latitude_deg": round(float(lat), 5),
            "longitude_deg": round(float(lon), 5),
            "category": parsed["category"],
            "severity": parsed["severity"],
            "measured_depth_m": parsed["measured_depth_m"],
            "reporter_name": self._build_reporter_label(username, display_name),
            "description": " • ".join(desc_parts)[:1000],
        }
        return {
            "chat_id": int(chat_id),
            "payload": payload,
            "description_text": clean_desc,
            "has_image": bool(image_bytes),
            "image_bytes": image_bytes,
            "username": username,
            "display_name": display_name,
        }

    async def _send_or_update_draft_preview(self, draft: Dict[str, Any], draft_id: Optional[str] = None) -> None:
        cid = int(draft["chat_id"])
        lat = float(draft["payload"]["latitude_deg"])
        lon = float(draft["payload"]["longitude_deg"])
        self._remember_label(lat, lon, draft["payload"]["location_name"])
        if draft_id and draft_id in self._pending_confirmations:
            self._pending_confirmations[draft_id] = {**draft, "created_at": time.monotonic()}
            used_id = draft_id
        else:
            used_id = self._store_pending_confirmation(draft)
        preview_text, kb = format_report_draft_preview(draft, used_id)
        await self._send_message(cid, preview_text, reply_markup=kb)

    async def _process_flood_report_input(
        self,
        chat_id: int,
        text: str,
        image_bytes: Optional[bytes],
        username: str,
        display_name: str,
        preset_lat: Optional[float] = None,
        preset_lon: Optional[float] = None,
        preset_name: Optional[str] = None,
    ) -> None:
        clean_text = " ".join((text or "").split()).strip()
        if not clean_text and not image_bytes:
            return

        resolved_lat: Optional[float] = preset_lat
        resolved_lon: Optional[float] = preset_lon
        resolved_name: str = preset_name or ""

        if resolved_lat is None or resolved_lon is None:
            if clean_text:
                parsed_coords = self._parse_gps_from_text(clean_text)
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
            recent_gps = self._get_recent_gps(chat_id)
            if recent_gps is not None:
                resolved_lat, resolved_lon = recent_gps
                resolved_name = resolved_name or self._recall_label(resolved_lat, resolved_lon)

        if resolved_lat is None or resolved_lon is None:
            self._set_report_session(
                chat_id,
                {
                    "mode": "awaiting_location",
                    "raw_text": clean_text,
                    "image_bytes": image_bytes,
                    "username": username,
                    "display_name": display_name,
                },
            )
            await self._send_message(
                chat_id,
                "📍 Mình đã ghi nhận nội dung báo cáo nhưng chưa rõ vị trí.\n"
                "• <b>Điện thoại:</b> bấm nút <b>📍 Gửi vị trí GPS của tôi</b> bên dưới.\n"
                "• <b>Máy tính / Web:</b> dán <b>tọa độ</b> (vd: <code>13.085, 109.305</code>), <b>link Google Maps</b> hoặc nhắn <b>tên xã/khu vực</b> (vd: <i>Hòa Thịnh, Tuy Hòa, Đông Hòa</i>).\n"
                "<i>(Gõ /huybaocao để hủy.)</i>",
                reply_markup=build_gps_reply_keyboard(),
            )
            return

        draft = self._build_draft_dict(
            chat_id=chat_id,
            lat=resolved_lat,
            lon=resolved_lon,
            location_name=resolved_name or self._recall_label(resolved_lat, resolved_lon),
            description_text=clean_text,
            image_bytes=image_bytes,
            username=username,
            display_name=display_name,
        )
        await self._send_or_update_draft_preview(draft)

    async def handle_update(self, update: Dict[str, Any]) -> None:
        if "callback_query" in update:
            await self._handle_callback_query(update["callback_query"])
            return
        msg = update.get("message")
        if not isinstance(msg, dict):
            return
        chat = msg.get("chat") or {}
        chat_id = chat.get("id")
        if chat_id is None:
            return
        cid = int(chat_id)
        user = msg.get("from") or {}
        username = str(user.get("username") or "")
        display_name = " ".join(x for x in (user.get("first_name"), user.get("last_name")) if x).strip()

        loc = msg.get("location")
        if isinstance(loc, dict) and "latitude" in loc and "longitude" in loc:
            await self._handle_gps_coordinates(
                cid,
                float(loc["latitude"]),
                float(loc["longitude"]),
                username,
                display_name,
            )
            return

        photo_list = msg.get("photo")
        if isinstance(photo_list, list) and photo_list:
            caption = str(msg.get("caption") or "").strip()
            sess = self._get_report_session(cid)
            photo_bytes = await self._download_telegram_photo(photo_list)
            if not photo_bytes:
                await self._send_message(
                    cid,
                    "⚠️ Không tải được ảnh hiện trường (hoặc ảnh quá 4 MB). Bạn hãy gửi lại ảnh nhẹ hơn hoặc gửi mô tả bằng chữ qua /baocao.",
                )
                return

            if sess is not None and sess.get("mode") == "add_photo":
                draft_id = str(sess.get("draft_id") or "")
                old_draft = self._pending_confirmations.get(draft_id)
                self._report_sessions.pop(cid, None)
                if old_draft is not None and int(old_draft.get("chat_id", -1)) == cid:
                    combined_desc = " ".join(x for x in (old_draft.get("description_text"), caption) if x).strip()
                    updated = self._build_draft_dict(
                        chat_id=cid,
                        lat=float(old_draft["payload"]["latitude_deg"]),
                        lon=float(old_draft["payload"]["longitude_deg"]),
                        location_name=str(old_draft["payload"]["location_name"]),
                        description_text=combined_desc,
                        image_bytes=photo_bytes,
                        username=username or str(old_draft.get("username") or ""),
                        display_name=display_name or str(old_draft.get("display_name") or ""),
                    )
                    await self._send_or_update_draft_preview(updated, draft_id=draft_id)
                    return

            preset_lat = sess.get("lat") if sess and sess.get("mode") == "awaiting_content" else None
            preset_lon = sess.get("lon") if sess and sess.get("mode") == "awaiting_content" else None
            preset_name = sess.get("location_name") if sess and sess.get("mode") == "awaiting_content" else None
            self._report_sessions.pop(cid, None)

            await self._process_flood_report_input(
                chat_id=cid,
                text=caption,
                image_bytes=photo_bytes,
                username=username,
                display_name=display_name,
                preset_lat=preset_lat,
                preset_lon=preset_lon,
                preset_name=preset_name,
            )
            return

        text = str(msg.get("text") or "").strip()
        if not text:
            return

        cmd = text.split()[0].split("@")[0].lower()
        arg = text[len(text.split()[0]) :].strip()

        if cmd == "/huybaocao":
            removed = self._report_sessions.pop(cid, None) is not None
            await self._send_message(
                cid,
                "❌ Đã hủy thao tác báo cáo ngập." if removed else "Hiện không có phiên báo cáo nào đang mở.",
            )
            return

        if cmd in ("/start", "/trogiup", "/help"):
            self._report_sessions.pop(cid, None)
            welcome = "\n".join([
                "👋 <b>Chào mừng đến với BaHa-FloodGuard Bot</b>",
                "Hệ thống tra cứu tình trạng ngập hiện tại &amp; tiếp nhận báo cáo hiện trường hạ du Thủy điện Sông Ba Hạ.",
                "",
                "Bạn có thể sử dụng ngay:",
                "1️⃣ Bấm <b>📍 Gửi vị trí GPS của tôi</b> (điện thoại) hoặc dán <b>tọa độ / link Google Maps</b> (máy tính) để xem tình trạng ngập &amp; bản đồ khu vực hiện tại",
                "2️⃣ Gõ tên xã/câu hỏi (vd: <i>Hòa Thịnh có ngập không?</i>)",
                "3️⃣ Gõ <code>/baocao &lt;mô tả&gt;</code> hoặc gửi <b>ảnh hiện trường</b> để báo ngập lên WebGIS chuyên gia",
                "",
                "Lệnh khác: <code>/tongquan</code> • <code>/baocao</code> • <code>/dangky Hòa Thịnh</code> • <code>/nha</code> • <code>/huy</code>",
            ])
            await self._send_message(cid, welcome, reply_markup=build_gps_reply_keyboard())
            await self._send_message(cid, "Chọn nhanh địa điểm tra cứu:", reply_markup=build_quick_places_keyboard())
            return

        if cmd == "/tongquan":
            self._report_sessions.pop(cid, None)
            ov = await build_basin_overview_reply()
            await self._send_message(cid, ov["text"], reply_markup=ov["reply_markup"])
            return

        if cmd == "/huy":
            self._report_sessions.pop(cid, None)
            removed = ops_db.deactivate_telegram_subscription(cid)
            msg_out = (
                "🔕 Đã hủy đăng ký cảnh báo tự động cho tài khoản này. Bạn vẫn có thể hỏi tra cứu bất kỳ lúc nào."
                if removed
                else "Tài khoản này hiện chưa đăng ký nhận cảnh báo tự động."
            )
            await self._send_message(cid, msg_out)
            return

        if cmd == "/nha":
            self._report_sessions.pop(cid, None)
            sub = ops_db.get_telegram_subscription(cid)
            if not sub or not sub["is_active"]:
                await self._send_message(
                    cid,
                    "Bạn chưa đăng ký vị trí nhà nhận cảnh báo. Hãy gửi GPS hoặc gõ <code>/dangky Hòa Thịnh</code>.",
                    reply_markup=build_gps_reply_keyboard(),
                )
                return
            res = await inspect_location_two_tier(sub["latitude_deg"], sub["longitude_deg"], sub["location_name"])
            kb = res["reply_markup"]
            kb["inline_keyboard"].append([{"text": "🔕 Hủy đăng ký vị trí này", "callback_data": "unsub"}])
            await self._send_message(cid, f"🏠 <b>Vị trí đã lưu:</b> {html.escape(sub['location_name'])}\n\n{res['text']}", reply_markup=kb)
            return

        if cmd == "/dangky":
            self._report_sessions.pop(cid, None)
            if not arg:
                await self._send_message(
                    cid,
                    "Hãy gõ kèm tên xã (vd: <code>/dangky Hòa Thịnh</code>) hoặc gửi GPS rồi bấm nút <b>🔔 Đăng ký cảnh báo</b>.",
                    reply_markup=build_gps_reply_keyboard(),
                )
                return
            items = await live_weather.search_locations_nlp(arg, limit=3)
            if not items:
                await self._send_message(cid, f"Chưa tìm thấy địa điểm <b>{html.escape(arg)}</b>. Bạn hãy chọn nhanh bên dưới:", reply_markup=build_quick_places_keyboard())
                return
            top = items[0]
            self._remember_label(top["lat"], top["lon"], top["name"])
            ops_db.upsert_telegram_subscription(
                chat_id=cid,
                location_name=top["name"],
                latitude_deg=top["lat"],
                longitude_deg=top["lon"],
                in_baha_domain=bool(top.get("in_baha_domain", False)),
                username=username,
                display_name=display_name,
            )
            await self._send_message(
                cid,
                f"✅ Đã đăng ký nhận cảnh báo tự động cho <b>{html.escape(top['name'])}</b>.\n"
                "Bot sẽ tự nhắn khi có công điện xả đập/bản tin mới hoặc khi mưa dự báo vượt ngưỡng cảnh báo sớm.",
                reply_markup={"inline_keyboard": [[{"text": "🔕 Hủy đăng ký", "callback_data": "unsub"}]]},
            )
            return

        if cmd == "/ngap":
            self._report_sessions.pop(cid, None)
            if not arg:
                await self._send_message(cid, "Gõ tên xã sau <code>/ngap</code> (vd: <code>/ngap Hòa Thịnh</code>) hoặc chọn nhanh:", reply_markup=build_quick_places_keyboard())
                return
            await self._answer_place_query(cid, arg, allow_gemini=False)
            return

        if cmd == "/baocao" or text == REPORT_BUTTON_TEXT:
            if not arg or text == REPORT_BUTTON_TEXT:
                self._set_report_session(cid, {"mode": "awaiting_content"})
                await self._send_message(
                    cid,
                    "📣 <b>BÁO CÁO NGẬP LỤT / SỰ CỐ HIỆN TRƯỜNG</b>\n"
                    "Hãy gửi <b>mô tả tình trạng ngập</b> (vd: <i>Hòa Thịnh nước ngập hơn 1 mét</i>) "
                    "và/hoặc <b>ảnh chụp hiện trường</b> — mọi báo cáo sẽ được gửi trực tiếp lên WebGIS chuyên gia.\n"
                    "<i>(Gõ /huybaocao nếu muốn thoát.)</i>",
                )
                return
            self._report_sessions.pop(cid, None)
            await self._process_flood_report_input(
                chat_id=cid,
                text=arg,
                image_bytes=None,
                username=username,
                display_name=display_name,
            )
            return

        sess = self._get_report_session(cid)
        if sess is not None and not text.startswith("/"):
            if live_weather._strip_vi_accents(text) in ("huy", "huy bao cao", "thoat"):
                self._report_sessions.pop(cid, None)
                await self._send_message(cid, "❌ Đã hủy thao tác báo cáo ngập.")
                return

            mode = sess.get("mode")
            if mode == "awaiting_location":
                gps_coords = self._parse_gps_from_text(text)
                if gps_coords is not None:
                    await self._handle_gps_coordinates(cid, gps_coords[0], gps_coords[1], username, display_name)
                    return
                matches = await live_weather.search_locations_nlp(text, limit=1)
                if not matches or float(matches[0].get("score", 0.0)) < 0.50:
                    await self._send_message(
                        cid,
                        "Mình chưa tìm thấy địa điểm này. Hãy bấm <b>📍 Gửi vị trí GPS</b> (điện thoại), "
                        "dán <b>tọa độ / link Google Maps</b> (vd: <code>13.085, 109.305</code>), "
                        "hoặc nhắn rõ tên xã (vd: <i>Hòa Thịnh, Đông Hòa, Tuy Hòa</i>), hoặc gõ <code>/huybaocao</code>.",
                        reply_markup=build_gps_reply_keyboard(),
                    )
                    return
                top = matches[0]
                self._report_sessions.pop(cid, None)
                draft = self._build_draft_dict(
                    chat_id=cid,
                    lat=float(top["lat"]),
                    lon=float(top["lon"]),
                    location_name=str(top["name"]),
                    description_text=str(sess.get("raw_text") or ""),
                    image_bytes=sess.get("image_bytes"),
                    username=str(sess.get("username") or username),
                    display_name=str(sess.get("display_name") or display_name),
                )
                await self._send_or_update_draft_preview(draft)
                return

            if mode == "add_text":
                draft_id = str(sess.get("draft_id") or "")
                old_draft = self._pending_confirmations.get(draft_id)
                self._report_sessions.pop(cid, None)
                if old_draft is not None and int(old_draft.get("chat_id", -1)) == cid:
                    combined_desc = " ".join(x for x in (old_draft.get("description_text"), text) if x).strip()
                    updated = self._build_draft_dict(
                        chat_id=cid,
                        lat=float(old_draft["payload"]["latitude_deg"]),
                        lon=float(old_draft["payload"]["longitude_deg"]),
                        location_name=str(old_draft["payload"]["location_name"]),
                        description_text=combined_desc,
                        image_bytes=old_draft.get("image_bytes"),
                        username=username or str(old_draft.get("username") or ""),
                        display_name=display_name or str(old_draft.get("display_name") or ""),
                    )
                    await self._send_or_update_draft_preview(updated, draft_id=draft_id)
                    return

            self._report_sessions.pop(cid, None)
            await self._process_flood_report_input(
                chat_id=cid,
                text=text,
                image_bytes=None,
                username=username,
                display_name=display_name,
                preset_lat=sess.get("lat"),
                preset_lon=sess.get("lon"),
                preset_name=sess.get("location_name"),
            )
            return

        if not text.startswith("/"):
            gps_coords = self._parse_gps_from_text(text)
            if gps_coords is not None:
                await self._handle_gps_coordinates(cid, gps_coords[0], gps_coords[1], username, display_name)
                return

        if not text.startswith("/") and self._looks_like_flood_report(text):
            await self._process_flood_report_input(
                chat_id=cid,
                text=text,
                image_bytes=None,
                username=username,
                display_name=display_name,
            )
            return

        await self._answer_place_query(cid, text, allow_gemini=True)

    async def _answer_place_query(self, chat_id: int, query_text: str, allow_gemini: bool) -> None:
        wants_explanation = allow_gemini and re.search(
            r"\b(vi sao|tai sao|ly do|nguyen nhan|giai thich|nghia la gi)\b",
            live_weather._strip_vi_accents(query_text),
        )
        items = [] if wants_explanation else await live_weather.search_locations_nlp(query_text, limit=3)
        if items and float(items[0].get("score", 0.0)) >= 0.65:
            top = items[0]
            self._remember_label(top["lat"], top["lon"], top["name"])
            res = await inspect_location_two_tier(top["lat"], top["lon"], top["name"])
            if len(items) > 1:
                extra_btns = [
                    {"text": f"📍 {it['name'][:22]}", "callback_data": f"loc:{it['id']}"}
                    for it in items[1:3]
                    if it.get("source") == "local_nlp" and len(f"loc:{it['id']}") <= 64
                ]
                if extra_btns:
                    res["reply_markup"]["inline_keyboard"].append(extra_btns)
            await self._send_message(chat_id, res["text"], reply_markup=res["reply_markup"])
            return

        if allow_gemini:
            live_ctx = await self._build_live_context_for_gemini()
            gem_ans = await ask_gemini_fallback(query_text, live_ctx)
            if gem_ans:
                await self._send_message(
                    chat_id,
                    f"🤖 {html.escape(gem_ans)}",
                    reply_markup=build_quick_places_keyboard(),
                )
                return
            await self._send_message(
                chat_id,
                "Phần hỏi đáp AI tạm thời chưa trả lời được. Bạn vẫn có thể tra cứu khu vực "
                "bằng tên xã, gửi GPS hoặc bấm /tongquan để xem bản tin lưu vực.",
                reply_markup=build_quick_places_keyboard(),
            )
            return

        await self._send_message(
            chat_id,
            "Mình chưa nhận diện được địa điểm bạn hỏi. Hãy gõ tên xã rõ hơn (vd: <i>Hòa Thịnh, Tuy Hòa, Phú Thứ, Đông Hòa</i>), bấm nút gửi GPS, hoặc chọn nhanh bên dưới:",
            reply_markup=build_quick_places_keyboard(),
        )

    async def _handle_callback_query(self, cq: Dict[str, Any]) -> None:
        cq_id = str(cq.get("id") or "")
        data = str(cq.get("data") or "")
        msg = cq.get("message") or {}
        chat_id = (msg.get("chat") or {}).get("id")
        user = cq.get("from") or {}
        username = str(user.get("username") or "")
        display_name = " ".join(x for x in (user.get("first_name"), user.get("last_name")) if x).strip()

        if cq_id:
            try:
                await self._call_api("answerCallbackQuery", {"callback_query_id": cq_id})
            except Exception:
                pass
        if chat_id is None:
            return
        cid = int(chat_id)

        if data == "overview":
            ov = await build_basin_overview_reply()
            await self._send_message(cid, ov["text"], reply_markup=ov["reply_markup"])
            return

        if data == "unsub":
            ops_db.deactivate_telegram_subscription(cid)
            await self._send_message(cid, "🔕 Đã hủy đăng ký cảnh báo tự động.")
            return

        if data.startswith("sim:"):
            await self._send_message(
                cid,
                "ℹ️ Tính năng xem kịch bản lũ giả định đã được gỡ bỏ. "
                "Bạn hãy gửi tên xã hoặc GPS để xem tình trạng ngập hiện tại, hoặc dùng <code>/baocao</code> để báo ngập.",
            )
            return

        if data.startswith("loc:"):
            pid = data.split(":", 1)[1]
            place = get_quick_place_by_id(pid)
            if place is None:
                await self._send_message(cid, "Không tìm thấy địa điểm này.", reply_markup=build_quick_places_keyboard())
                return
            self._remember_label(place["lat"], place["lon"], place["name"])
            res = await inspect_location_two_tier(place["lat"], place["lon"], place["name"])
            await self._send_message(cid, res["text"], reply_markup=res["reply_markup"])
            return

        if data.startswith("mapz:") or data.startswith("map:"):
            parts = data.split(":")
            if len(parts) == 4:
                mode_token, lat_s, lon_s = parts[1], parts[2], parts[3]
                lat, lon = float(lat_s), float(lon_s)
                name = self._recall_label(lat, lon)
                png_bytes, caption, kb = await render_map_for_mode(lat, lon, name, mode_token)
                await self._send_photo(cid, png_bytes, "baha_flood_map.png", caption, reply_markup=kb)
            return

        if data.startswith("rep:"):
            parts = data.split(":")
            if len(parts) == 3:
                lat, lon = float(parts[1]), float(parts[2])
                loc_name = self._recall_label(lat, lon)
                self._set_report_session(
                    cid,
                    {"mode": "awaiting_content", "lat": lat, "lon": lon, "location_name": loc_name},
                )
                await self._send_message(
                    cid,
                    f"📣 <b>Báo cáo ngập tại: {html.escape(loc_name)}</b>\n"
                    "Hãy gửi <b>mô tả tình trạng ngập / tắc cống / sạt lở</b> và/hoặc <b>ảnh chụp hiện trường</b>.\n"
                    "<i>(Gõ /huybaocao nếu muốn hủy.)</i>",
                )
            return

        if data.startswith("rep_add_photo:"):
            draft_id = data.split(":", 1)[1]
            draft = self._pending_confirmations.get(draft_id)
            if draft is None or int(draft.get("chat_id", -1)) != cid:
                await self._send_message(cid, "⏳ Bản nháp báo cáo đã hết hạn. Vui lòng gửi lại /baocao.")
                return
            self._set_report_session(cid, {"mode": "add_photo", "draft_id": draft_id})
            await self._send_message(cid, "📷 Hãy gửi <b>ảnh chụp hiện trường</b> ngay bên dưới (gõ /huybaocao nếu không muốn thêm).")
            return

        if data.startswith("rep_add_text:"):
            draft_id = data.split(":", 1)[1]
            draft = self._pending_confirmations.get(draft_id)
            if draft is None or int(draft.get("chat_id", -1)) != cid:
                await self._send_message(cid, "⏳ Bản nháp báo cáo đã hết hạn. Vui lòng gửi lại /baocao.")
                return
            self._set_report_session(cid, {"mode": "add_text", "draft_id": draft_id})
            await self._send_message(cid, "📝 Hãy nhập <b>mô tả tình trạng ngập</b> (vd: <i>nước ngập hơn 1 mét, đường bị chia cắt</i>).")
            return

        if data.startswith("rep_ok:"):
            draft_id = data.split(":", 1)[1]
            draft = self._pending_confirmations.get(draft_id)
            if (
                draft is None
                or int(draft.get("chat_id", -1)) != cid
                or (time.monotonic() - float(draft.get("created_at", 0.0))) > _DRAFT_CONFIRM_TTL_S
            ):
                self._pending_confirmations.pop(draft_id, None)
                await self._send_message(cid, "⏳ Bản nháp báo cáo này đã hết hạn hoặc đã được xử lý.")
                return
            if not self._check_and_record_report_rate(cid):
                await self._send_message(
                    cid,
                    "⚠️ Bạn đã gửi nhiều báo cáo liên tiếp trong 10 phút qua. Vui lòng đợi ít phút trước khi gửi tiếp.",
                )
                return
            self._pending_confirmations.pop(draft_id, None)
            self._report_sessions.pop(cid, None)
            payload = dict(draft["payload"])
            img_bytes = draft.get("image_bytes")
            if isinstance(img_bytes, (bytes, bytearray)) and len(img_bytes) > 0:
                payload["photo_url"] = await photo_storage.save_incident_photo(bytes(img_bytes), ext="jpg")
            saved = ops_db.create_incident(payload)
            await self._send_message(cid, format_report_submitted_reply(saved))
            return

        if data.startswith("rep_no:"):
            draft_id = data.split(":", 1)[1]
            draft = self._pending_confirmations.get(draft_id)
            if draft is not None and int(draft.get("chat_id", -1)) == cid:
                self._pending_confirmations.pop(draft_id, None)
            self._report_sessions.pop(cid, None)
            await self._send_message(cid, "❌ Đã hủy bản nháp báo cáo ngập. Chưa có dữ liệu nào được gửi lên WebGIS.")
            return

        if data.startswith("sub:"):
            parts = data.split(":")
            if len(parts) == 3:
                lat, lon = float(parts[1]), float(parts[2])
                name = self._recall_label(lat, lon)
                in_dom = live_weather._in_baha_domain(lat, lon)
                ops_db.upsert_telegram_subscription(
                    chat_id=cid,
                    location_name=name,
                    latitude_deg=lat,
                    longitude_deg=lon,
                    in_baha_domain=in_dom,
                    username=username,
                    display_name=display_name,
                )
                await self._send_message(
                    cid,
                    f"✅ Đã lưu vị trí <b>{html.escape(name)}</b> để nhận cảnh báo tự động khi có công điện xả đập, bản tin khẩn hoặc mưa lớn ≥ {fmt_vi(config.TELEGRAM_EARLY_RAIN_MM, 0)} mm/24h.",
                    reply_markup={"inline_keyboard": [[{"text": "🔕 Hủy đăng ký", "callback_data": "unsub"}]]},
                )

    async def broadcast_telemetry_alert(self, telemetry: Dict[str, Any]) -> Dict[str, Any]:
        subs = ops_db.list_active_telegram_subscriptions()
        if not subs:
            return {"recipients": 0, "sent": 0, "failed": 0}
        ref_id = f"tel:{telemetry.get('id', 'manual')}"
        sent = 0
        failed = 0
        for sub in subs:
            cid = int(sub["chat_id"])
            try:
                res = await inspect_location_two_tier(
                    sub["latitude_deg"], sub["longitude_deg"], sub["location_name"]
                )
                tier = str(res["risk_tier"])
                if not self.should_send_alert(sub, "OFFICIAL_TELEMETRY", tier, ref_id):
                    continue
                await self._send_message(cid, res["text"], reply_markup=res["reply_markup"])
                ops_db.mark_telegram_alert_sent(cid, "OFFICIAL_TELEMETRY", tier, ref_id)
                sent += 1
            except TelegramBlockedError:
                ops_db.deactivate_telegram_subscription(cid)
                failed += 1
            except Exception as exc:
                logger.warning("Telemetry alert send failed for chat %s: %s", cid, exc)
                failed += 1
            await asyncio.sleep(0.05)

        summary = f"Công điện Q={fmt_vi(float(telemetry.get('discharge_rate', 0)), 0)} m³/s"
        ops_db.log_telegram_broadcast("OFFICIAL_TELEMETRY", ref_id, len(subs), sent, failed, summary)
        return {"recipients": len(subs), "sent": sent, "failed": failed}

    async def broadcast_bulletin_alert(self, bulletin: Dict[str, Any]) -> Dict[str, Any]:
        subs = ops_db.list_active_telegram_subscriptions()
        if not subs:
            return {"recipients": 0, "sent": 0, "failed": 0}
        ref_id = f"bul:{bulletin.get('id', 'manual')}"
        tier = str(bulletin.get("alert_level") or "LEVEL_2_WATCH")
        sent = 0
        failed = 0
        for sub in subs:
            cid = int(sub["chat_id"])
            if not self.should_send_alert(sub, "OFFICIAL_BULLETIN", tier, ref_id):
                continue
            try:
                home_note = ""
                if sub["in_baha_domain"]:
                    home_note = f"🏠 Vị trí theo dõi của bạn: <b>{html.escape(sub['location_name'])}</b> — bấm <code>/nha</code> để xem độ sâu ước tính tại nhà."
                text, kb = format_bulletin_alert(bulletin, home_note=home_note)
                await self._send_message(cid, text, reply_markup=kb)
                ops_db.mark_telegram_alert_sent(cid, "OFFICIAL_BULLETIN", tier, ref_id)
                sent += 1
            except TelegramBlockedError:
                ops_db.deactivate_telegram_subscription(cid)
                failed += 1
            except Exception as exc:
                logger.warning("Bulletin alert send failed for chat %s: %s", cid, exc)
                failed += 1
            await asyncio.sleep(0.05)

        summary = str(bulletin.get("title") or "Bản tin điều hành mới")
        ops_db.log_telegram_broadcast("OFFICIAL_BULLETIN", ref_id, len(subs), sent, failed, summary)
        return {"recipients": len(subs), "sent": sent, "failed": failed}

    async def check_and_notify_early_rain(self, now_utc: Optional[datetime] = None) -> Dict[str, Any]:
        subs = ops_db.list_active_telegram_subscriptions()
        if not subs:
            return {"recipients": 0, "sent": 0, "failed": 0}
        now = now_utc or datetime.now(timezone.utc)
        today_ict = now.astimezone(_ICT).date().isoformat()
        ref_id = f"rain:{today_ict}"
        sent = 0
        failed = 0
        for sub in subs:
            cid = int(sub["chat_id"])
            try:
                wx = await live_weather.get_live_weather_at(
                    sub["latitude_deg"], sub["longitude_deg"], name=sub["location_name"]
                )
                rain_next = float(wx.get("rain_next_24h_mm", 0.0))
                if rain_next < config.TELEGRAM_EARLY_RAIN_MM:
                    continue
                if not self.should_send_alert(sub, "EARLY_RAIN", "EARLY_RAIN", ref_id, now_utc=now):
                    continue
                text, kb = format_early_rain_alert(
                    sub["location_name"], sub["latitude_deg"], sub["longitude_deg"], rain_next, float(wx.get("wind_max_kmh", 0.0))
                )
                await self._send_message(cid, text, reply_markup=kb)
                ops_db.mark_telegram_alert_sent(cid, "EARLY_RAIN", "EARLY_RAIN", ref_id, sent_at=now.isoformat())
                sent += 1
            except TelegramBlockedError:
                ops_db.deactivate_telegram_subscription(cid)
                failed += 1
            except Exception as exc:
                logger.warning("Early rain alert failed for chat %s: %s", cid, exc)
                failed += 1
            await asyncio.sleep(0.05)

        if sent > 0 or failed > 0:
            ops_db.log_telegram_broadcast(
                "EARLY_RAIN",
                ref_id,
                len(subs),
                sent,
                failed,
                f"Cảnh báo sớm mưa ≥ {fmt_vi(config.TELEGRAM_EARLY_RAIN_MM, 0)} mm/24h",
            )
        return {"recipients": len(subs), "sent": sent, "failed": failed}

    def get_status(self) -> Dict[str, Any]:
        stats = ops_db.get_telegram_ops_stats()
        return {
            "configured": bool(config.TELEGRAM_BOT_TOKEN),
            "enabled": bool(config.TELEGRAM_ENABLED),
            "running": bool(self.is_running),
            "transport": "long_polling",
            "bot_username": self.bot_username,
            "last_error": self.last_error,
            "gemini_fallback_enabled": bool(config.GEMINI_API_KEY),
            "early_rain_threshold_mm": float(config.TELEGRAM_EARLY_RAIN_MM),
            "cooldown_hours": float(config.TELEGRAM_ALERT_COOLDOWN_H),
            **stats,
        }
