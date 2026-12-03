# Khởi tạo dữ liệu sạch — 03/12/2026

Chủ dự án xác nhận dữ liệu hiện tại đều là nháp và cho phép dọn database.
Không di chuyển các thẻ/sao kê/giao dịch nháp sang v2.

## Hệ thống đang chạy

Đã đối chiếu ingress `card-credit.apps.drgdevlab.com`, namespace `card-credit`,
deployment `card-credit-backend` và tên Mongo database `card-credit` trước khi thao tác.

- Dừng backend về 0 replica trong khi backup và dọn, để chặn API/MCP/worker ghi dữ liệu.
- Backup đầy đủ 26 collection, 665 document thành gzip NDJSON dùng canonical BSON
  Extended JSON, kèm số lượng và index từng collection. ObjectId/Date/Binary giữ kiểu.
- Đọc lại bằng BSON EJSON trong pod, tải backup về workspace, kiểm tra SHA-256 và đếm
  lại từng document tại máy local trước khi xóa.
- Xóa 599 document thuộc các collection nghiệp vụ/lịch sử; giữ collection và index.
- Giữ 3 tài khoản đăng nhập, 33 sản phẩm thẻ tham khảo, 30 ảnh sản phẩm. Không đổi mật
  khẩu, secret, image, ingress hoặc tài nguyên database khác.
- Khôi phục backend về 1 replica, rollout thành công và kiểm tra lại: thẻ, tài khoản
  tài chính, sao kê, giao dịch, phí, cashback, nhắc hạn và các lịch sử nháp đều bằng 0.
- Đã xóa pod bảo trì sau khi hoàn tất.

Các số chính trước → sau:

| Collection            | Trước | Sau |
| --------------------- | ----: | --: |
| creditcards           |     5 |   0 |
| cardstatements        |    18 |   0 |
| financialtransactions |   100 |   0 |
| accounts              |     6 |   0 |
| cardfeepayments       |     1 |   0 |
| monthlycardcashbacks  |     4 |   0 |
| reminderdeliveries    |     1 |   0 |
| calendarsubscriptions |     3 |   0 |
| users                 |     3 |   3 |
| cardproducts          |    33 |  33 |
| cardproductimages     |    30 |  30 |

Backup và bằng chứng số lượng nằm trong thư mục bị gitignore, quyền truy cập hạn chế:
`backups/draft-reset-20261203-150735/`.
Bao gồm `mongodb.ndjson.gz`, `mongodb.manifest.json`, `reset-result.json`,
`verified-before-restart.json`, `after-restart.json` và metadata thao tác.
Backup chứa dữ liệu tài chính và thông tin đăng nhập đã hash; không đưa vào Git.
Kiểm tra roundtrip và checksum đã thực hiện; chưa chạy restore thử vào Mongo khác.

## Bản v2 local

Đã backup rồi dọn SQLite `data/demo.sqlite`: 3 thẻ, 3 sao kê, 2 thanh toán và 1 bản
nháp được xóa; tất cả 8 bảng ứng dụng rỗng. Cấu trúc database được giữ nguyên.
Backup SQLite nằm trong `backups/sqlite-before-reset-2026-12-03T15-10-00.083Z-05d45deb.sqlite`.

Đã bỏ tự động tạo dữ liệu demo khi khởi động. `DEMO_MODE=true` chỉ cho phép mở local
không cần mật khẩu và tắt email, không đồng nghĩa với seed dữ liệu.
Chỉ `DEMO_MODE=true SEED_DEMO_DATA=true` mới chủ động tạo mẫu; có marker seed một lần.
Các test trình duyệt dùng database tạm riêng và bật flag này để không làm bẩn preview.

Lệnh reset SQLite có backup và kiểm tra đúng schema:

```bash
# Dừng app trước khi chạy. DATABASE_PATH phải là file có thật.
DATABASE_PATH=./data/demo.sqlite npm run reset:data
```

Không có API/HTTP endpoint xóa toàn bộ dữ liệu. Script vận hành Mongo trong
`scripts/ops/` yêu cầu xác định đích, backup khớp số lượng/checksum và kiểm tra
collection; không tự chạy khi deploy.

## Triển khai v2 tiếp theo

V2 sẽ bắt đầu bằng dữ liệu sạch. Vẫn cần thiết lập tài khoản chủ của v2, kết nối email
và kiểm chứng sao kê thật trước khi đổi ingress/image sang bản mới. Giữ các tài khoản
đăng nhập ở bản cũ không đồng nghĩa đã chuyển xác thực sang v2.
