# ADR-0010: Kết quả của nhiều phiên phụ chạy cùng lúc

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận

## Bối cảnh

Khi giao nhiều phiên phụ, kết quả về lệch giờ, xen với tin người dùng vừa nhắn: một báo cáo về đúng lúc
người dùng đang chờ trả lời thì app gán nhầm tiêu đề, và báo cáo trông như không thuộc phiên nào.
Mỗi phiên lại một tin báo và một bộ nút, nên chat bị loạn.

## Quyết định

Chat luôn theo thứ tự thời gian, cái mới ở cuối; không chèn kết quả ngược lên chỗ đã giao việc.
Mỗi kết quả tự nói rõ nó trả lời việc gì:

1. **Mỗi báo cáo có dòng tiêu đề phiên phụ** (tên việc, trạng thái) và dưới đó "Cho câu: …", là tin
   người dùng ngay trước khi việc được giao. App tự suy ra, không phụ thuộc thư ký.
2. **Xong gần nhau thì gộp**: thư ký nhận nhiều tin báo xong trước khi kịp báo thì gửi một tin, mỗi phiên
   một mục mở bằng tên việc in đậm, một khối đề xuất chung ở cuối. App hiện tiêu đề cho từng phiên được
   báo trong tin đó.
3. **Người dùng đang chờ thì trả lời trước, báo sau.** App coi tin giao việc trong lúc người dùng chờ là
   câu trả lời cho người dùng; tiêu đề phiên phụ thuộc về báo cáo kế tiếp.
4. **Ô giao việc nối xuống kết quả**: lúc chạy hiện "Đang làm"; xong mà chưa có báo cáo thì hiện bản xem
   trước kèm "Đọc đầy đủ"; đã có báo cáo thì thu lại thành "Đã xong · Xem kết quả ↓", bấm là cuộn tới báo cáo.
   Không có dòng "đang chạy" riêng cho phiên đã có ô giao việc.
5. Đề xuất chỉ hiện dưới câu trả lời mới nhất và ẩn khi người dùng gửi yêu cầu mới (ADR-0008).

## Lý do

Người dùng đọc trên điện thoại, theo chiều cuộn xuống: cái mới luôn ở cuối thì không bỏ sót; tiêu đề và
"Cho câu" giữ mạch khi kết quả về muộn.

## Hệ quả

- Luật 2 là chỉ dẫn cho thư ký, chỉ áp dụng cho phiên thư ký mở sau khi đổi; chưa có eval.
- "Cho câu" là tin người dùng gần nhất trước khi giao việc, có thể không phải câu gốc nếu thư ký giao việc
  muộn sau nhiều tin.
