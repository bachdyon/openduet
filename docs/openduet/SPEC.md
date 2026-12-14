# openduet: thiết kế

Trạng thái (2026-12-14): mới fork, chưa có code riêng. Tài liệu này là bản thiết kế đầu tiên.

## Một câu

openduet là "thư ký" mã nguồn mở chạy trên máy người dùng. Người dùng chỉ cần chat (Telegram trước),
openduet giao việc cho Claude Code, Codex, Gemini, OpenCode... bằng chính gói đăng ký họ đã mua,
tự theo dõi, chủ động hỏi khi vướng, xin duyệt và báo cáo tiến độ.

Lấy cảm hứng từ Claude Duet (agent chủ động nhắn trước), nhưng: mở nguồn, nhiều agent, chạy tại máy
người dùng, tập trung vào việc lập trình và việc có agent làm được.

## Quan hệ với T3 Code

- Fork từ `pingdotgg/t3code` (MIT). Remote `upstream` trỏ về repo gốc để kéo cập nhật.
- **Code mới nằm riêng** để merge upstream ít xung đột:
  - `packages/channel-core`, `packages/channel-telegram`, ... (kênh chat)
  - `apps/server/src/duet/` (conductor, heartbeat, cầu nối kênh)
  - `docs/openduet/` (tài liệu riêng)
  - Chỉ sửa file upstream khi buộc phải đăng ký service/route; ghi lại mọi chỗ sửa trong `docs/openduet/UPSTREAM-PATCHES.md`.
- **Đổi thương hiệu trước khi phát hành** (bắt buộc theo `TRADEMARK.md`): bỏ tên T3 Code, logo, icon,
  domain `t3.codes`; ghi rõ "unofficial fork based on the T3 Code source code, not affiliated with T3 Tools".
  Nên làm phần này sau cùng của bước 1, gom thành một commit riêng để dễ merge.

## T3 Code đã có sẵn gì (dùng lại, không viết lại)

| Cần cho openduet | Có sẵn trong T3 Code |
| --- | --- |
| Chạy nhiều agent bằng gói đăng ký | `packages/provider-*`, `orchestration-v2/Adapters` (Claude, Codex, OpenCode, ACP...) |
| Mỗi việc một worktree, diff, PR | `workspace/`, `vcs/`, `pullRequest/` |
| Trạng thái từng thread (đang làm / chờ người / xong / lỗi) | `shared/agentAwareness` + `relay/AgentAwarenessRelay.ts` (đang dùng cho push mobile) |
| Lịch chạy, webhook | `scheduledTasks/` |
| Quy trình nhiều bước có bước xin duyệt (`ask`) | `workflows/` (Labs) |
| Agent điều khiển agent khác | MCP `/mcp`: `create_threads`, `delegate_task`, đọc/nhắn/dừng thread |
| Hạn mức còn lại của từng gói | `usage/UsageService.ts`, `UsageLimitSources.ts` |
| Quyền theo phạm vi, chế độ chạy | `auth/`, permission modes |
| Truy cập từ xa | LAN, Tailscale, SSH (T3 Connect thì **không** dùng được, xem dưới) |

## Những gì openduet thêm

### 1. Lớp kênh chat (Channel)

- `channel-core` định nghĩa giao diện chung: tin vào, tin ra, nút bấm (inline keyboard), file/ảnh,
  sửa tin đã gửi (để cập nhật tiến độ tại chỗ thay vì gửi tin mới).
- `channel-telegram`: Bot API **long polling**, chỉ có kết nối đi ra. Không cần mở port, tunnel hay relay:
  điện thoại ở đâu cũng dùng được. Đây là lý do chọn Telegram trước.
- Sau đó: Discord, Slack, email. Zalo để sau (Zalo OA giới hạn chiều gửi, cần xác minh doanh nghiệp).
- **Bảo mật**:
  - Ghép nối: `openduet channel pair telegram` in ra mã; người dùng gửi mã cho bot; chat ID đó được lưu vào danh sách cho phép.
  - Mọi chat ID khác bị bỏ qua im lặng.
  - Mỗi kênh ghép nối là một session có scope như client thường (dùng lại `auth/`), mặc định không có `terminal:operate`.
  - Việc nguy hiểm (chế độ Full access, xoá, push lên nhánh chính) cần bấm xác nhận hai bước hoặc PIN.

### 2. Conductor (thread điều phối)

- Mỗi người dùng có một **thread "Duet" chạy lâu dài** (thread không gắn project), trên agent người dùng chọn.
- Tin nhắn từ kênh chat đi vào thread này. Conductor dùng các tool MCP sẵn có (`create_threads`,
  `delegate_task`, đọc trạng thái thread) để tạo việc, giao cho agent phù hợp và trả lời người dùng.
- Hành vi của conductor nằm trong một skill/system prompt riêng (`docs/openduet/conductor.md` → nhúng vào server).
- Trả lời qua kênh phải ngắn, dễ đọc trên điện thoại, kèm nút thay vì bắt người dùng gõ.

### 3. Heartbeat (phần chủ động)

Chạy bằng **code thường**, không gọi LLM mỗi nhịp, để không đốt hạn mức. Nguồn tín hiệu là trạng thái
agentAwareness của các thread, cộng lịch sử sự kiện.

| Tín hiệu | Hành động |
| --- | --- |
| Thread chờ duyệt / chờ trả lời | Gửi ngay câu hỏi + nút Duyệt / Từ chối / Trả lời |
| Thread xong | Gửi tóm tắt + nút Xem diff / Tạo PR / Giao tiếp |
| Thread lỗi | Gửi lỗi ngắn + nút Thử lại / Đổi agent |
| Không có sự kiện quá N phút khi đang chạy | Hỏi "Có vẻ kẹt, xem giúp?" (kèm đoạn cuối log) |
| Mục tiêu lâu không có tiến triển | Hỏi tiếp tục hay tạm dừng |
| Hạn mức gói sắp hết | Báo, đề xuất chuyển việc sang agent khác hoặc chờ reset |

- **Bản tin sáng / tổng kết tối**: dùng `scheduledTasks`, conductor viết tóm tắt (lúc này mới gọi LLM).
- **Giờ yên lặng**: chỉ báo việc gấp (chờ duyệt đang chặn việc); còn lại gộp vào bản tin kế tiếp.
- **Gộp tin**: nhiều sự kiện trong vài phút thì gửi một tin.
- **Một tin tiến độ cho mỗi việc**, sửa tại chỗ khi trạng thái đổi.

### 4. Duyệt qua chat

- Ánh xạ mọi yêu cầu đang chờ (permission của provider, câu hỏi của agent, `ask` của workflow) thành tin có nút.
- Bấm nút → gọi đúng RPC mà app gửi khi người dùng duyệt. Không có đường tắt riêng.
- Câu trả lời tự do: người dùng reply vào tin câu hỏi.

## Những gì tắt hoặc bỏ

- **T3 Connect, T3 Chat link, relay hosted**: phụ thuộc hạ tầng của T3 Tools (Clerk, Cloudflare Worker của họ). Tắt mặc định.
  Truy cập từ xa của openduet = kênh chat + LAN/Tailscale/SSH. Push mobile của T3 đi qua relay nên cũng không dùng; kênh chat thay thế.
- Telemetry, update server, trang marketing, link app store của T3: tắt hoặc trỏ về hạ tầng của openduet.
- App mobile: chưa ưu tiên. Kênh chat là giao diện chính trên điện thoại.

## Điều khoản gói đăng ký

- openduet chỉ gọi CLI chính hãng mà người dùng tự cài và tự đăng nhập trên máy của họ.
- Không có màn đăng nhập riêng, không đọc hay chuyển token, không chạy hộ trên cloud, không bán lại.
- README phải ghi rõ người dùng tự chịu trách nhiệm tuân thủ điều khoản của từng nhà cung cấp.
  Kiểm tra lại điều khoản mới nhất của Anthropic/OpenAI trước khi phát hành.

## Lộ trình

**Bước 0: chạy được bản gốc.** `pnpm install`, `pnpm dev`, tạo một thread Claude Code từ web. Ghi lệnh vào `docs/openduet/DEV.md`.

**Bước 1: Telegram + conductor tối thiểu.**
- Ghép nối bot, danh sách cho phép.
- Nhắn "làm X trong repo Y" → tạo thread → nhận tin tiến độ (sửa tại chỗ) → nhận tin xong/lỗi.
- Duyệt permission bằng nút.
- Xong khi: giao một việc thật từ điện thoại và nhận kết quả mà không mở app.

**Bước 2: chủ động.** Heartbeat, phát hiện kẹt, bản tin sáng/tối, giờ yên lặng, gộp tin.

**Bước 3: nhiều agent.** Chọn agent theo việc và theo hạn mức còn lại; tự chuyển khi một gói sắp hết.
Thêm Discord.

**Bước 4: phát hành.** Đổi thương hiệu, tắt dịch vụ của T3, cài một lệnh, README, license notice.

## Câu hỏi mở

- Conductor chạy trên agent nào mặc định, và có cho người dùng đổi giữa chừng không?
- Dữ liệu "mục tiêu" (goal) dài hạn: dùng project + thread của T3, hay thêm khái niệm goal riêng?
- Tên lệnh CLI (`openduet` / `od`) và đổi tên package `t3` ở mức nào để vẫn merge upstream được.
