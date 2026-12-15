# ADR-0002: Chỉ có chat, dạng PWA; không app native, không Telegram

- Ngày: 2026-12-14
- Trạng thái: Chấp nhận

## Bối cảnh

Cần dùng được trên điện thoại, cài đặt ít nhất có thể. Đã cân nhắc: Telegram/kênh chat bên ngoài, app native, PWA.

## Quyết định

- Giao diện kiểu Duet: **chỉ có chat** (kèm hộp thư việc cần duyệt), không làm lại cả IDE.
- Là **PWA** (React + Vite) do chính server của người dùng phục vụ tại `/`. Không làm app iOS/Android native.
- **Không qua Telegram** hay kênh chat của bên thứ ba.

## Lý do

- PWA cài từ trình duyệt, không qua chợ ứng dụng, không tốn phí tài khoản nhà phát triển.
- PWA nhận được thông báo đẩy (Android; iOS 16.4+ khi đã thêm vào màn hình chính).
- Dữ liệu không đi qua dịch vụ chat bên ngoài.

## Hệ quả

- Trên iOS, thông báo chỉ chạy khi PWA đã thêm vào màn hình chính và có thể không có nút hành động trong thông báo.
- Một số máy Android (ví dụ Honor) có thể chặn thông báo vì tối ưu pin: cần hướng dẫn tắt tối ưu pin.
