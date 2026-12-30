# WORKFLOW_V4_TASKS — Kế hoạch & Hợp đồng Bàn giao Từng Đợt (`BaHa-FloodGuard v3.2 → v4.0`)

> **Tệp gốc duy nhất (Single Source of Truth)** để bất kỳ phiên AI Agent mới nào đọc vào đều nắm trọn 100% bối cảnh, mục tiêu, ràng buộc, tiến độ hiện tại và đặc tả từng đợt — **không mất context, không làm gộp nhiều task, không sửa sai phạm vi**.

---

## 1. Giao thức Bàn giao cho Agent (Đọc trước khi làm bất cứ việc gì)

Mỗi khi bắt đầu một phiên làm việc mới trên dự án `BaHa-FloodGuard WebGIS`, Agent **bắt buộc** làm theo đúng 6 bước:

1. **Đọc tệp này trước tiên** (`02_Xu_ly/baha_floodguard_app/WORKFLOW_V4_TASKS.md`) và kiểm tra nhanh trạng thái thực tế của kho mã bằng lệnh:
   ```powershell
   git -C 02_Xu_ly\baha_floodguard_app status --short
   ```
2. **Chỉ thực hiện ĐÚNG 1 Task mỗi lần.** Tuyệt đối **KHÔNG** gom nhiều Task làm chung một lượt trừ khi người dùng ghi rõ ngoại lệ.
3. **Tuân thủ luật không gian làm việc:**
   - **CẤM** sửa/xóa `01_Tai_lieu_goc/` (thư mục chỉ đọc).
   - **Sửa tối thiểu, đúng chỗ** (minimal surgical edits) — không format lại hay refactor file không liên quan.
   - **Hỏi duyệt trước khi sửa file** nếu người dùng chưa giao rõ *"làm Task X"*.
   - **Không bịa số liệu thực địa**: không tự tạo điểm đo HWM giả; luôn tách bạch bảng `citizen_hwm_submissions` (cộng đồng đóng góp, chưa xác thực) khỏi `16` điểm `field_surveys` chính thức.
   - **Trình bày dễ hiểu (chuẩn lớp 12)**: dùng ví dụ đời thường trước khi giải thích thuật ngữ chuyên sâu.
4. **Kiểm chứng bắt buộc sau mỗi Task:** chạy đủ kiểm thử backend (`pytest`) và build frontend (`npm run build`) tại Mục 5; nếu có thay đổi logic backend thì viết thêm test kiểm chứng đúng hành vi mới.
5. **Cập nhật bảng Tiến độ (Mục 3)** trong chính tệp này sau khi Task hoàn thành và pass kiểm thử (ghi rõ trạng thái, ngày giờ hoặc ghi chú ngắn nếu có phát sinh).
6. **DỪNG & CHỜ DUYỆT:** báo cáo ngắn gọn (tệp đã sửa, kết quả kiểm thử tự động, và 2–3 bước kiểm tra thủ công trên trình duyệt) rồi **chờ người dùng xác nhận "Đạt"** trước khi sang Task tiếp theo.

---

## 2. Kim chỉ nam, Ràng buộc & Kiến trúc Tổng thể (`v3.2 → v4.0`)

### Mục tiêu cốt lõi

Nâng cấp `BaHa-FloodGuard WebGIS` từ công cụ mô phỏng thiên về chuyên gia thành **Hệ thống Quan trắc Lũ Thông minh & Đồng hành cùng Người dân Hạ du xuyên suốt 3 giai đoạn lũ (Trước – Trong – Sau)**, kết hợp **Công nghệ vị nhân sinh** và **Khoa học công dân (Citizen Science)** nhằm tạo bằng chứng tác động cộng đồng thực chất, trung thực cho **hồ sơ đại học Mỹ**.

### 4 Ràng buộc bất di bất dịch

1. **Chi phí hạ tầng \$0/tháng:** chạy tối ưu trên `Vercel CDN` (tĩnh + kịch bản tính sẵn `Static Precompute`) + `Render` (FastAPI) + `Supabase` (PostgreSQL Pooler + Storage) + `GitHub Actions` (Cron 15 phút miễn phí) + `Telegram/Zalo Bot` (Webhook tự đánh thức).
2. **Triển khai nhanh nhất có thể:** làm gọn, ưu tiên tận dụng tài sản sẵn có trong `v3.1.0` (`haz_max` đang tính sẵn nhưng bị bỏ qua, dữ liệu Paper 2 đã có JSON nhưng đang bị ẩn sau `IS_PAPER1_ONLY`).
3. **Không tự đi đo đạc thực địa:** chỉ dùng dữ liệu mở (`EVN SCADA`, `Open-Meteo`, `Sentinel-1 SAR`, `OpenStreetMap`) và đo lường tác động cộng đồng bằng **Thử nghiệm Người dùng (`Usability Testing`)** online/tại trường học địa phương (`30–50` người).
4. **Liêm chính khoa học & An toàn cộng đồng (`Do No Harm`):**
   - Công bố trung thực độ phân giải lưới `150 m` và việc chưa kiểm chứng HWM thực địa.
   - Tin báo người dân luôn mang nhãn riêng **"Cộng đồng báo – Chưa xác thực"**, không tự kích hoạt chuông/còi đỏ toàn vùng.
   - Điểm trú ẩn và tuyến sơ tán `OpenStreetMap` luôn kèm khuyến cáo ưu tiên lệnh của Ban Chỉ huy PCTT.

### Sơ đồ Kiến trúc Đích & Lộ trình 10 Đợt

```mermaid
flowchart LR
    U["Người dân & Hội đồng Mỹ<br/>(Web / Mobile PWA)"] --> V["Vercel CDN (< 1 giây)<br/>• Giao diện 3 pha + Guided Tour<br/>• Kịch bản Precompute tĩnh"]
    U -->|"Mô phỏng tùy chỉnh / Sơ tán A* / Gửi ảnh"| R["Render FastAPI Backend<br/>• psycopg_pool -> Supabase<br/>• Dynamic 2D (t_arrival, dh/dt, h×v)<br/>• A* Evacuation Router<br/>• Gemini AI Moderation"]
    TG["Telegram & Zalo Bot<br/>(Webhook)"] -->|"Tự thức khi có tin"| R
    GH["GitHub Actions Cron<br/>(Miễn phí, 15 phút/lần)"] -->|"Làm mới EVN SCADA + Mưa"| R
    R --> DB["Supabase PostgreSQL<br/>(Pooler, bảng vận hành)"]
    R --> ST["Supabase Storage<br/>(Ảnh SAR + Ảnh sự cố/HWM)"]
```

```mermaid
flowchart TD
    subgraph P1["CHẶNG 1 · v3.2 — Móng Ổn định, Khoa học & Demo 3 phút"]
        T1["Đợt 1: Free-tier, DB Pooler, CORS & Cross-section"]
        T2["Đợt 2: Mở khóa Paper 2 & Công bằng Không gian"]
        T3["Đợt 3: Dự báo động 2D (t_arrival, dh/dt, h×v)"]
        T4["Đợt 4: Precompute <1s & 3-Min Guided Tour Mỹ"]
    end
    subgraph P2["CHẶNG 2 · v3.5 — Hỗ trợ Người dân 3 Pha & Vận hành 24/7"]
        T5["Đợt 5: TRƯỚC LŨ — Kế hoạch Nhà tôi & Offline PWA"]
        T6["Đợt 6: TRONG LŨ — Điểm trú ẩn OSM & Đường A*"]
        T7["Đợt 7: TRONG LŨ — Upload ảnh Web & Lọc AI an toàn"]
        T8["Đợt 8: SAU LŨ — Vết lũ Cộng đồng (HWM) & Phục hồi"]
        T9["Đợt 9: Trust Score 4 nguồn, Webhook 24/7 & SAR Cloud"]
    end
    subgraph P3["CHẶNG 3 · v4.0 — Gọn mã nguồn & Bằng chứng Tác động"]
        T10["Đợt 10: Tách Hook Frontend & Bộ Usability Testing"]
    end
    T1 --> T2 --> T3 --> T4 --> T5 --> T6 --> T7 --> T8 --> T9 --> T10
```

---

## 3. Bảng Theo dõi Tiến độ (Progress Tracker)

> **Lưu ý cho Agent:** Luôn đối chiếu lại `git -C 02_Xu_ly\baha_floodguard_app status --short` để xác nhận thay đổi trong working tree trước khi làm bước tiếp theo.

| Đợt             | Tên gọn                                                            | Trạng thái                                                         | Tệp chính | Ghi chú kiểm chứng                                                                                                                                                                                                  |
| :---------------- | :------------------------------------------------------------------- | :------------------------------------------------------------------- | :---------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Task 1**  | Nền tảng Free-tier, DB Pooler, CORS & Cross-section                | `[x] Đã triển khai trong working tree (chờ xác nhận/commit)` |      7      | `ops_db.py`, `main.py`, `config.py`, `routes.py`, `requirements.txt`, `prepare_webapp_bundle.py`, `paper2_forecast.py`, `App.tsx`, `paper2_predictability_bundle.json` đã có thay đổi cục bộ. |
| **Task 2**  | Mở khóa Paper 2 & Công bằng Không gian                          | `[x] Đã triển khai trong working tree (chờ xác nhận/commit)` |      6      | `Dockerfile`, `frontend/.env.example`, `api.ts`, `AnalyticsDrawer.tsx`, `types/flood.ts`, `i18n.ts` đã có thay đổi cục bộ.                                                                          |
| **Task 3**  | Dự báo động 2D (`t_arrival`, `dh/dt`, `h × v`)            | `[x] Đã triển khai & pass kiểm thử tự động (chờ nghiệm thu thủ công)` |      9      | Đã cập nhật `physics_2d.py`, `flood.py`, `surrogate_engine.py`, `types/flood.ts`, `i18n.ts`, `index.css`, `ScenarioControlPanel.tsx`, `popupContent.ts`, `MapView.tsx` + `test_task3_dynamic_hazard_and_arrival`. `pytest` (8/8 pass, gồm 2 test `warm_start` với `--basetemp`) & `npm run build` pass. |
| **Task 4**  | Precompute `< 1s` lên Vercel & Guided Tour Mỹ                    | `[ ] Chưa triển khai (Pending)`                                  |      5      |                                                                                                                                                                                                                        |
| **Task 5**  | **TRƯỚC LŨ:** Kế hoạch Nhà tôi & Thẻ Offline PWA       | `[ ] Chưa triển khai (Pending)`                                  |      4      |                                                                                                                                                                                                                        |
| **Task 6**  | **TRONG LŨ:** Điểm trú ẩn OSM & Đường A\* tránh ngập | `[ ] Chưa triển khai (Pending)`                                  |      6      |                                                                                                                                                                                                                        |
| **Task 7**  | **TRONG LŨ:** Upload ảnh Web & Kiểm duyệt AI an toàn      | `[ ] Chưa triển khai (Pending)`                                  |      5      |                                                                                                                                                                                                                        |
| **Task 8**  | **SAU LŨ:** Citizen Science HWM & Phục hồi                  | `[ ] Chưa triển khai (Pending)`                                  |      5      |                                                                                                                                                                                                                        |
| **Task 9**  | Trust Score 4 nguồn, Telegram Webhook & SAR Cloud                   | `[ ] Chưa triển khai (Pending)`                                  |      6      |                                                                                                                                                                                                                        |
| **Task 10** | Tách gọn Frontend & Bộ Usability Testing (`v4.0`)               | `[ ] Chưa triển khai (Pending)`                                  |      6      |                                                                                                                                                                                                                        |

---

## 4. Đặc tả Chi tiết Từng Đợt (Task 1 → Task 10)

### ĐỢT 1 (Task 1) — Sửa nền Free-tier, DB Connection Pool, Bảo mật API & Mặt cắt Nhanh

- **Trạng thái:** `[x] Đã triển khai trong working tree (chờ xác nhận/commit)`
- **Mục tiêu:** Gia cố móng trước khi xây tính năng mới — tái sử dụng kết nối PostgreSQL/Supabase, sửa lỗi đường dẫn Paper 2 trong Docker, sửa CORS `DELETE`, mở `/dss` công khai và tách gọi nhẹ mặt cắt ngang.
- **Tệp chạm:**
  - `[MODIFY]` `backend/requirements.txt`: thêm `psycopg-pool>=3.2.0`.
  - `[MODIFY]` `backend/app/services/ops_db.py`: singleton `_PG_POOL` (`min_size=1, max_size=4`, giữ `row_factory=_pg_row_factory` và `prepare_threshold=None` cho Supabase Pooler) + `close_db_pool()`, fallback an toàn về `psycopg.connect`.
  - `[MODIFY]` `backend/app/main.py`: thêm `"DELETE"` vào `allow_methods` của `CORSMiddleware`; gọi `ops_db.close_db_pool()` trong nhánh `finally` của `lifespan`.
  - `[MODIFY]` `backend/app/core/config.py`: trong `validate_operator_config()`, bỏ chặn khởi động khi thiếu `BAHA_EXPERT_ACCESS_PASSWORD` (vẫn giữ kiểm tra `OPERATOR_API_KEY >= 32 ký tự`).
  - `[MODIFY]` `backend/app/api/routes.py`: trong `zalo_bot_webhook`, khi `ENV_MODE == "production"` mà thiếu `BAHA_ZALO_WEBHOOK_SECRET` thì trả HTTP `503`.
  - `[MODIFY]` `backend/scripts/prepare_webapp_bundle.py` & `[NEW]` `backend/data/spatial/paper2_predictability_bundle.json`: đóng gói tóm tắt 3 file JSON predictability Paper 2 (`paper2_multizone_ood_2025_2026_results.json`, `paper2_phase1_projection_ablation.json`, `paper2_phase0d_v2_audit.json`).
  - `[MODIFY]` `backend/app/services/paper2_forecast.py`: trong `_read_optional_json()`, ưu tiên đọc từ bundle đóng gói trong `SPATIAL_DIR`, fallback về `02_Xu_ly/results/` khi chạy local.
  - `[MODIFY]` `frontend/src/App.tsx`: tách `crossSectionLat` khỏi `scenarioKey`; thêm `useEffect` gọi `getCrossSection(...)` (debounce `200 ms`) khi kéo thanh vĩ độ.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - `pytest` pass (gồm test CORS `OPTIONS` có `DELETE` và đọc đúng `paper2_predictability_bundle.json`).
  - `npm run build` pass.
  - Thủ công: kéo thanh vĩ độ mặt cắt ngang → Network tab chỉ gọi `GET /api/cross-section`, không gọi lại `POST /api/predict-flood`.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 2.

---

### ĐỢT 2 (Task 2) — Mở khóa Đầy đủ Paper 2 & Trực quan hóa Công bằng Không gian

- **Trạng thái:** `[x] Đã triển khai trong working tree (chờ xác nhận/commit)`
- **Mục tiêu:** Mở khóa mặc định các kết quả Paper 2 đang bị ẩn sau `IS_PAPER1_ONLY`, đưa **Công bằng Không gian (Tây–Giữa–Đông, Nhà dân vs Ruộng lúa)** và **đường suy giảm hiệu quả xả trước FIRO theo độ trễ** lên giao diện.
- **Tệp chạm:**
  - `[MODIFY]` `Dockerfile`: thêm `ARG VITE_SCOPE=full` và `ENV VITE_SCOPE=$VITE_SCOPE` trong stage `frontend-builder`.
  - `[MODIFY]` `frontend/src/services/api.ts`: đổi mặc định sang `IS_PAPER1_ONLY = RAW_APP_SCOPE === "paper1"` (vẫn build riêng bản chỉ-Paper-1 được khi cần).
  - `[MODIFY]` `frontend/.env.example`: cập nhật mặc định `VITE_SCOPE=full`.
  - `[MODIFY]` `backend/scripts/prepare_webapp_bundle.py` & `backend/app/services/paper2_forecast.py`: xuất thêm `baseline_builtup_vs_crop_musd` (thiệt hại nhà cửa `\$154.81M` vs ruộng lúa `\$13.10M` theo Huizinga JRC), `zone_equity` (`Zone_W`, `Zone_M`, `Zone_E` cho `D00..D11`), `stage1_ladder` (`B0 → L1 → L2 → L3 → L1+L2+L3`), và đường trễ `lead_0h / 18h / 30h / 42h`.
  - `[MODIFY]` `frontend/src/components/AnalyticsDrawer.tsx` & `frontend/src/types/flood.ts`: thêm **Biểu đồ cột nhóm SVG Công bằng Không gian Tây–Giữa–Đông** (+ tách Nhà ở vs Ruộng lúa) và **Biểu đồ đường suy giảm FIRO theo độ trễ dự báo** vào tab `defense_p2`.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - `pytest` xác nhận `/api/paper2/defense-portfolios` trả đủ `zone_equity`, `stage1_ladder`, `firo_uncertainty`.
  - `npm run build` pass.
  - Thủ công: mở tab *Phòng thủ 3 lớp & CBA* xác nhận 2 biểu đồ mới hiển thị đúng ở cả Sáng/Tối và Việt/Anh.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 3.

---

### ĐỢT 3 (Task 3) — Dự báo Động 2D: Giờ Nước về (`t_arrival`), Tốc độ Dâng (`dh/dt`) & Dòng chảy xiết (`h × v`)

- **Trạng thái:** `[x] Đã triển khai & pass kiểm thử tự động (chờ nghiệm thu thủ công)`
- **Mục tiêu:** Nước sâu `0,5 m` đứng yên khác hoàn toàn nước `0,5 m` chảy xiết. Tận dụng mảng `haz_max = h × (v + 0,5)` mà `physics_2d.py` **đã tính sẵn nhưng đang bỏ đi (`_`)**, đồng thời ghi nhận thời gian đầu tiên nước tràn tới và tốc độ nước dâng.
- **Tệp chạm:**
  - `[MODIFY]` `backend/app/models/physics_2d.py`:
    - Giữ nguyên chữ ký trả về 3 phần tử `(h_max, dur_h, haz_max)` để tương thích ngược 100%.
    - Khi `diagnostics is not None`: theo dõi `t_arrival_h` (mặc định `-1.0`, ghi `t / 3600.0` ở bước đầu tiên `h >= 0.15 m`) và `dh_dt_max_mh` (tốc độ dâng dương cực đại `m/h`, cập nhật mỗi 8 bước để không chậm vòng lặp) → gán vào `diagnostics["t_arrival_h"]` và `diagnostics["dh_dt_max_mh"]`.
  - `[MODIFY]` `backend/app/models/surrogate_engine.py`:
    - Không bỏ `haz_max` bằng `_`; nội suy song tuyến `haz_max`, `t_arrival_h` (giữ mask `-1` cho ô khô), `dh_dt_max_mh` từ lưới `300 m` lên `150 m`.
    - Nhánh `fast_lgbm`: có ước lượng bảo thủ theo độ sâu và gắn ghi chú rõ *"ước tính tốc độ cao từ AI, chuyển sang LSG 2D để tính vận tốc dòng xiết chính xác"*.
  - `[MODIFY]` `backend/app/schemas/flood.py`:
    - Thêm vào `PredictFloodResponse`: `hazard_overlay_data_url`, `arrival_overlay_data_url`, `max_flow_hazard_index`, `high_hazard_area_km2` (`haz >= 1.25`).
    - Thêm vào `PointInspectResponse`: `arrival_time_hours` (`Optional[float]`), `rise_rate_m_per_h` (`Optional[float]`), `flow_hazard_index` (`float`), `hazard_tier` (`SAFE | CAUTION_VEHICLES | DANGER_PEDESTRIANS | EXTREME_STRUCTURAL`), `hazard_advice_vi`, `hazard_advice_en`.
  - `[MODIFY]` `frontend/src/components/MapView.tsx`, `frontend/src/components/ScenarioControlPanel.tsx`, `frontend/src/components/popupContent.ts`, `frontend/src/types/flood.ts`: thêm 2 lớp phủ bản đồ **`hazard` (Dòng chảy xiết `h × v`)** và **`arrival` (Thời gian nước về `t_arrival`)** kèm chú giải đời thường (Trẻ em / Xe máy / Ô tô) trong popup bấm điểm.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - Test backend mới trong `backend/tests/test_api.py`: chạy `lsg_hybrid` tại `Q = 16.100 m³/s` → `max_flow_hazard_index > 0`, điểm ngập Hòa Thịnh có `0 <= arrival_time_hours <= 12`, ô đất cao khô trả `arrival_time_hours is None`.
  - `npm run build` pass.
  - Thủ công: bật 2 lớp phủ mới trên bản đồ, bấm chọn 1 điểm ngập và 1 điểm cao để kiểm tra popup tiếng Việt/Anh.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 4.

---

### ĐỢT 4 (Task 4) — Kịch bản Tính sẵn trên Vercel (`< 1 giây`) & Trải nghiệm 3 phút cho Đại học Mỹ

- **Trạng thái:** `[ ] Chưa triển khai (Pending)`
- **Mục tiêu:** Hội đồng đại học Mỹ thường chỉ mở xem `2–5 phút`. Tính sẵn 3 kịch bản lũ chuẩn thành file tĩnh đặt trên Vercel CDN để tải `< 1 giây` kể cả khi Render đang ngủ, kèm **3-Minute Interactive Tour** song ngữ Việt–Anh và trang **Community Impact & Honest Limitations**.
- **Tệp chạm:**
  - `[NEW]` `backend/scripts/precompute_static_scenarios.py`: sinh `frontend/public/precomputed/manifest.json` + 3 JSON nén nhẹ (`nov2025_superflood`, `nov2026_double_pulse`, `nov2025_onset`) gồm `depth`, `delta_h`, `hazard`, `arrival`, `cross_section`, KPI (tổng dung lượng `< 2 MB`).
  - `[MODIFY]` `frontend/src/services/api.ts`: ưu tiên tải `/precomputed/<id>.json` khi tham số trùng kịch bản mẫu (không có rào chắn tùy chỉnh / 4-zone rain); chỉ gọi Render khi người dùng thay đổi tham số tùy chỉnh.
  - `[NEW]` `frontend/src/components/GuidedTourModal.tsx`: tour tương tác 4 bước song ngữ VI/EN gắn siêu lũ `19/11/2025`:
    1. Bối cảnh & điểm nóng ngập sâu (Hòa Thịnh / `CT.01`).
    2. Trước & Trong lũ: bật lớp `t_arrival` + `h × v`.
    3. Giải pháp công bằng Paper 2 (`S2` vs `D10`, Zero Risk Transfer).
    4. Mở Cổng Người dân 3 pha & Khoa học công dân.
  - `[NEW]` `frontend/src/components/CommunityImpactModal.tsx`: trình bày minh bạch lưới `150 m`, giới hạn chưa đo HWM thực địa và phần **Executive Summary tiếng Anh** (xem Mục 6).
  - `[MODIFY]` `frontend/src/components/CitizenView.tsx` & `frontend/src/components/KpiHeaderBar.tsx`: gắn 2 nút gọn **`3-Min Tour`** và **`Impact & Limits`**.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - Chạy `python backend/scripts/precompute_static_scenarios.py` kiểm tra tổng dung lượng `< 2 MB`.
  - `npm run build` pass.
  - Thủ công: tắt hẳn backend, mở bản preview và chạy trọn vẹn `3-Min Tour` ở cả tiếng Việt & tiếng Anh.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 5.

---

### ĐỢT 5 (Task 5) — Pha TRƯỚC LŨ: Trợ lý "Kế hoạch An toàn cho Nhà tôi" & Thẻ Sơ tán Offline (PWA)

- **Trạng thái:** `[ ] Chưa triển khai (Pending)`
- **Mục tiêu:** Giúp hộ gia đình trả lời nhanh 3 câu hỏi trước khi mất điện/mất sóng: *"Nhà tôi có ngập không? Bao lâu nước tới? Cần chuẩn bị gì cho người già/trẻ nhỏ?"*.
- **Tệp chạm:**
  - `[NEW]` `frontend/src/components/citizen/HouseholdPlanPanel.tsx`:
    1. Chấm vị trí nhà trên bản đồ, bấm định vị GPS, hoặc chọn thôn/xã.
    2. Tick nhóm dễ tổn thương (*Người cao tuổi / Trẻ dưới 10 tuổi / Người cần hỗ trợ di chuyển / Xe máy – nông sản – vật nuôi*).
    3. Gọi `inspectPoint` (mở tra cứu ngay cả ở chế độ `BACKGROUND_WATCH` bằng lưu lượng EVN SCADA thật hoặc kịch bản diễn tập siêu lũ `11/2025`, ghi nhãn minh bạch nguồn số liệu) → xuất độ sâu, giờ nước về, mức dòng xiết + Checklist cá nhân hóa + nút **"Lưu Thẻ Sơ tán Offline"**.
  - `[MODIFY]` `frontend/src/components/CitizenView.tsx`: tổ chức lại bảng điều khiển thành **3 thẻ rõ ràng: `1. Trước lũ` | `2. Trong lũ` | `3. Sau lũ`** (mở tra cứu rủi ro ở cả `BACKGROUND_WATCH`).
  - `[MODIFY]` `frontend/public/sw.js`: nâng `CACHE_NAME` lên `baha-floodguard-shell-v3`, cache asset chính kết hợp `localStorage` (`baha_offline_household_card_v1`) để mất hoàn toàn Wi-Fi/4G vẫn mở xem được Thẻ Sơ tán & Checklist đã lưu.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - `npm run build` pass.
  - Thủ công: lập kế hoạch cho 1 hộ có người già ở Hòa Thịnh → bấm *Lưu Offline* → bật **Offline** trong DevTools Network → tải lại trang (F5) vẫn xem trọn vẹn Thẻ Sơ tán.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 6.

---

### ĐỢT 6 (Task 6) — Pha TRONG LŨ: Điểm trú ẩn OpenStreetMap & Tìm đường Sơ tán Tránh Ngập (`A*`)

- **Trạng thái:** `[ ] Chưa triển khai (Pending)`
- **Mục tiêu:** Thay vì tìm đường ngắn nhất như Google Maps, thuật toán **`A*`** phạt rất nặng các đoạn đường ngập/dòng xiết để dẫn người dân vòng sang đường cao tới trường học, trạm y tế, UBND khô ráo gần nhất (hoặc cảnh báo gọi cứu hộ tại chỗ nếu bị cô lập).
- **Tệp chạm:**
  - `[NEW]` `backend/scripts/fetch_osm_evacuation_graph.py`: gọi Overpass API 1 lần, xuất 2 tệp vào `backend/data/spatial/`:
    - `shelters_osm.geojson` (trường học, bệnh viện/trạm y tế, UBND xã, nhà văn hóa kèm cao độ DEM trích từ `webapp_grid_150m.npz`).
    - `road_graph_osm.json` (đồ thị rút gọn gồm nút + cạnh + độ dài + chỉ số ô lưới `150 m` để tính trọng số ngập `< 30 ms`).
  - `[NEW]` `backend/app/services/evacuation_router.py`:
    - Lọc điểm trú ẩn khô ráo (`h < 0.05 m` và `haz < 0.5`) từ `shelters_osm.geojson` + bảng `verified_shelters`.
    - Chạy **`A*`** thuần Python (`heapq` + Haversine heuristic — **0 thư viện nặng thêm vào Docker**):
      - Đường khô (`h < 0.15 m`): chi phí `1× độ dài`.
      - Ngập nhẹ (`0.15–0.30 m`, `haz < 0.5`): chi phí `6× độ dài` (cảnh báo xe máy).
      - Ngập sâu (`>= 0.30 m`) hoặc dòng xiết (`haz >= 0.75`): đánh dấu bị cắt đứt / không đi qua; nếu không có đường thoát thì trả `isolated = true` kèm khuyến cáo gọi cứu hộ tại chỗ.
    - Luôn đính kèm lưu ý miễn trừ trách nhiệm ưu tiên lệnh của Ban Chỉ huy PCTT.
  - `[MODIFY]` `backend/app/services/ops_db.py`, `backend/app/api/routes.py`, `backend/app/schemas/flood.py`: thêm bảng `verified_shelters` (CRUD qua `X-API-Key`) và API `POST /api/evacuation/route` (trả top 3 điểm trú ẩn, GeoJSON tuyến, độ dài, cờ `isolated`).
  - `[MODIFY]` `frontend/src/components/MapView.tsx`, `frontend/src/components/CitizenView.tsx`, `frontend/src/components/OpsCenterModal.tsx`: vẽ điểm trú ẩn & tuyến sơ tán nổi bật trên bản đồ; thêm nút *"Tìm đường tới nơi cao an toàn"* trong thẻ `2. Trong lũ` (đồng bộ vào Thẻ Offline Task 5) và mục xác thực điểm trú ẩn trong Ops Center.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - Test backend: `POST /api/evacuation/route` ở `Q = 16.100 m³/s` → đích có `flood_depth_m < 0.05`, tuyến tránh ô ngập sâu; kiểm tra trường hợp điểm bị cô lập trả `isolated = true`.
  - `npm run build` pass + kiểm tra trực quan trên bản đồ.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 7.

---

### ĐỢT 7 (Task 7) — Pha TRONG LŨ (tiếp): Gửi Ảnh Sự cố trên Web & Kiểm duyệt Tin Cộng đồng An toàn (`Do No Harm`)

- **Trạng thái:** `[ ] Chưa triển khai (Pending)`
- **Mục tiêu:** Bổ sung upload ảnh hiện trường ngay trên trình duyệt web + danh bạ cứu hộ 1 chạm; chặn tin giả gây hoảng loạn bằng cách tách rõ tin *"Cộng đồng báo – Chưa xác thực"* và chỉ cho tin đã xác thực kích hoạt chuông đỏ toàn vùng.
- **Tệp chạm:**
  - `[MODIFY]` `backend/app/services/ops_db.py` & `backend/app/schemas/flood.py`: thêm cột `verification_status` (`UNVERIFIED_COMMUNITY | AI_FLAGGED | VERIFIED_OFFICIAL`, dùng migration an toàn cho cả SQLite và PostgreSQL) vào bảng `flood_incidents`.
  - `[MODIFY]` `backend/app/core/config.py`: thêm danh bạ cứu hộ khẩn cấp chuẩn (`114`, `113`, `115`, Ban Chỉ huy PCTT tỉnh & các xã trọng điểm) trả qua `/api/metadata`.
  - `[MODIFY]` `backend/app/api/routes.py`: nhận ảnh đính kèm `<= 4 MB` (`jpg/png/webp`), lưu bền qua `photo_storage.py` (Supabase Storage); tin mới mặc định `UNVERIFIED_COMMUNITY`, gọi `gemini_fallback.py` lọc spam nhanh (nếu nghi spam → `AI_FLAGGED`, ẩn khỏi bản đồ công khai nhưng giữ lại trong Ops Center).
  - `[MODIFY]` `frontend/src/components/CitizenView.tsx`, `frontend/src/components/KpiHeaderBar.tsx`, `frontend/src/components/OpsCenterModal.tsx`, `frontend/src/components/MapView.tsx`: thêm input chụp/chọn ảnh (`accept="image/*" capture="environment"`) + nút gọi cứu hộ 1 chạm; **chỉ tin `VERIFIED_OFFICIAL`** mới kích hoạt chuông/còi đỏ toàn vùng; tin `UNVERIFIED_COMMUNITY` hiển thị chấm cam riêng kèm nhãn *"Cộng đồng báo – Chưa xác thực"*; thêm nút duyệt nhanh 1 chạm trong Ops Center.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - Test backend: upload ảnh, tin mới mặc định `UNVERIFIED_COMMUNITY`, mock Gemini gắn `AI_FLAGGED` không lộ ra API công khai.
  - `npm run build` pass + gửi thử tin báo mới trên web xác nhận không làm reo chuông đỏ hệ thống.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 8.

---

### ĐỢT 8 (Task 8) — Pha SAU LŨ: Khoa học Công dân (`Citizen Science HWM`) & Cẩm nang Phục hồi

- **Trạng thái:** `[ ] Chưa triển khai (Pending)`
- **Mục tiêu:** Đóng kín vòng lặp *Khoa học phục vụ cộng đồng → Cộng đồng góp dữ liệu kiểm chứng ngược lại cho AI* sau khi nước rút, **giữ tách biệt hoàn toàn** với 16 mốc khảo sát chính thức (`field_surveys`).
- **Tệp chạm:**
  - `[MODIFY]` `backend/app/services/ops_db.py`, `backend/app/schemas/flood.py`, `backend/app/api/routes.py`:
    - Tạo bảng riêng `citizen_hwm_submissions` (`id`, `location_name`, `lat`, `lon`, `reference_band`: `ANKLE_015M | KNEE_050M | WAIST_100M | CHEST_130M | CUSTOM`, `estimated_depth_m`, `modeled_depth_snapshot_m`, `photo_url`, `note`, `status`: `PENDING_REVIEW | VERIFIED_COMMUNITY | REJECTED`, `created_at`).
    - Thêm 3 endpoint: `POST /api/citizen-hwm` (rate-limited, lưu ảnh qua `photo_storage.py`), `GET /api/citizen-hwm`, `PATCH /api/ops/citizen-hwm/{id}` (`X-API-Key`).
  - `[NEW]` `frontend/src/components/citizen/PostFloodRecoveryPanel.tsx`:
    - Form gửi vết lũ cộng đồng (chọn 4 biểu tượng chiều cao quen thuộc + ảnh + tọa độ) → hiện ngay đối chiếu nhỏ *"Mô hình tại điểm này ước tính X,XX m — Cảm ơn bạn đóng góp"*.
    - **Checklist Phục hồi An toàn Sau lũ** lưu trên máy (kiểm tra cầu dao điện, xử lý nước giếng Cloramin B / đun sôi, vệ sinh phòng dịch, chụp hiện trạng thiệt hại).
  - `[MODIFY]` `frontend/src/components/CitizenView.tsx` & `frontend/src/components/OpsCenterModal.tsx`: gắn panel vào thẻ `3. Sau lũ` và thêm mục duyệt HWM cộng đồng trong Ops Center.
- **Tiêu chí kiểm chứng (Done = Pass):**
  - Test backend: tạo & duyệt 1 bản ghi `citizen_hwm_submissions`, khẳng định bảng `field_surveys` (16 điểm chuẩn) **không hề thay đổi**.
  - `npm run build` pass + test trọn luồng thẻ `3. Sau lũ`.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 9.

---

### ĐỢT 9 (Task 9) — Điểm Tin cậy 4 Nguồn (`Trust Score`), Bot Webhook 24/7 & Lưu Ảnh SAR lên Supabase

- **Trạng thái:** `[ ] Chưa triển khai (Pending)`
- **Mục tiêu:** Đảm bảo hệ thống minh bạch độ tươi dữ liệu, hoạt động ổn định 24/7 trên hạ tầng \$0/tháng (Telegram tự thức qua Webhook + Cron 15 phút miễn phí) và không mất ảnh vệ tinh SAR khi Render khởi động lại.
- **Tệp chạm:**
  - `[NEW]` `backend/app/services/monitoring_health.py` & `[MODIFY]` `backend/app/api/routes.py`: tính **Monitoring Trust Score (`0–100`)** gồm `EVN SCADA` (`40đ`), `Mưa/Triều Open-Meteo/VRain` (`25đ`), `Sentinel-1 SAR` (`15đ`), `Thực địa/Cộng đồng` (`20đ`); thêm `GET /api/monitoring-health`.
  - `[MODIFY]` `frontend/src/components/CitizenView.tsx` & `frontend/src/components/KpiHeaderBar.tsx`: gắn thanh pill gọn gàng *"Độ tin cậy dữ liệu: XX/100 — bấm xem 4 nguồn"*.
  - `[MODIFY]` `backend/app/bot/telegram_service.py`, `backend/app/core/config.py`, `backend/app/api/routes.py`: thêm `BAHA_TELEGRAM_MODE=polling|webhook`, `BAHA_TELEGRAM_WEBHOOK_SECRET`, endpoint `POST /api/bot/telegram/webhook` (xác thực header `X-Telegram-Bot-Api-Secret-Token`) và `POST /api/ops/cron/refresh-watch` (bảo vệ bằng `X-API-Key` hoặc `BAHA_CRON_SECRET`).
  - `[NEW]` `.github/workflows/baha_keepalive_watch.yml`: GitHub Actions chạy mỗi `15 phút` gọi `POST /api/ops/cron/refresh-watch` qua GitHub Secrets.
  - `[MODIFY]` `backend/app/services/sar_stac_ingest.py`: lưu ảnh PNG SAR tải động + `sar_catalog.json` lên Supabase Storage (tái sử dụng cơ chế HTTP của `photo_storage.py`, giữ local cache fallback).
- **Tiêu chí kiểm chứng (Done = Pass):**
  - Test backend: `/api/monitoring-health` trả tổng điểm `[0, 100]`; webhook Telegram từ chối sai secret (`403`) và nhận update hợp lệ (`200`); `/api/ops/cron/refresh-watch` yêu cầu xác thực.
  - `npm run build` pass + kiểm tra thanh điểm tin cậy 4 nguồn trên UI.
- **Cổng duyệt:** ⏸️ DỪNG & CHỜ DUYỆT trước khi sang Task 10.

---

### ĐỢT 10 (Task 10) — Dọn gọn Kiến trúc Frontend & Bộ Thử nghiệm Cộng đồng (`v4.0`)

- **Trạng thái:** `[ ] Chưa triển khai (Pending)`
- **Mục tiêu:** Làm sạch mã nguồn `App.tsx`, hoàn thiện bộ kịch bản thử nghiệm người dùng 10 phút (`30–50` học sinh/phụ huynh/giáo viên địa phương) để có số liệu tác động cộng đồng 100% thật cho hồ sơ đại học Mỹ mà không cần đo thực địa.
- **Tệp chạm:**
  - `[NEW]` `frontend/src/hooks/useScenarioState.ts`, `[NEW]` `frontend/src/hooks/useOperationalPolling.ts`, `[MODIFY]` `frontend/src/App.tsx`: tách gọn state kịch bản & vòng lặp polling khỏi `App.tsx` (giữ nguyên 100% hành vi).
  - `[NEW]` `02_Xu_ly/ghi_chu/Bo_Thu_Nghiem_Nguoi_Dung_Usability_Testing_BaHa_WebGIS.md`: 3 bài test 10 phút (*Lập kế hoạch hộ gia đình → Tìm đường sơ tán tránh dòng xiết → Gửi mẫu vết lũ giả định*), biểu mẫu đo thời gian, tỷ lệ hiểu đúng cảnh báo dòng xiết và bảng ghi *Before → After Iteration*.
  - `[NEW]` `02_Xu_ly/ghi_chu/Huong_Dan_Nhan_Ban_Luu_Vuc_Khac_Replication_Guide.md`: hướng dẫn nhân bản hệ thống cho các lưu vực sông miền Trung khác.
  - `[MODIFY]` `README.md` & `DEPLOYMENT.md`: cập nhật lên `v4.0.0` (đủ biến môi trường mới: `VITE_SCOPE=full`, `BAHA_TELEGRAM_MODE`, `BAHA_TELEGRAM_WEBHOOK_SECRET`, `BAHA_CRON_SECRET`, GitHub Actions Cron).
- **Tiêu chí kiểm chứng (Done = Pass):**
  - Chạy toàn bộ `pytest` + `.\02_Xu_ly\baha_floodguard_app\build_prod.ps1`.
  - Chạy `graphify update .` để cập nhật đồ thị kiến trúc.
  - Smoke check trọn chu trình: mở trang `< 1s` → `3-Min Tour` (EN/VI) → `Trước lũ (Offline)` → `Trong lũ (A* + Upload ảnh)` → `Sau lũ (Citizen HWM)` → `Cổng Chuyên gia (Paper 2 + h×v + t_arrival)`.
- **Cổng duyệt:** ⏸️ HOÀN TẤT & NGHIỆM THU TỔNG THỂ `v4.0.0`.

---

## 5. Bộ Lệnh Kiểm chứng Chuẩn (Windows PowerShell)

```powershell
# 1. Kiểm tra trạng thái git của WebGIS (chạy đầu mỗi phiên mới)
git -C 02_Xu_ly\baha_floodguard_app status --short

# 2. Chạy toàn bộ kiểm thử Backend
02_Xu_ly\.venv\Scripts\python.exe -m pytest 02_Xu_ly\baha_floodguard_app\backend\tests\test_api.py -v

# 3. Kiểm tra TypeScript & Build Production Frontend
Set-Location 02_Xu_ly\baha_floodguard_app\frontend; npm run build

# 4. Cập nhật đồ thị mã nguồn (sau khi sửa code ở Task 10 hoặc khi cần)
graphify update .
```

---

## 6. Đoạn Định vị Tiếng Anh Chuẩn cho Hồ sơ Đại học Mỹ (Reference Copy)

> **BaHa-FloodGuard: Human-Centered Flood Monitoring & Full-Cycle Community Resilience WebGIS**
>
> Born from witnessing how rapid hydropower releases and newly constructed highway embankments (`CT.01`) trapped downstream farming communities in Phu Yen, Vietnam during the historic November 2025 flood (`16,100 m³/s`), **BaHa-FloodGuard** bridges computational hydrology with everyday community survival across all three phases of a flood disaster:
>
> - **Before the Flood (Preparedness):** Translates 2D shallow-water physics and multi-source live telemetry (EVN reservoir SCADA, rainfall feeds, Sentinel-1 SAR) into an accessible **Household Flood Plan**—estimating flood arrival time (`t_arrival`), identifying high-ground shelters from open GIS data, and generating an **offline-cached evacuation card** designed for rural power and cellular outages.
> - **During the Flood (Safe Response):** Surfaces not just flood depth, but **hydrodynamic flow hazard (`h × v`)** and flood-avoiding evacuation routes, paired with AI-moderated community incident reporting (`Gemini` triage to prevent false-alarm panic) and resilient zero-cost Telegram/Zalo alerts.
> - **After the Flood (Recovery & Citizen Science):** Empowers residents and local students to submit geotagged high-water-mark photos to iteratively audit local flood models, alongside post-flood electrical/water safety checklists and **spatial equity analytics** verifying that proposed flood defenses protect vulnerable communes without transferring risk to neighboring villages (*Zero Risk Transfer*).
>
> **Engineering & Scientific Integrity:** Engineered on a zero-cost, sleep-resilient cloud stack (`Vercel` static precompute + `Render` + `Supabase`), transparently communicates data freshness and model uncertainty (`150 m` grid resolution, unverified vs. verified community inputs), and iterated directly through structured **usability testing with local students and families** rather than assumptions made in isolation.
