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
