# ADR-0007: Mỗi kênh có thư ký riêng; báo cáo đi lên theo tầng

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận. Mở rộng ADR-0006 mục 1 ("nơi duy nhất người dùng chat").

## Bối cảnh

Một phiên chính cho mọi việc làm chat bị trộn: tin của dự án này lẫn với dự án khác, và mọi báo cáo
dồn vào một chỗ. Người dùng muốn chia việc theo kênh (chủ đề hoặc dự án) nhưng vẫn có một chỗ thấy
những gì quan trọng nhất.

## Quyết định

1. **Kênh**: kênh "Mọi thứ" là của thư ký chính (thread `openduet-main`). Mỗi kênh khác có một
   **thư ký kênh** riêng (thread `openduet-ch-<id>`), giao và theo dõi phiên phụ của kênh đó.
   Danh sách kênh và phiên thư ký hiện tại của mỗi kênh nằm ở `duet/channels.json`.
   **Kênh do người dùng tạo**: app không tự sinh kênh theo dự án. Phiên phụ thuộc kênh có thư ký
   đã giao nó, không thuộc kênh theo dự án nó làm; việc kênh khác giao trong cùng dự án không hiện
   ở kênh này.
2. **Báo cáo đi lên theo tầng, không đổ dồn vào một kênh**:
   - Phiên phụ báo về thư ký kênh đã giao nó.
   - Thư ký kênh báo người dùng trong kênh của mình, rồi tự lọc: chỉ việc quan trọng (cần quyết sớm,
     hỏng hoặc bị chặn, xong việc lớn) mới gửi lên thư ký chính bằng `t3_thread_send`, tin mở đầu
     `[Báo lên]`, tối đa 3 dòng. Tiến độ thường và việc nhỏ chỉ báo ở kênh.
   - Thư ký chính chỉ đưa lên kênh Mọi thứ những dòng thật quan trọng, ghi rõ kênh nào, gộp nhiều
     kênh vào một tin; "không có gì quan trọng" thì im. Không lặp chi tiết kênh đã báo.
3. **Quét sáng 6:00** (lịch `openduet-digest-morning`, chạy trong phiên chính), đi cùng đường tầng:
   - Thư ký chính đọc email mới (nếu có công cụ đọc email), xếp mỗi thư vào kênh hợp nhất theo tên,
     mục đích và dự án.
   - Gửi mỗi kênh một tin `[Quét sáng]` kèm thư của kênh đó; thư ký kênh tự quét phiên phụ và danh
     sách đề xuất của mình, báo người dùng ở kênh, rồi gửi `[Báo lên]`.
   - Lúc 6:00 kênh Mọi thứ chỉ có một câu đã gửi quét tới đâu; tổng hợp đến khi các kênh báo lên.
4. Lịch do openduet tạo được ghi lại khi openduet đổi nội dung, nhưng giữ lựa chọn bật/tắt của người dùng.

## Lý do

Người hiểu ngữ cảnh nhất lọc trước: thư ký kênh biết việc nào của kênh là quan trọng, thư ký chính
chỉ cần so giữa các kênh. Người dùng đọc chi tiết ở đúng kênh, và chỉ thấy cái quan trọng ở kênh chính.

## Hệ quả

- Mỗi lần quét tốn một lượt cho thư ký chính và một lượt cho mỗi kênh có phiên.
- Thư ký chưa có công cụ đọc email: bước email bị bỏ qua và kênh Mọi thứ ghi rõ điều đó.
- Chỉ dẫn mới chỉ áp dụng cho phiên thư ký mở sau khi đổi; phiên cũ phải mở phiên mới (ADR-0009).
- Tổng kết tối 21:00 chưa theo tầng: còn chạy riêng trong phiên chính.
