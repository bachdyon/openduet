# Quyết định kiến trúc (ADR) của openduet

Mỗi file ghi một quyết định: bối cảnh, quyết định, lý do, hệ quả.
Khi đổi ý, không sửa nội dung cũ: viết ADR mới và đánh dấu ADR cũ là "Bị thay bởi ADR-xxxx".

| Số | Quyết định | Trạng thái |
| --- | --- | --- |
| [0001](0001-fork-t3code.md) | Sản phẩm mới tên openduet, fork từ T3 Code | Chấp nhận |
| [0002](0002-pwa-chat-only.md) | Chỉ có chat, dạng PWA; không app native, không Telegram | Chấp nhận |
| [0003](0003-ket-noi-tailscale-web-push.md) | v1 kết nối qua Tailscale, thông báo bằng Web Push; nhà phát triển không tốn tiền | Chấp nhận |
| [0004](0004-tri-nho-lean2.md) | Trí nhớ tự làm (lean2), không dùng Hindsight/Cognee | Chấp nhận |
| [0004a](0004a-lean2-va-qua-trinh-so-sanh.md) | Phụ lục: lean2 là gì, các vòng so sánh và số liệu | Tham khảo |
| [0005](0005-quy-tac-dua-tri-nho-va-an-toan.md) | Quy tắc đưa trí nhớ cho agent, eval bắt buộc, an toàn dữ liệu | Chấp nhận |
| [0006](0006-phien-chinh-va-phien-phu.md) | Một phiên chính điều phối, mỗi việc chạy trong một phiên phụ | Chấp nhận |

Thiết kế chi tiết: `docs/openduet/SPEC.md`. Số liệu đo trí nhớ: `evals/openduet-memory/RESULTS.md`.
