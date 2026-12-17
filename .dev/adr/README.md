# Quyết định kiến trúc (ADR) của openduet

Mỗi file ghi một quyết định: bối cảnh, quyết định, lý do, hệ quả.
Khi đổi ý, không sửa nội dung cũ: viết ADR mới và đánh dấu ADR cũ là "Bị thay bởi ADR-xxxx".

| Số                                              | Quyết định                                                                                         | Trạng thái                  |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------- |
| [0001](0001-fork-t3code.md)                     | Sản phẩm mới tên openduet, fork từ T3 Code                                                         | Chấp nhận                   |
| [0002](0002-pwa-chat-only.md)                   | Chỉ có chat, dạng PWA; không app native, không Telegram                                            | Chấp nhận                   |
| [0003](0003-ket-noi-tailscale-web-push.md)      | v1 kết nối qua Tailscale, thông báo bằng Web Push; nhà phát triển không tốn tiền                   | Chấp nhận                   |
| [0004](0004-tri-nho-lean2.md)                   | Trí nhớ tự làm (lean2), không dùng Hindsight/Cognee                                                | Chấp nhận                   |
| [0004a](0004a-lean2-va-qua-trinh-so-sanh.md)    | Phụ lục: lean2 là gì, các vòng so sánh và số liệu                                                  | Tham khảo                   |
| [0005](0005-quy-tac-dua-tri-nho-va-an-toan.md)  | Quy tắc đưa trí nhớ cho agent, eval bắt buộc, an toàn dữ liệu                                      | Chấp nhận                   |
| [0006](0006-phien-chinh-va-phien-phu.md)        | Một phiên chính điều phối, mỗi việc chạy trong một phiên phụ                                       | Chấp nhận, mở rộng bởi 0007 |
| [0007](0007-thu-ky-kenh-va-cac-tang-bao-cao.md) | Mỗi kênh có thư ký riêng; báo cáo đi lên theo tầng; quét sáng 6:00                                 | Chấp nhận                   |
| [0008](0008-danh-sach-viec-va-trang-thai.md)    | Thư ký giữ danh sách việc cần người dùng; chỉ có 3 trạng thái                                      | Chấp nhận                   |
| [0009](0009-phien-moi-va-so-nho-kenh.md)        | Kênh mở được phiên mới; "Nhớ việc cũ" dùng sổ nhớ của kênh                                         | Chấp nhận                   |
| [0010](0010-ket-qua-nhieu-phien-phu.md)         | Kết quả của nhiều phiên phụ chạy cùng lúc: theo thời gian, có tiêu đề, gộp, nối từ ô giao việc     | Chấp nhận                   |
| [0011](0011-giao-tiep-hay-mo-phien-moi.md)      | Giao tiếp cho phiên cũ khi là bước nối; mở phiên mới khi việc khác, song song, sạch, khác quyền    | Chấp nhận                   |
| [0012](0012-hien-anh-va-link-trong-chat.md)     | Ảnh và link trong chat: link web bấm được, ảnh hiện qua route chỉ phục vụ ảnh trong thư mục dự án  | Chấp nhận                   |
| [0013](0013-viec-o-agent-khac.md)               | Việc ở agent khác: đọc phiên Claude Code, Codex, Cursor, Grok trên máy; thư ký đọc chỉ mục khi cần | Chấp nhận                   |

Thiết kế chi tiết: `docs/openduet/SPEC.md`. Số liệu đo trí nhớ: `evals/openduet-memory/RESULTS.md`.
