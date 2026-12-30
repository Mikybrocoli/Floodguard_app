export type TutorialPortal = "citizen" | "dss";

export type TutorialPanelAction =
  | "citizen_panel_open"
  | "citizen_panel_close"
  | "dss_scenario"
  | "dss_scenario_live"
  | "dss_scenario_rain4"
  | "dss_scenario_locations"
  | "dss_infra"
  | "dss_infra_engine"
  | "dss_infra_culvert"
  | "dss_infra_sandbox"
  | "dss_layers"
  | "dss_layers_sar"
  | "dss_analytics_transect"
  | "dss_analytics_roads"
  | "dss_none";

export interface LocalizedText {
  vi: string;
  en: string;
}

export interface TutorialStep {
  id: string;
  targetId: string;
  fallbackTargetId?: string;
  panelAction?: TutorialPanelAction;
  title: LocalizedText;
  body: LocalizedText;
  tip?: LocalizedText;
}

export interface TutorialGroup {
  id: string;
  title: LocalizedText;
  shortDesc: LocalizedText;
  steps: TutorialStep[];
}

const CITIZEN_GROUPS: TutorialGroup[] = [
  {
    id: "citizen_overview",
    title: {
      vi: "Xem tình hình & cảnh báo chung",
      en: "Overview & Flood Alerts",
    },
    shortDesc: {
      vi: "Đọc trạng thái hiện tại, bật chuông cảnh báo và xem lưu lượng xả hồ.",
      en: "Check current live status, alert bell, and EVN reservoir releases.",
    },
    steps: [
      {
        id: "citizen_status",
        targetId: "citizen-status-badge",
        title: {
          vi: "Trạng thái dữ liệu hiện tại",
          en: "Current Live Status",
        },
        body: {
          vi: "Nhãn này cho biết hệ thống đang ở chế độ “Theo dõi nền” (bình thường) hay “Cảnh báo xả đập Live” (có công điện chính thức). Web luôn giữ 100% dữ liệu thật — không vẽ cảnh báo hay màu ngập giả.",
          en: "This badge shows whether the site is in “Background watch” (normal) or “Live Dam Alert” (an official reservoir release dispatch is active). The portal keeps 100% real data — never faking flood colors or alerts.",
        },
        tip: {
          vi: "Thử nhìn màu chấm tròn: xám là theo dõi bình thường, đỏ là đang có xả lũ khẩn cấp.",
          en: "Gray dot means normal monitoring; red dot means an active official dam release.",
        },
      },
      {
        id: "citizen_alerts",
        targetId: "citizen-alerts-btn",
        title: {
          vi: "Chuông cảnh báo & âm thanh",
          en: "Alert Bell & Sound",
        },
        body: {
          vi: "Bấm vào biểu tượng chuông để xem các bản tin xả đập, cảnh báo trạm đo và sự cố nghiêm trọng đang mở. Bên trong có nút bật/tắt âm thanh báo động khi có cảnh báo mới.",
          en: "Tap the bell to inspect active reservoir dispatches, official bulletins, station alerts, and critical incidents. Inside, you can toggle a chime sound for new warnings.",
        },
        tip: {
          vi: "Bạn có thể bấm thử chuông ngay bây giờ, sau đó nhấn “Tiếp theo”.",
          en: "Feel free to click the bell right now, then press “Next”.",
        },
      },
      {
        id: "citizen_evn",
        targetId: "citizen-evn-card",
        fallbackTargetId: "citizen-panel",
        panelAction: "citizen_panel_open",
        title: {
          vi: "Lưu lượng xả hồ chứa (EVN)",
          en: "EVN Reservoir Release",
        },
        body: {
          vi: "Thẻ này hiển thị tổng lưu lượng nước xả từ hồ Sông Ba Hạ và Sông Hinh (m³/s — 1 m³ giống 1 bồn nước 1.000 lít). Khi có dữ liệu trực tiếp, bạn bấm “Xem biểu đồ 72h” để theo dõi xu hướng tăng hay giảm.",
          en: "This card shows combined water released from Song Ba Ha and Song Hinh dams (m³/s — think of 1 m³ as a 1,000-liter rooftop tank). When live data is loaded, tap “72h Chart” to see whether discharge is rising or falling.",
        },
        tip: {
          vi: "Nếu lúc này nguồn EVN tạm gián đoạn, thẻ sẽ tự ẩn cho đến khi có số liệu thật.",
          en: "If EVN data is temporarily unavailable, this card stays hidden until live readings arrive.",
        },
      },
      {
        id: "citizen_prefs",
        targetId: "citizen-header-prefs",
        title: {
          vi: "Làm mới, ngôn ngữ & Sáng/Tối",
          en: "Refresh, Language & Theme",
        },
        body: {
          vi: "Tại đây bạn có thể bấm nút mũi tên xoay để tải lại dữ liệu mới nhất, đổi ngôn ngữ Việt/Anh (VI/EN) hoặc chuyển giao diện Sáng/Tối cho dễ nhìn ngoài trời hay ban đêm.",
          en: "Use these buttons to refresh live readings, switch between Vietnamese and English (VI/EN), or toggle Light/Dark mode for daytime or nighttime readability.",
        },
      },
    ],
  },
  {
    id: "citizen_lookup",
    title: {
      vi: "Tra cứu mức ngập quanh nhà",
      en: "Check Flood Risk Near Home",
    },
    shortDesc: {
      vi: "Tìm xã/thôn, định vị GPS, chạm bản đồ và đổi bản đồ nền.",
      en: "Search places, locate with GPS, tap the map, and switch basemaps.",
    },
    steps: [
      {
        id: "citizen_search_gps",
        targetId: "citizen-search-gps",
        panelAction: "citizen_panel_open",
        title: {
          vi: "Tìm địa danh hoặc dùng GPS",
          en: "Search Place or Use GPS",
        },
        body: {
          vi: "Gõ tên xã, thôn, cầu hoặc Quốc lộ vào ô tìm kiếm để bản đồ bay thẳng tới đó. Hoặc bấm biểu tượng định vị bên cạnh để lấy vị trí hiện tại của bạn.",
          en: "Type a commune, village, bridge, or highway name to fly directly to it, or tap the GPS icon next to the search box to jump to your current location.",
        },
        tip: {
          vi: "Nếu trình duyệt hỏi quyền vị trí, hãy chọn “Cho phép” để dùng nút GPS.",
          en: "Allow location permission in your browser if you want to use GPS.",
        },
      },
      {
        id: "citizen_map_inspect",
        targetId: "citizen-map-stage",
        panelAction: "citizen_panel_open",
        title: {
          vi: "Chạm bản đồ để xem thẻ an toàn",
          en: "Tap the Map for Safety Details",
        },
        body: {
          vi: "Bạn có thể chạm bất kỳ điểm nào trên bản đồ để mở thẻ an toàn. Khi có công điện xả đập (Live), thẻ sẽ hiện độ sâu ngập (m), nước dâng thêm và lời khuyên. Lúc bình thường (Theo dõi nền), web chỉ hiển thị loại mặt đất/sông để tránh gây hiểu nhầm.",
          en: "Tap anywhere on the map to open a point safety card. During an official Live dam release, it displays modeled flood depth (m), extra rise, and advice. During Background watch, it only shows terrain/water type so nothing is misleading.",
        },
        tip: {
          vi: "Bạn cũng có thể bấm trực tiếp vào biểu tượng các trạm đo trên bản đồ để xem biểu đồ.",
          en: "You can also click station markers on the map to view their time-series charts.",
        },
      },
      {
        id: "citizen_basemaps",
        targetId: "map-basemaps",
        fallbackTargetId: "citizen-map-stage",
        title: {
          vi: "Đổi nền bản đồ & phóng to/thu nhỏ",
          en: "Basemaps & Map Controls",
        },
        body: {
          vi: "Chuyển qua lại giữa nền Tối, Vệ tinh (dễ nhận ra nhà cửa, ruộng lúa) và Địa hình. Các nút dấu +, − và quay lại góc nhìn toàn cảnh nằm ở cạnh phải bản đồ.",
          en: "Switch between Dark, Satellite (great for spotting homes and fields), and Topo maps. Zoom (+/−) and Reset view buttons sit along the edge of the map.",
        },
      },
    ],
  },
  {
    id: "citizen_report",
    title: {
      vi: "Báo cáo ngập cộng đồng & Chuyển cổng",
      en: "Community Reports & Expert Portal",
    },
    shortDesc: {
      vi: "Gửi thông tin ngập thực tế tại chỗ và mở cổng mô phỏng chuyên sâu.",
      en: "Submit local flood reports and switch to the Expert DSS portal.",
    },
    steps: [
      {
        id: "citizen_report_form",
        targetId: "citizen-report-section",
        panelAction: "citizen_panel_open",
        title: {
          vi: "Gửi báo cáo ngập tại đây",
          en: "Report Flooding Here",
        },
        body: {
          vi: "Nếu quanh bạn đang ngập, hãy chạm vị trí đó trên bản đồ (hoặc dùng GPS), rồi bấm nút đỏ “Báo cáo ngập tại đây” để ghi tên địa điểm, độ sâu ước tính và mô tả gửi về bản đồ trực ban.",
          en: "If flooding is occurring nearby, select the spot on the map (or via GPS), then tap the red “Report Flooding Here” button to share location name, estimated depth, and condition with operators.",
        },
        tip: {
          vi: "Mẹo ước lượng nhanh: mắt cá chân ~0,15 m · đầu gối ~0,5 m · ngang thắt lưng ~1,0 m.",
          en: "Quick rule of thumb: ankle ~0.15 m · knee ~0.5 m · waist ~1.0 m.",
        },
      },
      {
        id: "citizen_switch_dss",
        targetId: "citizen-expert-btn",
        title: {
          vi: "Chuyển sang Cổng Chuyên gia",
          en: "Switch to Expert Mode",
        },
        body: {
          vi: "Khi muốn chạy thử kịch bản xả lũ giả định, so sánh ảnh vệ tinh Sentinel-1 hoặc thử phương án mở rộng cống giảm ngập, bấm nút “Chế độ chuyên gia”. Cổng đó cũng có hướng dẫn riêng!",
          en: "When you want to simulate custom flood scenarios, compare Sentinel-1 satellite maps, or explore culvert retrofits, tap “Expert mode”. It has its own guided tutorial too!",
        },
      },
    ],
  },
];

const DSS_GROUPS: TutorialGroup[] = [
  {
    id: "dss_header",
    title: {
      vi: "Đọc thanh Chỉ số & Cảnh báo",
      en: "KPI Header & Alerts",
    },
    shortDesc: {
      vi: "Hiểu 4 cấp cảnh báo, 6 chỉ số tổng quan và chế độ tự động Live.",
      en: "Read alert tiers, 6 core metrics, and Auto-Live updates.",
    },
    steps: [
      {
        id: "dss_kpi",
        targetId: "dss-kpi-summary",
        panelAction: "dss_none",
        title: {
          vi: "Cấp cảnh báo & 6 chỉ số chính",
          en: "Alert Level & 6 Key Metrics",
        },
        body: {
          vi: "Thanh giữa hiển thị cấp cảnh báo (từ Cấp 1 Bình thường đến Cấp 4 Khẩn cấp) cùng 3 con số nhanh: diện tích ngập đất liền, nước dâng thêm phía Tây và % đường ngập sâu. Bấm mũi tên nhỏ ở cuối để mở đủ 6 chỉ số chi tiết.",
          en: "The center bar shows the flood alert tier (Level 1 Normal to Level 4 Emergency) and 3 headline KPIs: flooded land area, west-side extra rise, and impassable roads. Click the chevron to expand all 6 detailed metrics.",
        },
      },
      {
        id: "dss_autolive",
        targetId: "dss-autolive-btn",
        panelAction: "dss_none",
        title: {
          vi: "Tự động cập nhật Live / Tạm dừng để thử kịch bản",
          en: "Auto-Live Toggle",
        },
        body: {
          vi: "Khi nút này sáng xanh lá (Live), web tự kéo số liệu xả đập và thời tiết thật. Khi bạn kéo thanh thử kịch bản riêng, hệ thống chuyển sang chế độ thủ công để bạn tự do so sánh.",
          en: "When green (Auto-Live), the workspace tracks real dam release and weather feeds. Changing sliders switches to manual mode so you can freely run “what-if” scenarios.",
        },
      },
      {
        id: "dss_alerts",
        targetId: "dss-alerts-btn",
        panelAction: "dss_none",
        title: {
          vi: "Chuông cảnh báo trực ban",
          en: "Operations Alert Bell",
        },
        body: {
          vi: "Tổng hợp công điện xả đập đang bật, bản tin điều hành, báo cáo nghiêm trọng từ hiện trường và cảnh báo trạm đo, kèm nút bật/tắt âm thanh cảnh báo.",
          en: "Collects active dam dispatches, bulletins, critical incident reports, and station warnings, with an optional chime toggle.",
        },
      },
      {
        id: "dss_to_citizen",
        targetId: "dss-citizen-btn",
        panelAction: "dss_none",
        title: {
          vi: "Quay lại Cổng Người dân",
          en: "Return to Citizen Portal",
        },
        body: {
          vi: "Bấm nút “Người dân” bất cứ lúc nào để trở về giao diện tối giản cho cộng đồng (/). Tiến độ hướng dẫn ở cả hai cổng được lưu riêng biệt.",
          en: "Tap this button anytime to return to the simplified Citizen Portal (/). Tutorial progress is saved separately for each portal.",
        },
      },
    ],
  },
  {
    id: "dss_scenario",
    title: {
      vi: "Kịch bản Lũ, Thời tiết & Lịch sử ngập",
      en: "Flood Scenarios, Weather & History",
    },
    shortDesc: {
      vi: "Kịch bản mẫu, thông số lũ, dự báo dòng chảy, mưa 4 vùng và lịch sử theo ngày.",
      en: "Presets, hydrology sliders, live river forecast, 4-zone rain, and history replay.",
    },
    steps: [
      {
        id: "dss_presets",
        targetId: "dss-scenario-presets",
        fallbackTargetId: "dss-scenario-panel",
        panelAction: "dss_scenario",
        title: {
          vi: "Chọn nhanh kịch bản mẫu",
          en: "Preset Flood Scenarios",
        },
        body: {
          vi: "Thay vì tự chỉnh từng con số, bạn chọn sẵn một trận lũ tiêu biểu trong danh sách (ví dụ đại hồng thủy 11/2025). Hệ thống sẽ tự điền lưu lượng xả, mưa và triều tương ứng.",
          en: "Pick a pre-built flood event from the dropdown (such as the historic November 2025 superflood) to instantly populate discharge, rainfall, and tide inputs.",
        },
      },
      {
        id: "dss_sliders",
        targetId: "dss-scenario-sliders",
        fallbackTargetId: "dss-scenario-panel",
        panelAction: "dss_scenario",
        title: {
          vi: "Thanh kéo xả đập, mưa 24h & thủy triều",
          en: "Discharge, Rainfall & Tide Sliders",
        },
        body: {
          vi: "Kéo 3 thanh này để thử câu hỏi “nếu xả lớn hơn hoặc mưa to hơn thì ngập ra sao?”. Sau khi chỉnh ở chế độ thủ công, bấm nút “Chạy nhanh” (AI) hoặc “Chạy chi tiết” (mô phỏng dòng chảy 2D) ngay trên đầu bảng.",
          en: "Drag these 3 sliders to test “what if discharge or rain increases?”. In manual mode, press “Run fast” (AI surrogate) or “Run detailed” (2D physics flow) in the panel header.",
        },
        tip: {
          vi: "AI Nhanh chạy trong tích tắc để xem xu hướng; LSG 2D chậm hơn vài giây nhưng tính dòng chảy chi tiết hơn.",
          en: "Fast AI gives rapid estimates; LSG 2D takes a few extra seconds to solve physical flow cell-by-cell.",
        },
      },
      {
        id: "dss_live_weather",
        targetId: "dss-scenario-live-weather",
        fallbackTargetId: "dss-scenario-panel",
        panelAction: "dss_scenario_live",
        title: {
          vi: "Dự báo thời tiết & dòng chảy trực tiếp",
          en: "Live Weather & River Flow Forecast",
        },
        body: {
          vi: "Mình vừa mở sẵn mục này cho bạn! Tại đây xem được số liệu xả hồ Sông Ba Hạ & Sông Hinh (từ EVN), cách tính truyền lũ 4 đoạn sông, lượng mưa 24h qua / 24h tới của 8 tiểu vùng và chọn trạm để bấm “Áp dụng số liệu thực tế” vào mô hình.",
          en: "This section just expanded for you. It shows live EVN releases for Song Ba Ha & Song Hinh, 4-reach river routing, past/next 24h rain across 8 subzones, and a button to apply live readings directly to the model.",
        },
        tip: {
          vi: "Khi nguồn EVN bị gián đoạn, hệ thống ghi rõ nhãn ước tính dự phòng (0,96×) thay vì giấu nguồn.",
          en: "When EVN telemetry is offline, the badge clearly marks fallback routing (0.96×).",
        },
      },
      {
        id: "dss_rain_4zone",
        targetId: "dss-scenario-4zone-rain",
        fallbackTargetId: "dss-scenario-panel",
        panelAction: "dss_scenario_rain4",
        title: {
          vi: "Mưa riêng 4 vùng hạ du",
          en: "4-Zone Downstream Rainfall",
        },
        body: {
          vi: "Thực tế ít khi mưa đều tăm tắp trên cả đồng bằng. Bật tùy chọn này để mô hình dùng 4 mức mưa riêng cho từng vùng hạ du (tự động chuyển sang chế độ Chi tiết 2D để tính sát hơn).",
          en: "Real storms rarely fall evenly across the whole plain. Enable this option to feed 4 distinct downstream rain values into the model (it auto-switches to Detailed 2D mode).",
        },
      },
      {
        id: "dss_locations",
        targetId: "dss-scenario-locations",
        fallbackTargetId: "dss-scenario-panel",
        panelAction: "dss_scenario_locations",
        title: {
          vi: "Địa điểm trọng điểm & Lịch sử ngập theo ngày",
          en: "Key Locations & Daily Flood History",
        },
        body: {
          vi: "Dùng ô chọn địa điểm để bản đồ bay ngay tới các điểm nóng (Hòa Thịnh, QL.1A, cầu...). Bên dưới là nút mở bảng Lịch sử ngập theo ngày (từ năm 2017+) để phát lại diễn biến lũ các ngày cũ.",
          en: "Use the dropdown to fly directly to critical hotspots (Hoa Thinh, QL.1A, bridges). Below it, open Daily Flood History (2017+) to replay past flood days on the map.",
        },
      },
    ],
  },
  {
    id: "dss_infra",
    title: {
      vi: "Hạ tầng, Chế độ tính toán & Độ rộng cống",
      en: "Infrastructure, Solver & Culverts",
    },
    shortDesc: {
      vi: "So sánh S0/S1/S2, AI Nhanh/LSG 2D, độ mở cống và vẽ đê.",
      en: "S0/S1/S2 states, solver/baseline, culvert width, and custom dikes.",
    },
    steps: [
      {
        id: "dss_infra_states",
        targetId: "dss-infra-states",
        fallbackTargetId: "dss-infra-panel",
        panelAction: "dss_infra",
        title: {
          vi: "3 trạng thái hạ tầng: S0 / S1 / S2",
          en: "3 Infrastructure States: S0 / S1 / S2",
        },
        body: {
          vi: "Hãy hình dung 3 bức ảnh chụp cùng một vùng đất: S0 là tự nhiên chưa có đường chắn, S1 là khi có đường/đường sắt cũ (trước cao tốc), và S2 là khi thêm cao tốc CT.01. Đổi giữa các mức này để thấy hạ tầng ảnh hưởng đến đường thoát nước ra sao.",
          en: "Picture 3 snapshots of the same floodplain: S0 is natural ground, S1 adds pre-expressway roads/rail, and S2 adds the CT.01 expressway. Switching reveals how embankments alter drainage.",
        },
      },
      {
        id: "dss_infra_engine",
        targetId: "dss-infra-engine",
        fallbackTargetId: "dss-infra-panel",
        panelAction: "dss_infra_engine",
        title: {
          vi: "Chế độ tính toán & Mốc so sánh ΔH",
          en: "Solver Mode & Comparison Baseline",
        },
        body: {
          vi: "“Nhanh (AI)” ước tính tức thì theo mẫu đã học; “Chi tiết (LSG 2D)” giải dòng chảy từng ô địa hình (tự bật khi đổi cống, mưa 4 vùng hay vẽ đê). Bên dưới chọn mốc so sánh ΔH: so với S1 để tách riêng tác động cao tốc CT.01, so với S0 để xem tổng ảnh hưởng đường sá, hoặc so với S2 để đo mức giảm ngập khi cải tạo cống.",
          en: "“Fast AI” estimates rapidly from learned patterns; “Detailed 2D” solves physical flow cell-by-cell (auto-enabled for culvert, 4-zone rain, or custom-barrier runs). Below it, choose your ΔH baseline: S1 isolates CT.01, S0 compares to natural ground, and S2 measures relief from retrofits.",
        },
      },
      {
        id: "dss_infra_culvert",
        targetId: "dss-infra-culvert",
        fallbackTargetId: "dss-infra-panel",
        panelAction: "dss_infra_culvert",
        title: {
          vi: "Độ rộng thoát nước của cống (%)",
          en: "Culvert Opening Width (%)",
        },
        body: {
          vi: "Giống như lỗ thoát nước bồn rửa: 2% là cống bị tắc rác nặng, 6% là mức thiết kế nền hiện tại, còn 12%–20% là khi mở rộng thêm cống thoát lũ. Bạn cũng có thể chọn “Số đo thực địa” nếu các mốc cống đã được xác thực.",
          en: "Think of it like a sink drain: 2% simulates heavy debris clogging, 6% is the current baseline opening, and 12%–20% tests widened culverts. When verified field measurements exist, you can also pick the Field Verified profile.",
        },
        tip: {
          vi: "Lưu ý: tùy chọn đổi độ rộng cống khả dụng khi trạng thái hạ tầng đang ở S2.",
          en: "Note: culvert aperture presets activate when infrastructure state is set to S2.",
        },
      },
      {
        id: "dss_infra_sandbox",
        targetId: "dss-infra-sandbox",
        fallbackTargetId: "dss-infra-panel",
        panelAction: "dss_infra_sandbox",
        title: {
          vi: "Tự vẽ công trình cản lũ trên bản đồ",
          en: "Custom Barrier Sandbox",
        },
        body: {
          vi: "Vẽ thử tối đa 5 tuyến đê/đường mới ngay trên bản đồ, chỉnh độ cao đắp và tỷ lệ cống thoát nước, rồi xem nước dâng thêm (Δh) ở phía thượng lưu.",
          en: "Sketch up to 5 hypothetical embankments directly on the map, set crest height and culvert opening, and inspect resulting upstream backwater (Δh).",
        },
      },
    ],
  },
  {
    id: "dss_layers",
    title: {
      vi: "Lớp Bản đồ & Ảnh vệ tinh SAR",
      en: "Map Layers & SAR Imagery",
    },
    shortDesc: {
      vi: "Chuyển lớp độ sâu/Δh/thời gian ngập, độ mờ và phủ ảnh radar Sentinel-1.",
      en: "Toggle depth/Δh/duration overlays, opacity, vectors, and Sentinel-1 radar.",
    },
    steps: [
      {
        id: "dss_overlays",
        targetId: "dss-layers-overlays",
        fallbackTargetId: "dss-layers-panel",
        panelAction: "dss_layers",
        title: {
          vi: "Các lớp bản đồ lũ & độ mờ",
          en: "Flood Overlays & Vector Layers",
        },
        body: {
          vi: "Chuyển giữa 3 lớp chính: Độ sâu ngập, Nước dâng thêm (Δh) và Thời gian ngập. Kéo thanh độ mờ để soi rõ đường/nhà bên dưới và bật tắt mốc khảo sát, đường bị ngập, cống, sự cố, trạm đo hay ranh giới hành chính.",
          en: "Switch between Flood Depth, Extra Rise (Δh), and Flood Duration. Adjust opacity to see underlying roads/houses and toggle checkpoints, roads, culverts, incidents, stations, or boundaries.",
        },
      },
      {
        id: "dss_sar",
        targetId: "dss-layers-sar",
        fallbackTargetId: "dss-layers-panel",
        panelAction: "dss_layers_sar",
        title: {
          vi: "Ảnh vệ tinh radar Sentinel-1 (SAR)",
          en: "Sentinel-1 SAR Satellite Overlays",
        },
        body: {
          vi: "Phủ ảnh vệ tinh radar thật chụp xuyên qua mây bão lên bản đồ để đối chiếu xem mô hình AI dự đoán có khớp vùng ngập thực tế ngoài trời hay không.",
          en: "Overlay real cloud-penetrating radar satellite imagery to cross-check simulated flooding against observed flood footprints.",
        },
      },
    ],
  },
  {
    id: "dss_analytics_transect",
    title: {
      vi: "Phân tích 1: Mặt cắt địa hình & Mực nước",
      en: "Analytics 1: Terrain & Water Cross-Section",
    },
    shortDesc: {
      vi: "Cách chuyển 2 thẻ phân tích và đọc mặt cắt ngang từ Tây sang Đông.",
      en: "Navigate the 2 analytics tabs and read the West-to-East transect chart.",
    },
    steps: [
      {
        id: "dss_an_tabs",
        targetId: "dss-analytics-tabs",
        fallbackTargetId: "dss-analytics-drawer",
        panelAction: "dss_analytics_transect",
        title: {
          vi: "Thanh 2 thẻ phân tích & nút phóng to",
          en: "2 Analytics Tabs & Expand Button",
        },
        body: {
          vi: "Bảng phân tích gồm 2 thẻ: Mặt cắt ngang và An toàn giao thông. Bấm nút phóng to ở góc trên-phải bảng nếu muốn đọc biểu đồ rộng hơn.",
          en: "The bottom drawer holds 2 tabs: Cross-section and Road Safety. Use the expand button at the top-right to enlarge charts.",
        },
      },
      {
        id: "dss_an_transect",
        targetId: "dss-transect-chart",
        fallbackTargetId: "dss-analytics-drawer",
        panelAction: "dss_analytics_transect",
        title: {
          vi: "Cách đọc biểu đồ mặt cắt ngang A–A′",
          en: "How to Read the A–A′ Cross-Section",
        },
        body: {
          vi: "Hình trên như lát cắt bánh kem từ Tây sang Đông: mảng xám là mặt đất, đường đỏ là mực nước hiện tại, đường xanh đứt nét là mức nền, vạch đỏ/cam là cao tốc CT.01 và QL.1A. Hình dưới vẽ độ chênh ΔH theo cm (đỏ = dâng thêm, xanh = hạ thấp).",
          en: "The top chart slices the floodplain West to East: gray is ground, red is active water level, dashed blue is baseline, and vertical markers show CT.01 & QL.1A. The bottom band plots ΔH in cm (red = rise, blue = drop).",
        },
        tip: {
          vi: "Rê chuột trực tiếp lên biểu đồ để xem tọa độ, độ cao đất, độ sâu nước và ΔH tại từng điểm.",
          en: "Hover anywhere across the chart to inspect exact longitude, ground elevation, depth, and ΔH.",
        },
      },
    ],
  },
  {
    id: "dss_analytics_roads",
    title: {
      vi: "Phân tích 2: An toàn giao thông",
      en: "Analytics 2: Road Safety",
    },
    shortDesc: {
      vi: "Đọc trạng thái các tuyến đường, độ sâu lớn nhất và % tuyến bị chia cắt.",
      en: "Read corridor passability statuses, peak depths, and cut-off percentages.",
    },
    steps: [
      {
        id: "dss_an_roads",
        targetId: "dss-roads-table",
        fallbackTargetId: "dss-analytics-drawer",
        panelAction: "dss_analytics_roads",
        title: {
          vi: "Bảng trạng thái chia cắt giao thông",
          en: "Road Cut-Off & Safety Table",
        },
        body: {
          vi: "Bảng liệt kê từng tuyến đường chính trong kịch bản đang chạy: SAFE (xanh lá — đi lại được), CAUTION (vàng — ngập nhẹ, xe máy cần cẩn thận), IMPASSABLE (đỏ — ngập sâu nguy hiểm, bị chia cắt). Xem thêm cột Độ sâu lớn nhất (m) và % chiều dài tuyến bị cắt.",
          en: "Lists key road segments for the active scenario: SAFE (green — passable), CAUTION (amber — shallow water, caution for motorbikes), and IMPASSABLE (red — deep flooding, cut off). Check Peak Depth (m) and % of corridor cut off.",
        },
      },
    ],
  },
  {
    id: "dss_ops_export",
    title: {
      vi: "Trực ban & Xuất báo cáo",
      en: "Operations & Report Export",
    },
    shortDesc: {
      vi: "Xem trung tâm trực ban, xuất PDF/Excel/GeoJSON và chia sẻ kịch bản.",
      en: "Explore the ops center, export reports, and copy scenario links.",
    },
    steps: [
      {
        id: "dss_ops",
        targetId: "dss-ops-btn",
        panelAction: "dss_none",
        title: {
          vi: "Trung tâm Trực ban",
          en: "Operations Center",
        },
        body: {
          vi: "Nơi theo dõi công điện xả đập, bản tin điều hành và báo cáo sự cố từ người dân. Bạn có thể mở xem tự do; chỉ khi lưu/duyệt thay đổi chính thức mới cần mã khóa vận hành.",
          en: "View reservoir dispatches, official bulletins, and community incident reports. Viewing is open; an operator API key is only needed when saving official edits.",
        },
      },
      {
        id: "dss_menu",
        targetId: "dss-menu-btn",
        panelAction: "dss_none",
        title: {
          vi: "Menu hệ thống: Xuất báo cáo & Chia sẻ",
          en: "System Menu: Export & Share",
        },
        body: {
          vi: "Bấm nút ba chấm (⋯) để mở xem/in báo cáo PDF, tải dữ liệu Excel/GeoJSON, sao chép đường dẫn chia sẻ đúng kịch bản đang mở, hoặc làm mới dữ liệu nghiên cứu & thời tiết.",
          en: "Click the three-dot menu (⋯) to preview/print PDF reports, download Excel/GeoJSON files, copy a shareable link to your exact scenario, or refresh live feeds.",
        },
      },
    ],
  },
];

export const TUTORIAL_GROUPS: Record<TutorialPortal, TutorialGroup[]> = {
  citizen: CITIZEN_GROUPS,
  dss: DSS_GROUPS,
};
