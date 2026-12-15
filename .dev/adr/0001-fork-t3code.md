# ADR-0001: Sản phẩm mới tên openduet, fork từ T3 Code

- Ngày: 2026-12-14
- Trạng thái: Chấp nhận

## Bối cảnh

Muốn làm một bản mã nguồn mở giống Claude Duet: một trợ lý chủ động điều phối nhiều agent lập trình
(Claude Code, Codex, ...) qua gói subscription người dùng đã mua. Người dùng chỉ làm việc trong khung chat;
hệ thống tự điều phối, chủ động hỏi han và báo tiến độ, vướng mắc.

## Quyết định

- Sản phẩm mới hoàn toàn, tên **openduet**, không gắn với sản phẩm cũ nào.
- Code nền là fork của T3 Code (pingdotgg/t3code, MIT). Remote gốc tên `upstream`.
- Dùng lại: lớp provider/adapter, orchestration event-sourced, worktree, checkpoint, scheduled tasks,
  workflow có bước duyệt, MCP, UsageService, agent awareness.
- Code mới: `apps/server/src/duet/` (ChatGateway, Conductor, Heartbeat, Inbox, Push) và `apps/duet` (PWA).

## Lý do

T3 Code đã giải phần khó nhất (bọc CLI của nhiều agent, chạy dài, lưu trạng thái), mã nguồn mở và bring-your-own-subscription.

## Hệ quả

- MIT chỉ cho code, không cho thương hiệu: phải đổi toàn bộ tên, logo, và ghi rõ "unofficial" theo `TRADEMARK.md`.
- Tắt T3 Connect, relay, cloudflared và telemetry của T3.
- Tuân thủ `AGENTS.md` của repo (không kill theo pattern, không ghi vào `~/.t3/userdata`, không đặt `VITE_HTTP_URL`/`VITE_WS_URL`).
