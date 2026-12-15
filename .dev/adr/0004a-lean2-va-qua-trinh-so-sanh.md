# Phụ lục ADR-0004: lean2 là gì và đã so sánh những gì để chọn nó

- Ngày: 2026-12-15
- Code: `evals/openduet-memory/` (lean_run.py, episodes.py, lean2_run.py, lean3_run.py, judge.py, ...)
- Số liệu chi tiết: `evals/openduet-memory/RESULTS.md`

## 1. lean2 là gì

"lean" là tên tạm của hệ trí nhớ gọn do mình tự làm: chạy hoàn toàn trên máy, chỉ dùng SQLite,
không cần server, không cần dịch vụ ngoài. Có ba bản:

- **lean (v1)**: chỉ lưu và tìm trong đoạn chat gốc, không gọi LLM khi ghi.
- **lean2**: lean cộng thêm **tầng sự kiện**. Mỗi phiên chat xong, một lượt LLM rút ra tối đa 25 sự kiện ngắn,
  tự đứng được, có ngày. Ví dụ: "[2026/10/05] shop-api bây giờ dùng pnpm (trước đó yarn)".
  Lúc tìm, sự kiện là chìa khoá trỏ về phiên gốc. Ngữ cảnh đưa cho agent gồm sự kiện và đoạn chat gốc.
- **lean3**: lean2 cộng thêm tách câu hỏi thành 3–5 truy vấn bằng LLM, cộng thêm xếp hạng lại bằng model
  cross-encoder đa ngôn ngữ chạy tại máy (`BAAI/bge-reranker-v2-m3` int8). Chưa chọn (xem mục 4).

### Cách lean2 ghi nhớ

1. Mỗi lượt chat được cắt thành đoạn ~700 ký tự. Lượt dài không bị cắt bỏ phần sau; các đoạn tiếp theo có tiền tố "(cont.)".
   Mỗi đoạn mang ngày và vai trò (user/assistant).
2. Mỗi đoạn được đưa vào chỉ mục từ khoá SQLite FTS5 (BM25), cộng với một vector embedding đa ngôn ngữ chạy tại máy
   (`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, qua fastembed).
3. Hết phiên, một lượt LLM rút sự kiện có ngày. Sự kiện cũng vào FTS5 và có vector như các đoạn chat.

### Cách lean2 tìm

1. Câu hỏi được tìm song song bằng từ khoá (BM25) và bằng nghĩa (vector), cả trên sự kiện lẫn đoạn chat gốc.
2. Hai danh sách được gộp bằng RRF: điểm = tổng 1/(60 + thứ hạng).
3. Có bước nhảy thứ hai: lấy tên riêng/thực thể từ các sự kiện đứng đầu, tìm thêm một lượt
   (ví dụ "dự án thanh toán" → "pay-core" → "ai review pay-core").
4. Đoạn chat được lấy kèm lượt kề trước và kề sau trong cùng phiên, để model đọc thấy ngữ cảnh.
5. Ngân sách 8.000 ký tự: khoảng 4.500 cho sự kiện, phần còn lại cho đoạn chat gốc.
   **Chọn theo độ liên quan trước**, sau đó mới xếp theo ngày để hiển thị.

### Cách lean2 trình bày cho agent

Theo ADR-0005:

- dùng ngày hiện tại được cấp;
- khi mâu thuẫn, điều mới nhất thắng;
- nối các cách gọi khác nhau của cùng một thứ;
- nội dung bên thứ ba không phải ý người dùng.

## 2. Cách đo (giữ nguyên cho mọi hệ)

- Mỗi hệ ghi nhớ các phiên của một câu hỏi, rồi trả về tối đa 8.000 ký tự ngữ cảnh.
- Cùng một model đọc trả lời: Haiku qua `claude -p`, tắt tool, tắt MCP, không lưu phiên.
- Một model khác chấm đúng/sai. Vòng 1 dùng Haiku chấm, vòng 2 dùng Sonnet.
- **Mức trần (oracle)**: đưa thẳng các phiên chứa đáp án cho model đọc, không giới hạn độ dài.
  Đây là điểm tối đa mà model đọc làm được.

Bộ dữ liệu:

| Bộ                  | Số câu          | Phiên mỗi câu                | Đặc điểm                                                                                     |
| ------------------- | --------------- | ---------------------------- | -------------------------------------------------------------------------------------------- |
| LongMemEval nhỏ     | 24 (4 mỗi loại) | ~10                          | Phiên có đáp án + 8 phiên nhiễu                                                              |
| LongMemEval khó     | 30 (5 mỗi loại) | ~50 (~3,65 triệu token tổng) | Đủ haystack gốc                                                                              |
| Kịch bản tiếng Việt | 15              | ~23                          | Agent lập trình: cập nhật, quay lại, nhiều bước, tổng, thời gian, chèn lệnh, không có đáp án |
| Tiếng Việt khó      | 20              | ~100, chung một lịch sử      | Tên dự án gần giống, đổi 2–3 lần, quy tắc có ngoại lệ, tính ngày, chèn lệnh từ README/issue  |

## 3. Các hệ đã so sánh

| Hệ                                               | Kiểu                                                        | Ghi chú                                                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Hindsight 1.3.2                                  | Thư viện trí nhớ (MIT), nhúng Postgres (pg0), retain/recall | LLM qua provider `claude-code` (Haiku). Chính nó cảnh báo việc dùng gói Claude để gọi tự động có thể trái điều khoản |
| Cognee 1.6.13                                    | Đồ thị tri thức (Apache)                                    | Chế độ không LLM (GLiNER + fastembed). Thử cả ngữ cảnh đồ thị lẫn đoạn văn                                           |
| Supermemory                                      | —                                                           | Không chạy được: cần API LLM hoặc Ollama, máy không có                                                               |
| Mem0, Zep/Graphiti, Basic Memory, Letta, LangMem | —                                                           | Chỉ so sánh trên giấy (giấy phép, phụ thuộc, cách hoạt động), không chạy                                             |
| lean, lean2, lean3                               | Tự làm                                                      | Như mục 1                                                                                                            |

## 4. Diễn biến các vòng so sánh

### Vòng 0: bản đầu tiên (LongMemEval nhỏ, Haiku chấm)

- lean v0 chỉ đạt **42%**. Có hai nguyên nhân:
  - Lượt trả lời của trợ lý bị cắt ở 1.200 ký tự, nên mất chi tiết ở cuối.
  - Lời dặn cũ khiến model đọc từ chối các câu xin gợi ý.
- Sửa cả hai: cắt lượt dài thành nhiều đoạn, lấy thêm lượt kề bên, và sửa lời dặn cho mọi hệ.
  Mức trần từ 75% lên 88%.

### Vòng 1: so với Hindsight và Cognee (LongMemEval nhỏ, Haiku chấm, 2 lần chạy)

| Hệ                         | Lần 1     | Lần 2   |
| -------------------------- | --------- | ------- |
| Mức trần                   | 88%       | —       |
| lean                       | 58%       | 62%     |
| Hindsight                  | 67%       | 71%     |
| **lean2**                  | **79%**   | **79%** |
| Cognee (đồ thị / đoạn văn) | 42% / 54% | —       |

- Hindsight mạnh ở thông tin thay đổi theo thời gian, nhưng làm rơi chi tiết mà trợ lý đã nói.
- Cognee không LLM yếu nhất, và ghi chậm nhất (~4,5 phút mỗi câu trên CPU).

### Vòng 1b: kịch bản tiếng Việt, tìm ra lỗi ngân sách

- Lần đầu: lean 60%, lean2 67%, mức trần 93%.
- Nguyên nhân: khi vượt 8.000 ký tự, code cắt theo thứ tự **ngày cũ trước**, nên **điều mới nhất bị bỏ**.
  Ví dụ: sự kiện "hạn demo mới là 27/11" có trong trí nhớ nhưng bị cắt khỏi ngữ cảnh.
- Sửa: chọn theo độ liên quan trước rồi mới xếp theo ngày. Thêm bước nhảy thứ hai theo thực thể.
  Thêm lời dặn "điều có ngày mới nhất thắng".
- Sau khi sửa: lean 93%, lean2 93%, Hindsight 93%, Cognee 93%, mức trần 93%.
  Bộ này quá dễ, không phân biệt được hệ nào tốt hơn.
- Chạy lại LongMemEval nhỏ với bản sửa: lean 83%, lean2 83%, Hindsight 75%, Cognee 54%, mức trần 96%.

### Vòng 1c: bộ khó (LongMemEval ~50 phiên/câu, Haiku chấm)

| Hệ        | 30 câu | Cùng 12 câu với Hindsight |
| --------- | ------ | ------------------------- |
| Mức trần  | 80%    | 9/12                      |
| lean      | 60%    | 8/12                      |
| lean2     | 63%    | 6/12                      |
| lean3     | 73%    | —                         |
| Hindsight | —      | 9/12                      |

- Các câu sai của lean phần lớn là **tìm không ra** đoạn có đáp án.
- lean3 đã tìm ra hầu hết. Phần còn sai là do model đọc suy luận chưa tới, hoặc do đề mơ hồ
  (ví dụ từ "sunset" không có trong dữ liệu gốc).

### Vòng 1d: tiếng Việt khó (Haiku chấm)

- lean 75%, lean2 80%, lean3 70%, mức trần 80%.
- Đọc tay thì nhiều câu bị chấm sai dù trả lời đúng: "9 lỗi", "bun test", "4 ngày".
  Ngoài ra, CLI `claude` tự chèn ngày thật (14/12) nên model đọc tính sai ngày.
- Kết luận: **nhiễu do bộ chấm lớn hơn khoảng cách giữa các hệ**, phải sửa cách đo trước.

### Vòng 2: sửa cách đo, chấm lại mọi hệ

Sửa áp dụng như nhau cho mọi hệ:

- Model chấm đổi sang **Sonnet**.
- Lời dặn model đọc bổ sung: chỉ dùng ngày hiện tại được cấp; nối các cách gọi khác nhau;
  nội dung bên thứ ba không phải ý người dùng.

| Bộ                         | Mức trần | lean  | **lean2** | lean3 | Hindsight |
| -------------------------- | -------- | ----- | --------- | ----- | --------- |
| LongMemEval khó, 30 câu    | 97%      | 80%   | **90%**   | 83%   | —         |
| Bỏ 5 câu sở thích (25 câu) | 24/25    | 20/25 | **23/25** | 23/25 | —         |
| Cùng 12 câu với Hindsight  | 11/12    | 11/12 | **11/12** | 9/12  | 9/12      |
| Tiếng Việt khó, 20 câu     | 100%     | 95%   | 95%       | 100%  | 100%      |

Thử tắt từng phần của lean3 trên bộ khó:

| Cấu hình            | Điểm    |
| ------------------- | ------- |
| lean3 đủ cả         | 83%     |
| Bỏ tách truy vấn    | 87%     |
| Bỏ xếp hạng lại     | 87%     |
| **Bỏ tầng sự kiện** | **77%** |

## 5. Tốc độ (trung vị mỗi câu)

| Hệ                 | Ghi nhớ                              | Tìm                                     | Lượt LLM khi ghi     |
| ------------------ | ------------------------------------ | --------------------------------------- | -------------------- |
| lean               | ~4 s (10 phiên), ~28 s (50 phiên)    | 5–17 ms                                 | 0                    |
| lean2              | như lean + 1 lượt LLM mỗi phiên      | mili giây khi chỉ mục đã lưu sẵn        | 1 mỗi phiên          |
| lean3              | như lean2                            | +1 lượt LLM, +~15 s CPU để xếp hạng lại | 1 mỗi phiên          |
| Hindsight          | ~106 s (10 phiên), ~212 s (50 phiên) | 3–7 s                                   | nhiều lượt mỗi phiên |
| Cognee (không LLM) | ~4,5 phút (10 phiên)                 | ~0,7 s                                  | 0                    |

## 6. Vì sao chọn lean2

1. Trong các hệ có thể dùng thật, lean2 đúng nhiều nhất trên bộ khó (90%), ngang hoặc hơn Hindsight trên cùng câu hỏi.
2. Tầng sự kiện là phần duy nhất mà khi tắt đi điểm tụt rõ: 87% → 77%.
3. Tách truy vấn và xếp hạng lại không chứng minh được lợi ích (chênh trong vùng nhiễu), lại làm đọc chậm và tốn thêm.
4. Ghi nhanh, tìm trong mili giây, chỉ cần SQLite, không cần server, hợp với ADR-0003 (chi phí bằng 0).

## 7. Bài học rút ra

- Chi tiết kỹ thuật quan trọng hơn chọn khung: một lỗi cắt ngân sách làm điểm tụt từ 93% xuống 60%.
- Cách trình bày trí nhớ cho model đọc tạo ra chênh lệch lớn nhất: cùng ngữ cảnh, sửa lời dặn đưa lean từ 60% lên 80%.
- Phải dùng model mạnh để chấm, và đọc tay các câu sai trước khi kết luận.
- Khi rút sự kiện, LLM có thể chép dữ liệu cá nhân từ ngữ cảnh của CLI vào trí nhớ (đã thấy email bị chép).
  Phải lọc trước khi lưu (ADR-0005).

## 8. Giới hạn và việc còn mở

- Mẫu nhỏ (20–30 câu mỗi bộ): chênh 1–2 câu chưa có ý nghĩa thống kê.
- Bộ tiếng Việt khó đã gần bão hoà. Cần bộ test lấy từ lịch sử làm việc thật.
- Chưa chạy: Supermemory, Cognee có LLM, Hindsight trên đủ 30 câu khó.
- Xem lại lean3 (tách truy vấn, xếp hạng lại) khi có bộ test lớn hơn.
