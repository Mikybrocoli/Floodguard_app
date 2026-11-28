# BaHa-FloodGuard WebGIS Production (`v3.0.0`)

Hệ thống WebGIS Giám sát, Dự báo & Điều hành Ứng phó Ngập lụt Hạ du Thủy điện Sông Ba Hạ (tích hợp đối chứng Cao tốc `CT.01` & Siêu lũ lịch sử `19/11/2025` `16.100 m³/s`).

## Kiến trúc & Tính năng Production
- **2 Động cơ Suy luận AI & Thủy lực (`SurrogateEngine`):**
  - `fast_lgbm`: LightGBM 3 trạng thái (`S0` 1993, `S1` QL.1A 2021, `S2` QL.1A + CT.01 2025) tốc độ `< 60 ms`.
  - `lsg_hybrid`: Mô hình lai vật lý `LSG-LightGBM` chạy trực tiếp bộ giải nước nông 2D lưới `600m` (`physics_2d.py`) + hiệu chỉnh phần dư `150m`, hỗ trợ thay đổi khẩu độ cống `culvert_alpha ∈ [2%, 30%]` (Gap A) và áp dụng các phương án mở rộng Pareto `P-01..P-07` (Gap E).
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
