import type { UiLang } from "../../i18n";

export type HomeTabId = "overview" | "model" | "validation2026" | "journey" | "bots";
export type FigureCategory = "causal" | "engine_defense" | "holdout2026";

export interface Q1FigureMeta {
  id: string;
  code: string;
  category: FigureCategory;
  url: string;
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

export const Q1_FIGURES: Q1FigureMeta[] = [
  {
    id: "fig1",
    code: "Q1 Fig 1",
    category: "causal",
    url: "/static/figures/Q1_Fig1_Study_Area_DEM_RTC.png",
    title: {
      vi: "Địa hình DEM 30 m, Hạ tầng Giao thông & Mặt nạ Vệ tinh Sentinel-1A RTC",
      en: "30 m Bare-Earth DEM, Transport Corridors & Sentinel-1A RTC Mask",
    },
    shortLabel: {
      vi: "Địa hình & Hạ tầng 30 m",
      en: "30 m DEM & Corridors",
    },
    caption: {
      vi: "Hình Q1 Fig 1 · Bản đồ địa hình hạ du Sông Ba Hạ (CT.01, QL.1A, Đường sắt, trạm Củng Sơn/Phú Lâm) và ảnh radar 3 trạng thái ngày 21/11/2025.",
      en: "Fig. Q1 Fig 1 · Lower Song Ba Ha floodplain topography (CT.01, QL.1A, Railway, Cung Son/Phu Lam gauges) and 3-state Sentinel-1A RTC mask (21 Nov 2025).",
    },
    simpleNote: {
      vi: "Cho thấy 3 tuyến đường lớn chạy song song chắn ngang vùng đồng bằng thấp trước khi nước đổ ra biển.",
      en: "Shows three parallel transport embankments crossing the low-gradient delta before tidal outlets.",
    },
  },
  {
    id: "fig2",
    code: "Q1 Fig 2",
    category: "causal",
    url: "/static/figures/Q1_Fig2_Nov2025_RTC_DiD_TreeSHAP.png",
    title: {
      vi: "Kiểm định Nhân quả DiD, Placebo 2020–2021 & TreeSHAP từ Vệ tinh",
      en: "Calibrated RTC DiD vs. Pre-CT.01 Placebo & TreeSHAP Attribution",
    },
    shortLabel: {
      vi: "Kiểm định DiD & TreeSHAP",
      en: "DiD & TreeSHAP Audit",
    },
    caption: {
      vi: "Hình Q1 Fig 2 · So sánh đối chứng vùng ngập vệ tinh 2025 vs. 2020–2021 và mức đóng góp của từng yếu tố địa hình/hạ tầng.",
      en: "Fig. Q1 Fig 2 · Satellite flood-extent Difference-in-Differences with pre-construction placebos and spatial TreeSHAP attribution.",
    },
    simpleNote: {
      vi: "Không đổ lỗi cảm tính: tách bạch phần chênh ngập vốn có của địa hình/QL.1A với phần dâng thêm mới.",
      en: "Separates pre-existing terrain and QL.1A impoundment from newly introduced expressway effects.",
    },
  },
  {
    id: "fig3",
    code: "Q1 Fig 3",
    category: "causal",
    url: "/static/figures/Q1_Fig3_CT01_QL1A_3Zone_D8_Separation.png",
    title: {
      vi: "Tách riêng tác động Cao tốc CT.01 khỏi QL.1A & Địa hình (3 vùng + hướng chảy D8)",
      en: "Diagnostic Separation of CT.01 from QL.1A & Terrain (3-Zone + D8 Catchment)",
    },
    shortLabel: {
      vi: "Tách CT.01 vs QL.1A (D8)",
      en: "CT.01 vs QL.1A (D8)",
    },
    caption: {
      vi: "Hình Q1 Fig 3 · Chia 3 vùng Tây–Giữa–Đông và truy vết hướng nước chảy D8 để chứng minh rạch ròi phần ảnh hưởng của QL.1A cũ và cao tốc CT.01 mới.",
      en: "Fig. Q1 Fig 3 · West–Middle–East corridor partition, within-year spatial CV, and D8 flow-path isolation separating CT.01 from QL.1A and terrain.",
    },
    simpleNote: {
      vi: "Giống chia 3 làn thoát nước để nhìn rõ chỗ nào nước dồn ứ do quốc lộ cũ và chỗ nào do đường cao tốc mới.",
      en: "Splits the delta into 3 lanes and traces downhill flow so pre-existing QL.1A effects are not confused with CT.01.",
    },
  },
  {
    id: "fig4",
    code: "Q1 Fig 4",
    category: "causal",
    url: "/static/figures/Q1_Fig4_Upstream_SCADA_VPMC_Routing.png",
    title: {
      vi: "Truyền lũ 4 Đoạn sông VPMC từ Dữ liệu Xả đập EVN SCADA",
      en: "4-Reach VPMC Flood Routing from Official EVN SCADA Telemetry",
    },
    shortLabel: {
      vi: "Truyền lũ EVN SCADA",
      en: "EVN SCADA VPMC Routing",
    },
    caption: {
      vi: "Hình Q1 Fig 4 · Đường quá trình xả từ 2 hồ Sông Ba Hạ (16.100 m³/s) và Sông Hinh (2.756 m³/s) truyền về hợp lưu đạt đỉnh 18.133 m³/s (trễ +1,75h).",
      en: "Fig. Q1 Fig 4 · Dual-reservoir EVN SCADA releases routed through 4 compound reaches to 18,133 m³/s confluence peak (+1.75 h lag).",
    },
    simpleNote: {
      vi: "Dùng chính số liệu xả đập thật của EVN thay vì giả định, tính cả thời gian nước chảy từ đập về đồng bằng.",
      en: "Uses official EVN reservoir releases and accounts for channel travel time and attenuation.",
    },
  },
  {
    id: "fig6",
    code: "Q1 Fig 6",
    category: "engine_defense",
    url: "/static/figures/Q1_Fig6_ThreeState_Counterfactual_and_Clogging.png",
    title: {
      vi: "Đối chứng 3 Trạng thái Hạ tầng (S0 / S1 / S2) & Độ nhạy Tắc cống",
      en: "Three-State Infrastructure Counterfactuals (S0/S1/S2) & Culvert Sensitivity",
    },
    shortLabel: {
      vi: "Đối chứng S0/S1/S2 & Cống",
      en: "S0/S1/S2 & Culverts",
    },
    caption: {
      vi: "Hình Q1 Fig 6 · Tách rạch ròi mực nước khi chưa có đường (S0), trước cao tốc (S1), có cao tốc CT.01 (S2) và khi cống bị tắc rác.",
      en: "Fig. Q1 Fig 6 · Isolates natural floodplain (S0), pre-expressway roads (S1), CT.01 (S2), and culvert debris blockage.",
    },
    simpleNote: {
      vi: "Giúp người dùng trên WebGIS thấy ngay nước dâng thêm (Δh) ở đâu nếu cống hẹp hoặc bị rác chắn.",
      en: "Visualizes exactly where extra backwater rise (Δh) builds up when culverts narrow or clog.",
    },
  },
  {
    id: "fig7",
    code: "Q1 Fig 7",
    category: "engine_defense",
    url: "/static/figures/Q1_Fig7_LSG_v3_Culvert12h_CSI_VPMC_Synthesis.png",
    title: {
      vi: "Sức mạnh LSG-v3 (300 m → 150 m), Cửa sổ 12h vs. Warm-Start 125,6h",
      en: "LSG-v3 (300 m → 150 m) Fidelity, 12 h Window & 125.6 h Warm-Start",
    },
    shortLabel: {
      vi: "LSG-v3 & 12h / Warm-Start",
      en: "LSG-v3 & 12h / Warm-Start",
    },
    caption: {
      vi: "Hình Q1 Fig 7 · Tổng hợp độ chính xác mô hình LSG-v3 (NSE = 0,993; giảm 61% sai số vùng ngập cực đoan) và đối sánh cửa sổ 12h với chạy nối tiếp 125,6h.",
      en: "Fig. Q1 Fig 7 · LSG-v3 accuracy benchmark (NSE = 0.993; 61% wet-cell OOD error reduction) and harmonized 12 h vs. 125.6 h warm-start screening.",
    },
    simpleNote: {
      vi: "Chứng minh mô hình vừa chạy nhanh tức thì cho cảnh báo, vừa bám sát phương trình vật lý nước nông 2D.",
      en: "Proves real-time surrogate speed while preserving 2D shallow-water physics even in extreme floods.",
    },
  },
  {
    id: "p2_fig4",
    code: "P2 Fig 4",
    category: "engine_defense",
    url: "/static/figures/Paper2_Fig4_Economic_CBA_and_Equity.png",
    title: {
      vi: "Phân tích Chi phí – Lợi ích (CBA) & Công bằng giữa các vùng",
      en: "Economic Cost–Benefit Analysis (CBA) & Spatial Equity",
    },
    shortLabel: {
      vi: "Chi phí – Lợi ích & Công bằng",
      en: "Economic CBA & Equity",
    },
    caption: {
      vi: "Hình Paper2_Fig4 · So sánh vốn đầu tư với thiệt hại giảm được (30 năm, 10.000 lần Monte Carlo theo đường cong JRC) và mức công bằng giữa Tây–Giữa–Đông và ruộng lúa.",
      en: "Fig. Paper2_Fig4 · CAPEX vs. 30-year PV avoided damage (10,000-draw Monte Carlo using JRC Asia curves) and equity across West/Middle/East built-up and cropland.",
    },
    simpleNote: {
      vi: "Giúp cân nhắc đồng vốn hợp lý: biết phương án nào lãi cao nhất và không đẩy nước ngập sang xóm bên cạnh.",
      en: "Shows which flood-defense plans give the best return per dollar without shifting water to neighboring zones.",
    },
  },
  {
    id: "p2_fig5",
    code: "P2 Fig 5",
    category: "engine_defense",
    url: "/static/figures/Paper2_Fig5_Spatial_Decision_Map_5in1.png",
    title: {
      vi: "Bản đồ Quyết định Không gian — Giải pháp Phòng thủ 3 lớp",
      en: "3-Layer Spatial Flood-Defense Decision Map (Storm H, 125.61 h)",
    },
    shortLabel: {
      vi: "Bản đồ Giải pháp 3 lớp",
      en: "3-Layer Decision Map",
    },
    caption: {
      vi: "Hình Paper2_Fig5 · Bản đồ tổng thể vị trí nạo vét lòng sông, mở cống 4 phân đoạn CT.01 + QL.1A/Đường sắt, đoạn tràn ruộng L3 và mức giảm ngập (D08 so với nền B0 và P-07).",
      en: "Fig. Paper2_Fig5 · Master spatial layout combining calibrated riverbed (C4), targeted culvert widening (L2), and emergency floodway (L3), plus D08 vs. B0/P-07 flood-dose relief.",
    },
    simpleNote: {
      vi: "Cho thấy trực tiếp từng đoạn sông, từng cửa cống cần nâng cấp nằm ở đâu và giúp giảm ngập mạnh nhất tại khu vực nào.",
      en: "Maps exactly where riverbed, culvert, and floodway upgrades sit and where flood exposure drops most.",
    },
  },
  {
    id: "fig8",
    code: "Q1 Fig 8",
    category: "holdout2026",
    url: "/static/figures/Q1_Fig8_Holdout_2026_OutOfTime_Validation.png",
    title: {
      vi: "Kiểm chứng Độc lập Ngoài Thời gian — Trận Lũ kép Tháng 11/2026 (Khóa ≤ 2025)",
      en: "Out-of-Time Holdout Validation — Unseen Nov 2026 Double-Pulse Flood (Frozen ≤ 2025)",
    },
    shortLabel: {
      vi: "Kiểm chứng Lũ kép 11/2026",
      en: "Nov 2026 Holdout Proof",
    },
    caption: {
      vi: "Hình Q1 Fig 8 · Kiểm tra 12 tệp trọng số/lưới khóa SHA-256 từ dữ liệu ≤ 2025 trên trận lũ kép 11/2026: khớp 98,3% diện tích vùng quang (29/11), không tụt CSI so với 9 trận lịch sử, R² = 0,82–0,97 trên 3 kịch bản 2026 và bắt đúng nhịp [-1, +1, -1] tại trạm Củng Sơn.",
      en: "Fig. Q1 Fig 8 · Strict zero-leakage test of 12 SHA-256-frozen ≤ 2025 artifacts on unseen Nov 2026: 98.3% open-SAR area match (29 Nov), zero CSI collapse vs. 9 historical floods, R² = 0.82–0.97 across 3 unseen 2026 scenarios vs. 150 m physics, and exact [-1, +1, -1] Cung Son phase.",
    },
    simpleNote: {
      vi: "Bằng chứng trực quan của 'bài thi đóng đề': mô hình chưa hề thấy lũ 11/2026 nhưng vẫn khớp 98,3% diện tích ngập và đúng nhịp 2 đỉnh lũ.",
      en: "Visual proof of a fair blind test: completely frozen ≤ 2025 models still match 98.3% of unseen Nov 2026 open flood area and double-pulse timing.",
    },
  },
];

export function getFigureById(id: string): Q1FigureMeta {
  return Q1_FIGURES.find((fig) => fig.id === id) ?? Q1_FIGURES[0];
}

export const HELP_GLOSSARY: GlossaryItem[] = [
  {
    id: "window12h",
    term: { vi: "Cửa sổ 12 giờ & Chạy nối tiếp (Warm-Start)", en: "12-Hour Window & Continuous Warm-Start" },
    shortHint: { vi: "Vì sao mô hình chuẩn tính 12 giờ? Mưa lũ nhiều ngày xử lý ra sao?", en: "Why 12 h snapshots, and how are multi-day floods handled?" },
    detail: {
      vi: "Chế độ chuẩn mô phỏng một xung đỉnh lũ kéo dài 12 giờ để trả kết quả dưới 280 ms cho tra cứu nhanh. Khi gặp đợt mưa kéo dài nhiều ngày (như lũ kép 28–30/11/2026 hay 125,6 giờ năm 2025), WebGIS bật chế độ Warm-Start: lấy mực nước còn đọng của bước trước làm trạng thái đầu cho bước sau — giúp khớp tới 98,3% diện tích ngập dài ngày.",
      en: "Standard runs simulate a 12-hour peak flood pulse in under 280 ms for instant screening. For multi-day storms (e.g., Nov 2026 double pulse or 125.6 h in Nov 2025), Warm-Start carries residual floodwater continuously across steps, reaching 98.3% open-surface area match.",
    },
  },
  {
    id: "freeze2025",
    term: { vi: "Khóa trọng số ≤ 2025 (SHA-256) là gì?", en: "What is ≤ 2025 SHA-256 Weight Freezing?" },
    shortHint: { vi: "Bằng chứng mô hình dự đoán thật, không 'nhìn đáp án' lũ 2026.", en: "Proof of strict out-of-time prediction without peeking at 2026." },
    detail: {
      vi: "Giống như một bài thi đóng đề: toàn bộ 8 file trọng số AI (.pkl) và 4 lưới thủy lực (.npz) được huấn luyện chỉ từ dữ liệu 2019–2025 rồi niêm phong bằng mã băm SHA-256. Nếu sửa dù chỉ 1 byte sau khi biết lũ 11/2026, mã SHA-256 sẽ đổi hoàn toàn.",
      en: "Like a sealed exam: all 8 AI weights (.pkl) and 4 meshes (.npz) were trained strictly on 2019–2025 data and fingerprinted with SHA-256 hashes. Any post-hoc tweak would immediately alter the hash.",
    },
  },
  {
    id: "metrics",
    term: { vi: "R², NSE, F1, CSI và Δh nghĩa là gì?", en: "What do R², NSE, F1, CSI and Δh mean?" },
    shortHint: { vi: "Cách đọc nhanh các chỉ số độ chính xác trên bảng dẫn chứng.", en: "Quick guide to accuracy metrics in evidence tables." },
    detail: {
      vi: "R² và NSE càng gần 1,0 chứng tỏ AI mô phỏng càng sát bộ giải vật lý 2D 150 m (đạt 0,909–0,993). F1 và CSI đo độ trùng khớp diện tích ngập giữa mô hình và ảnh vệ tinh Sentinel-1 (CSI vùng radar thường bị tán cây/nhà che khuất nên luôn đọc song song toàn vùng & vùng quang). Δh là độ sâu nước dâng thêm khi so sánh 2 trạng thái hạ tầng.",
      en: "R² and NSE near 1.0 indicate close fidelity to the 150 m 2D physics solver (0.909–0.993). F1 and CSI measure spatial overlap with Sentinel-1 SAR (affected by canopy/urban occlusion, hence reported on both full-scene and open land). Δh is extra backwater depth between two infrastructure states.",
    },
  },
  {
    id: "culverts",
    term: { vi: "Tách riêng khẩu độ 4 phân đoạn cống", en: "Independent 4-Segment Culvert Apertures" },
    shortHint: { vi: "Tại sao không dùng 1 thanh kéo cống chung cho cả tuyến cao tốc?", en: "Why separate culvert openings per corridor segment?" },
    detail: {
      vi: "Mỗi đoạn địa hình dọc tuyến CT.01, QL.1A và đường sắt có lưu lượng cắt ngang và độ dốc khác nhau. WebGIS tách riêng 4 phân đoạn cống dọc CT.01 kèm khẩu độ QL.1A và đường sắt để thử mở rộng đúng nút thắt (như P-02/P-07), giảm ngập mạnh hơn gấp ~2 lần so với mở đều dàn trải.",
      en: "Flow concentration varies sharply along CT.01, QL.1A, and the railway. Separating 4 expressway culvert segments plus QL.1A and rail apertures enables targeted bottleneck retrofits (~2× better backwater relief than uniform widening).",
    },
  },
];

export const HOME_TABS: Array<{ id: HomeTabId; label: Record<UiLang, string> }> = [
  { id: "overview", label: { vi: "Trang chủ", en: "Home" } },
  { id: "model", label: { vi: "Độ mạnh Mô hình", en: "Model Power" } },
  { id: "validation2026", label: { vi: "Kiểm chứng Lũ 2026", en: "2026 Flood Audit" } },
  { id: "journey", label: { vi: "Quá trình Phát triển", en: "Development" } },
  { id: "bots", label: { vi: "Bot Telegram & Zalo", en: "Telegram & Zalo Bots" } },
];

export const DSS_PRESET_QUERIES = {
  nov2026: "q=2525.6&r=155&t=1.5&s=S2&b=S1&m=fast_lgbm&a=0.06&lat=13.0004",
  nov2025: "q=18133.43&r=260&t=1.9&s=S2&b=S1&m=fast_lgbm&a=0.06&lat=13.0004",
};

export const HOME_UI = {
  vi: {
    authorTag: "Tác giả: Nguyễn Võ Quyền",
    openGisNow: "Mở GIS ngay",
    liveOnline: "Trực tuyến",
    liveSyncing: "Đang đồng bộ",
    heroLine1Prefix: "DỰ BÁO",
    heroLine1Mark: "NGẬP LỤT",
    heroLine2Mark: "CHÍNH XÁC & TỨC THÌ",
    heroSub:
      "Nền tảng WebGIS thủy lực – AI hạ du Sông Ba Hạ do Nguyễn Võ Quyền xây dựng: huấn luyện trên dữ liệu ≤ 2025, kiểm chứng độc lập Lũ 11/2026 khớp 98,3%, cảnh báo tự động tới từng hộ dân qua Telegram & Zalo.",
    citizenCardTitle: "Cổng GIS Người dân (/citizen)",
    citizenCardTag: "Dễ sử dụng",
    citizenCardFoot: "Tra cứu ngập từng hộ & lộ trình sơ tán",
    citizenCardCta: "Vào Cổng Người dân",
    citizenBullets: [
      "Tra cứu độ sâu ngập quanh nhà qua GPS hoặc tên thôn xã.",
      "Cảnh báo 100% dữ liệu thật từ EVN SCADA & Open-Meteo.",
      "Gửi ảnh báo ngập hiện trường kèm tọa độ về bản đồ điều hành.",
    ],
    dssCardTitle: "Cổng GIS Chuyên gia DSS (/dss)",
    dssCardTag: "SCADA & AI",
    dssCardCta: "Vào Cổng Chuyên gia",
    try2026: "Thử Lũ 2026",
    try2025: "Thử Lũ 2025",
    dssBullets: [
      "Đối chứng hạ tầng S0/S1/S2 và tách riêng khẩu độ 4 phân đoạn cống.",
      "Bộ giải kép AI Nhanh (< 280 ms) & LSG-v3 hỗ trợ 12h / Warm-Start.",
      "Mặt cắt địa hình – mực nước và đối chiếu 6 ảnh vệ tinh Sentinel-1.",
    ],
    section2Lead: "SỨC MẠNH HỆ THỐNG WEBGIS &",
    section2Mark: "BẰNG CHỨNG THỰC NGHIỆM",
    helpTitle: "Chú thích nhanh (Help)",
    zoom300: "Phóng to 300-DPI",
    botSectionTitle: "Mạng lưới Bot Cảnh báo Cộng đồng (Live API)",
    botRefresh: "Làm mới số liệu",
    botHouseholds: "Hộ đăng ký",
    botInDomain: "trong vùng hạ du",
    botAlertsSent: "tin cảnh báo đã gửi",
    botTopAreas: "Khu vực đăng ký nhiều nhất",
    botNoAreas: "Đang cập nhật thống kê khu vực từ API.",
    botCmdLabel: "Cú pháp đăng ký nhanh:",
    botCopied: "Đã sao chép",
    qrTeleTitle: "Mã QR Telegram",
    qrZaloTitle: "Mã QR Zalo",
    qrPendingNote: "Chờ ảnh QR chính thức",
    figuresSectionTitle: "Biểu đồ & Bản đồ Kiểm chứng Kỹ thuật (300-DPI)",
    footerSourcesTitle: "Nguồn dữ liệu mở",
    footerNavTitle: "Truy cập nhanh",
    footerNote:
      "Hệ thống WebGIS dự báo ngập lụt hạ du Thủy điện Sông Ba Hạ. Kết quả phục vụ sàng lọc kỹ thuật — luôn tuân thủ lệnh Ban Chỉ huy PCTT địa phương.",
  },
  en: {
    authorTag: "Author: Nguyen Vo Quyen",
    openGisNow: "Open GIS",
    liveOnline: "Live",
    liveSyncing: "Syncing",
    heroLine1Prefix: "FLOOD",
    heroLine1Mark: "FORECASTING",
    heroLine2Mark: "FAST & VERIFIED",
    heroSub:
      "Hydraulic–AI WebGIS platform for the lower Song Ba Ha floodplain built by Nguyen Vo Quyen: trained strictly on ≤ 2025 data, independently validated on the Nov 2026 flood (98.3% area match), with live Telegram & Zalo alerts.",
    citizenCardTitle: "Citizen GIS Portal (/citizen)",
    citizenCardTag: "Public Watch",
    citizenCardFoot: "Home flood lookup & evacuation awareness",
    citizenCardCta: "Open Citizen GIS",
    citizenBullets: [
      "Check estimated flood depth around home via GPS or commune search.",
      "100% live operational telemetry from EVN SCADA & Open-Meteo.",
      "Submit geo-tagged field flood reports & photos to operations.",
    ],
    dssCardTitle: "Expert DSS Portal (/dss)",
    dssCardTag: "SCADA & AI",
    dssCardCta: "Open Expert DSS",
    try2026: "Try 2026 Flood",
    try2025: "Try 2025 Flood",
    dssBullets: [
      "Compare S0/S1/S2 infrastructure states & 4 independent culvert segments.",
      "Dual Fast-AI (< 280 ms) & LSG-v3 solver with 12 h / Warm-Start modes.",
      "Interactive terrain–water cross-sections & 6 Sentinel-1 SAR overlays.",
    ],
    section2Lead: "WEBGIS PLATFORM POWER &",
    section2Mark: "VERIFIED EVIDENCE",
    helpTitle: "Quick Guide (Help)",
    zoom300: "Zoom 300-DPI",
    botSectionTitle: "Community Alert Bot Network (Live API)",
    botRefresh: "Refresh live stats",
    botHouseholds: "Subscribers",
    botInDomain: "in lower basin",
    botAlertsSent: "alerts sent",
    botTopAreas: "Top registered communes",
    botNoAreas: "Waiting for live area distribution from API.",
    botCmdLabel: "Quick subscribe command:",
    botCopied: "Copied",
    qrTeleTitle: "Telegram QR",
    qrZaloTitle: "Zalo QR",
    qrPendingNote: "Awaiting QR image",
    figuresSectionTitle: "Technical Verification Charts & Maps (300-DPI)",
    footerSourcesTitle: "Open Data Sources",
    footerNavTitle: "Quick Access",
    footerNote:
      "Lower Song Ba Ha Flood WebGIS platform. Screening & engineering support — official civil-defense orders always govern safety.",
  },
} as const;
