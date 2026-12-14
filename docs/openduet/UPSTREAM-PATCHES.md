# Chỗ sửa vào code T3 Code gốc

Mọi chỗ openduet chạm vào file của T3 Code được ghi ở đây, để khi kéo bản mới từ upstream biết cần gộp lại những gì.
Code riêng của openduet nằm ở `apps/duet` và `apps/server/src/duet`. Hai thư mục này không đụng tới upstream.

| File                              | Sửa gì                                                                                                          | Vì sao                                          |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `apps/server/src/server.ts`       | Thêm một dòng `Layer.effectDiscard(Effect.forkScoped(DuetConductor.start))` cạnh `DelegatedTaskQuestionReactor` | Tạo phiên chính khi server khởi động            |
| `apps/server/src/http.ts`         | `handleStaticAndDevRequest`: đường dẫn `/duet/*` lấy file từ `apps/duet/dist`, bỏ qua chuyển hướng dev          | Phục vụ PWA cùng origin với API                 |
| `packages/shared/src/devProxy.ts` | Thêm `"/duet"` vào `DEV_PROXIED_PATH_PREFIXES`                                                                  | Vite của web chuyển `/duet` sang server khi dev |
