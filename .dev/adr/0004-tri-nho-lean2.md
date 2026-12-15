# ADR-0004: Trí nhớ tự làm (lean2), không dùng Hindsight/Cognee

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận

Giải thích lean2 và toàn bộ quá trình so sánh: [0004a](0004a-lean2-va-qua-trinh-so-sanh.md).

## Bối cảnh

Trí nhớ là lõi của sản phẩm: nếu nhớ kém thì trợ lý chủ động trở nên vô nghĩa.
Đã đo thật (Haiku đọc, Sonnet chấm, ngữ cảnh tối đa 8.000 ký tự) trên LongMemEval (bản nhỏ và bản khó ~50 phiên/câu)
và hai bộ kịch bản tiếng Việt cho agent lập trình. Chi tiết: `evals/openduet-memory/RESULTS.md`.

| Bộ                      | Mức trần | lean  | **lean2** | lean3 | Hindsight |
| ----------------------- | -------- | ----- | --------- | ----- | --------- |
| LongMemEval khó, 30 câu | 97%      | 80%   | **90%**   | 83%   | —         |
| Cùng 12 câu khó         | 11/12    | 11/12 | **11/12** | 9/12  | 9/12      |
| Tiếng Việt khó, 20 câu  | 100%     | 95%   | 95%       | 100%  | 100%      |

Cognee (không LLM) yếu nhất ở bộ LongMemEval nhỏ (54%) và ghi chậm nhất. Hindsight ghi mất 2–3,5 phút mỗi câu, tìm 3–7 giây.

## Quyết định

Dùng **lean2**, chạy hoàn toàn trên máy người dùng, trong SQLite:

- Lưu nguyên đoạn chat gốc (chia đoạn ~700 ký tự, kèm ngày) làm nguồn sự thật.
- Sau mỗi phiên, một lượt LLM rút **sự kiện có ngày** ("bây giờ X, trước đó Y"); sự kiện là chìa khoá trỏ về phiên gốc.
- Tìm lai: FTS5 (BM25) + embedding đa ngôn ngữ chạy tại máy (`paraphrase-multilingual-MiniLM-L12-v2`), gộp bằng RRF,
  lấy thêm lượt kề bên.
- Chọn ngữ cảnh theo độ liên quan trước, rồi mới xếp theo ngày (không để điều mới nhất bị cắt).
- Chưa dùng: tách truy vấn bằng LLM và xếp hạng lại bằng cross-encoder (lean3). Chênh lệch nằm trong vùng nhiễu,
  lại tốn một lượt LLM và ~15 giây CPU mỗi lần đọc. Xem lại khi có bộ test lớn hơn.

## Lý do

Đúng ngang hoặc hơn Hindsight, ghi nhanh hơn hàng chục lần, tìm trong mili giây, không cần server hay dịch vụ ngoài.
Bỏ phần sự kiện thì điểm tụt rõ (87% → 77%).

## Hệ quả

- Mỗi phiên tốn một lượt LLM để rút sự kiện (tính vào hạn mức của người dùng).
- Mẫu đo còn nhỏ (20–30 câu mỗi bộ); cần bộ test lấy từ lịch sử làm việc thật để phân biệt tiếp.
