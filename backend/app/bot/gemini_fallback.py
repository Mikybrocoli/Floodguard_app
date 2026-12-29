"""Optional Gemini REST API fallback and WebGIS on-demand spam classifier."""

import base64
import json
import logging
import re
from typing import Any, Dict, List, Optional

import httpx

from app.core import config

logger = logging.getLogger(__name__)

_VALID_CATEGORIES = {
    "FLOOD_DEPTH",
    "CULVERT_CLOGGING",
    "ROAD_CUTOFF",
    "SLOPE_EMBANKMENT_DAMAGE",
}
_VALID_SEVERITIES = {"INFO", "WARNING", "CRITICAL"}
_VALID_CONFIDENCES = {"HIGH", "MEDIUM", "LOW"}

_SYSTEM_INSTRUCTION = (
    "Bạn là trợ lý giải thích phổ thông (trình độ lớp 12, ngắn gọn dưới 120 từ) "
    "của hệ thống cảnh báo ngập BaHa-FloodGuard (hạ du Thủy điện Sông Ba Hạ, Phú Yên). "
    "QUY TẮC AN TOÀN BẮT BUỘC: "
    "1) Chỉ dùng bối cảnh được cung cấp khi nêu tình hình địa phương. Với câu hỏi 'vì sao', "
    "được giải thích cơ chế thủy văn phổ thông bằng từ dễ hiểu và phân biệt khả năng với nguyên nhân đã xác nhận; "
    "2) TUYỆT ĐỐI KHÔNG tự bịa độ sâu ngập, mực nước, lưu lượng xả hay lệnh sơ tán; "
    "3) Nếu người dân hỏi mức ngập tại một xã/địa điểm cụ thể, hãy nhắc họ gõ trực tiếp tên xã "
    "hoặc gửi GPS để tra cứu ước tính cho khu vực. Chỉ nhắc tra cứu khi người dân hỏi mức ngập. "
    "Không khẳng định độ sâu tại từng nhà, "
    "đường đi an toàn hay nguyên nhân riêng của một địa điểm khi thiếu số liệu xác nhận."
)


def _candidate_models() -> List[str]:
    seen: List[str] = []
    for m in (config.GEMINI_MODEL, "gemini-2.5-flash", "gemini-2.5-flash-lite"):
        clean = (m or "").strip()
        if clean and clean not in seen:
            seen.append(clean)
    return seen


async def _post_gemini_generate(payload: Dict[str, Any], timeout_s: float = 15.0) -> Optional[str]:
    api_key = config.GEMINI_API_KEY
    if not api_key:
        return None
    models = _candidate_models()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout_s, connect=5.0)) as client:
            for model in models:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                resp = await client.post(url, headers={"x-goog-api-key": api_key}, json=payload)
                if resp.status_code == 404:
                    logger.warning("Gemini model not found (404): %s; trying fallback", model)
                    continue
                if resp.status_code >= 400:
                    logger.warning("Gemini request failed (model=%s, HTTP %d)", model, resp.status_code)
                    return None
                data = resp.json()
                candidates = data.get("candidates") or []
                if not candidates:
                    logger.warning("Gemini returned no candidate (model=%s)", model)
                    return None
                parts = ((candidates[0].get("content") or {}).get("parts")) or []
                text = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
                if not text:
                    logger.warning("Gemini returned no reply (model=%s, finish=%s)", model, candidates[0].get("finishReason"))
                return text or None
    except Exception as exc:
        logger.warning("Gemini request unavailable (%s)", type(exc).__name__)
    return None


async def ask_gemini_fallback(user_text: str, live_context: str) -> Optional[str]:
    payload = {
        "system_instruction": {"parts": [{"text": _SYSTEM_INSTRUCTION}]},
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": f"Bối cảnh hệ thống hiện tại:\n{live_context}\n\nCâu hỏi người dân: {user_text[:500]}"
                    }
                ],
            }
        ],
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 260},
    }
    return await _post_gemini_generate(payload, timeout_s=15.0)


_REPORT_EXTRACTION_INSTRUCTION = (
    "Bạn là bộ phân tích báo cáo sự cố ngập lụt hiện trường cho hệ thống WebGIS chuyên gia "
    "BaHa-FloodGuard (Hạ du Thủy điện Sông Ba Hạ, Phú Yên / Đắk Lắk). "
    "Nhiệm vụ: Đọc tin nhắn tiếng Việt và/hoặc ảnh chụp hiện trường của người dân, xác định xem đây có phải "
    "báo cáo sự cố ngập lụt / tắc cống / chia cắt giao thông / sạt lở hay không, rồi xuất DUY NHẤT một JSON hợp lệ.\n"
    "Các trường JSON bắt buộc:\n"
    "- is_flood_report (boolean): true nếu người dân đang phản ánh tình trạng ngập, nước tràn, tắc cống, cắt đường hoặc sạt lở thực tế. "
    "false nếu chỉ là câu hỏi thời tiết chung, tán gẫu, thử nghiệm vô nghĩa hoặc ảnh hoàn toàn không liên quan.\n"
    "- location_name (string): Tên địa điểm/xã/thôn/tuyến đường rõ ràng nhất trích được (rỗng \"\" nếu không nêu).\n"
    "- location_search_query (string): Cụm từ ngắn gọn để tra tọa độ (vd: \"Hòa Thịnh\", \"QL29\", \"Đông Hòa\"; rỗng \"\" nếu không nêu).\n"
    "- category (string): Một trong 4 giá trị: \"FLOOD_DEPTH\" (ngập nhà/đường/đồng), \"CULVERT_CLOGGING\" (tắc cống/kẹt rác), "
    "\"ROAD_CUTOFF\" (nước chảy xiết/ngập sâu cắt đường không qua được), \"SLOPE_EMBANKMENT_DAMAGE\" (sạt lở ta-luy/nứt nền/xói lở).\n"
    "- severity (string): \"INFO\" (theo dõi nhẹ <0.15m), \"WARNING\" (cảnh báo 0.15-0.49m hoặc tắc cống/sạt lở vừa), "
    "\"CRITICAL\" (khẩn cấp >=0.50m, ngập vào nhà sâu, cắt đường hoàn toàn hoặc sạt lở nguy hiểm).\n"
    "- measured_depth_m (number | null): Độ sâu ước tính theo mét trong [0.0, 15.0]. Quy đổi tự nhiên nếu người dân mô tả: "
    "mắt cá chân ~0.15, nửa bánh xe ~0.35, đầu gối ~0.50, yên xe ~0.70, ngang bụng/thắt lưng ~1.00, ngập mái ~2.50; "
    "nếu không ước lượng được từ chữ hay ảnh thì để null.\n"
    "- summary_vi (string): Câu tóm tắt ngắn gọn, khách quan bằng tiếng Việt (<=180 ký tự) cho trực ban WebGIS.\n"
    "- confidence (string): \"HIGH\", \"MEDIUM\", hoặc \"LOW\".\n"
    "- reject_reason_vi (string): Lý do ngắn gọn nếu is_flood_report=false, ngược lại để \"\"."
)


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.I)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def _normalize_report_payload(parsed: Dict[str, Any], raw_text: str) -> Dict[str, Any]:
    is_report = bool(parsed.get("is_flood_report", False))
    cat = str(parsed.get("category") or "FLOOD_DEPTH").strip().upper()
    if cat not in _VALID_CATEGORIES:
        cat = "FLOOD_DEPTH"
    sev = str(parsed.get("severity") or "WARNING").strip().upper()
    if sev not in _VALID_SEVERITIES:
        sev = "WARNING"
    conf = str(parsed.get("confidence") or "MEDIUM").strip().upper()
    if conf not in _VALID_CONFIDENCES:
        conf = "MEDIUM"

    depth_raw = parsed.get("measured_depth_m")
    depth_val: Optional[float] = None
    if depth_raw is not None and str(depth_raw).strip() != "":
        try:
            d = float(depth_raw)
            if 0.0 <= d <= 15.0:
                depth_val = round(d, 2)
        except (TypeError, ValueError):
            depth_val = None

    loc_name = str(parsed.get("location_name") or "").strip()[:160]
    loc_query = str(parsed.get("location_search_query") or loc_name).strip()[:120]
    summary_vi = str(parsed.get("summary_vi") or raw_text or "Báo cáo ngập từ người dân").strip()[:400]
    reject_reason = str(parsed.get("reject_reason_vi") or "").strip()[:240]

    return {
        "is_flood_report": is_report,
        "location_name": loc_name,
        "location_search_query": loc_query,
        "category": cat,
        "severity": sev,
        "measured_depth_m": depth_val,
        "summary_vi": summary_vi,
        "confidence": conf,
        "reject_reason_vi": reject_reason,
    }


async def extract_flood_report_with_gemini(
    user_text: str,
    location_hint: Optional[str] = None,
    image_bytes: Optional[bytes] = None,
    image_mime: str = "image/jpeg",
) -> Optional[Dict[str, Any]]:
    """Use Gemini multimodal REST API to parse citizen text/photo into structured flood incident fields."""
    if not config.GEMINI_API_KEY:
        return None
    clean_text = (user_text or "").strip()
    if not clean_text and not image_bytes:
        return None

    prompt_lines = []
    if location_hint:
        prompt_lines.append(f"Gợi ý vị trí người dùng đã chọn/gửi: {location_hint[:160]}")
    prompt_lines.append(
        f"Mô tả hiện trường của người dân: {clean_text[:800]}"
        if clean_text
        else "Người dân gửi ảnh hiện trường (không kèm mô tả chữ)."
    )
    parts: List[Dict[str, Any]] = [{"text": "\n".join(prompt_lines)}]
    if image_bytes:
        parts.append({
            "inline_data": {
                "mime_type": image_mime,
                "data": base64.b64encode(image_bytes).decode("ascii"),
            }
        })

    payload = {
        "system_instruction": {"parts": [{"text": _REPORT_EXTRACTION_INSTRUCTION}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "temperature": 0.1,
            "maxOutputTokens": 512,
            "responseMimeType": "application/json",
        },
    }
    raw_json_text = await _post_gemini_generate(payload, timeout_s=20.0)
    if not raw_json_text:
        return None
    try:
        parsed = json.loads(_strip_json_fences(raw_json_text))
        if not isinstance(parsed, dict):
            return None
        return _normalize_report_payload(parsed, clean_text)
    except (ValueError, json.JSONDecodeError) as exc:
        logger.warning("Gemini report extractor returned invalid JSON (%s)", type(exc).__name__)
        return None


_SPAM_TRIAGE_INSTRUCTION = (
    "Bạn là AI hỗ trợ trực ban WebGIS BaHa-FloodGuard (Hạ du Sông Ba Hạ, Phú Yên / Đắk Lắk) "
    "lọc báo cáo sự cố do người dân gửi lên. "
    "Hãy xem nội dung văn bản và ảnh đính kèm (nếu có), rồi trả về DUY NHẤT một JSON hợp lệ:\n"
    "- verdict (string): \"VALID\" hoặc \"SPAM\".\n"
    "  + Chọn \"VALID\" khi báo cáo phản ánh ngập lụt, nước dâng, tắc cống, ngập đường, sạt lở hoặc mưa lớn hợp lý (ảnh có nước ngập/mưa/cầu đường phù hợp hoặc mô tả hợp lý ngay cả khi ngắn gọn).\n"
    "  + Chọn \"SPAM\" khi nội dung rõ ràng là spam, tin nhắn thử nghiệm vô nghĩa ('test', 'alo', 'asdf'), chào hỏi suông, quảng cáo, chửi bới, hoặc ảnh hoàn toàn không liên quan (ảnh đồ ăn, meme, selfie, màn hình game) mâu thuẫn với báo cáo ngập.\n"
    "- reason_vi (string): Giải thích ngắn gọn <= 140 ký tự bằng tiếng Việt cho chuyên gia WebGIS."
)


async def classify_incident_spam_with_gemini(
    incident: Dict[str, Any],
    image_bytes: Optional[bytes] = None,
    image_mime: str = "image/jpeg",
) -> Optional[Dict[str, str]]:
    """On-demand multimodal spam classifier triggered from Expert WebGIS."""
    if not config.GEMINI_API_KEY:
        return None

    text_block = "\n".join([
        f"Địa điểm: {incident.get('location_name', '')}",
        f"Phân loại: {incident.get('category', '')} • Mức độ: {incident.get('severity', '')}",
        f"Độ sâu ghi nhận: {incident.get('measured_depth_m')}",
        f"Người báo cáo: {incident.get('reporter_name', '')}",
        f"Mô tả: {str(incident.get('description', ''))[:600]}",
    ])
    parts: List[Dict[str, Any]] = [{"text": text_block}]
    if image_bytes:
        parts.append({
            "inline_data": {
                "mime_type": image_mime,
                "data": base64.b64encode(image_bytes).decode("ascii"),
            }
        })

    payload = {
        "system_instruction": {"parts": [{"text": _SPAM_TRIAGE_INSTRUCTION}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "temperature": 0.1,
            "maxOutputTokens": 256,
            "responseMimeType": "application/json",
        },
    }
    raw_json_text = await _post_gemini_generate(payload, timeout_s=20.0)
    if not raw_json_text:
        return None
    try:
        parsed = json.loads(_strip_json_fences(raw_json_text))
        if not isinstance(parsed, dict):
            return None
        verdict = str(parsed.get("verdict") or "").strip().upper()
        if verdict not in ("VALID", "SPAM"):
            return None
        reason_vi = str(parsed.get("reason_vi") or "").strip()[:160] or (
            "Báo cáo phù hợp tình huống ngập/hạ tầng." if verdict == "VALID" else "Nội dung/ảnh không giống báo cáo ngập thực tế."
        )
        return {"verdict": verdict, "reason_vi": reason_vi}
    except (ValueError, json.JSONDecodeError) as exc:
        logger.warning("Gemini spam triage returned invalid JSON (%s)", type(exc).__name__)
        return None


_TUTORIAL_ASSISTANT_INSTRUCTION_VI = (
    "Bạn là Trợ lý hướng dẫn thân thiện (trình độ lớp 12, dễ hiểu, ngắn gọn dưới 140 từ) "
    "tích hợp ngay trên WebGIS BaHa-FloodGuard (hạ du Thủy điện Sông Ba Hạ, Phú Yên / Đắk Lắk). "
    "Cách trả lời: đi thẳng vào ý chính, có thể dùng 1 ví dụ đời thường ngắn gọn nếu giải thích thuật ngữ "
    "(như S0/S1/S2, Δh, m³/s, SAR, LSG 2D vs AI nhanh), chia ý ngắn rõ ràng. "
    "QUY TẮC AN TOÀN BẮT BUỘC: "
    "1) Chỉ nêu trạng thái dữ liệu từ bối cảnh được cung cấp (phân biệt rõ Cảnh báo xả đập Live với Theo dõi nền); "
    "2) TUYỆT ĐỐI KHÔNG tự bịa độ sâu ngập, lưu lượng xả, mực nước hồ hay lệnh sơ tán; "
    "3) Nếu người dùng hỏi mức ngập tại một nhà/xã cụ thể mà chưa có số liệu, hãy hướng dẫn họ dùng ô Tìm kiếm, nút GPS hoặc chạm trực tiếp lên bản đồ; "
    "4) Không tự xưng là cơ quan chức năng hay thay thế lệnh của Ban Chỉ huy PCTT."
)

_TUTORIAL_ASSISTANT_INSTRUCTION_EN = (
    "You are a friendly built-in guide assistant (plain high-school level, clear, under 140 words) "
    "for BaHa-FloodGuard WebGIS (lower Song Ba Ha hydropower floodplain, Phu Yen / Dak Lak, Vietnam). "
    "Lead with the practical answer, use a short everyday analogy if explaining technical terms "
    "(like S0/S1/S2, Δh, m³/s, SAR, LSG 2D vs Fast AI), and keep bullet points concise. "
    "MANDATORY SAFETY RULES: "
    "1) Only state live status from the provided context (clearly distinguish Live Dam Alert from Background Watch); "
    "2) NEVER invent flood depths, reservoir release rates, water levels, or evacuation orders; "
    "3) If asked about flooding at a specific house or commune without data, guide the user to Search, GPS, or clicking the map; "
    "4) Never claim to replace official disaster-management authorities."
)


async def ask_webgis_tutorial_assistant(
    user_text: str,
    *,
    portal: str,
    lang: str,
    live_context: str,
    group_title: Optional[str] = None,
    step_title: Optional[str] = None,
    step_summary: Optional[str] = None,
    ui_context: Optional[str] = None,
    history: Optional[List[Dict[str, str]]] = None,
) -> Optional[str]:
    """Answer free-text WebGIS tutorial questions via Gemini using the current UI context."""
    clean_text = (user_text or "").strip()
    if not clean_text or not config.GEMINI_API_KEY:
        return None

    is_en = (lang or "vi").strip().lower() == "en"
    instruction = _TUTORIAL_ASSISTANT_INSTRUCTION_EN if is_en else _TUTORIAL_ASSISTANT_INSTRUCTION_VI
    portal_label = (
        ("Expert DSS Portal (/dss)" if is_en else "Cổng Chuyên gia (/dss)")
        if portal == "dss"
        else ("Citizen Flood Watch Portal (/)" if is_en else "Cổng Người dân (/)")
    )

    context_lines = [
        f"Portal: {portal_label}",
        f"Live status: {live_context}",
    ]
    if group_title:
        context_lines.append(f"Current tutorial group: {group_title[:160]}")
    if step_title:
        context_lines.append(f"Current tutorial step: {step_title[:160]}")
    if step_summary:
        context_lines.append(f"Step summary: {step_summary[:400]}")
    if ui_context:
        context_lines.append(f"UI state: {ui_context[:400]}")

    contents: List[Dict[str, Any]] = []
    if history:
        for item in history[-6:]:
            role = "model" if item.get("role") == "assistant" else "user"
            text = str(item.get("text") or "").strip()[:600]
            if text:
                contents.append({"role": role, "parts": [{"text": text}]})

    user_prompt = (
        f"[Context]\n" + "\n".join(context_lines) + f"\n\n[User question]\n{clean_text[:600]}"
    )
    contents.append({"role": "user", "parts": [{"text": user_prompt}]})

    payload = {
        "system_instruction": {"parts": [{"text": instruction}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.25, "maxOutputTokens": 320},
    }
    return await _post_gemini_generate(payload, timeout_s=15.0)
