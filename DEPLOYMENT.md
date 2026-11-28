# Hướng dẫn Triển khai & Vận hành Thực tế (Production Deployment Guide)

## 1. Yêu cầu Hệ thống
- **Chạy trực tiếp trên Windows/Linux:** Python `3.11+` (`requirements.txt`), Node.js `20+` (chỉ cần lúc build `frontend/dist`), thư viện hệ thống `libgomp1` (trên Linux cho LightGBM).
- **Chạy Container:** Docker `24+` & Docker Compose `v2+`.

## 2. Biến môi trường (`.env`)
Sao chép `.env.example` thành `.env` và đổi `BAHA_OPERATOR_API_KEY`:
- `BAHA_ENV`: `production` hoặc `development`.
- `BAHA_OPERATOR_API_KEY`: khóa xác thực header `X-API-Key` khi phát hành bản tin chỉ huy, xác minh/đóng sự cố, hoặc chạy `reload-research-data?force_full=true`.
- `BAHA_CORS_ORIGINS`: danh sách origin hợp lệ phân tách bằng dấu phẩy.
- `BAHA_LIVE_METEO_TTL_SECONDS`: chu kỳ cache API Open-Meteo / GloFAS (mặc định `900` giây = `15 phút`).
- `BAHA_ENABLE_AUTO_SYNC`: `true` khi chạy cạnh thư mục nghiên cứu `02_Xu_ly/`, đặt `false` trong container độc lập.

## 3. Quy trình Build & Kiểm thử trước khi Go-Live
```powershell
.\build_prod.ps1
```
Lệnh này thực hiện tuần tự:
1. Đồng bộ gói dữ liệu không gian (`150m`, `600m`, `30m`), `6` lớp SAR, và trọng số `LightGBM` + `LSG`.
2. Biên dịch TypeScript + Vite thành tệp tĩnh tại `frontend/dist/`.
3. Chạy bộ kiểm thử tự động `backend/tests/test_api.py` (kiểm định tính đơn điệu vật lý, SQLite WAL, Auth, Live Weather, SPA).

## 4. Vận hành & Sao lưu Dữ liệu Hiện trường
- Cơ sở dữ liệu vận hành SQLite nằm tại `backend/data/operational/floodguard_ops.db` (chế độ `WAL`).
- Để sao lưu nóng không cần tắt server:
  ```bash
  sqlite3 backend/data/operational/floodguard_ops.db ".backup 'backup_ops.db'"
  ```
- Giám sát sức khỏe dịch vụ qua endpoint `GET /api/health` (liveness) và `GET /api/ready` (readiness).
- Khi triển khai sau Nginx / Caddy với HTTPS: proxy toàn bộ `/` về `http://127.0.0.1:8000` (single-origin cho cả SPA, `/api/*`, và `/static/tiles/*`).
