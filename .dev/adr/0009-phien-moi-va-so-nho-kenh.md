# ADR-0009: Kênh mở được phiên mới; "Nhớ việc cũ" dùng sổ nhớ của kênh

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận

## Bối cảnh

Phiên thư ký dài dần, ngữ cảnh đầy và chỉ dẫn mới không áp dụng cho phiên đang chạy. Người dùng cần
làm lại phiên của một kênh, khi thì giữ những gì đã làm, khi thì bắt đầu trắng.

## Quyết định

1. Nút ⋮ ở góc trên kênh có "Bắt đầu phiên mới" với 2 lựa chọn:
   - **Nhớ việc cũ**: thư ký mới đọc sổ nhớ của kênh và chat gần đây của phiên cũ, rồi làm tiếp.
   - **Bắt đầu trắng**: thư ký mới không nhớ gì, sổ nhớ của kênh bị xoá.
2. Phiên mới có thread `openduet-ch-<id>--<thời điểm base36>`, lưu vào `sessions` trong `channels.json`.
3. **Sổ nhớ của kênh**: file `duet-home/memory/<kênh>.md`, do chính thư ký kênh ghi lại sau mỗi việc
   đáng kể (mục tiêu kênh, quyết định, việc đang mở, sở thích người dùng), dưới 60 dòng, không ghi bí mật.
4. Khi mở phiên "Nhớ việc cũ", tin đầu gửi kèm sổ nhớ và tối đa 40 tin gần nhất của phiên cũ
   (mỗi tin tối đa 1.500 ký tự); thư ký viết lại sổ nhớ và trả lời bằng một đoạn tóm tắt ngắn.

## Lý do

Sổ nhớ do thư ký tự giữ ngắn và đúng trọng tâm hơn việc nạp cả lịch sử; chat gần đây bù phần sổ chưa kịp ghi.

## Hệ quả

- Kênh Mọi thứ chưa có nút ⋮, sổ nhớ và phiên mới.
- Phiên phụ do thư ký cũ giao chưa hiện trạng thái đang làm trong phiên mới.
