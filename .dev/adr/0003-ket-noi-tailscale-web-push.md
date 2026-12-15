# ADR-0003: v1 kết nối qua Tailscale, thông báo bằng Web Push; nhà phát triển không tốn tiền

- Ngày: 2026-12-14
- Trạng thái: Chấp nhận

## Bối cảnh

Điện thoại cần nói chuyện với máy chạy agent ở nhà. Đã xem: tunnel riêng mỗi máy (Cloudflare),
relay tự dựng (giống MausBot/T3 Connect), WebRTC P2P qua STUN công cộng, Nostr relay công cộng, Tailscale.
Relay/tunnel tự dựng tốn tiền khi có nhiều người dùng (ước tính ở quy mô triệu người dùng là đáng kể).

## Quyết định

- **v1: Tailscale.** `tailscale serve` cấp HTTPS và WebSocket tới server trên máy người dùng.
  Xác thực bằng chính danh tính Tailscale (whois/header), không cần ghép cặp bằng QR.
- **Thông báo: Web Push (VAPID)** gửi thẳng từ máy người dùng tới dịch vụ push của trình duyệt.
- **Nhà phát triển không chạy server nào**, chi phí bằng 0.
- Sau v1: WebRTC P2P + Nostr để báo hiệu, trong `packages/duet-link`, cho người không dùng Tailscale.

## Lý do

Tailscale miễn phí cho cá nhân, cài một lần, đã mã hoá đầu cuối; không phải vận hành relay.

## Hệ quả

- Người dùng phải cài Tailscale trên máy và điện thoại.
- Khi máy ở nhà tắt hoặc ngủ thì không nhận được việc; Heartbeat cần báo rõ trạng thái này.
