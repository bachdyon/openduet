# ADR-0012: Ảnh và link trong chat

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận

## Bối cảnh

Agent đưa kết quả bằng đường dẫn file trên máy (ảnh mock, khung hình) và link web. Điện thoại không mở được
đường dẫn trên Mac, còn app trước đó bỏ hẳn mọi link chỉ giữ chữ, nên người dùng không xem được ảnh và
không bấm được link (ví dụ link bfile).

## Quyết định

1. **Link web** (`http`/`https`, viết trần hay dạng `[chữ](url)`) hiện thành link bấm được, mở tab mới.
   Link khác (link tới thread T3) vẫn chỉ giữ chữ, vì điện thoại không mở được.
2. **Ảnh hiện ngay trong chat**, ở tin của thư ký và trong phiên phụ, với cả hai cách agent hay viết:
   - dòng ảnh markdown `![mô tả](/đường/dẫn.png)` (hoặc link ảnh `https`);
   - khung code chỉ chứa đường dẫn tuyệt đối tới file ảnh, như `` `/…/layout_A.png` ``.
     Bấm vào ảnh mở ảnh to ngay trong app (nút ✕, chạm ra ngoài, Esc hoặc nút
     lùi để đóng; nút tiến mở lại); Ctrl/Cmd+bấm vẫn mở tab mới.
3. **Ảnh và video trên máy đi qua route `/api/duet/media?path=…`** của server, cùng phiên đăng nhập với app.
   Chỉ phục vụ khi đường dẫn thật (sau khi giải symlink) là file ảnh (png, jpg, gif, webp, avif, bmp,
   heic, tiff, ico; **không SVG**, vì SVG chạy được script trên cùng origin) và nằm trong thư mục gốc của
   một dự án đã đăng ký, hoặc trong thư mục Codex lưu ảnh nó tự vẽ (`~/.codex/generated_images`). Ngoài các điều kiện đó trả 404.
   Video (mp4, m4v, mov, webm) cũng qua route này, có trả theo khoảng byte (Range) để điện thoại phát
   và tua được; agent hay chèn video bằng dòng ảnh markdown, nên dòng đó với file video hiện thành
   trình phát ngay trong chat.
4. Thư ký được dặn: ảnh cần người dùng xem thì chèn bằng dòng ảnh markdown; ảnh tổng nhiều phần thì chèn
   thêm các ảnh lớn riêng.

## Lý do

Người dùng chỉ làm việc trên điện thoại; ảnh và link phải xem được ngay tại chỗ, không bắt mở máy tính.
Giới hạn trong thư mục dự án và chỉ file ảnh giữ cho route không thành cửa đọc file bất kỳ.

## Hệ quả

- Ảnh trong worktree riêng của phiên phụ (ngoài thư mục dự án) chưa hiện được.
- Link `http` nội bộ (Tailscale) chỉ mở được khi điện thoại đang bật Tailscale.
- Chỉ dẫn mục 4 áp dụng cho phiên thư ký mở sau khi đổi; chưa có eval.
