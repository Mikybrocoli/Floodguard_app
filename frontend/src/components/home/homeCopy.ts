import type { UiLang } from "../../i18n";

export type HomeTabId = "overview" | "bots" | "model" | "validation2026" | "journey";

export interface ProjectFigureMeta {
  id: string;
  code: string;
  url: string;
  thumbUrl: string;
  title: Record<UiLang, string>;
  shortLabel: Record<UiLang, string>;
  caption: Record<UiLang, string>;
  simpleNote: Record<UiLang, string>;
}

export interface GlossaryItem {
  id: string;
  term: Record<UiLang, string>;
  shortHint: Record<UiLang, string>;
  detail: Record<UiLang, string>;
}

export const PROJECT_FIGURES: ProjectFigureMeta[] = [
  {
    id: "fig1",
    code: "Bản đồ 1",
    url: "/figures/Q1_Fig1_Study_Area_DEM_RTC.png",
    thumbUrl: "/figures/thumbs/Q1_Fig1_Study_Area_DEM_RTC.webp",
    title: {
      vi: "Địa hình thấp, sông ngòi và các tuyến đường lớn ở hạ du Sông Ba Hạ",
      en: "Low-lying terrain, rivers, and major roads across the lower Song Ba Ha floodplain",
    },
    shortLabel: {
      vi: "Địa hình & các tuyến đường",
      en: "Terrain & major roads",
    },
    caption: {
      vi: "Bản đồ 1 · Cao độ nền địa hình (dữ liệu mở 30 m), các trục giao thông chính (CT.01, QL.1A, đường sắt) và trạm thủy văn khu vực hạ du Sông Ba Hạ.",
      en: "Map 1 · Open 30 m ground elevation, main transport corridors (CT.01, QL.1A, railway), and local river gauges across the lower Song Ba Ha basin.",
    },
    simpleNote: {
      vi: "Ba tuyến đường lớn chạy song song ngang qua vùng đồng bằng thấp trước khi nước thoát ra biển.",
      en: "Three parallel road and rail embankments cross the flat coastal valley before water reaches the sea.",
    },
  },
  {
    id: "fig6",
    code: "Minh họa 2",
    url: "/figures/Q1_Fig6_ThreeState_Counterfactual_and_Clogging.png",
    thumbUrl: "/figures/thumbs/Q1_Fig6_ThreeState_Counterfactual_and_Clogging.webp",
    title: {
      vi: "Ảnh hưởng của nền đường và tình trạng cống thoát nước đến mức nước dâng",
      en: "How road embankments and culvert openings affect water backup",
    },
    shortLabel: {
      vi: "Cống hẹp & nước dâng phía Tây",
      en: "Culverts & water backup",
    },
    caption: {
      vi: "Minh họa 2 · So sánh khi chưa có đường, trước khi làm cao tốc và hiện nay, kèm trường hợp cống bị rác hoặc bùn cát làm hẹp khẩu độ.",
      en: "Visual 2 · Comparing natural ground, older roads, and current roads—plus what happens when culverts narrow or get clogged by debris.",
    },
    simpleNote: {
      vi: "Khi cống dưới nền đường nhỏ hoặc bị tắc, nước lũ dồn lại phía Tây trước khi kịp thoát sang phía Đông.",
      en: "When drainage culverts under a raised road are narrow or blocked, floodwater backs up on the western side.",
    },
  },
  {
    id: "fig4",
    code: "Biểu đồ 3",
    url: "/figures/Q1_Fig4_Upstream_SCADA_VPMC_Routing.png",
    thumbUrl: "/figures/thumbs/Q1_Fig4_Upstream_SCADA_VPMC_Routing.webp",
    title: {
      vi: "Theo dõi lưu lượng xả từ hồ Sông Ba Hạ và Sông Hinh về hạ du",
      en: "Tracking public dam releases from Song Ba Ha and Song Hinh downstream",
    },
    shortLabel: {
      vi: "Nước xả đập về hạ du",
      en: "Dam releases downstream",
    },
    caption: {
      vi: "Biểu đồ 3 · Tổng hợp số liệu xả lũ công khai của EVN từ hai hồ Sông Ba Hạ và Sông Hinh, ước tính thời gian nước chảy về vùng hợp lưu đồng bằng.",
      en: "Chart 3 · Combining public EVN release logs from Song Ba Ha and Song Hinh reservoirs to track how water travels into the downstream valley.",
    },
    simpleNote: {
      vi: "Giúp bà con hình dung nước từ đập không đổ tới tức thì mà mất thời gian di chuyển theo lòng sông.",
      en: "Shows that water released from upstream dams takes time to travel down the river before reaching villages.",
    },
  },
  {
    id: "fig8",
    code: "Đối chiếu 4",
    url: "/figures/Q1_Fig8_Holdout_2026_OutOfTime_Validation.png",
    thumbUrl: "/figures/thumbs/Q1_Fig8_Holdout_2026_OutOfTime_Validation.webp",
    title: {
      vi: "So sánh kết quả ước tính với ảnh vệ tinh trận lũ tháng 11/2026",
      en: "Comparing estimates against real Sentinel-1 satellite maps from Nov 2026",
    },
    shortLabel: {
      vi: "Đối chiếu lũ thật 11/2026",
      en: "Nov 2026 satellite check",
    },
    caption: {
      vi: "Đối chiếu 4 · Chạy thử mô hình đã xây dựng từ các đợt lũ cũ (2019–2025) trên trận lũ kép tháng 11/2026 rồi so sánh với ảnh radar vệ tinh Sentinel-1 và mực nước trạm Củng Sơn.",
      en: "Check 4 · Testing the model built from earlier floods (2019–2025) on the Nov 2026 storm without retraining, compared against Sentinel-1 radar imagery and the Cung Son gauge.",
    },
    simpleNote: {
      vi: "Kiểm tra xem công cụ còn ước tính sát thực tế không khi gặp một trận lũ mới chưa từng dùng để xây dựng.",
      en: "Checks whether the tool still gives useful estimates during a brand-new flood it was never trained on.",
    },
  },
];

export function getFigureById(id: string): ProjectFigureMeta {
  return PROJECT_FIGURES.find((fig) => fig.id === id) ?? PROJECT_FIGURES[0];
}

export const HELP_GLOSSARY: GlossaryItem[] = [
  {
    id: "window12h",
    term: {
      vi: "Vì sao bản đồ nhanh tính 12 giờ & xử lý mưa nhiều ngày ra sao?",
      en: "Why quick maps use a 12-hour window, and how multi-day rain works",
    },
    shortHint: {
      vi: "Hiểu cách hệ thống giữ tốc độ nhanh trên điện thoại khi lũ kéo dài.",
      en: "How the map stays fast on phones during multi-day storms.",
    },
    detail: {
      vi: "Ở chế độ tra cứu nhanh, mô hình tính một đợt lũ cao điểm kéo dài 12 giờ để điện thoại của bà con mở được bản đồ trong chưa đầy 1 giây. Khi mưa kéo dài nhiều ngày và nước chưa kịp rút hết, chế độ mô phỏng chi tiết sẽ lấy mực nước còn đọng của đợt trước làm điểm xuất phát cho đợt tiếp theo.",
      en: "For quick phone lookups, the simulator looks at a 12-hour peak flood pulse so results load in under a second. During multi-day storms when water has not drained away yet, detailed mode carries leftover floodwater forward step by step from the previous period.",
    },
  },
  {
    id: "test2026",
    term: {
      vi: "Kiểm tra trên trận lũ 11/2026 không chỉnh sửa lại mô hình",
      en: "Testing on the Nov 2026 flood without retraining",
    },
    shortHint: {
      vi: "Giống như làm một đề kiểm tra mới để đánh giá trung thực.",
      en: "Like taking a fresh exam to check how well you actually learned.",
    },
    detail: {
      vi: "Mình chỉ dùng số liệu các đợt lũ từ 2019 đến 2025 để xây dựng mô hình. Khi trận lũ tháng 11/2026 xảy ra, mình giữ nguyên mô hình cũ để chạy thử và đối chiếu với ảnh vệ tinh radar Sentinel-1. Cách làm này giúp thấy rõ cả phần ước tính sát trên đồng ruộng thoáng lẫn những chỗ còn sai số dưới tán cây hoặc mái nhà.",
      en: "I built the model using only past floods from 2019 to 2025. When the Nov 2026 storm arrived, I left the model completely unchanged and compared its output to Sentinel-1 radar satellite imagery. This gives an honest picture of what works well over open farmland and where trees or roofs obscure satellite views.",
    },
  },
  {
    id: "culverts",
    term: {
      vi: "Vì sao tách riêng khẩu độ cống theo từng đoạn đường?",
      en: "Why culvert openings are separated by road segment",
    },
    shortHint: {
      vi: "Mỗi đoạn địa hình có lượng nước đổ qua rất khác nhau.",
      en: "Different road stretches carry very different amounts of runoff.",
    },
    detail: {
      vi: "Nước lũ không chảy đều dọc theo cả tuyến đường mà thường dồn mạnh vào một số vùng trũng. Vì vậy, phần mô phỏng tách riêng các đoạn cống dọc cao tốc CT.01 cùng với QL.1A và đường sắt để người xem thấy rõ nếu một đoạn cống bị nghẽn rác thì nước sẽ dềnh lên ở khu vực nào.",
      en: "Floodwater does not push evenly along an entire highway—it funnels heavily through natural low spots. Separating culvert openings along different CT.01 stretches, QL.1A, and the railway lets users see which specific area backs up when a drain is narrow or blocked.",
    },
  },
  {
    id: "limits",
    term: {
      vi: "Giới hạn của dự án học sinh & lưu ý an toàn",
      en: "Student project limitations & safety note",
    },
    shortHint: {
      vi: "Công cụ hỗ trợ tham khảo sớm — không thay thế cơ quan chức năng.",
      en: "Early-awareness helper — never replaces official orders.",
    },
    detail: {
      vi: "Dự án sử dụng bản đồ cao độ mở độ phân giải 30 m nên chưa thể thấy chi tiết từng con hẻm nhỏ, nền nhà cao hay rãnh thoát nước xóm. Ngoài ra, ảnh vệ tinh radar dễ bị tán cây và khu dân cư che khuất. Bà con chỉ nên dùng web này để chủ động theo dõi sớm và luôn làm theo hướng dẫn sơ tán của Ban Chỉ huy PCTT địa phương.",
      en: "This project relies on free 30 m elevation maps, so it cannot capture narrow village alleys, raised house foundations, or small ditches. Radar satellites can also miss water under dense trees and roofs. Treat this site strictly as an early-reference tool and always follow official evacuation orders from local authorities.",
    },
  },
];

export const HOME_TABS: Array<{ id: HomeTabId; label: Record<UiLang, string> }> = [
  { id: "overview", label: { vi: "Trang chủ", en: "Home" } },
  { id: "bots", label: { vi: "Hỗ trợ Cộng đồng", en: "Community Alerts" } },
  { id: "model", label: { vi: "Cách Hoạt động", en: "How It Works" } },
  { id: "validation2026", label: { vi: "Kiểm tra Thực tế", en: "Real-World Testing" } },
  { id: "journey", label: { vi: "Hành trình & Thực địa", en: "My Journey" } },
];

export const DSS_PRESET_QUERIES = {
  nov2026: "q=2525.6&r=155&t=1.5&s=S2&b=S1&m=fast_lgbm&a=0.06&lat=13.0004",
  nov2025: "q=18133.43&r=260&t=1.9&s=S2&b=S1&m=fast_lgbm&a=0.06&lat=13.0004",
};

export const HOME_UI = {
  vi: {
    authorTag: "Dự án học sinh · Nguyễn Võ Quyền",
    openGisNow: "Xem Bản đồ Ngập",
    liveOnline: "Đang chạy",
    liveSyncing: "Đang cập nhật",
    heroLine1Prefix: "CẢNH BÁO NGẬP SỚM",
    heroLine1Mark: "CHO BÀ CON",
    heroLine2Mark: "HẠ DU SÔNG BA HẠ",
    citizenCardTitle: "Cổng Tra cứu cho Người dân (/citizen)",
    citizenCardTag: "Miễn phí cho bà con",
    citizenCardFoot: "Dùng điện thoại xem ngập gần nhà & báo điểm ngập",
    citizenCardCta: "Mở Cổng Người dân",
    citizenBullets: [
      "Tra cứu mức ngập ước tính quanh nhà bằng định vị GPS hoặc tên xã.",
      "Xem nhanh lưu lượng xả đập EVN và lượng mưa 24 giờ gần nhất.",
      "Gửi ảnh điểm ngập thực tế kèm vị trí để bà con cùng phòng tránh.",
    ],
    dssCardTitle: "Bản đồ Mô phỏng Kịch bản (/dss)",
    dssCardTag: "Mô phỏng",
    dssCardCta: "Mở Mô phỏng Kịch bản",
    try2026: "Thử lũ 11/2026",
    try2025: "Thử lũ 11/2025",
    dssBullets: [
      "Thử kéo thanh trượt lượng mưa, mức xả hồ và mực nước triều.",
      "Chỉnh độ thông thoáng của cống qua từng đoạn đường để xem nước dềnh.",
      "So sánh kết quả ước tính với ảnh vệ tinh trận lũ năm 2025 và 2026.",
    ],
    section2Lead: "VÌ SAO MÌNH LÀM DỰ ÁN &",
    section2Mark: "HỖ TRỢ CỘNG ĐỒNG RA SAO",
    helpTitle: "Chú thích dễ hiểu",
    zoomVisual: "Xem phóng to",
    botSectionTitle: "Cảnh báo miễn phí qua Telegram & Zalo",
    botRefresh: "Cập nhật số liệu",
    botHouseholds: "hộ đăng ký",
    botInDomain: "trong vùng hạ du",
    botAlertsSent: "tin cảnh báo đã gửi",
    botTopAreas: "Các xã đăng ký nhiều nhất",
    botNoAreas: "Đang cập nhật danh sách khu vực từ hệ thống.",
    botCmdLabel: "Nhắn thử cú pháp:",
    qrTeleTitle: "Mã QR Telegram",
    qrZaloTitle: "Mã QR Zalo",
    qrPendingNote: "Chờ ảnh QR chính thức",
    figuresSectionTitle: "Hình minh họa chính",
    footerSourcesTitle: "Dữ liệu mở sử dụng",
    footerNavTitle: "Truy cập nhanh",
    footerNote:
      "Dự án cộng đồng do học sinh Nguyễn Võ Quyền thực hiện để giúp bà con hạ du Sông Ba Hạ (Phú Yên) theo dõi ngập sớm. Thông tin chỉ mang tính tham khảo — khi có mưa lũ lớn, xin luôn tuân thủ lệnh của Ban Chỉ huy PCTT địa phương.",
  },
  en: {
    authorTag: "Student Project · Nguyen Vo Quyen",
    openGisNow: "Open Flood Map",
    liveOnline: "Live",
    liveSyncing: "Updating",
    heroLine1Prefix: "COMMUNITY FLOOD",
    heroLine1Mark: "AWARENESS",
    heroLine2Mark: "LOWER SONG BA HA",
    citizenCardTitle: "Resident Flood Map (/citizen)",
    citizenCardTag: "For Residents",
    citizenCardFoot: "Check flood risk near home & share flooded roads",
    citizenCardCta: "Open Resident Map",
    citizenBullets: [
      "Check estimated flood depth near home using phone GPS or commune name.",
      "See public EVN dam release updates and recent 24-hour rainfall in one place.",
      "Share geo-tagged photos of flooded streets so neighbors can stay safe.",
    ],
    dssCardTitle: "Flood Scenario Simulator (/dss)",
    dssCardTag: "Simulator",
    dssCardCta: "Open Simulator",
    try2026: "Try Nov 2026",
    try2025: "Try Nov 2025",
    dssBullets: [
      "Adjust rainfall, upstream dam release, and river-mouth tide sliders.",
      "Change culvert openings by road segment to see where floodwater backs up.",
      "Compare simulated maps with satellite flood imagery from 2025 and 2026.",
    ],
    section2Lead: "HOW THIS PROJECT",
    section2Mark: "SUPPORTS LOCAL FAMILIES",
    helpTitle: "Plain-English Help",
    zoomVisual: "Expand image",
    botSectionTitle: "Free Flood Alerts via Telegram & Zalo",
    botRefresh: "Refresh counts",
    botHouseholds: "subscribers",
    botInDomain: "in lower basin",
    botAlertsSent: "alerts sent",
    botTopAreas: "Top registered communes",
    botNoAreas: "Loading area summary from the bot service.",
    botCmdLabel: "Quick command:",
    qrTeleTitle: "Telegram QR",
    qrZaloTitle: "Zalo QR",
    qrPendingNote: "QR image coming soon",
    figuresSectionTitle: "Key Project Visuals",
    footerSourcesTitle: "Open Data Used",
    footerNavTitle: "Quick Links",
    footerNote:
      "A student-led community project by Nguyen Vo Quyen built to help families in the lower Song Ba Ha floodplain (Phu Yen) monitor flood risk earlier. Reference tool only—always follow official evacuation orders from local disaster-prevention authorities.",
  },
} as const;
