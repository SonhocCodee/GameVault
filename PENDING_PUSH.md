# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
## [2026-12-19 15:30] Daily Power Cloud Sync (`5b81391`) & Storage HDD Mode UI (`2120196`) — đã push `dev`, CHƯA migrate D1 / deploy Worker mới / release app

### Phạm vi thay đổi
- **Daily Power Cloud Sync (`5b81391`, đã push `origin/dev`)**:
  - `worker/migrations/0045_user_power_daily.sql`, `worker/schema.sql`: thêm bảng `user_power_daily` (1 dòng / máy / ngày, khóa `(uid, machine_key, local_date)`) kèm index `idx_user_power_daily_uid_date`.
  - `worker/src/routes/power.ts`: thêm `GET /api/power/daily` (lọc theo `since`, `limit`) và `POST /api/power/daily` (JWT auth, rate limit `ACCOUNT_WRITE_RATE_LIMITER`, validate chặt, upsert batch vào D1).
  - `src/main/power/power-sync.ts`, `src/main/db.ts`, `src/main/main.ts`: gom `power_buckets` cục bộ theo ngày (bỏ qua dòng `cloud:%`), merge bản cloud về DB local dưới khóa `cloud:<machineKey>:<date>:(idle|gaming)` không ghi đè dữ liệu local cùng máy, giữ nguyên tổng kWh + tỷ lệ Gaming vs Idle trong `getPowerStatsDashboard()`. Tự chạy ngầm khi mở app ngày mới / định kỳ 6h + jitter ngẫu nhiên / khi thoát app.
  - `tests/power-sync.test.js`: test Worker API (401/400/upsert/get), gộp & merge đa máy, sync end-to-end.
- **Storage HDD Mode UI (`2120196`, đã push `origin/dev`)**:
  - `src/renderer/components/SettingsModal.tsx`: gộp `Chế độ HDD` + 2 bước **Lưu tạm khi đang chơi (SSD)** / **Lưu trữ chính sau khi chơi xong (HDD)** vào 1 thẻ `Ảnh & Video (Media)`, tách riêng thẻ `Save Game (Save Vault)` bên dưới.
  - Lưu ý: quyền Admin cho `dlhoangsonw@gmail.com` trong commit `2120196` **đã** được deploy Worker ở version `a70a5f89-d986-42af-8dd3-80c8d9a2e7ca`.

### Cách đẩy / Deploy bắt buộc
1. Xác minh đúng tài khoản Cloudflare trước khi thao tác remote:
   - Nếu máy có `.env.cloudflare`, nạp `CLOUDFLARE_API_TOKEN_DB` vào `$env:CLOUDFLARE_API_TOKEN` (không in/commit token).
   - Chạy `npx wrangler whoami` và xác nhận account `56aee61715618184fb5702ec502aa333` (`Son623200@gmail.com's Account`).
2. **Áp dụng D1 migration remote TRƯỚC khi deploy Worker** (để `/api/power/daily` không lỗi thiếu bảng):
   - `npx wrangler d1 migrations apply game-vault-d1 --remote` (áp dụng `0045_user_power_daily.sql`).
3. Đảm bảo commit deploy bao gồm `origin/dev` và `origin/main` mới nhất (không bundle WIP chưa commit), sau đó deploy Worker:
   - `npm run deploy:worker` (tương đương `npm run build:admin && npm run build:community && npx wrangler deploy`).
4. Xác minh production sau deploy:
   - Đối chiếu hash asset script/css trên `https://gametracking.id.vn/admin/` với `worker/admin-assets/index.html` (`HTTP 200`).
   - Kiểm tra `GET https://api.gametracking.id.vn/api/power/daily` trả `401` khi chưa có token (và `200` khi có token hợp lệ).
5. Khi phát hành bản desktop tiếp theo (`v1.0.64+`):
   - Tăng `version` trong `package.json`, cập nhật `src/shared/changelog.ts`, merge `dev` → `main` và tạo tag để người dùng nhận client Daily Power Sync + giao diện tab **Thư mục & Lưu trữ** mới.
6. Sau khi hoàn tất migrate D1 + deploy Worker + release app, **tự làm sạch** mục này trong `PENDING_PUSH.md`.

### Trạng thái kiểm tra (trên commit `5b81391`)
- `npx tsc --noEmit`: **PASS** (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: **PASS** (exit 0)
- `npm run build`: **PASS** (exit 0, built in 3.68s)
- `$env:ELECTRON_RUN_AS_NODE='1'; npx electron --test tests/power-sync.test.js`: **PASS** (6/6, exit 0)
- `npm test` (full suite): **NOT RUN**
- `npx wrangler d1 migrations apply game-vault-d1 --remote`: **NOT RUN**
- `npm run deploy:worker` (cho commit `5b81391`): **NOT RUN**
<!-- PENDING_ITEMS_END -->
