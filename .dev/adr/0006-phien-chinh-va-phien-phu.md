# ADR-0006: Một phiên chính điều phối, mỗi việc chạy trong một phiên phụ

- Ngày: 2026-12-15
- Trạng thái: Chấp nhận. Mục 1 được mở rộng bởi ADR-0007 (mỗi kênh có thư ký riêng).

## Bối cảnh

Người dùng chỉ muốn nói chuyện ở một chỗ. Công việc thật (sửa code, chạy test, tìm hiểu) cần chạy song song,
mỗi việc trên agent phù hợp (Claude Code, Codex, ...), và không được làm rối cuộc trò chuyện chính.

## Quyết định

**Cốt lõi của openduet: luôn có một phiên chính. Mỗi khi cần làm một việc, phiên chính yêu cầu một AI agent
tạo một phiên phụ để làm, rồi phiên phụ cập nhật kết quả về phiên chính.**

1. **Phiên chính** (Conductor):
   - Mỗi người dùng có một phiên, sống lâu dài, không gắn với một dự án.
   - Đây là nơi duy nhất người dùng chat.
   - Phiên chính hiểu yêu cầu, chia thành việc, chọn agent, viết đề bài cho từng việc, theo dõi và báo cáo.
   - Phiên chính **không tự sửa code**.
2. **Phiên phụ**:
   - Mỗi việc là một phiên phụ, chạy trong dự án hoặc worktree của việc đó, trên agent được chọn.
   - Phiên phụ nhận đề bài đầy đủ: mục tiêu, phạm vi, tiêu chí xong, và trí nhớ liên quan lấy từ lean2.
3. **Cập nhật về phiên chính**:
   - **Xong hoặc lỗi**: kết quả tự gửi về phiên chính như một tin mới và đánh thức phiên chính.
     Phiên chính tóm tắt cho người dùng và gửi thông báo đẩy.
   - **Phiên phụ hỏi hoặc bị chặn**: câu hỏi chuyển lên phiên chính. Phiên chính tự trả lời nếu đáp án suy ra được
     từ đề bài hoặc quy tắc của người dùng; nếu không thì hỏi người dùng rồi trả lời lại.
   - **Việc cần duyệt** (push, tạo PR, xoá, tốn tiền): luôn hỏi người dùng qua Inbox.
4. **Trạng thái nằm trong cơ sở dữ liệu, không nằm trong ngữ cảnh của phiên chính.**
   Danh sách việc, trạng thái, kết quả đều được lưu lại. Phiên chính có thể làm mới ngữ cảnh khi cần
   (khi ngữ cảnh gần đầy, hoặc mỗi ngày): phiên mới được nạp lại từ trí nhớ và danh sách việc đang mở.
   Người dùng vẫn thấy một cuộc trò chuyện liền mạch.
5. Hết mỗi phiên phụ, lean2 rút sự kiện từ phiên đó (ADR-0004), nên việc sau biết việc trước đã làm gì.

## Dùng lại từ T3 Code

- MCP `delegate_task`: tạo phiên con trên provider bất kỳ, có `completionWake: "always"` để kết quả đánh thức phiên cha
  (`apps/server/src/orchestration-v2/Orchestrator.ts`).
- `DelegatedTaskQuestionReactor`: chuyển câu hỏi của phiên con lên phiên cha, kèm cách trả lời.
- `create_threads`, đọc, nhắn và dừng thread, `agentAwareness` (trạng thái từng thread), UsageService (hạn mức của từng gói).

## Phải làm thêm

- `delegate_task` hiện chỉ cho phiên con **cùng dự án** với phiên cha (`OrchestratorMcpService.delegateTask`).
  Phiên chính không gắn dự án, nên cần giao việc **sang dự án khác**: mở rộng `delegate_task`, hoặc để Conductor tạo thread
  ở dự án đích rồi tự theo dõi đến khi xong.
- Cơ chế làm mới ngữ cảnh phiên chính (mục 4).
- Chọn agent theo loại việc và hạn mức còn lại; giới hạn số phiên phụ chạy cùng lúc.

## Hệ quả

- Cuộc trò chuyện chính gọn: chỉ có yêu cầu, tóm tắt, câu hỏi và kết quả. Chi tiết nằm ở phiên phụ,
  người dùng mở xem khi muốn.
- Một việc hỏng không làm hỏng phiên chính; có thể thử lại hoặc đổi agent cho riêng việc đó.
- Mỗi việc tốn hạn mức của agent làm việc đó, cộng một ít cho phiên chính điều phối.
