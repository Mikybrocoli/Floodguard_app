# BaHa-FloodGuard WebGIS Production (`v3.1.0`)

Hệ thống WebGIS Giám sát, Dự báo & Điều hành Ứng phó Ngập lụt Hạ du Thủy điện Sông Ba Hạ (tích hợp đối chứng Cao tốc `CT.01`, Siêu lũ `19/11/2025` `16.100 m³/s` / `18.133,43 m³/s` hợp lưu VPMC và lũ kép sau thông xe `28–30/11/2026` `W7` `2.525,6 m³/s`).

## Kiến trúc & Tính năng Production (`v3.1.0`)
- **2 Động cơ Suy luận AI & Thủy lực (`SurrogateEngine`):**
  - `fast_lgbm` (`fast_lgbm_12h`): LightGBM 3 trạng thái hình học thuần `25` đặc trưng (`S0` 1993, `S1` QL.1A 2021, `S2` QL.1A + CT.01 2025) huấn luyện trên toàn bộ `18.463 × 180` hàng mô phỏng `12 giờ` từ `lhs_180_cache_12h_v3_carved300.npz` (tốc độ `< 250 ms`).
  - `lsg_hybrid` (`lsg_v3_carved_300m_12h`): chạy trực tiếp bộ giải nước nông 2D lưới `300m` nạo vét lòng sông (`physics_2d.py`, `12h`) + hiệu chỉnh phần dư WSE `150m` (11 đặc trưng bất biến tỷ lệ), hỗ trợ thay đổi khẩu độ cống `culvert_alpha ∈ [2%, 30%]` (Gap A) và áp dụng các phương án mở rộng `P-01..P-12 + uniform_P-02/04/07` (Gap E). Có nhánh dự phòng `600m` `LSG_raw` khi thiếu trọng số `v3`.
- **Đồng bộ Paper 1 & Paper 2 (`v3.1.0`):**
  - Đỉnh lũ lịch sử định tuyến hợp lưu **VPMC 4 đoạn** từ EVN SCADA: `Q_routed = 18.133,43 m³/s` (`SBH 16.100 + Sông Hinh 2.756`, tổng tức thời `18.856 m³/s`).
  - Kịch bản chuẩn sau thông xe `nov2026_double_pulse` (`2.525,6 m³/s`, `W7`, QĐ `2136/QĐ-TTg`).
  - Mưa `8` tiểu vùng (`4` thượng nguồn + `4` hạ du nội suy nghịch đảo khoảng cách IDW `Củng Sơn / Tuy Hòa / Hòa Thịnh / Ô Loan`).
  - **Hộp cát Công trình Mới Thi công (`custom_barriers`):** vẽ tuyến đường/đê mới 2 điểm trên bản đồ, đồng bộ ΔH trên `POST /api/predict-flood`, `GET /api/point-inspect`, `GET /api/cross-section`, `GET /api/export/scenario.geojson`, và `GET /api/export/report.xlsx`.
  - **Dự báo điều kiện 1–24 giờ:** `GET /api/paper2/predictability` và `POST /api/paper2/forecast-envelope` (5 mốc `1, 3, 6, 12, 24 h` theo `Hold` / `Trend` / `Balance`, `decision: Research evaluation only`).
- **Dữ liệu Viễn thám, Tách Mặt nước & Vi địa hình:** Đầy đủ `6` ảnh Sentinel-1A/1C RTC (`2020`, `2021`, và chuỗi 4 mốc `15/11`, `16/11`, `21/11`, `28/11/2025`), lớp tách mặt nước thường xuyên `permanent_water_30m`, lớp điểm nóng lưới lồng `30m` Dải Tây Nam / `CT01-CP-07` (`+1,655 m` — cận số học chưa kiểm chứng thực địa), `561` cầu/cống OSM, và `16` điểm GPS khảo sát `HWM`.
- **Vận hành Thực tế (`Operational Persistence` & Cảnh báo Đa kênh):**
  - Đồng bộ thời tiết & dòng chảy thời gian thực qua **EVN SCADA (VPMC 4 đoạn, fallback `0,96×`) + Open-Meteo Forecast + GloFAS Flood API** (TTL `10 phút`, tự động fallback ngoại tuyến).
  - **Bot cảnh báo Telegram & Zalo** tự động gửi bản tin xả lũ / mưa lớn vượt ngưỡng (tùy chọn cấu hình qua `.env`).
  - **SQLite WAL** lưu trữ sổ tay khảo sát `16` điểm `HWM` (xuất CSV chuẩn), lịch sử SCADA có gắn cờ QC `SUSPECT_SPIKE`, báo cáo sự cố ngập/sạt lở hiện trường gắn tọa độ, và phát hành bản tin cảnh báo 4 cấp có xác thực `X-API-Key`.
  - **Tra cứu Điểm ngập (`Point Flood Inspector`)**, nhảy nhanh địa danh, chia sẻ kịch bản qua URL, xuất báo cáo in/PDF, **XLSX 4 sheet** (`/api/export/report.xlsx`), và xuất GeoJSON.

## Vận hành nhanh Production (Single-Origin trên cổng `8000`)
```powershell
cd d:\!-Research\02_Xu_ly\baha_floodguard_app
.\build_prod.ps1
.\start_prod.ps1 -BindHost 127.0.0.1 -Port 8000
```
Truy cập ứng dụng hoàn chỉnh tại: `http://127.0.0.1:8000` (API docs tại `/docs`).

## Chạy bằng Docker Compose
```bash
cp .env.example .env
docker compose up -d --build
```
Chi tiết vận hành, bảo mật và sao lưu xem tại [`DEPLOYMENT.md`](./DEPLOYMENT.md).

## Vận hành và phát hành

Xem [PRODUCTION_RELEASES.md](./PRODUCTION_RELEASES.md) để chạy production trên Windows, kiểm tra trạng thái dịch vụ, ghi changelog, tăng version, tạo GitHub Release và nhận thông báo bản phát hành mới. Nhật ký phiên bản nằm trong [CHANGELOG.md](./CHANGELOG.md).
