# openduet: chạy bản dev

Ghi lại Bước 0 (2026-12-15, macOS).

## Cài một lần

```bash
curl -fsSL https://vite.plus | bash
```

Lệnh này cài `vp` (Vite+). `vp` tự lo Node 26.14 mà repo yêu cầu, nên Node đang có trên máy không ảnh hưởng.
Trình cài thêm dòng `. "$HOME/.config/vite-plus/env"` vào `.zshrc`.

```bash
cd openduet && vp i
```

Lần đầu mất khoảng 2 phút.

## Chạy

```bash
vp run dev --home-dir /Users/bachdyon/maus/openduet/.t3/dev
```

- Luôn truyền `--home-dir` trỏ vào thư mục `.t3/` trong repo (đã nằm trong `.gitignore`).
  **Không bao giờ** trỏ vào `~/.t3/userdata`.
- Cổng: web `5733`, server `13773`. Lần đầu chạy, server build thêm `native/resource-monitor` bằng Cargo (khoảng 10 giây).
- Mở link `pairingUrl: http://127.0.0.1:5733/pair#token=...` in ra ở log để ghép cặp trình duyệt.
  Mở origin trơn sẽ không đăng nhập được.
- Telemetry tự tắt khi chạy qua dev-runner (`docs/internals/08_product-analytics.md`).
- Trong Claude desktop app, cấu hình preview `openduet-dev` nằm ở `maus/.claude/launch.json`, dùng `vp -C <repo> run dev ...`.

## Kết quả Bước 0

- Màn chào nhận ra sẵn **Claude (gói Ultra)** và **Codex (gói Pro)** từ CLI đã đăng nhập trên máy.
  Không cần đăng nhập gì thêm.
- Dự án mẫu `.t3/sample-proj` (git, có một lỗi cố ý trong `calc.py`).
- **Thử vòng phiên chính và phiên phụ (ADR-0006) trên T3 gốc: chạy được.**
  - Phiên cha: Claude Sonnet 5.5. Được dặn không tự sửa code, phải dùng `delegate_task` với `completionWake: "always"`.
  - Phiên con: Codex `gpt-6-luna`. Sửa `add` và commit `fix: add returns a + b`.
  - Kết quả tự báo về phiên cha; phiên cha tóm tắt 2 câu tiếng Việt và gợi ý "Kiểm tra diff của commit đó".
  - Tổng thời gian 31 giây.

## Ghi chú cho các bước sau

- Phiên cha phải nằm trong một dự án thì `delegate_task` mới chạy, và phiên con cũng ở cùng dự án đó.
  Phiên chính của openduet không gắn dự án, nên cần giao việc sang dự án khác (ADR-0006).
- Phiên cha nói rõ là nó chỉ dựa vào báo cáo của phiên con, không tự kiểm tra lại.
  Conductor của openduet nên tự kiểm tra kết quả (đọc diff, chạy test) trước khi báo "xong".

## Bước 1: chat qua PWA

Mở `http://127.0.0.1:5733/duet/` (cùng cổng với web, nên dùng chung phiên đăng nhập đã ghép cặp).
Điện thoại: chạy `vp run dev --share`, mở link ghép cặp trên điện thoại, rồi vào `/duet/` trên cùng địa chỉ.
Ghép thẳng vào PWA: thay `/pair#token=...` bằng `/duet/#token=...`.

PWA được server phục vụ ở dạng đã build, kể cả khi dev. Sửa `apps/duet` xong thì build lại:

```bash
vp -C apps/duet build
```

- Khi server khởi động, Conductor (`apps/server/src/duet`) tự tạo:
  - thư mục `<home>/duet-home`, có `AGENTS.md` (luật cho phiên chính) và `CLAUDE.md`;
  - dự án `openduet-home` và phiên chính `openduet-main` (ưu tiên Claude Sonnet 5.5).
- `AGENTS.md` được ghi lại mỗi lần khởi động. Sửa luật thì sửa `conductorInstructions.ts`, đừng sửa file trong `duet-home`.
- Đổi `packages/shared/src/devProxy.ts` thì phải khởi động lại cả `vp run dev` (Vite giữ bản cũ trong bộ nhớ).

### Kết quả thử Bước 1

- Nhắn trong PWA: "Thêm hàm multiply(a, b) vào calc.py kèm một test nhỏ, trong repo …/sample-proj".
- Phiên chính mở một phiên phụ Claude trong worktree riêng (`t3_thread_launch` + `notifyOnCompletion`) và báo một câu.
- Phiên phụ commit `feat: add multiply to calc` trên nhánh `t3/add-calc-multiply`. Tự chạy lại test: 4/4 đạt.
- Phiên chính được đánh thức, rồi hỏi bằng 3 nút (Giữ nguyên / Push + tạo PR / Merge). Bấm "Giữ nguyên" thì nó trả lời và không push.
- Còn thiếu: thẻ tiến độ khi phiên phụ đang chạy, chuyển câu hỏi của phiên phụ lên phiên chính, Web Push, đăng nhập bằng danh tính Tailscale. Các phần này để Bước 2.
- Bundle PWA khoảng 890 KB (vì kéo theo contracts). Tạm chấp nhận, sẽ tối ưu sau.

## Bước 2: chủ động và thông báo đẩy

- **Web Push** tự viết (`apps/server/src/duet/webPush.ts`: VAPID + mã hoá aes128gcm), không thêm thư viện.
  - Test khớp vector mẫu RFC 8291: `vp test run src/duet/webPush.test.ts` (chạy trong `apps/server`).
  - Khoá VAPID và danh sách thiết bị nằm ở `<home>/duet/` (quyền 0600).
- **Heartbeat** (`Heartbeat.ts`) chạy bằng code thường, không gọi model:
  - phiên chính trả lời xong → đẩy tóm tắt; phiên chính hỏi → đẩy ngay (bỏ qua giờ yên lặng);
  - phiên phụ xin duyệt quyền → đẩy ngay, và PWA hiện nút Duyệt / Từ chối trên thẻ;
  - phiên phụ hỏi → đánh thức phiên chính để nó tự trả lời hoặc hỏi bạn (phiên chính không duyệt quyền thay bạn);
  - 10 phút không có tiến triển → báo "có vẻ bị kẹt";
  - gộp các tin cách nhau dưới 3 giây; giờ yên lặng 22:00–07:00 giữ tin không gấp, sáng ra gửi gộp.
- **Bản tin sáng 08:00 và tổng kết tối 21:00**: hai tác vụ hẹn giờ của T3, chạy trong phiên chính.
- **PWA**: nút "Bật thông báo", thẻ tiến độ cho từng phiên phụ (cập nhật mỗi 15 giây khi đang mở app).
  - Service worker không hiện thông báo khi app đang mở trên màn hình.
- Route: `GET /api/duet/tasks`, `GET /api/duet/push/key`, `POST /api/duet/push/subscribe|unsubscribe`.
  Dùng chung phiên đăng nhập và quyền (scope) với web app.

### Kết quả thử Bước 2

- Giao việc `divide` cho Codex: thẻ "Đang làm" → "Xong". Phiên chính tóm tắt trước rồi mới hỏi,
  và tự phát hiện nhánh `divide` sẽ xung đột với nhánh `multiply`.
- Phiên phụ ở chế độ `approval-required` chạy `touch`: thẻ hiện "Chờ bạn · Xin chạy lệnh `touch approval-test.txt`" với 2 nút.
  (`ls` thì Claude tự cho phép nên không hỏi.)
- Chưa thử: bấm Duyệt (Claude không được tự duyệt quyền thay người dùng), thông báo đẩy thật
  (trình duyệt tích hợp chặn quyền thông báo) — cần thử trên điện thoại.
- Phiên phụ giao trước khi có heartbeat sẽ không có thẻ (heartbeat nhận ra phiên phụ qua tin nhắn đầu tiên của nó).

## Chạy nền cho điện thoại (từ 2026-12-16)

Server dùng cho điện thoại chạy thành dịch vụ đăng nhập của macOS (`com.bachdyon.openduet`), không chạy
trong app Claude nữa: app Claude khởi động lại hay đóng phiên là server tắt theo.

```bash
scripts/openduet/service.sh status
```

- Các lệnh: `install`, `uninstall`, `restart`, `status`, `log`. Log ở `.t3/dev/logs/service.log`.
- Dịch vụ chạy `vp run dev --share --home-dir .t3/dev`, tự bật khi đăng nhập, tự chạy lại nếu tắt.
- Đừng bật thêm preview `openduet-share` hay `openduet-dev` trong app Claude: cổng 5733 đã có dịch vụ giữ.
  Sửa code server thì server dev tự nạp lại; cần khởi động lại hẳn thì dùng `restart`.
