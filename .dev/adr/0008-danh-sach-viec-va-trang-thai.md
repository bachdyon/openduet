# ADR-0008: Thư ký giữ danh sách việc cần người dùng; chỉ có 3 trạng thái

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận

## Bối cảnh

- App tự đoán danh sách đề xuất: người dùng nhắn bất cứ gì là xoá hết đề xuất cũ, nên một câu hỏi chen
  ngang làm mất cả việc còn chờ duyệt.
- Tab Việc hiện mọi phiên phụ trong ngày, kể cả việc đã xong và đã báo trong chat, nên bị tràn lan.
- Trạng thái "Chờ bạn" kéo người dùng ra khỏi chat, trái với nguyên tắc tập trung vào một phiên.

## Quyết định

1. **Thư ký giữ danh sách của cả kênh.** Tin cuối mỗi lượt kết thúc bằng khối `**Đề xuất:**` ghi
   **toàn bộ** danh sách hiện tại: giữ việc còn treo, bỏ việc xong hoặc hết liên quan, gộp việc trùng.
   Không còn gì thì ghi `**Đề xuất:** không có`.
2. **App chỉ hiện khối mới nhất**, thay hẳn các khối trước; tin không có khối thì danh sách giữ nguyên.
   App không tự xoá theo tin người dùng, không cho hết hạn theo giờ.
3. **Đề xuất có ngữ cảnh**: chỉ 1–3 bước tiếp theo tự nhiên, chỉ khi người dùng đã có đủ ngữ cảnh.
   Bấm nút thì chỉ gửi đúng nhãn nút; thư ký làm luôn, không hỏi lại.
4. **Việc cần người dùng hiện chính nó, không có dòng trạng thái phụ**: câu thư ký nói cần gì (đoạn cuối
   trước khối đề xuất) rồi các nút. Câu hỏi của thư ký hiện thành câu hỏi kèm nút trả lời ngay trong Việc.
5. **Tab Việc chỉ chứa việc chưa khép lại**, để giảm tải chứ không bày hết ra. Hai nhóm gập được:
   _Quan trọng_ (cần bạn, gặp lỗi, kết quả thư ký đã báo mà người dùng chưa xem) và _Đang làm_.
   Kết quả đi qua thư ký (ADR-0007): phiên phụ xong mà thư ký chưa báo vẫn ở _Đang làm_ với dòng
   "thư ký đang xem kết quả"; thư ký báo rồi thì việc lên _Quan trọng_, kèm thẻ kết quả (video, ảnh,
   trang, tài liệu) lấy từ lời báo của thư ký. Việc rời Việc khi người dùng mở nó, bấm thẻ, hoặc nhắn
   trong chat sau lời báo; tab Phiên vẫn giữ lịch sử. Lượt thư ký bị ngắt trước khi đọc tin phiên phụ
   xong thì heartbeat gửi lại tin đó. Việc thư ký giao cùng một lượt hiện thành một dòng cha có dòng
   con. Tab mở ở kênh đang chat; bộ chọn kênh xem được kênh khác hoặc "Tất cả kênh", chỉ là chỗ xem
   lại, báo cáo vẫn đi theo tầng (ADR-0007).
6. **Trạng thái phiên phụ chỉ có**: Đang làm, Đã xong, Gặp lỗi. Không dùng "Chờ bạn" hay "có vẻ kẹt".
   Kết quả phiên phụ hiện ngay trong chat kèm "Đọc đầy đủ".

## Lý do

Chỉ thư ký hiểu việc nào còn cần người dùng; app đoán theo thời điểm thì sai. Ít trạng thái và chỉ hiện
việc đang mở giúp người dùng tập trung.

## Hệ quả

- Danh sách đúng hay sai phụ thuộc thư ký viết khối đề xuất đúng định dạng.
- Chưa có eval cho phần chỉ dẫn này (ADR-0005 yêu cầu); cần bổ sung.
