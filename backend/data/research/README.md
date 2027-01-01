# Kiểm tra Δh bằng dữ liệu mở và máy hiện có

Đây là kiểm tra độ nhạy phục vụ feedback số 2. Không có khảo sát thực địa,
không dùng dịch vụ trả phí và không huấn luyện lại hay thay thế mô hình production.

## Kết quả của bộ thử

20 cấu hình, mỗi cấu hình chạy cặp S1/S2 bằng cùng bộ giải vật lý, địa hình nền,
mưa, lưu lượng, triều và điều kiện ban đầu. Chỉ khác phần CT.01. Thay từng nhóm
lưu lượng, mưa, độ nhám, triều, khả năng thoát qua cống, cao trình bổ sung CT.01,
sai lệch địa hình liên tục; thêm hai cấu hình kết hợp và một địa hình FABDEM.

| Chỉ tiêu phía Tây 0–5 km | Trung vị qua các cấu hình | Nhỏ nhất–lớn nhất |
| --- | ---: | ---: |
| Δh trung bình vùng | 0,00569 m | 0,00141–0,02661 m |
| P95 Δh theo không gian | 0,06153 m | 0,01918–0,18394 m |

Các khoảng trên là min/max của 20 giả định đã thử, **không phải khoảng tin cậy
95%, không phải các cận bao hết sai số và không tự áp dụng cho kịch bản đang chọn**.
Trung vị ở đây là trung vị của chỉ tiêu qua các cấu hình, không phải ước lượng
trung tâm của một phân bố xác suất đã hiệu chỉnh. P95 mô tả phân bố giữa các ô
không gian, không mô tả mức độ chắc chắn. P95 dương không có nghĩa mọi ô tăng ngập.

Trong cấu hình gốc, thay địa hình hiện có bằng phương án FABDEM có giữ hiệu chỉnh
lòng sông làm P95 phía Tây thay đổi từ 0,06153 m thành 0,04897 m. Không suy ra
phương án nào đúng hơn ngoài thực tế.

Đối chiếu đúng các mô hình đang có trong bundle, ở lưới 150 m và cấu hình gốc:

| Chế độ production | P95 Δh phía Tây |
| --- | ---: |
| AI nhanh | 0,04676 m |
| Lai vật lý và AI | 0,05210 m |

AI hiện tại **có** biểu diễn chênh lệch trong cấu hình này. Không dùng kết quả
LightGBM bằng 0 của các kiểm định cũ để kết luận phiên bản hiện tại cũng bằng 0.
Chênh lệch tuyệt đối trung bình giữa hai bản đồ Δh ở vùng Tây là 0,00954 m;
đây là bất đồng giữa mô hình, chưa phải sai số so với quan trắc. Hai mô hình
gần nhau không chứng minh chúng đúng ngoài thực tế.

Ở Hòa Thịnh, tín hiệu CT.01 của bộ thử cold-start 12 giờ này gần 0. Điều đó
không chứng minh xã không ngập hoặc CT.01 không có tác động trong trận lũ thực.
Kết quả phụ thuộc cả thời gian mô phỏng, điều kiện ban đầu và cấu hình lòng sông.

## Phạm vi và giới hạn

- Bộ giải trên lưới 300 m, profile C4 `c4_d35_n025`, khởi đầu khô, chạy 12 giờ.
- Cấu hình gốc: Q=16.100 m³/s, mưa 260 mm/24h, triều nền 1,9 m; thủy đồ tổng hợp,
  triều động và mưa phân bổ theo tốc độ 24 giờ. Đây không phải tái dựng đầy đủ
  thủy đồ quan trắc của trận lũ tháng 11/2025.
- So sánh chênh lệch **độ sâu cực đại trong 12 giờ** giữa hai kịch bản. Hai cực đại
  có thể xảy ra khác thời điểm; không diễn giải thành chênh áp đồng thời qua đường.
- Vùng thống kê cố định, gồm cả ô khô. Một ô 300 m được chọn khi ít nhất một nửa
  diện tích của nó thuộc vùng trên lưới 150 m. Không trộn với các audit dùng mặt nạ
  chỉ gồm ô ướt hoặc thời điểm khác.
- Q, mưa và độ nhám được thử ở 80%/120% giá trị gốc; triều ±0,3 m, α cống 2%/15%,
  phần cao trình CT.01 bổ sung trên S1 ±1 m. Đây là giả định thử độ nhạy, không phải
  khoảng sai số đo được ở Ba Hạ. Tổ hợp `lower`/`upper` chỉ là tên cấu hình,
  không được hiểu là cận dưới/cận trên toàn bộ tác động.
- Sai lệch địa hình dùng một trường liên tục với seed 42, làm trơn sigma 3 ô,
  biên độ danh định ±0,5/±1 m, giảm dần về biên và giữ mốc biển/đầu vào. Chỉ một
  mẫu sai lệch không bao quát toàn bộ bất định. Cao trình công trình so với nền
  được giữ khi thay đổi địa hình; cùng sai lệch áp dụng cho cả S1 và S2.
- Quy tắc phân loại chiều dùng ngưỡng ±0,01 m để tránh gán nhãn cho tín hiệu rất
  nhỏ. Đây là quy tắc báo cáo, không phải độ chính xác địa hình hay ngưỡng chứng
  minh thống kê. Không diễn giải số cấu hình cùng chiều thành xác suất thực tế.
- Kiểm tra cấu hình gốc với bước thời gian tối đa 18 s/9 s cho chênh P95 phía Tây
  khoảng 0,000110 m; chênh Δh lớn nhất giữa hai lần chạy khoảng 0,00651 m.
  Điều này chỉ kiểm tra độ nhạy số trong cấu hình gốc, không chứng minh hội tụ
  theo lưới hoặc độ chính xác thực địa.

## Dữ liệu địa hình và quan trắc vệ tinh

FABDEM V1-2: [Đại học Bristol](https://data.bris.ac.uk/data/dataset/s5hqmjcdj8yo2ibzi9b4ew3sn),
giấy phép CC BY-NC-SA 4.0. Tải bốn ô N12E108, N12E109, N13E108, N13E109 bằng HTTP
Range, khoảng 72 MB tổng dữ liệu tile; không tải toàn bộ ZIP khoảng 1,7 GB.
Chỉ giữ sản phẩm trung bình hóa 300 m khoảng 43 KB và tệp nguồn gốc tính toán.

FABDEM bắt nguồn từ Copernicus, chưa phải dữ liệu kiểm chứng độc lập. Phương án
thử giữ phần hiệu chỉnh lòng sông của mesh hiện có, giữ mốc biên và chuyển tiếp
địa hình về biên; chưa phải thay toàn bộ địa hình production.

Các audit cũ được dẫn riêng trong JSON với SHA-256, không gộp vào khoảng mới.
Kết quả SAR RTC đúng thời điểm trong `corrected_observation_audit.json` có CSI
0,3276 và precision 0,3874. Đây là kết quả lưu của cấu hình audit cũ, không phải
kiểm chứng mới cho profile C4/FABDEM. Nó kiểm tra phạm vi ngập, chưa xác nhận
độ sâu đến cm hoặc quan hệ nhân quả riêng CT.01.

## Chạy lại

Tại thư mục gốc ứng dụng, dùng Python của môi trường nghiên cứu đã cài sẵn:

```powershell
& 'D:\!-Research\02_Xu_ly\.venv\Scripts\python.exe' backend/scripts/fetch_fabdem_aoi.py
& 'D:\!-Research\02_Xu_ly\.venv\Scripts\python.exe' backend/scripts/audit_delta_h.py
& 'D:\!-Research\02_Xu_ly\.venv\Scripts\python.exe' -m unittest discover -s backend/tests -p test_delta_h_audit.py -v
```

Lệnh tải địa hình bỏ qua nếu sản phẩm đã có. Bộ audit dùng cache theo checksum
của mã, mesh, địa hình và mô hình; đổi nguồn thì sinh bộ cache mới. Kết quả được
ghi vào `backend/data/research/delta_h_robustness.json` và bản sao tại
`02_Xu_ly/results/delta_h_robustness.json`. Cache không đưa vào Git.

Endpoint đọc: `/api/research/delta-h-audit`. Endpoint chỉ trả kết quả tính trước,
không chạy bộ giải khi người dùng mở trang. Nếu nguồn thay đổi từ lúc audit,
`artifacts_current=false` và giao diện yêu cầu chạy lại trước khi dùng khoảng.
Nếu thiếu/hỏng báo cáo, endpoint trả 503 và giao diện không gán khoảng giả.

Các chú thích giới hạn đã được thêm vào phần điều khiển, chú giải Δh, mặt cắt,
KPI mở rộng, báo cáo in, response dự đoán, metadata GeoJSON và Excel. Mở mục
“Xem kiểm tra độ nhạy 0 đồng đã chạy” để đọc các khoảng và đối chiếu hai chế độ.

Chưa triển khai lên máy chủ công khai. Các số liệu trên chỉ thuộc bộ thử có
nguồn gốc đi kèm; không đủ cơ sở khẳng định CT.01 làm nước thực tế dâng đúng
một số cm cụ thể.
