# Hướng dẫn Triển khai & Vận hành Thực tế (Production Deployment Guide)

## 1. Yêu cầu Hệ thống
- **Chạy trực tiếp trên Windows/Linux:** Python `3.11+` (`requirements.txt`), Node.js `20+` (chỉ cần lúc build `frontend/dist`), thư viện hệ thống `libgomp1` (trên Linux cho LightGBM).
- **Chạy Container:** Docker `24+` & Docker Compose `v2+`.

## 2. Biến môi trường (`.env`)
Sao chép `.env.example` thành `.env` và đặt `BAHA_OPERATOR_API_KEY` riêng (ít nhất 32 ký tự ngẫu nhiên). Production từ chối khởi động nếu khóa trống, quá ngắn hoặc là khóa mẫu cũ. Có thể tạo khóa bằng `python -c "import secrets; print(secrets.token_urlsafe(32))"`; lưu riêng và không commit `.env`.
- `BAHA_ENV`: `production` hoặc `development`.
- `BAHA_OPERATOR_API_KEY`: khóa xác thực header `X-API-Key` khi đọc/xuất/sửa/xác minh khảo sát, xem lịch sử khảo sát, đọc chi tiết/ảnh sự cố, phát hành bản tin, xác minh/đóng sự cố và **mọi** lần gọi `reload-research-data`. Docker Compose đọc `.env`, không đọc `.env.example`. Trên UI, nhập khóa trong Trung tâm Điều hành; khóa chỉ giữ trong bộ nhớ của tab.
- `BAHA_CORS_ORIGINS`: danh sách origin hợp lệ phân tách bằng dấu phẩy.
- `BAHA_LIVE_METEO_TTL_SECONDS`: chu kỳ cache API Open-Meteo / GloFAS / EVN SCADA (mặc định `600` giây = `10 phút`).
- `BAHA_ENABLE_AUTO_SYNC`: `true` khi chạy cạnh thư mục nghiên cứu `02_Xu_ly/`, đặt `false` trong container độc lập.
- `BAHA_TELEGRAM_BOT_TOKEN`, `BAHA_ZALO_BOT_TOKEN`, `BAHA_ZALO_WEBHOOK_SECRET`, `BAHA_GEMINI_API_KEY`: cấu hình tùy chọn cho bot cảnh báo Telegram/Zalo và lọc tin rác sự cố bằng Gemini.

## 3. Quy trình Build & Kiểm thử trước khi Go-Live
```powershell
.\build_prod.ps1
```
Lệnh này thực hiện tuần tự:
1. Đồng bộ gói dữ liệu không gian (`150m`, `300m` nạo vét + `600m` dự phòng, `30m`), `6` lớp Sentinel-1 RTC, lớp `permanent_water_30m`, và trọng số `fast_lgbm_12h` + `lsg_v3_carved_300m_12h`.
2. Biên dịch TypeScript + Vite thành tệp tĩnh tại `frontend/dist/`.
3. Chạy `backend/tests/test_security_regressions.py`, `backend/tests/test_api.py`, `backend/tests/test_zalo_bot.py` và `backend/tests/test_telegram_bot.py` (bảo mật, nhất quán dữ liệu, đơn điệu vật lý, SQLite WAL, VPMC 4 đoạn, Live Weather, XLSX export, Telegram/Zalo bot, SPA). Tests dùng database tạm, khóa ngẫu nhiên, tắt auto-sync và không tái tạo dữ liệu nghiên cứu.

Kiểm tra hồi quy trình duyệt sau khi build frontend:
```powershell
cd frontend
node tests/security-regressions.mjs
```
Test dùng Chrome/Edge headless với profile tạm và API giả trên localhost, kiểm tra popup XSS, báo cáo khi phản hồi đến muộn/lỗi, tải ảnh/Excel bằng header xác thực và xóa dữ liệu riêng khi đổi/xóa khóa. Nếu không tìm được trình duyệt, đặt `CHROME_BIN` tới executable đã cài.

## 4. Vận hành & Sao lưu Dữ liệu Hiện trường
- Cơ sở dữ liệu vận hành SQLite nằm tại `backend/data/operational/floodguard_ops.db` (chế độ `WAL`).
- Để sao lưu nóng không cần tắt server:
  ```bash
  sqlite3 backend/data/operational/floodguard_ops.db ".backup 'backup_ops.db'"
  ```
- Giám sát sức khỏe dịch vụ qua endpoint `GET /api/health` (liveness) và `GET /api/ready` (readiness).
- Khi triển khai sau Nginx / Caddy với HTTPS: proxy toàn bộ `/` về `http://127.0.0.1:8000` (single-origin cho cả SPA, `/api/*`, và `/static/tiles/*`).
- Docker Compose chỉ công bố cổng `127.0.0.1:8000:8000`. Reverse proxy chạy trên cùng máy chủ sẽ truy cập được; nếu proxy chạy trong container khác, dùng mạng Docker riêng và tên service thay vì `127.0.0.1` của container proxy.

### Quyền đọc dữ liệu hiện trường

- `GET /api/ops/field-surveys`, `/api/ops/field-surveys/export.csv`, `/api/ops/incidents` và `/api/ops/incidents/photos/{filename}` yêu cầu `X-API-Key`. Thiếu/sai khóa trả `401`; phản hồi dữ liệu riêng dùng `Cache-Control: private, no-store`.
- Bản đồ công khai dùng `GET /api/public/incidents`: chỉ sự cố `VERIFIED`, tối đa 200 bản gần nhất; tọa độ làm tròn 3 chữ số thập phân (khoảng 100 m). Tên người báo, địa chỉ tự nhập, mô tả tự do, ghi chú AI và ảnh không được công bố. Việc làm tròn chỉ giảm độ chính xác vị trí, không bảo đảm ẩn danh tuyệt đối.
- `POST /api/ops/incidents` vẫn nhận báo cáo công dân với giới hạn gửi hiện có. Báo cáo mới chỉ xuất hiện công khai sau khi người điều hành xác minh.
- Excel công khai vẫn xuất kết quả mô phỏng nhưng không có hàng dữ liệu khảo sát. Muốn có khảo sát, gửi `X-API-Key` khi tải `/api/export/report.xlsx`; khóa sai bị từ chối. UI tự gửi header cho ảnh/Excel và không đưa khóa vào URL. Xóa khóa trong Trung tâm Điều hành để xóa dữ liệu riêng đang hiển thị.
- Giữ bucket ảnh ở chế độ private và không công bố URL storage trực tiếp. Quyền API không bảo vệ ảnh đã được đưa lên một bucket public hoặc dữ liệu người dùng đã tải về trước đó.

## 5. Thay đổi vận hành của đợt sửa chặng 9

- Lưu số đo luôn đưa khảo sát về `PENDING`. Duyệt riêng qua nút **Xác minh số đo đã lưu**, cần tên người đo, chênh lệch HWM và tên người duyệt. Lịch sử trước/sau và dấu vết khóa được lưu trong `field_survey_audit`; API `GET /api/ops/field-surveys/{id}/history` cần khóa. Đây vẫn là khóa dùng chung, chưa phải tài khoản và phân quyền cá nhân.
- Khi khởi động bản mới, các khảo sát `VERIFIED` cũ không có lịch sử duyệt được chuyển về `PENDING`, giữ nguyên số đo và ghi `REVIEW_REQUIRED`. Bản tin tham chiếu khẩn cấp do bản cũ tự tạo được vô hiệu hóa bằng đối chiếu chính xác nội dung; bản ghi vẫn được giữ. Database mới không tự tạo sự cố/bản tin minh họa. Sao lưu trước lần khởi động nâng cấp.
- Reload: một tác vụ tại một thời điểm, tối đa một lần/phút. Dự báo/tra cứu/xuất GIS: tối đa hai tác vụ đồng thời và 120 yêu cầu/phút/IP. Gửi sự cố: 10 lần/phút/IP. Giới hạn trong RAM áp dụng cho **mỗi process**; khi chạy nhiều worker/replica cần giới hạn dùng chung tại reverse proxy. Làm mới khí tượng được gộp trong ít nhất 30 giây.
- Ngoài miền mô phỏng trả `OUT_OF_DOMAIN`; ô không thuộc vùng tính toán trả `NO_DATA`. Không suy diễn độ sâu bằng 0 trong các ô này là an toàn. Tham chiếu 30m (cận số học tối đa `+1,655 m`, chưa kiểm chứng thực địa) chỉ hiện trong tra cứu khi khớp kịch bản `Q_routed=18.133,43` (hoặc `16.100`), `R=260`, `triều=1,9`, `S2−S1`, `α=6%`; lớp raster 30m có nhãn tham chiếu cố định.
- Báo cáo chỉ dùng kết quả khớp đầu vào và phiên bản dữ liệu đang biết. Khi dữ liệu thay đổi, GeoJSON có phiên bản cũ bị từ chối `409` và cần chạy lại. Phiên bản hiện tại là bộ đếm trong process; định danh mô hình bền vững qua lần khởi động thuộc bước vận hành tiếp theo.
- Mưa được tổng hợp theo timestamp, với mốc là giờ UTC hoàn chỉnh gần nhất. Dữ liệu thiếu không được thay bằng 0 để giả định không mưa. Fallback lịch sử được ghi rõ và không thể tự áp dụng như điều kiện hiện tại. GloFAS là lưu lượng sông mô phỏng theo ngày, không phải số đo xả hồ; khi áp dụng Q/mưa, UI giữ nguyên triều đang nhập.

## 6. Việc còn lại trước nghiệm thu vận hành

Chặng 9 xử lý lỗi phần mềm, không thay thế chặng 10 kiểm định thực địa. Cần đối soát HWM, thời điểm SAR, mực nước và trận lũ độc lập; công bố sai số, bất định và phạm vi áp dụng. Sau đó thực hiện chặng 11 diễn tập người dùng, tài khoản/phân quyền cá nhân, kiểm thử tải và khôi phục backup; chặng 12 mở rộng kết nối quan trắc và dữ liệu phơi lộ theo kết quả thử nghiệm. Không coi việc build/test phần mềm đạt là xác nhận độ chính xác cảnh báo ngập ngoài thực địa.

## 7. Chạy production, phát hành và nhận thông báo cập nhật

Quy trình chạy ứng dụng, đặt SemVer, ghi changelog, tạo tag/release và theo dõi thông báo GitHub được ghi tại [PRODUCTION_RELEASES.md](./PRODUCTION_RELEASES.md). Workflow phát hành tự tạo GitHub Release khi push tag dạng `vX.Y.Z`; người dùng cần bật Watch → Custom → Releases trên repository để nhận thông báo.
