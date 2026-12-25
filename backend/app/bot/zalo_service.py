"""Embedded Zalo Bot service (Long Polling + Webhook) for BaHa-FloodGuard."""

import asyncio
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
import html
import logging
import re
import time
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set, Tuple

import httpx

from app.bot.flood_formatter import (
    ALERT_ORDER,
    RISK_ORDER,
    build_basin_overview_reply,
    fmt_vi,
    format_bulletin_alert,
    format_early_rain_alert,
    format_report_submitted_reply,
    inspect_location_two_tier,
    render_map_for_mode,
)
from app.bot.gemini_fallback import ask_gemini_fallback
from app.bot.telegram_service import TelegramBotService
from app.core import config
from app.services import live_weather, ops_db

logger = logging.getLogger(__name__)

_ICT = timezone(timedelta(hours=7))
_MAX_MESSAGE_CHARS = 1900
_SEEN_IDS_LIMIT = 512
_REPORT_RATE_WINDOW_S = 600.0
_REPORT_RATE_MAX = 8
_DEFAULT_HOA_THINH = (12.978, 109.245, "Xã Hòa Thịnh")

ApiCaller = Callable[[str, Dict[str, Any]], Awaitable[Any]]
PhotoCaller = Callable[[str, bytes, str, str], Awaitable[Any]]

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


class ZaloBotService:
    def __init__(
        self,
        api_caller: Optional[ApiCaller] = None,
        photo_caller: Optional[PhotoCaller] = None,
    ) -> None:
        self._custom_api_caller = api_caller
        self._custom_photo_caller = photo_caller
        self._client: Optional[httpx.AsyncClient] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._stop_event: Optional[asyncio.Event] = None
        self._poll_task: Optional[asyncio.Task] = None
        self._rain_task: Optional[asyncio.Task] = None
        self._bg_tasks: Set[asyncio.Task] = set()
        self._seen_message_ids: "OrderedDict[str, float]" = OrderedDict()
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

    async def _call_api(self, method: str, payload: Dict[str, Any]) -> Any:
        if self._custom_api_caller is not None:
            return await self._custom_api_caller(method, payload)
        if not config.ZALO_BOT_TOKEN:
            raise ZaloApiError(400, "Missing Zalo bot token")
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(config.ZALO_POLL_TIMEOUT_S + 15.0))
        resp = await self._client.post(self._endpoint(method), json=payload)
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
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(config.ZALO_POLL_TIMEOUT_S + 15.0))
        resp = await self._client.post(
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

    async def start(self) -> None:
        if self.is_running:
            return
        if not config.ZALO_ENABLED or not config.ZALO_BOT_TOKEN:
            self.is_running = False
            self.bot_id = None
            self.bot_username = None
            self.bot_name = None
            return
        self._loop = asyncio.get_running_loop()
        self._stop_event = asyncio.Event()
        try:
            me = await self._call_api("getMe", {})
            if isinstance(me, dict):
                self.bot_id = str(me.get("id") or "") or None
                self.bot_username = str(me.get("account_name") or "") or None
                self.bot_name = str(me.get("display_name") or "") or None
        except Exception as exc:
            self.last_error = f"{type(exc).__name__}: {exc}"
            logger.warning("Zalo bot failed to initialize: %s", self.last_error)
            self.is_running = False
            return

        self.is_running = True
        self.last_error = None
        self._poll_task = asyncio.create_task(self._poll_loop(), name="zalo-poll-loop")
        self._rain_task = asyncio.create_task(self._early_rain_watch_loop(), name="zalo-rain-watch")
        logger.info(
            "Zalo bot started in Long Polling mode (%s / %s)",
            self.bot_name or "unknown",
            self.bot_username or "unknown",
        )

    async def stop(self) -> None:
        self.is_running = False
        if self._stop_event is not None:
            self._stop_event.set()
        for task in (self._poll_task, self._rain_task):
            if task is not None:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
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
        if active_tel is None and live.get("glofas_cung_son_m3s") is not None:
            parts.append(f"Lưu lượng sông mô phỏng GloFAS Củng Sơn {fmt_vi(live['glofas_cung_son_m3s'], 0)} m³/s.")
        for st in live.get("stations", [])[:4]:
            parts.append(f"Mưa 24h tới {st['name']}: {fmt_vi(st['rain_next_24h_mm'], 1)} mm.")
        return " ".join(parts)

    @staticmethod
    def _extract_event(update: Dict[str, Any]) -> Tuple[str, str, str, str]:
        """Return (chat_id, display_name, text, message_id) from a Zalo Bot update or webhook payload."""
        root = update.get("result") if isinstance(update.get("result"), dict) else update
        msg = root.get("message") if isinstance(root.get("message"), dict) else {}
        chat = root.get("chat") if isinstance(root.get("chat"), dict) else (msg.get("chat") if isinstance(msg.get("chat"), dict) else {})
        sender = root.get("sender") if isinstance(root.get("sender"), dict) else (msg.get("from") if isinstance(msg.get("from"), dict) else {})

        chat_id = str(chat.get("id") or sender.get("id") or "").strip()
        display_name = str(sender.get("display_name") or sender.get("name") or "").strip()
        text = str(msg.get("text") or root.get("text") or "").strip()
        message_id = str(msg.get("message_id") or root.get("message_id") or "").strip()
        return chat_id, display_name, text, message_id

    @staticmethod
    def _welcome_text() -> str:
        return "\n".join([
            "👋 Chào bạn! Đây là Trợ lý cảnh báo ngập lụt BaHa-FloodGuard (Hạ du Sông Ba Hạ).",
            "",
            "Các lệnh hỗ trợ:",
            "• /ngap <địa điểm hoặc tọa độ> — Tra cứu tình trạng ngập hiện tại + ảnh bản đồ",
            "• /tongquan — Tổng quan mưa lũ & xả đập toàn lưu vực",
            "• /dangky <địa điểm hoặc tọa độ> — Đăng ký nhận cảnh báo tự động",
            "• /nha — Xem nhanh tình trạng ngập tại vị trí đã lưu",
            "• /huy — Hủy nhận cảnh báo tự động",
            "• /baocao <mô tả> — Gửi báo cáo ngập/tắc cống/sạt lở lên WebGIS",
            "• /trogiup — Xem lại hướng dẫn này",
            "",
            "Địa điểm gợi ý: Hòa Thịnh, QL.29, Phú Thứ, Cầu Đà Rằng, TP. Tuy Hòa, Đông Hòa.",
            "Bạn cũng có thể nhắn trực tiếp tên địa điểm hoặc dán tọa độ (vd: 12.978, 109.245).",
        ])

    async def _resolve_location(self, query_text: str) -> Optional[Tuple[float, float, str]]:
        gps = TelegramBotService._parse_gps_from_text(query_text)
        if gps is not None:
            return (gps[0], gps[1], f"Vị trí ({gps[0]:.4f}, {gps[1]:.4f})")
        results = await live_weather.search_locations_nlp(query_text, limit=1)
        if not results:
            return None
        top = results[0]
        return (float(top["lat"]), float(top["lon"]), str(top["name"]))

    async def _send_location_report(self, chat_id: str, lat: float, lon: float, name: str, with_map: bool = True) -> None:
        res = await inspect_location_two_tier(lat, lon, name)
        await self._send_message(chat_id, res["text"])
        if with_map:
            try:
                png_bytes, caption, _ = await render_map_for_mode(lat, lon, name, mode_token="current")
                await self._send_photo(chat_id, png_bytes, "baha_flood_map.png", caption)
            except Exception as exc:
                logger.warning("Zalo map photo send skipped for %s: %s", chat_id, exc)

    async def handle_update(self, update: Dict[str, Any]) -> None:
        if not isinstance(update, dict):
            return
        if isinstance(update.get("result"), list):
            for item in update["result"]:
                if isinstance(item, dict):
                    await self.handle_update(item)
            return

        chat_id, display_name, text, message_id = self._extract_event(update)
        if not chat_id or not text:
            return
        if not self._record_message_id(message_id):
            return

        norm = live_weather._strip_vi_accents(text).lower().strip()
        cmd = text.split(None, 1)[0].lower() if text.startswith("/") else ""
        arg = text.split(None, 1)[1].strip() if text.startswith("/") and len(text.split(None, 1)) > 1 else ""

        if cmd in ("/start", "/trogiup", "/help") or norm in ("menu", "huong dan", "tro giup", "hi", "hello", "xin chao"):
            await self._send_message(chat_id, self._welcome_text())
            return

        if cmd == "/tongquan":
            overview = await build_basin_overview_reply()
            await self._send_message(chat_id, overview["text"])
            return

        if cmd == "/huy":
            removed = ops_db.deactivate_zalo_subscription(chat_id)
            if removed:
                await self._send_message(
                    chat_id,
                    "🔕 Đã hủy đăng ký nhận cảnh báo tự động trên Zalo. Gửi /dangky <địa điểm> bất kỳ lúc nào để bật lại.",
                )
            else:
                await self._send_message(
                    chat_id,
                    "Hiện bạn chưa đăng ký nhận cảnh báo tự động. Gửi /dangky Hòa Thịnh để bắt đầu.",
                )
            return

        if cmd == "/nha":
            sub = ops_db.get_zalo_subscription(chat_id)
            if not sub or not sub.get("is_active"):
                await self._send_message(
                    chat_id,
                    "Bạn chưa lưu vị trí nhà để theo dõi. Hãy gửi: /dangky <địa điểm hoặc tọa độ> (vd: /dangky Hòa Thịnh).",
                )
                return
            await self._send_location_report(
                chat_id,
                float(sub["latitude_deg"]),
                float(sub["longitude_deg"]),
                str(sub["location_name"]),
                with_map=True,
            )
            return

        if cmd == "/dangky":
            if not arg:
                await self._send_message(
                    chat_id,
                    "Vui lòng nhập địa điểm hoặc tọa độ sau lệnh /dangky. Ví dụ: /dangky Hòa Thịnh hoặc /dangky 12.978, 109.245",
                )
                return
            loc = await self._resolve_location(arg)
            if loc is None:
                await self._send_message(
                    chat_id,
                    f"Chưa tìm thấy địa điểm '{arg}'. Bạn có thể thử: Hòa Thịnh, QL.29, Phú Thứ, Cầu Đà Rằng, TP. Tuy Hòa, Đông Hòa hoặc nhập tọa độ (lat, lon).",
                )
                return
            lat, lon, name = loc
            inspected = await inspect_location_two_tier(lat, lon, name)
            ops_db.upsert_zalo_subscription(
                chat_id=chat_id,
                location_name=name,
                latitude_deg=lat,
                longitude_deg=lon,
                in_baha_domain=bool(inspected.get("in_baha_domain", False)),
                display_name=display_name,
            )
            await self._send_message(
                chat_id,
                f"✅ Đã lưu vị trí {name} để nhận cảnh báo tự động khi có công điện xả đập, bản tin khẩn hoặc mưa lớn ≥ {fmt_vi(config.ZALO_EARLY_RAIN_MM, 0)} mm/24h.\nGửi /nha để kiểm tra lại hoặc /huy để dừng nhận tin.",
            )
            return

        if cmd == "/baocao":
            if not arg:
                await self._send_message(
                    chat_id,
                    "Vui lòng nhập mô tả sau /baocao. Ví dụ: /baocao Hòa Thịnh ngập 40cm tắc cống",
                )
                return
            if not self._check_and_record_report_rate(chat_id):
                await self._send_message(
                    chat_id,
                    "Bạn đã gửi quá nhiều báo cáo trong 10 phút gần đây. Vui lòng thử lại sau ít phút.",
                )
                return
            parsed = TelegramBotService._parse_report_locally(arg)
            gps = TelegramBotService._parse_gps_from_text(arg)
            if gps is not None:
                lat, lon, loc_name = gps[0], gps[1], f"Vị trí ({gps[0]:.4f}, {gps[1]:.4f})"
            else:
                sub = ops_db.get_zalo_subscription(chat_id)
                found = await live_weather.search_locations_nlp(arg, limit=1)
                if found:
                    lat, lon, loc_name = float(found[0]["lat"]), float(found[0]["lon"]), str(found[0]["name"])
                elif sub and sub.get("is_active"):
                    lat, lon, loc_name = float(sub["latitude_deg"]), float(sub["longitude_deg"]), str(sub["location_name"])
                else:
                    lat, lon, loc_name = _DEFAULT_HOA_THINH

            reporter = f"{display_name[:60]} (Zalo)" if display_name else "Người dân qua Zalo"
            payload = {
                "location_name": loc_name[:160],
                "latitude_deg": round(float(lat), 5),
                "longitude_deg": round(float(lon), 5),
                "category": parsed["category"],
                "severity": parsed["severity"],
                "measured_depth_m": parsed["measured_depth_m"],
                "reporter_name": reporter,
                "description": f"{arg[:800]} • [Nguồn: Zalo]"[:1000],
            }
            incident = ops_db.create_incident(payload)
            await self._send_message(chat_id, format_report_submitted_reply(incident))
            return

        if cmd == "/ngap":
            if not arg:
                await self._send_message(
                    chat_id,
                    "Vui lòng nhập địa điểm hoặc tọa độ sau /ngap. Ví dụ: /ngap Hòa Thịnh hoặc /ngap 12.978, 109.245",
                )
                return
            await self._answer_place_query(chat_id, arg, allow_gemini=True)
            return

        await self._answer_place_query(chat_id, text, allow_gemini=True)

    async def _answer_place_query(self, chat_id: str, query_text: str, allow_gemini: bool) -> None:
        loc = await self._resolve_location(query_text)
        if loc is not None:
            lat, lon, name = loc
            await self._send_location_report(chat_id, lat, lon, name, with_map=True)
            return

        if allow_gemini and config.GEMINI_API_KEY:
            ctx = await self._build_live_context_for_gemini()
            ai_ans = await ask_gemini_fallback(query_text, ctx)
            if ai_ans:
                await self._send_message(chat_id, ai_ans)
                return

        await self._send_message(
            chat_id,
            "Chưa nhận diện được địa điểm này. Bạn hãy thử gửi tên xã/phường cụ thể (vd: Hòa Thịnh, QL.29, Phú Thứ, Cầu Đà Rằng, TP. Tuy Hòa, Đông Hòa), tọa độ (vd: 12.978, 109.245), hoặc /trogiup để xem hướng dẫn.",
        )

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
                await self._send_message(cid, res["text"])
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
                text, _ = format_early_rain_alert(
                    sub["location_name"], sub["latitude_deg"], sub["longitude_deg"], rain_next, float(wx.get("wind_max_kmh", 0.0))
                )
                await self._send_message(cid, text)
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
