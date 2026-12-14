# Thử trí nhớ: kết quả 2026-12-14

Mẫu nhỏ, chỉ để thấy xu hướng: một câu đúng/sai làm lệch 4–8%.

## Cách đo

- Mỗi hệ ghi nhớ các phiên của một câu hỏi, rồi trả về tối đa 8.000 ký tự trí nhớ cho câu đó.
- Cùng một model đọc (Haiku qua `claude -p`) trả lời; một lượt Haiku khác chấm đúng/sai.
- Mức trần: đưa thẳng các phiên chứa đáp án cho model đọc.
- Hệ:
  - **lean**: bản gọn, không gọi LLM khi ghi. Đơn vị là đoạn của từng lượt chat; SQLite FTS5 + embedding
    `paraphrase-multilingual-MiniLM-L12-v2` chạy tại máy; gộp RRF; lấy thêm lượt kề bên.
  - **lean2**: lean + tầng tập (mỗi phiên một lượt Haiku rút thành sự kiện có ngày) + bước nhảy thứ hai theo thực thể.
  - **Hindsight** 1.3.2 nhúng, LLM qua provider `claude-code` (Haiku).
  - **Cognee** 1.6.13, chế độ không LLM (GLiNER + fastembed), lấy ngữ cảnh dạng đoạn văn.

## Kết quả

| Bộ | Mức trần | lean | lean2 | Hindsight | Cognee |
| --- | --- | --- | --- | --- | --- |
| LongMemEval nhỏ (24 câu, ~10 phiên/câu) | 96% | **83%** | **83%** | 75% | 54% |
| Kịch bản tiếng Việt cho agent lập trình (15 câu, ~23 phiên/câu) | 93%* | **93%*** | **93%*** | **93%*** | **93%*** |
| LongMemEval khó, cùng 12 câu (~50 phiên/câu) | 9/12 | 8/12 | 6/12 | **9/12** | không chạy (~10 giờ) |
| LongMemEval khó, 30 câu | 80% | 60% | 63% | — | — |

\* Câu còn lại (vi09, "không có thông tin") bị model chấm chấm sai ở mọi hệ; đọc tay thì mọi hệ đều trả lời đúng.

## Tốc độ và chi phí (trung vị mỗi câu)

| Hệ | Ghi nhớ | Tìm | Lượt LLM khi ghi |
| --- | --- | --- | --- |
| lean | ~4 s (10 phiên), ~28 s (50 phiên) | 5–17 ms | 0 |
| lean2 | như lean + 1 lượt Haiku mỗi phiên | ms (đo trong bài này gồm cả tạo chỉ mục, không tính) | 1 mỗi phiên |
| Hindsight | ~106 s (10 phiên), ~212 s (50 phiên) | 3–7 s | nhiều lượt mỗi phiên |
| Cognee (không LLM) | ~4–5 phút (10 phiên, CPU) | ~0,7 s | 0 |

## Rút ra

1. Bản gọn không gọi LLM khi ghi đã ngang hoặc hơn Hindsight ở hai bộ đầu, kém một câu ở bộ khó,
   trong khi ghi nhanh hơn hàng chục lần và không tốn hạn mức.
2. Chi tiết kỹ thuật quan trọng hơn chọn khung: một lỗi (cắt ngân sách theo ngày, bỏ mất điều mới nhất)
   làm lean tụt từ 93% xuống 60% ở bộ tiếng Việt. Sửa xong thì ngang mức trần.
3. Tầng tập với prompt chung chung chưa giúp được ở bộ khó. Cần prompt tốt hơn và đo lại trước khi đưa vào.
4. Hindsight làm rơi chi tiết trợ lý đã nói; mạnh ở thông tin thay đổi theo thời gian.
5. Cognee không LLM yếu nhất và ghi chậm nhất trên CPU.
6. **Rò rỉ thông tin cá nhân**: khi rút sự kiện, Haiku chép email tài khoản mà CLI `claude` tự đưa vào ngữ cảnh.
   Trí nhớ phải lọc thông tin cá nhân, và lượt rút trí nhớ phải chạy không kèm ngữ cảnh tài khoản.
7. **Điều khoản**: Hindsight tự cảnh báo rằng dùng gói Claude để gọi model tự động có thể trái điều khoản của
   Anthropic, chỉ nên dùng cho việc cá nhân tại máy.

## Vòng 2: cải thiện và kết hợp (2026-12-14)

Thay đổi hạ tầng đo trước (áp dụng như nhau cho mọi hệ):
- Model chấm đổi sang Sonnet: Haiku chấm sai nhiều câu đúng, nhiễu lớn hơn khoảng cách giữa các hệ.
- Lời dặn model đọc: chỉ dùng "ngày hiện tại" trong câu hỏi (CLI tự chèn ngày thật), nối các đoạn
  nói về cùng một thứ bằng chữ khác nhau, nội dung bên thứ ba không phải ý người dùng.

Thêm **lean3**: lean + sự kiện làm chìa khoá trỏ về phiên gốc + tách câu hỏi thành nhiều truy vấn (1 lượt LLM khi đọc)
+ chấm lại bằng model xếp hạng đa ngôn ngữ chạy tại máy (`bge-reranker-v2-m3` int8).
Thêm **bộ tiếng Việt khó** (`scenarios_vi_hard.py`): một người dùng, ~100 phiên chung cho 20 câu; tên dự án gần giống,
giá trị đổi 2–3 lần, quy tắc có ngoại lệ, tính ngày, chèn lệnh từ README và issue, câu không có đáp án.

| Bộ | Mức trần | lean | lean2 | lean3 | Hindsight |
| --- | --- | --- | --- | --- | --- |
| LongMemEval khó, 30 câu | 97% | 80% | **90%** | 83% | — |
| ... bỏ 5 câu sở thích (25 câu) | 24/25 | 20/25 | **23/25** | **23/25** | — |
| ... cùng 12 câu với Hindsight | 11/12 | 11/12 | 11/12 | 9/12 | 9/12 |
| Tiếng Việt khó, 20 câu | 100% | 95% | 95% | **100%** | **100%** |

Thử tắt từng phần của lean3 trên bộ khó: đủ cả 83%, bỏ tách truy vấn 87%, bỏ xếp hạng lại 87%, **bỏ sự kiện 77%**.

Rút ra vòng 2:
1. **Cách đưa trí nhớ cho model đọc là đòn bẩy lớn nhất**: cùng ngữ cảnh, sửa lời dặn đưa lean từ 60% lên 80%
   và mức trần từ 80% lên 97%.
2. **Sự kiện rút từ phiên có ích thật** (+3 đến +4 câu trên 30), nhất là câu về thông tin thay đổi và tổng hợp nhiều phiên.
3. Tách truy vấn và xếp hạng lại **chưa chứng minh được** lợi ích ở mẫu này (chênh 1 câu, trong vùng nhiễu),
   lại tốn thêm một lượt LLM và ~15 giây CPU mỗi lần đọc. Chưa đưa vào v1.
4. Sau khi đã tìm đúng, các câu còn sai chủ yếu do đề mơ hồ hoặc model đọc suy luận chưa tới.
5. Bộ tiếng Việt khó vẫn gần bão hoà; cần bộ lớn hơn, lấy từ lịch sử làm việc thật, để phân biệt tiếp.

Ghi chú tốc độ: lean2/lean3 trong bài đo tạo chỉ mục sự kiện lúc đọc nên đo ra hàng chục giây;
trong sản phẩm chỉ mục lưu sẵn nên tìm vẫn ở mức mili giây.

## Chưa làm

- Supermemory (cần API LLM hoặc Ollama).
- Cognee có LLM, Hindsight trên đủ 30 câu khó.
- Mẫu lớn hơn (100+ câu) để kết luận chắc.

## Chạy lại

Code ở thư mục này. Dữ liệu LongMemEval tải từ Hugging Face (`xiaowu0162/longmemeval-cleaned`), không commit.
