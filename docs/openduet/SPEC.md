# openduet: thiết kế

Trạng thái (2026-12-14): mới fork, chưa có code riêng. Tài liệu này là bản thiết kế đầu tiên.

## Một câu

openduet là "thư ký" mã nguồn mở. Người dùng chỉ chat với nó trong **app riêng của openduet**
(điện thoại và web). Nó giao việc cho Claude Code, Codex, Gemini, OpenCode... chạy trên máy của
người dùng bằng chính gói đăng ký họ đã mua, tự theo dõi, chủ động hỏi khi vướng, xin duyệt và báo cáo.

Lấy cảm hứng từ Claude Duet (agent chủ động nhắn trước, một luồng chat), nhưng: mở nguồn, nhiều agent,
chạy tại máy người dùng.

## Quyết định đã chốt (2026-12-14)

- Sản phẩm mới, fork từ T3 Code.
- **App riêng, chỉ có chat kiểu Duet**: một luồng chat duy nhất, tin có nút (Duyệt / Từ chối / Xem),
  thông báo đẩy. Không mang giao diện thread, diff, terminal của T3 lên app.
- **Không dùng Telegram** hay kênh chat bên ngoài nào.
- **Relay riêng của openduet** cho kết nối từ xa và thông báo đẩy. Người dùng không cần cài Tailscale.

## Thành phần

```
App openduet (iOS / Android / web)
   │  ghép nối bằng QR, khoá riêng theo thiết bị
   ▼
Relay openduet (Cloudflare Worker)  ── gửi push ──▶ FCM / APNs
   │  chỉ môi giới: ghép nối, cấp tunnel, đẩy thông báo; dữ liệu không đi qua
   ▼
Máy người dùng: openduet server (fork từ server T3) + cloudflared tunnel
   ├─ Conductor (thread điều phối)
   ├─ Heartbeat (phần chủ động)
   └─ Claude Code · Codex · Gemini · OpenCode · ACP (mỗi việc một worktree)
```

## Quan hệ với T3 Code

- Fork từ `pingdotgg/t3code` (MIT). Remote `upstream` trỏ về repo gốc để kéo cập nhật.
- **Server**: giữ gần như nguyên, code mới nằm riêng trong `apps/server/src/duet/` để merge upstream
  ít xung đột. Ghi mọi chỗ buộc phải sửa file upstream vào `docs/openduet/UPSTREAM-PATCHES.md`.
- **App**: viết mới (`apps/duet`), không merge từ app mobile của T3. Dùng lại `packages/contracts`
  và `packages/client-runtime` (kết nối, thử lại, xác thực) để nói chuyện với server.
- **Relay**: viết mới (`infra/duet-relay`), dựa trên ý tưởng của `infra/relay` của T3 nhưng nhỏ hơn nhiều.
- **Đổi thương hiệu trước khi phát hành** (bắt buộc theo `TRADEMARK.md`): bỏ tên T3 Code, logo, icon,
  domain `t3.codes`; ghi rõ "unofficial fork based on the T3 Code source code, not affiliated with T3 Tools".

## T3 Code đã có sẵn gì (dùng lại, không viết lại)

| Cần cho openduet | Có sẵn trong T3 Code |
| --- | --- |
| Chạy nhiều agent bằng gói đăng ký | `packages/provider-*`, `orchestration-v2/Adapters` |
| Mỗi việc một worktree, diff, PR | `workspace/`, `vcs/`, `pullRequest/` |
| Trạng thái từng thread (đang làm / chờ người / xong / lỗi) | `shared/agentAwareness`, `relay/AgentAwarenessRelay.ts` |
| Lịch chạy, webhook | `scheduledTasks/` |
| Quy trình nhiều bước có bước xin duyệt (`ask`) | `workflows/` (Labs) |
| Agent điều khiển agent khác | MCP `/mcp`: `create_threads`, `delegate_task`, đọc/nhắn/dừng thread |
| Hạn mức còn lại của từng gói | `usage/UsageService.ts`, `UsageLimitSources.ts` |
| Phiên theo scope, DPoP, vé WebSocket | `auth/` |
| Chạy cloudflared tunnel | `cloud/ManagedEndpointRuntime.ts` |
| Kết nối, thử lại phía client | `packages/client-runtime` |

## Những gì openduet thêm

### 1. App chat

- Một màn chính: luồng chat với thư ký. Gõ chữ hoặc nói.
- Tin của thư ký có thể kèm: nút hành động, thẻ tiến độ (cập nhật tại chỗ), tóm tắt diff, ảnh chụp.
- "Xem chi tiết" mở trang chỉ đọc (log, diff) thay vì giao diện đầy đủ của T3.
- Màn phụ: danh sách máy đã ghép nối, cài đặt (giờ yên lặng, agent mặc định, mức chủ động).
- Công nghệ: Expo / React Native như app T3 để dùng lại `client-runtime`; bản web dùng chung code nếu được.

### 2. Relay

- **Ghép nối**: server in QR (`openduet pair`); app quét, tạo khoá riêng trên thiết bị, đăng ký với server.
  Không có tài khoản, không cần dịch vụ đăng nhập.
- **Tunnel**: relay cấp hostname và token cloudflared cho mỗi máy. App nói chuyện thẳng với máy qua
  tunnel; relay không nằm trên đường dữ liệu.
- **Push**: server báo relay "thiết bị X có tin" (nội dung tối thiểu hoặc đã mã hoá); relay gửi qua FCM/APNs.
- Ai cũng tự dựng relay được (mã nguồn mở); app cho đổi địa chỉ relay.
- Chi phí dự kiến: tên miền ~10–15 USD/năm, Workers miễn phí ở quy mô nhỏ (~5 USD/tháng khi lớn),
  Tunnel/FCM/APNs miễn phí, Apple Developer 99 USD/năm nếu lên App Store.

### 3. Conductor (thread điều phối)

- Mỗi người dùng có một thread "Duet" chạy lâu dài, không gắn project, trên agent người dùng chọn.
- Tin từ app đi vào thread này. Conductor dùng công cụ MCP sẵn có để tạo việc, giao việc cho agent
  phù hợp và trả lời người dùng.
- Hành vi nằm trong một system prompt / skill riêng. Trả lời ngắn, dễ đọc trên điện thoại, ưu tiên nút.

### 4. Heartbeat (phần chủ động)

Chạy bằng **code thường**, không gọi LLM mỗi nhịp, để không đốt hạn mức. Đọc trạng thái agentAwareness
của các thread và lịch sử sự kiện.

| Tín hiệu | Hành động |
| --- | --- |
| Thread chờ duyệt / chờ trả lời | Gửi ngay câu hỏi + nút |
| Thread xong | Tóm tắt + nút Xem diff / Tạo PR / Giao tiếp |
| Thread lỗi | Lỗi ngắn + nút Thử lại / Đổi agent |
| Không có sự kiện quá N phút khi đang chạy | Hỏi "có vẻ kẹt" kèm đoạn log cuối |
| Việc lâu không có tiến triển | Hỏi tiếp tục hay tạm dừng |
| Hạn mức gói sắp hết | Báo, đề xuất chuyển agent hoặc chờ reset |

- Bản tin sáng / tổng kết tối qua `scheduledTasks` (lúc này mới gọi LLM).
- Giờ yên lặng: chỉ đẩy việc đang chặn; còn lại gộp vào bản tin kế tiếp.
- Gộp nhiều sự kiện gần nhau thành một tin; mỗi việc một thẻ tiến độ, sửa tại chỗ.

### 5. Duyệt

- Mọi yêu cầu đang chờ (permission của provider, câu hỏi của agent, `ask` của workflow) thành tin có nút.
- Bấm nút gọi đúng RPC hiện có của server. Không có đường tắt riêng.
- Việc nguy hiểm (Full access, xoá, push nhánh chính) cần xác nhận hai bước hoặc sinh trắc học trên máy.

## Những gì tắt hoặc bỏ

- T3 Connect, T3 Chat link, relay của T3, push của T3: thay bằng relay openduet.
- App web/desktop/mobile của T3: không phát hành trong openduet (có thể giữ trong repo để merge, tắt khỏi build).
- Telemetry, update server, trang marketing của T3: tắt hoặc trỏ về hạ tầng openduet.

## Điều khoản gói đăng ký

- openduet chỉ gọi CLI chính hãng người dùng tự cài và tự đăng nhập trên máy của họ.
- Không có màn đăng nhập agent riêng, không đọc hay chuyển token, không chạy hộ trên cloud, không bán lại.
- README ghi rõ người dùng tự chịu trách nhiệm tuân thủ điều khoản của từng nhà cung cấp.
  Kiểm tra lại điều khoản mới nhất của Anthropic/OpenAI trước khi phát hành.

## Lộ trình

**Bước 0: chạy được bản gốc.** Cài, chạy server T3, tạo một thread Claude Code. Ghi lệnh vào `docs/openduet/DEV.md`.

**Bước 1: chat tại chỗ (chưa relay).** Conductor + app chat (web trước) kết nối thẳng server trong LAN.
Nhắn "làm X trong repo Y" → tạo việc → thẻ tiến độ → tin xong/lỗi → duyệt bằng nút.

**Bước 2: chủ động.** Heartbeat, phát hiện kẹt, bản tin sáng/tối, giờ yên lặng, gộp tin.

**Bước 3: relay + app điện thoại.** Ghép nối QR, tunnel, push FCM (Android trước), rồi APNs.

**Bước 4: nhiều agent.** Chọn agent theo việc và hạn mức; tự chuyển khi một gói sắp hết.

**Bước 5: phát hành.** Đổi thương hiệu, cài một lệnh, README, lên store.

## Câu hỏi mở

- Conductor chạy trên agent nào mặc định, có cho đổi giữa chừng không?
- Mục tiêu dài hạn: dùng project + thread của T3, hay thêm khái niệm goal riêng?
- Tên miền và tên lệnh CLI (`openduet` / `od`).
