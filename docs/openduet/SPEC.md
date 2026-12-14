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
- **Ba ràng buộc**: người dùng cài ít nhất, dùng tiện, **người làm openduet không tốn tiền** (không vận hành máy chủ).
- Vì vậy: app là **PWA** (web cài lên màn hình chính), **không có relay riêng**. Kết nối thẳng (LAN/P2P),
  dự phòng qua **relay Nostr công cộng**; push gửi **thẳng từ máy người dùng** bằng Web Push.

## Thành phần

```
PWA openduet (mở link, "Thêm vào màn hình chính"; host tĩnh miễn phí)
   │  ghép nối bằng QR: khoá công khai của máy + khoá chia sẻ cho phiên
   │
   ├─ 1. Cùng Wi-Fi / Tailscale ──── WebRTC thẳng ─────────────┐
   ├─ 2. Khác mạng ──── WebRTC P2P (STUN công cộng miễn phí) ──┤
   └─ 3. P2P thất bại ── tin mã hoá đầu cuối qua relay Nostr ───┤
                                                                ▼
Máy người dùng: openduet server (fork từ server T3)
   ├─ Conductor (thread điều phối)
   ├─ Heartbeat (phần chủ động) ── Web Push (VAPID của chính máy) ──▶ dịch vụ push của trình duyệt
   └─ Claude Code · Codex · Gemini · OpenCode · ACP (mỗi việc một worktree)
```

Người dùng chỉ cài **một thứ**: `openduet` trên máy tính (một lệnh). Trên điện thoại chỉ mở link và quét QR.

## Quan hệ với T3 Code

- Fork từ `pingdotgg/t3code` (MIT). Remote `upstream` trỏ về repo gốc để kéo cập nhật.
- **Server**: giữ gần như nguyên, code mới nằm riêng trong `apps/server/src/duet/` để merge upstream
  ít xung đột. Ghi mọi chỗ buộc phải sửa file upstream vào `docs/openduet/UPSTREAM-PATCHES.md`.
- **App**: viết mới (`apps/duet`), không merge từ app mobile của T3. Dùng lại `packages/contracts`
  và `packages/client-runtime` (kết nối, thử lại, xác thực) để nói chuyện với server.
- **Kết nối**: viết mới (`packages/duet-link`): WebRTC data channel + báo hiệu và dự phòng qua Nostr,
  mã hoá đầu cuối. Không dùng `infra/relay` hay cloudflared của T3.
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

### 1. App chat (PWA)

- Một màn chính: luồng chat với thư ký. Gõ chữ hoặc nói.
- Tin của thư ký có thể kèm: nút hành động, thẻ tiến độ (cập nhật tại chỗ), tóm tắt diff, ảnh chụp.
- "Xem chi tiết" mở trang chỉ đọc (log, diff) thay vì giao diện đầy đủ của T3.
- Màn phụ: danh sách máy đã ghép nối, cài đặt (giờ yên lặng, agent mặc định, mức chủ động).
- **PWA thay vì app store**: không tốn 99 USD/năm của Apple, không chờ duyệt, cập nhật tức thì.
  Host tĩnh trên Cloudflare Pages hoặc GitHub Pages (miễn phí). Máy chủ cũng tự phục vụ bản PWA
  trong LAN để chạy được khi không có Internet.
- Push trên iPhone chỉ chạy khi PWA đã được thêm vào màn hình chính (iOS 16.4+): màn chào phải hướng dẫn bước này.
- App gốc (iOS/Android) để sau, chỉ khi PWA thật sự không đủ.

### 2. Kết nối không cần máy chủ riêng

- **Ghép nối**: `openduet pair` in QR chứa khoá công khai của máy, khoá chia sẻ một lần và danh sách relay Nostr.
  PWA quét, tạo khoá riêng (lưu trong IndexedDB), gửi khoá công khai của mình cho máy. Không có tài khoản.
- **Báo hiệu WebRTC**: trao đổi offer/answer/ICE dưới dạng tin Nostr mã hoá giữa hai khoá đã ghép nối.
- **Kênh dữ liệu**: WebRTC data channel (máy tính dùng thư viện WebRTC cho Node). Cùng LAN hoặc Tailscale thì
  ứng viên ICE nội bộ thắng và không ra Internet. Khác mạng thì đục NAT qua STUN công cộng.
- **Dự phòng**: khi P2P thất bại (thường do mạng di động / NAT đối xứng), tin chat đi qua relay Nostr, mã hoá
  đầu cuối (relay không đọc được). Chat là tin nhỏ nên hợp với cách này; nội dung lớn (diff, ảnh) chỉ tải khi có P2P
  hoặc gửi bản rút gọn.
- **Không dùng TURN** (tốn băng thông). Nếu đo thấy tỷ lệ P2P thất bại cao và Nostr không đủ, xem lại.
- Dùng nhiều relay Nostr cùng lúc; người dùng thêm relay của riêng mình được.
- **Push**: máy người dùng tự tạo khoá VAPID và gửi Web Push thẳng tới dịch vụ push của trình duyệt
  (miễn phí, không qua máy chủ openduet). Nội dung push mã hoá theo chuẩn Web Push.
- **Chi phí của người làm openduet: 0**, trừ tên miền nếu muốn (~10–15 USD/năm, không bắt buộc).

### Rủi ro của hướng này

- Relay Nostr công cộng do người khác vận hành: có thể chậm, mất tin, giới hạn tần suất. Cần gửi lặp
  qua nhiều relay, có số thứ tự và xác nhận đã nhận.
- Push iOS qua PWA kém ổn định hơn app gốc.
- Máy tính phải bật và chạy openduet thì mới có trả lời và push (như mọi giải pháp chạy tại máy).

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

- T3 Connect, T3 Chat link, relay của T3, push của T3, cloudflared: bỏ, thay bằng kết nối ở mục 2.
- App web/desktop/mobile của T3: không phát hành trong openduet (có thể giữ trong repo để merge, tắt khỏi build).
- Telemetry, update server, trang marketing của T3: tắt (openduet không có máy chủ riêng).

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

**Bước 3: dùng từ xa.** Ghép nối QR, WebRTC P2P, dự phòng Nostr, Web Push. Thử trên Android và iPhone.

**Bước 4: nhiều agent.** Chọn agent theo việc và hạn mức; tự chuyển khi một gói sắp hết.

**Bước 5: phát hành.** Đổi thương hiệu, cài một lệnh, README, host PWA.

## Câu hỏi mở

- Conductor chạy trên agent nào mặc định, có cho đổi giữa chừng không?
- Mục tiêu dài hạn: dùng project + thread của T3, hay thêm khái niệm goal riêng?
- Tên miền và tên lệnh CLI (`openduet` / `od`).
