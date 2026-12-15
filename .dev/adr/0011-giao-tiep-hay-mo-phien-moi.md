# ADR-0011: Giao tiếp cho phiên cũ hay mở phiên mới

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận

## Bối cảnh

Thư ký luôn mở phiên phụ mới, kể cả khi chỉ sửa tiếp đúng sản phẩm phiên trước vừa làm (ví dụ đổi CTA
cùng một script qua 3 phiên). Phiên mới phải đọc lại file và bối cảnh: chậm, tốn và dễ lệch. Khi thư ký
giao tiếp bằng `t3_thread_send`, T3 không báo lại lúc phiên xong, và app không hiện ô cho phiên đó.

## Quyết định

1. **Mặc định giao tiếp cho phiên cũ** khi việc mới là bước nối của chính việc đó: sửa tiếp sản phẩm
   phiên đó vừa làm, chỉnh theo góp ý, hoặc đổi hướng việc nó đang chạy.
2. **Mở phiên mới** khi: việc khác hẳn (bài khác, dự án khác); cần chạy song song lúc phiên kia đang bận;
   phiên cũ quá dài, lệch hướng hoặc hỏng nhiều lần (đề bài mới kèm kết quả phiên cũ); đổi loại việc
   hay quyền (chỉ đọc sang dựng, tốn tiền); cần người kiểm tra độc lập.
3. Thư ký nói rõ trong chat đã chọn cách nào.
4. **Heartbeat theo dõi việc giao tiếp**: tin thư ký gửi vào một phiên phụ đã giao (sau lúc giao hơn
   10 giây) được ghi là một lần giao tiếp (`followUps`, lưu cùng danh sách phiên đang theo dõi). Khi lượt
   chạy của phần việc đó kết thúc, Heartbeat gửi cho thư ký một tin báo xong (hoặc gặp lỗi) giống tin T3
   gửi lúc phiên mới xong, để thư ký đọc và báo người dùng.
5. **App hiện ô cho mỗi lần giao tiếp** trong tin của thư ký, như ô giao việc mới; mỗi ô dẫn tới báo cáo
   đầu tiên sau nó (ADR-0010).

## Lý do

Phiên đã hiểu việc thì làm tiếp tốt hơn; tạo phiên mới chỉ khi lợi ích (song song, sạch, độc lập, quyền
khác) lớn hơn chi phí đọc lại.

## Hệ quả

- Luật 1–3 là chỉ dẫn cho thư ký, chỉ áp dụng cho phiên thư ký mở sau khi đổi; chưa có eval.
- Giao tiếp chen vào lượt đang chạy của chính lần giao đầu thì được báo cùng lần giao đó (T3 báo).
- Trạng thái trên các ô cũ của cùng một phiên là trạng thái hiện tại của phiên, không phải của lần đó.
