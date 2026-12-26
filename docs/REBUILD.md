# Card Credit v2

Mục tiêu: biết khoản cần trả, hạn trả trong tháng và nhận nhắc email. Một chủ tài khoản,
VND, múi giờ Asia/Ho_Chi_Minh. Không ngân sách, cashback, danh mục ưu đãi, MCP hoặc sổ
giao dịch chi tiêu trong luồng chính.

## Kiến trúc

Frontend React/Vite + Nginx nằm ở card-credit-fe; Fastify/TypeScript API nằm ở
card-credit-be; chart triển khai v2 nằm tại v2/ trong card-credit-helm-chart. Hai image
được kiểm tra và ghim độc lập. SQLite dùng persistent volume, một replica/Recreate;
không cần Mongo/Redis hoặc queue service riêng cho một người dùng.
Tác vụ IMAP và nhắc SMTP chạy nền trong cùng tiến trình. Secrets qua môi trường.

Sao kê ngân hàng là nguồn số tiền chốt kỳ, không suy ra từ lịch sử giao dịch. Thanh toán
là các bản ghi riêng có idempotency key, hỗ trợ trả một phần và hủy ghi nhận sai.
Không lấy tổng các sao kê làm số dư thẻ thời gian thực. Số còn trả theo sao kê = số tiền
chốt kỳ trừ các thanh toán được ghi nhận cho kỳ đó, không âm, không trả vượt.

Email/PDF/text → bản nháp → chủ tài khoản kiểm tra → sao kê chính thức. Bộ đọc dựa vào
nhãn song ngữ, ngày đầy đủ và số thẻ cuối, không đoán ngày còn thiếu. Không tự xác nhận
kể cả bộ đọc có đủ dữ liệu. Không gọi AI bên ngoài hoặc tải ảnh/link trong email.
PDF có mật khẩu cần nhập lại file cùng mật khẩu; password không lưu, không ghi log.

## Bất biến

- Tiền là số nguyên VND; ngày ISO được kiểm tra có thật. Hạn trả không trước ngày sao kê.
- Một sao kê cho một thẻ/ngày chốt. Bản điều chỉnh khác số tiền/hạn trả báo xung đột,
  không ghi đè. Cùng bytes nhập lại không tạo nháp trùng.
- Chặn thêm kỳ có số tiền dương khi thẻ còn kỳ chưa trả đủ. Bản đầu chưa xử lý dư nợ
  chuyển kỳ; không cộng trùng số dư ngân hàng mang từ kỳ cũ sang kỳ mới.
- Xác nhận nháp, thanh toán và hoàn tác đều qua SQLite transaction.
- Nhắc 7/3/1/0 ngày trước hạn, mỗi ngày khi quá hạn; sau 09:00 giờ Việt Nam.
  Đọc lại số còn trả khi gửi; trả đủ thì loại khỏi email, trả một phần thì dùng số mới.
- Outbox bền vững, có retry, một khóa cho sao kê/hạn trả/ngày gửi. Message-ID ổn định.
  SMTP chỉ xác nhận máy chủ đã nhận; lỗi kết nối sau khi nhận hoặc crash trước khi lưu
  kết quả vẫn có thể gây thư lặp. Không tuyên bố exactly-once hoặc đã đến inbox.
- Mọi API dữ liệu cần session; cookie HttpOnly/SameSite; mutation kiểm tra Origin;
  login có giới hạn thử; không có đăng ký công khai. Demo chỉ bind loopback, tắt email.

## Chuyển đổi hệ thống cũ

Chủ dự án đã xác nhận toàn bộ dữ liệu nghiệp vụ cũ là nháp và cho phép xóa. Đã backup
rồi dọn Mongo của ứng dụng cũ và SQLite preview; tài khoản đăng nhập và danh mục sản
phẩm tham khảo ở hệ thống cũ được giữ. Xem [DATA-RESET.md](DATA-RESET.md).

V2 bắt đầu sạch, không migrate các thẻ/sao kê/thanh toán nháp. Ở thời điểm viết tài liệu này, chưa thay image/ingress
production bằng v2. Trước chuyển vẫn cần thiết lập chủ tài khoản v2, email và kiểm tra
sao kê thật. Backup cũ vẫn có thể dùng để phục hồi nếu cần, nhưng không tự nhập lại
dữ liệu này khi triển khai hoặc khởi động app.

## Kiểm chứng

Test bộ đọc, ngày/tiền, nhập trùng, sai thẻ, xung đột sao kê, trả một phần, hoàn tác,
trùng request, đổi payload, nhắc đúng ngày/múi giờ, retry SMTP và dừng nhắc sau trả đủ.
Test API auth/Origin, dữ liệu lưu sau restart, UI nhập → duyệt → trả tiền.
SMTP/IMAP thật và mẫu ngân hàng thực chỉ có thể kiểm chứng sau khi cấu hình kết nối.

## Phạm vi vận hành đã đối chiếu ngày 26/12/2026

Phần chuyển đổi và DATA-RESET.md là lịch sử. Ứng dụng Argo đã chuyển sang
v2 rồi được gỡ trong [d58fcb8](https://github.com/devsecopslonghn/k8s-namepsace-chart/commit/d58fcb84aaabe03717c7af2a756870275458122d).
Không dùng hướng dẫn cũ để khởi tạo lại dịch vụ hoặc dữ liệu.
Chế độ PUBLIC_ACCESS cho phép cả xem lẫn ghi không cần phiên. Độc lập với demo,
chế độ này vẫn kiểm tra Origin và giới hạn tần suất. Cấu hình mặc định cần mật khẩu.
