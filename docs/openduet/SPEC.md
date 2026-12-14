# openduet: thiết kế

Trạng thái (2026-12-14): mới fork, chưa có code riêng. Tài liệu này là bản thiết kế.

## Một câu

openduet là "thư ký" mã nguồn mở chạy trên máy người dùng. Người dùng chỉ chat với nó trong
**app chat (PWA)**. Nó giao việc cho Claude Code, Codex, Gemini, OpenCode... bằng chính gói đăng ký
người dùng đã mua, tự theo dõi, chủ động hỏi khi vướng, xin duyệt và báo cáo tiến độ.

Lấy cảm hứng từ Claude Duet (agent chủ động nhắn trước, một luồng chat), nhưng: mở nguồn, nhiều agent,
chạy tại máy người dùng.

## Quyết định đã chốt (2026-12-14)

- Sản phẩm mới, fork từ T3 Code.
- **App chỉ có chat kiểu Duet**: một luồng chat, tin có nút (Duyệt / Từ chối / Xem), thông báo đẩy.
  Không mang giao diện thread, diff, terminal của T3 vào app.
- **Không dùng Telegram** hay kênh chat bên ngoài nào.
- **Ba ràng buộc**: người dùng cài ít nhất, dùng tiện, **người làm openduet không tốn tiền**
  (không vận hành máy chủ nào).
- **Bản đầu (v1): Tailscale + PWA.**
  - App là PWA do chính server openduet phục vụ qua `tailscale serve` (HTTPS thật). Không có app store,
    không có app gốc.
  - Kết nối bằng WebSocket qua tailnet. Xác thực bằng danh tính Tailscale. Không cần ghép nối.
  - Thông báo đẩy bằng **Web Push** gửi thẳng từ máy người dùng (khoá VAPID của chính máy).
- **Sau v1**: thêm đường kết nối không cần Tailscale (WebRTC P2P + dự phòng qua relay Nostr),
  cho người dùng không muốn cài Tailscale. Xem mục "Sau v1".

## Kiến trúc v1

```
Điện thoại / máy khác (cài Tailscale, cùng tài khoản)
  └─ PWA openduet  ── https://<tên-máy>.<tailnet>.ts.net ──┐
        ▲                                                   │ WebSocket (tailnet)
        │ Web Push (qua dịch vụ push của Google/Apple,      │
        │ không cần Tailscale)                              ▼
        │                        ┌──────────────────────────────────────────┐
        └────────────────────────┤ Máy người dùng: openduet server          │
                                 │  (fork server T3, chạy nền)              │
                                 │                                          │
                                 │  duet/                                   │
                                 │   ├─ ChatGateway: WebSocket + xác thực   │
                                 │   ├─ Conductor: thread "Duet" điều phối  │
                                 │   ├─ Heartbeat: phần chủ động            │
                                 │   ├─ Inbox: tin, thẻ tiến độ, nút duyệt  │
                                 │   └─ Push: Web Push (VAPID)              │
                                 │                                          │
                                 │  có sẵn từ T3:                           │
                                 │   orchestration · providers · worktree   │
                                 │   scheduledTasks · workflows · MCP       │
                                 │   usage (hạn mức) · agentAwareness       │
                                 └───────────────┬──────────────────────────┘
                                                 ▼
                            Claude Code · Codex · Gemini · OpenCode · ACP
                            (CLI chính hãng, người dùng tự đăng nhập; mỗi việc một worktree)
```

Người dùng cài: `openduet` trên máy tính (một lệnh) và Tailscale trên cả hai máy (miễn phí, gói cá nhân).
Trên điện thoại chỉ mở link rồi "Thêm vào màn hình chính".

## Quan hệ với T3 Code

- Fork từ `pingdotgg/t3code` (MIT). Remote `upstream` trỏ về repo gốc để kéo cập nhật.
- **Server**: giữ gần như nguyên. Code mới nằm riêng trong `apps/server/src/duet/` để merge upstream
  ít xung đột. Ghi mọi chỗ buộc phải sửa file upstream vào `docs/openduet/UPSTREAM-PATCHES.md`.
- **App**: viết mới trong `apps/duet` (React + Vite như `apps/web`, thêm manifest và service worker).
  Dùng lại `packages/contracts` cho kiểu dữ liệu. Server phục vụ bản build của `apps/duet` ở `/`.
  Giao diện web đầy đủ của T3 có thể giữ ở một đường dẫn phụ để xem sâu trên máy tính (chưa chốt).
- **Đổi thương hiệu trước khi phát hành** (bắt buộc theo `TRADEMARK.md`): bỏ tên T3 Code, logo, icon,
  domain `t3.codes`; ghi rõ "unofficial fork based on the T3 Code source code, not affiliated with T3 Tools".

## T3 Code đã có sẵn gì (dùng lại, không viết lại)

| Cần cho openduet | Có sẵn trong T3 Code |
| --- | --- |
| Chạy nhiều agent bằng gói đăng ký | `packages/provider-*`, `orchestration-v2/Adapters` |
| Mỗi việc một worktree, diff, PR | `workspace/`, `vcs/`, `pullRequest/` |
| Trạng thái từng thread (đang làm / chờ người / xong / lỗi) | `shared/agentAwareness`, `relay/AgentAwarenessRelay.ts` (mẫu để theo) |
| Lịch chạy, webhook | `scheduledTasks/` |
| Quy trình nhiều bước có bước xin duyệt (`ask`) | `workflows/` (Labs) |
| Agent điều khiển agent khác | MCP `/mcp`: `create_threads`, `delegate_task`, đọc/nhắn/dừng thread |
| Hạn mức còn lại của từng gói | `usage/UsageService.ts`, `UsageLimitSources.ts` |
| Phiên theo scope, quyền từng RPC | `auth/` |
| Chạy nền như dịch vụ | background service (`t3 up`) |

## Thành phần mới

### 1. App chat (PWA, `apps/duet`)

- Một màn chính: luồng chat với thư ký. Gõ chữ hoặc nói.
- Tin của thư ký có thể kèm: nút hành động, thẻ tiến độ (cập nhật tại chỗ), tóm tắt diff, ảnh chụp.
- "Xem chi tiết" mở trang chỉ đọc (log, diff).
- Màn phụ: cài đặt (giờ yên lặng, agent mặc định, mức chủ động, bật thông báo).
- Màn chào hướng dẫn: thêm vào màn hình chính → bấm "Bật thông báo".
- Lịch sử chat lưu trên server; PWA chỉ đệm gần đây để mở nhanh.

### 2. ChatGateway (xác thực + kết nối)

- Server chỉ lắng nghe trên loopback; `tailscale serve` đưa ra tailnet qua HTTPS.
- Xác thực: người gọi phải là **cùng tài khoản Tailscale** với chủ máy (`tailscale whois` theo địa chỉ
  nguồn, hoặc header danh tính mà `tailscale serve` gắn vào). Không token, không ghép nối.
- Sau khi xác thực, gateway dùng một phiên nội bộ có scope của T3 để gọi các service có sẵn.
- Một WebSocket cho mỗi PWA đang mở: đẩy tin mới, cập nhật thẻ tiến độ, nhận tin và lệnh bấm nút.

### 3. Conductor: phiên chính và phiên phụ (cốt lõi, xem `.dev/adr/0006-phien-chinh-va-phien-phu.md`)

- **Luôn có một phiên chính** cho mỗi người dùng: sống lâu dài, không gắn dự án, là nơi duy nhất người dùng chat.
  Phiên chính không tự sửa code.
- **Mỗi việc là một phiên phụ** trên agent phù hợp (Claude Code, Codex, ...), trong dự án hoặc worktree của việc đó.
  Đề bài gồm mục tiêu, phạm vi, tiêu chí xong và trí nhớ liên quan.
- **Phiên phụ cập nhật về phiên chính**:
  - xong hoặc lỗi: kết quả đánh thức phiên chính (`delegate_task` với `completionWake: "always"`);
  - hỏi hoặc bị chặn: câu hỏi chuyển lên phiên chính (`DelegatedTaskQuestionReactor`), phiên chính tự trả lời
    hoặc hỏi người dùng;
  - việc cần duyệt luôn qua Inbox.
- Trạng thái việc nằm trong cơ sở dữ liệu. Phiên chính được làm mới ngữ cảnh khi gần đầy hoặc mỗi ngày,
  rồi nạp lại từ trí nhớ và danh sách việc đang mở.
- Phải làm thêm: `delegate_task` hiện chỉ trong cùng dự án, cần giao được sang dự án khác.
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
- Việc nguy hiểm (Full access, xoá, push nhánh chính) cần xác nhận hai bước trong app.

### 6. Push (Web Push)

- Server tạo cặp khoá VAPID một lần, lưu trong thư mục dữ liệu của openduet.
- PWA đăng ký service worker, xin quyền khi người dùng bấm "Bật thông báo", gửi subscription về server.
- Heartbeat quyết định khi nào đẩy; gửi bằng thư viện `web-push`. Không qua máy chủ nào của openduet.
- Bấm thông báo mở PWA tới đúng tin. Android hỗ trợ nút trên thông báo (Duyệt / Từ chối);
  iPhone thì mở app rồi duyệt (cần kiểm tra lại hỗ trợ nút trên iOS).
- Thông báo đi qua dịch vụ push của Google/Apple trên Internet nên tới được cả khi điện thoại tắt
  Tailscale; mở nội dung thì cần Tailscale.
- Lưu ý: iPhone cần iOS 16.4+ và PWA đã thêm vào màn hình chính. Android Honor/Xiaomi... cần tắt tối ưu pin
  cho trình duyệt.

### 7. Dữ liệu và trí nhớ

Mục tiêu: trí nhớ **vượt trội**, đo được, không phải "có cho đủ". Trí nhớ sai hoặc cũ còn tệ hơn không có,
nên độ đúng quan trọng hơn độ nhiều.

**Ba tầng dữ liệu**

| Tầng | Nội dung | Nguồn |
| --- | --- | --- |
| Bản ghi thô | Toàn bộ thread, tin, lệnh, diff | T3 đã lưu trong `statev2.sqlite` |
| Tập (episode) | Tóm tắt mỗi việc: mục tiêu, đã làm gì, kết quả, lỗi gặp và cách sửa, còn vướng gì | Heartbeat viết khi việc kết thúc (vốn phải viết để báo người dùng) |
| Trí nhớ | Điều dùng lại được, có cấu trúc | Rút từ tập và từ lời người dùng, không rút từ bản ghi thô |

**Mô hình trí nhớ**

- Mỗi trí nhớ: loại (sự thật / sở thích / quy tắc / quyết định / cách làm), nội dung, thực thể liên quan
  (dự án, repo, file, công cụ, người), nguồn (tập, tin nhắn), độ tin cậy.
- **Hai trục thời gian**: đúng từ khi nào đến khi nào (`valid_from`, `valid_to`) và ghi lúc nào. Điều mới
  mâu thuẫn thì **khép hiệu lực** điều cũ chứ không xoá: trả lời được "trước đây thế nào, giờ thế nào".
- **Đồ thị thực thể**: thực thể và quan hệ trong bảng SQLite; khi tìm thì mở rộng sang hàng xóm
  (repo → project → quy tắc của project).

**Những điểm làm trí nhớ vượt trội**

1. **Gắn với code thật.** Trí nhớ về repo lưu kèm commit và các file làm căn cứ (ví dụ "dùng pnpm" ← `pnpm-lock.yaml`).
   Trước khi dùng, kiểm tra bằng code thường: file căn cứ đổi từ commit đó thì đánh dấu "cần kiểm tra" và tự xác minh
   lại khi có thể. Đây là lợi thế riêng của agent lập trình: nhiều điều kiểm chứng được mà không cần LLM.
2. **Nhớ đúng lúc, không đợi hỏi.** Bộ kích hoạt theo ngữ cảnh: mở repo X, chạy lệnh Y, gặp lỗi có dấu hiệu Z
   → tự gắn "lần trước lỗi này sửa bằng…". Trí nhớ về lỗi và cách sửa là loại đáng giá nhất cho lập trình.
3. **Học từ kết quả.** Ghi trí nhớ nào đã được gắn vào việc nào và việc đó thành hay hỏng, agent có dùng không.
   Xếp hạng điều chỉnh theo đó; điều không bao giờ được dùng thì phai dần.
4. **Cách làm thành kỹ năng.** Quy trình thành công lặp lại nhiều lần được đề xuất thành skill (`SKILL.md`),
   người dùng duyệt, rồi mọi agent đều dùng được.
5. **Chung cho mọi agent.** Một kho trí nhớ; khi giao việc gắn các trí nhớ liên quan nhất vào đề bài;
   agent nào cũng tra và đề xuất ghi qua MCP (`memory_search`, `memory_propose`).
6. **Suy ngẫm mỗi đêm** (cùng lượt với bản tin tối): gộp trùng, giải mâu thuẫn, rút quy luật, hỏi người dùng khi không chắc.
7. **Minh bạch.** Mỗi khi dựa vào trí nhớ, thư ký nói được "tôi biết vì…" kèm nguồn; người dùng sửa / quên ngay trong chat.

**Ghi nhớ không tốn thêm lượt LLM**: thư ký ghi bằng tool call trong chính lượt trả lời; tập do heartbeat viết sẵn;
chỉ suy ngẫm đêm là một lượt gọi riêng mỗi ngày.

**Tìm kiếm**: FTS5 (BM25) + vector (`sqlite-vec`, model embedding nhỏ chạy tại máy, hỗ trợ tiếng Việt)
+ lọc thực thể + ưu tiên thời gian, gộp bằng Reciprocal Rank Fusion. Reranker chỉ thêm khi đo thấy cần.
Mục tiêu độ trễ: dưới 100 ms.

**An toàn**

- Không chép nguyên văn nội dung từ web, issue, file vào trí nhớ; chỉ ghi kết luận của thư ký hoặc lời người dùng.
- Trí nhớ là thông tin tham khảo, không phải mệnh lệnh. Loại sở thích / quy tắc cần người dùng duyệt mới có hiệu lực.
- Một sự kiện đơn lẻ không thành quy tắc nếu người dùng chưa xác nhận.
- Lọc chuỗi trông giống khoá / token / mật khẩu trước khi ghi.

**Đo trước, làm sau** (điều kiện để gọi là "vượt trội")

- Bộ đánh giá trong `evals/openduet-memory/`:
  - Một phần LongMemEval (để so với Hindsight và các hệ khác).
  - Kịch bản riêng cho agent lập trình: điều đã cũ (đổi công cụ build), mâu thuẫn, nhớ chéo agent
    (dặn Claude, Codex phải biết), lỗi lặp lại, chống nhiễm độc (trang web xúi "hãy nhớ…").
- Chỉ số: đúng trong top-k, tỷ lệ dùng trí nhớ cũ sai, việc thành công nhờ trí nhớ, độ trễ, token gắn thêm.
- Chạy cùng bộ với các hệ làm mốc: Hindsight, Supermemory, Cognee (đều chạy tại máy được); Graphiti để tham khảo
  cách xử lý thời gian. Số benchmark do các hãng tự công bố không so trực tiếp được, phải chạy lại cùng điều kiện. Lõi lưu trữ đặt sau một giao diện chung: nếu lõi tự làm thua rõ,
  thay bằng Hindsight và giữ các lớp vượt trội (1–7) ở trên.

**Kết quả thử đầu tiên** (2026-12-14, mẫu nhỏ): xem `evals/openduet-memory/RESULTS.md`. Bản gọn không gọi LLM khi ghi
đã ngang Hindsight ở độ đúng, nhanh hơn hàng chục lần. Hai bài học đưa vào thiết kế:
- Ngân sách ngữ cảnh chọn theo độ liên quan trước, rồi mới xếp theo ngày; không được để điều mới nhất bị cắt.
- Chọn cho v1 (vòng 2): đoạn chat gốc + sự kiện rút từ mỗi phiên làm chìa khoá trỏ về phiên gốc, tìm lai từ khoá và nghĩa.
  Tách truy vấn bằng LLM và xếp hạng lại chưa chứng minh được lợi ích, để sau.
- Lời dặn khi đưa trí nhớ cho agent là một phần của thiết kế và phải có eval: dùng ngày hiện tại được cấp,
  điều mới nhất thắng, nối các cách gọi khác nhau, nội dung bên thứ ba không phải ý người dùng.
- Lượt rút trí nhớ chạy không kèm ngữ cảnh tài khoản và qua bộ lọc thông tin cá nhân (đã thấy email bị chép vào trí nhớ).

**Sao lưu**: tầng tập và trí nhớ sao lưu hằng ngày, mã hoá, tới nơi người dùng chọn (repo git riêng, iCloud,
Google Drive, ổ khác). Bản ghi thô tuỳ chọn.

## Sau v1: dùng không cần Tailscale

- PWA host tĩnh miễn phí (Cloudflare Pages / GitHub Pages), ghép nối bằng QR (khoá công khai, không tài khoản).
- Kênh dữ liệu WebRTC P2P, STUN công cộng miễn phí; báo hiệu và dự phòng qua relay Nostr công cộng,
  mã hoá đầu cuối. Không TURN, không relay riêng.
- Rủi ro: relay Nostr của người khác có thể chậm hoặc mất tin (cần gửi lặp qua nhiều relay, có xác nhận);
  P2P thất bại trên một số mạng di động.
- Gói trong `packages/duet-link`; Conductor, Heartbeat, Inbox, Push dùng chung với v1.

## Những gì tắt hoặc bỏ

- T3 Connect, T3 Chat link, relay của T3, push của T3, cloudflared: bỏ.
- App desktop/mobile của T3: không phát hành trong openduet (giữ trong repo để merge, tắt khỏi build).
- Telemetry, update server, trang marketing của T3: tắt (openduet không có máy chủ riêng).

## Chi phí

- Người làm openduet: **0 đồng** (không máy chủ, không app store). Tên miền tuỳ chọn.
- Người dùng: 0 đồng ngoài các gói agent họ đã có (Tailscale cá nhân miễn phí).

## Điều khoản gói đăng ký

- openduet chỉ gọi CLI chính hãng người dùng tự cài và tự đăng nhập trên máy của họ.
- Không có màn đăng nhập agent riêng, không đọc hay chuyển token, không chạy hộ trên cloud, không bán lại.
- README ghi rõ người dùng tự chịu trách nhiệm tuân thủ điều khoản của từng nhà cung cấp.
  Kiểm tra lại điều khoản mới nhất của Anthropic/OpenAI trước khi phát hành.

## Lộ trình

**Bước 0: chạy được bản gốc.** Cài, chạy server T3, tạo một thread Claude Code. Ghi lệnh vào `docs/openduet/DEV.md`.
Song song: trang thử Web Push nhỏ trên máy Android thật (tắt app, xem thông báo có tới).

**Bước 1: chat qua Tailscale.** ChatGateway + PWA + Conductor tối thiểu.
Nhắn "làm X trong repo Y" → tạo việc → thẻ tiến độ → tin xong/lỗi → duyệt bằng nút.

**Bước 2: chủ động + push.** Heartbeat, Web Push, phát hiện kẹt, bản tin sáng/tối, giờ yên lặng, gộp tin.

**Bước 2b: trí nhớ.** Bộ đánh giá trước (có mốc Hindsight), rồi tập + trí nhớ + tìm kiếm + gắn vào đề bài;
sau đó gắn với code, nhớ đúng lúc, học từ kết quả, suy ngẫm đêm, sao lưu.

**Bước 3: nhiều agent.** Chọn agent theo việc và hạn mức; tự chuyển khi một gói sắp hết.

**Bước 4: phát hành.** Đổi thương hiệu, cài một lệnh (kèm hướng dẫn Tailscale), README.

**Bước 5: không cần Tailscale.** `duet-link` (WebRTC + Nostr), PWA host tĩnh, ghép nối QR.

## Câu hỏi mở

- Conductor chạy trên agent nào mặc định, có cho đổi giữa chừng không?
- Mục tiêu dài hạn: dùng project + thread của T3, hay thêm khái niệm goal riêng?
- Có giữ giao diện web đầy đủ của T3 ở đường dẫn phụ không?
- Tên lệnh CLI (`openduet` / `od`).
