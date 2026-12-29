import type { UiLang } from "../i18n";
import type { TutorialPortal } from "./tutorialConfig";

interface LocalAnswerContext {
  portal: TutorialPortal;
  lang: UiLang;
  stepTitle?: string;
  liveMode?: string;
}

export function answerLocalTutorialQuestion(
  question: string,
  ctx: LocalAnswerContext
): { reply: string; suggestedFollowups: string[] } {
  const q = question.toLowerCase();
  const isEn = ctx.lang === "en";

  const suggestedFollowups = isEn
    ? ctx.portal === "dss"
      ? ["What do S0/S1/S2 mean?", "Fast AI vs LSG 2D?", "How to export a report?"]
      : ["Why is no flood layer shown?", "How to check my home?", "How to pause/resume?"]
    : ctx.portal === "dss"
      ? ["S0/S1/S2 là gì?", "AI Nhanh khác LSG 2D ra sao?", "Cách xuất báo cáo?"]
      : ["Sao chưa thấy màu ngập?", "Cách tra cứu quanh nhà?", "Tạm dừng hướng dẫn?"];

  if (/(s0|s1|s2|hạ tầng|cao tốc|expressway|ct\.01)/.test(q)) {
    return {
      reply: isEn
        ? "Think of 3 snapshots of the same floodplain: S0 is natural ground with no blocking roads, S1 adds pre-expressway roads/rail, and S2 adds the CT.01 expressway. Comparing S2 − S1 highlights extra water backed up by the expressway."
        : "Hãy hình dung 3 bức ảnh chụp cùng một vùng đồng bằng: S0 là đất tự nhiên chưa có đường chắn, S1 là khi có đường/đường sắt cũ (trước cao tốc), còn S2 là khi thêm cao tốc CT.01. So sánh S2 − S1 cho thấy phần nước dâng thêm do cao tốc.",
      suggestedFollowups,
    };
  }

  if (/(delta|Δh|dâng|backwater|extra rise)/.test(q)) {
    return {
      reply: isEn
        ? "Δh (extra rise) is the water-depth difference between two infrastructure states — like two basins receiving the same rain where one has a narrower drain. Positive Δh means deeper water; negative means relief after opening culverts."
        : "Δh (nước dâng thêm) là độ chênh mực nước giữa 2 trạng thái hạ tầng — giống như hai chậu nước cùng lượng mưa nhưng một chậu có lỗ thoát hẹp hơn. Số dương là ngập sâu hơn; số âm là đã rút nước tốt hơn.",
      suggestedFollowups,
    };
  }

  if (/(m3|m³|lưu lượng|discharge|xả đập|xả hồ)/.test(q)) {
    return {
      reply: isEn
        ? "m³/s counts how many cubic meters of water flow past a point each second (1 m³ is like a 1,000-liter rooftop water tank). A larger number means stronger water inflow into the downstream plain."
        : "m³/s là số mét khối nước chảy qua mặt cắt sông trong 1 giây (hãy hình dung 1 m³ như 1 bồn nước inox 1.000 lít). Số càng cao nghĩa là lượng nước đổ về hạ du càng lớn.",
      suggestedFollowups,
    };
  }

  if (/(sar|vệ tinh|radar|sentinel)/.test(q)) {
    return {
      reply: isEn
        ? "SAR overlays come from real Sentinel-1 radar satellites that see through storm clouds. Experts lay them over simulations to check whether the predicted flood footprint matches reality."
        : "Lớp SAR là ảnh vệ tinh radar Sentinel-1 thật, chụp xuyên qua mây bão. Chuyên gia đặt lớp này đè lên bản đồ mô phỏng để kiểm tra xem mô hình AI dự đoán có khớp với thực tế hay không.",
      suggestedFollowups,
    };
  }

  if (/(lsg|ai nhanh|fast|2d|chạy chi tiết|mô phỏng)/.test(q)) {
    return {
      reply: isEn
        ? "Fast AI estimates floods almost instantly from learned patterns (great for quick checks). LSG 2D solves physical water movement cell-by-cell like pouring water on a 3D tray — slower by a few seconds, but more detailed."
        : "AI Nhanh ước tính tức thì theo mẫu đã học (tiện thử nhanh). LSG 2D giải bài toán dòng chảy từng ô địa hình giống như rót nước lên sa bàn 3D — lâu hơn vài giây nhưng chi tiết hơn khi thay đổi cống hoặc đắp đê.",
      suggestedFollowups,
    };
  }

  if (/(màu ngập|không thấy|theo dõi nền|background|no flood|chưa có ngập)/.test(q)) {
    const modeNote =
      ctx.liveMode === "LIVE_OFFICIAL"
        ? isEn
          ? "An official dam release dispatch is currently active."
          : "Hiện đang có công điện xả đập chính thức hoạt động."
        : isEn
          ? "Right now the portal is in Background watch mode (no active dam release alert)."
          : "Hiện cổng đang ở chế độ Theo dõi nền (chưa có công điện xả đập khẩn).";
    return {
      reply: isEn
        ? `${modeNote} The Citizen Portal never shows fake flood colors — depth layers only appear during an active official release dispatch. You can still search locations, inspect terrain/water types, or open Expert mode for scenarios.`
        : `${modeNote} Cổng Người dân giữ 100% dữ liệu thật nên không vẽ màu ngập giả. Vùng ngập chỉ hiện khi có công điện xả đập chính thức; lúc bình thường bạn vẫn tìm được xã/thôn, xem loại mặt đất hoặc sang Cổng Chuyên gia để chạy kịch bản.`,
      suggestedFollowups,
    };
  }

  if (/(tìm|gps|tra cứu|quanh nhà|home|locate|search)/.test(q)) {
    return {
      reply: isEn
        ? "Open the Citizen card on the left, type a commune/village/bridge in the Search box, or click the GPS button to locate yourself. You can also tap anywhere on the map to open its safety card."
        : "Mở thẻ Tra cứu an toàn bên trái, gõ tên xã/thôn/cầu vào ô Tìm kiếm hoặc bấm nút GPS để định vị ngay vị trí của bạn. Bạn cũng có thể chạm trực tiếp lên bản đồ để xem thẻ an toàn.",
      suggestedFollowups,
    };
  }

  if (/(báo cáo|xuất|pdf|excel|geojson|chia sẻ|export|share|report)/.test(q)) {
    return {
      reply:
        ctx.portal === "dss"
          ? isEn
            ? "In Expert mode, open the three-dot menu (⋯) at the top-right to preview/print PDF reports, download Excel/GeoJSON data, or copy a share link for your exact scenario."
            : "Ở Cổng Chuyên gia, bấm nút ba chấm (⋯) góc trên-phải để xem/in báo cáo PDF, tải Excel/GeoJSON hoặc sao chép link chia sẻ đúng kịch bản đang mở."
          : isEn
            ? "In the Citizen Portal, pick a spot on the map (or via GPS) and tap the red “Report Flooding Here” button to submit a local report to operators."
            : "Ở Cổng Người dân, chọn vị trí trên bản đồ (hoặc dùng GPS) rồi bấm nút đỏ “Báo cáo ngập tại đây” để gửi thông tin ngập thực tế về bản đồ trực ban.",
      suggestedFollowups,
    };
  }

  if (/(bcr|lợi ích|chi phí|1\$|capex|cost|return)/.test(q)) {
    return {
      reply: isEn
        ? "Benefit / $1 (BCR) works like a savings ratio: 2.0× means spending $1 to build the defense saves about $2 in avoided flood damage. Brackets [p10–p90] show the low-to-high uncertainty range."
        : "Chỉ số “Lợi ích / 1$ vốn” (BCR) giống tỷ lệ tiết kiệm: 2,0× nghĩa là bỏ 1 USD xây dựng giúp giảm khoảng 2 USD thiệt hại ngập. Ngoặc vuông [p10–p90] là khoảng dao động từ thận trọng đến lạc quan.",
      suggestedFollowups,
    };
  }

  if (/(công bằng|đẩy ngập|xóm bên|risk transfer|equity|fairness)/.test(q)) {
    return {
      reply: isEn
        ? "If you widen culverts at only one bottleneck (CT.01), water drains faster from the West but can push extra flooding into the Middle zone (red negative bar). Combining early release, wider culverts, and a farmland floodway helps all zones together."
        : "Nếu chỉ mở cống ở 1 nút thắt (như CT.01), nước rút nhanh ở phía Tây nhưng lại dồn sang gây ngập thêm cho vùng Giữa (cột đỏ âm). Kết hợp cả 3 biện pháp (xả sớm + mở cống + tràn ruộng) giúp cả 3 vùng và ruộng lúa cùng giảm thiệt hại.",
      suggestedFollowups,
    };
  }

  if (/(cống|culvert|tắc rác|2%|6%|độ rộng|mở rộng)/.test(q)) {
    return {
      reply: isEn
        ? "Culvert opening % acts like a sink drain: 2% is heavily clogged with debris, 6% is the current baseline, and 12%–20% tests widened culverts. Set infrastructure to S2 in Expert mode to compare options."
        : "Độ rộng thoát nước của cống (%) giống như miệng cống thoát bồn rửa: 2% là tắc rác nặng, 6% là mức nền hiện tại, còn 12%–20% là phương án mở rộng thêm cống. Chuyển hạ tầng sang S2 để thử các mức này.",
      suggestedFollowups,
    };
  }

  if (/(dự báo|24h|1–24|1-24|trễ tin|firo|xả đón lũ|early release)/.test(q)) {
    return {
      reply: isEn
        ? "Hours 1–2 track water already released into the river (most reliable); 2–12h follow reservoir trend; 12–24h show a wider band because of weather-bulletin delay. Earlier warning (up to 42h) boosts early dam pre-release savings."
        : "Khung 1–2h là nước đang truyền trên sông (rõ nhất), 2–12h theo xu thế hồ, còn 12–24h hiển thị dải rộng hơn do độ trễ bản tin mưa quốc tế. Càng biết lũ sớm (tới 42h) thì xả đón lũ càng hiệu quả.",
      suggestedFollowups,
    };
  }

  if (/(giao thông|safe|caution|impassable|chia cắt|road|corridor)/.test(q)) {
    return {
      reply: isEn
        ? "In the Road Safety tab: SAFE (green) means passable, CAUTION (amber) means shallow water requiring care for motorbikes, and IMPASSABLE (red) means deep flood / cut off. The % column shows how much of each road is blocked."
        : "Ở thẻ An toàn giao thông: SAFE (xanh lá) đi lại được, CAUTION (vàng) ngập nhẹ xe máy cần cẩn thận, IMPASSABLE (đỏ) ngập sâu nguy hiểm bị chia cắt. Cột % cho biết tỷ lệ chiều dài tuyến bị cắt.",
      suggestedFollowups,
    };
  }

  if (/(tạm dừng|tiếp tục|pause|resume|thoát|hướng dẫn|tutorial)/.test(q)) {
    return {
      reply: isEn
        ? "Press “Pause” anytime to try the map freely — the spotlight clears and a small “Resume guide” pill stays in the corner, keeping your exact group and step even if you refresh or switch portals."
        : "Bấm “Tạm dừng” bất cứ lúc nào để tự dùng web thoải mái — lớp mờ sẽ tắt và còn thanh nhỏ “Tiếp tục hướng dẫn” ở góc màn hình. Hệ thống tự nhớ đúng nhóm và bước kể cả khi tải lại trang hoặc đổi cổng.",
      suggestedFollowups,
    };
  }

  const stepRef = ctx.stepTitle
    ? isEn
      ? ` You are currently viewing: “${ctx.stepTitle}”.`
      : ` Bạn đang ở mục: “${ctx.stepTitle}”.`
    : "";

  return {
    reply: isEn
      ? `I am answering in offline helper mode right now.${stepRef} Try clicking Next/Back/Pause above, or ask about S0/S1/S2, Δh, m³/s, SAR, Fast AI vs LSG 2D, searching near home, or exporting reports.`
      : `Hiện mình đang trả lời bằng bộ hỗ trợ ngoại tuyến.${stepRef} Bạn có thể dùng các nút Tiếp theo / Quay lại / Tạm dừng phía trên, hoặc hỏi mình về S0/S1/S2, Δh, m³/s, SAR, cách tra cứu quanh nhà, báo cáo ngập và xuất file.`,
    suggestedFollowups,
  };
}
