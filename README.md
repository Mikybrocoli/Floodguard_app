# BaHa-FloodGuard WebGIS Production (`v3.1.0`)

Hệ thống WebGIS Giám sát, Dự báo & Điều hành Ứng phó Ngập lụt Hạ du Thủy điện Sông Ba Hạ (tích hợp đối chứng Cao tốc `CT.01`, Siêu lũ `19/11/2025` `16.100 m³/s` / `18.133,43 m³/s` hợp lưu VPMC và lũ kép sau thông xe `28–30/11/2026` `W7` `2.525,6 m³/s`).

## Kiến trúc & Tính năng Production (`v3.1.0`)
- **2 Động cơ Suy luận AI & Thủy lực (`SurrogateEngine`):**
  - `fast_lgbm`: LightGBM 3 trạng thái (`S0` 1993, `S1` QL.1A 2021, `S2` QL.1A + CT.01 2025) tốc độ `< 60 ms`.
  - `lsg_hybrid` (`LSG_raw` hậu kiểm Paper 2): chạy trực tiếp bộ giải nước nông 2D lưới `600m` (`physics_2d.py`) + hiệu chỉnh phần dư `150m` không kẹp cắt tràn đồng, hỗ trợ thay đổi khẩu độ cống `culvert_alpha ∈ [2%, 30%]` (Gap A) và áp dụng các phương án mở rộng Pareto `P-01..P-07` (Gap E).
- **Đồng bộ Paper 2 (`v3.1.0`):**
  - Kịch bản chuẩn sau thông xe `nov2026_double_pulse` (`2.525,6 m³/s`, `W7`, QĐ `2136/QĐ-TTg`).
  - Mưa `8` tiểu vùng (`4` thượng nguồn + `4` hạ du nội suy nghịch đảo khoảng cách IDW `Củng Sơn / Tuy Hòa / Hòa Thịnh / Ô Loan`).
  - **Hộp cát Công trình Mới Thi công (`custom_barriers`):** vẽ tuyến đường/đê mới 2 điểm trên bản đồ, đồng bộ ΔH trên `POST /api/predict-flood`, `GET /api/point-inspect`, `GET /api/cross-section`, và `GET /api/export/scenario.geojson`.
  - **Dự báo điều kiện 1–24 giờ:** `GET /api/paper2/predictability` và `POST /api/paper2/forecast-envelope` (5 mốc `1, 3, 6, 12, 24 h` theo `Hold` / `Trend` / `Balance`, `decision: Research evaluation only`).
- **Dữ liệu Viễn thám & Vi địa hình:** Đầy đủ `6` ảnh Sentinel-1A/1C (`2020`, `2021`, và chuỗi 4 mốc `15/11`, `16/11`, `21/11`, `28/11/2025`), lớp điểm nóng lưới lồng `30m` Hòa Thịnh (`+0,873 m`), `561` cầu/cống OSM, và `12` điểm GPS khảo sát `HWM`.
- **Vận hành Thực tế (`Operational Persistence`):**
  - Đồng bộ thời tiết & dòng chảy thời gian thực qua **Open-Meteo Forecast + GloFAS Flood API** (TTL `15 phút`, tự động fallback ngoại tuyến).
  - **SQLite WAL** lưu trữ sổ tay khảo sát `12` điểm `HWM` (xuất CSV chuẩn), báo cáo sự cố ngập/sạt lở hiện trường gắn tọa độ, và phát hành bản tin cảnh báo 4 cấp có xác thực `X-API-Key`.
  - **Tra cứu Điểm ngập (`Point Flood Inspector`)**, nhảy nhanh địa danh, chia sẻ kịch bản qua URL, xuất báo cáo in/PDF và xuất GeoJSON.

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
