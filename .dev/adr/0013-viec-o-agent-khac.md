# ADR-0013: Việc người dùng làm ở agent khác

- Ngày: 2026-12-17
- Trạng thái: Chấp nhận

## Bối cảnh

Người dùng không chỉ làm qua openduet. Họ còn làm thẳng trong Claude Code, Codex, Cursor và Grok trên
cùng máy. Thư ký chỉ biết các dự án đã đăng ký và các phiên phụ do nó mở, nên khi người dùng nói "làm
tiếp việc hôm qua" thì nó không biết việc đó nằm ở đâu, và phải hỏi lại.

Người dùng yêu cầu ba điều:

- AI phải gọi được và làm tiếp các phiên đó khi cần.
- Không làm chậm máy, và không nhồi lịch sử vào ngữ cảnh.
- Dữ liệu chỉ nằm trên máy. Người khác tải openduet về vẫn dùng bình thường.

## Quyết định

1. **Server đọc file phiên của từng agent, chỉ đọc, không bao giờ ghi.** Các nguồn:
   - Claude Code: `~/.claude/projects`.
   - Codex: `~/.codex/sessions`, tên phiên lấy từ `session_index.jsonl`.
   - Cursor: `~/.cursor/projects/*/agent-transcripts`.
   - Grok: `~/.grok/agent-host-daemon/projects/*/agent-transcripts`.

   Thiếu thư mục nào thì bỏ qua agent đó. Chỉ lấy file sửa trong 30 ngày gần đây.

2. **Chỉ giữ việc của người dùng.** Bỏ các phiên sau:
   - Phiên do script chạy: `claude -p` (`sdk-cli`), `codex exec`, agent con.
   - Phiên do chính T3 hay openduet mở.
   - Phiên trong thư mục tạm, thư mục app hoặc thư mục `.t3`.

   Mỗi phiên được gắn vào thư mục gốc git của nó. Với worktree thì gắn vào checkout chính.

3. **Đọc rẻ.**
   - Mỗi file chỉ đọc 64KB đầu và 192KB cuối. Nếu đoạn cuối không có câu nào người dùng gõ thì đọc lùi
     thêm, tối đa 16MB.
   - Bộ nhớ đệm theo thời gian sửa và kích thước file, nên mỗi 3 phút chỉ đọc lại file đã đổi.
   - Lần quét đầu tiên trên máy có khoảng 3.400 file chạy nền, mất khoảng một phút.
4. **Thư ký đọc khi cần, không nhận sẵn.**
   - Server ghi `duet/agent-work/index.md`, mỗi dự án vài dòng.
   - Server ghi thêm một bản tóm tắt cho mỗi phiên trong `duet/agent-work/sessions/`, gồm vài lượt cuối,
     mỗi lượt đã cắt ngắn.
   - Chỉ dẫn của thư ký chỉ có một mục ngắn: lúc nào nên đọc chỉ mục, rồi mới đọc bản tóm tắt, và chỉ tìm
     đúng đoạn cần trong file gốc.

   Không thêm công cụ MCP, vì công cụ MCP được quảng bá cho mọi agent trong T3 và sẽ làm đầy ngữ cảnh của
   tất cả.

5. **Làm tiếp bằng phiên phụ mới.**
   - Không nhập lịch sử vào phiên mới. Đề bài trỏ tới bản tóm tắt và file gốc, và phiên phụ tự đọc thêm
     khi thiếu.
   - Dự án chưa có thì thư ký tạo dự án từ thư mục đó.
6. **App.**
   - Tab Phiên có nhóm "Ở agent khác". Bấm vào để xem các lượt cuối, chỉ đọc.
   - "Làm tiếp ở kênh …" chuyển sang kênh của dự án, hoặc "Mọi thứ" nếu dự án chưa có kênh, rồi điền sẵn
     câu vào ô nhắn. Người dùng tự viết việc và tự gửi.
   - Màn tạo kênh gợi ý các thư mục đang làm mà chưa có kênh. Server chỉ nhận tạo dự án cho thư mục có
     trong kết quả quét, không nhận đường dẫn tuỳ ý.
7. **Dữ liệu nằm trong thư mục dữ liệu của server**, không nằm trong repo, và không gửi đi đâu.

## Lý do

- File và bản tóm tắt là cách nhỏ nhất mà agent nào cũng dùng được, kể cả agent không phải Claude. Không
  cần thêm giao thức, và không làm nặng ngữ cảnh khi không dùng tới.
- Nhập cả lịch sử vào phiên mới vừa đầy ngữ cảnh vừa chậm. Bản tóm tắt cộng đường dẫn tới file gốc giữ
  được đường lui khi cần thêm chi tiết.
- Antigravity lưu phiên ở dạng protobuf trong SQLite, chưa đọc được. Nếu cần thì làm sau.

## Hệ quả

- Lần đầu chạy trên máy có nhiều phiên sẽ có một lượt đọc đĩa lớn chạy nền.
- Chỉ mục chứa câu người dùng hỏi trong các phiên. File này chỉ server và agent trên máy đọc được, giống
  lịch sử gốc của từng agent.
