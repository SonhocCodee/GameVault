# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Chặn app rác, gộp `FC Online Vietnam` -> `t_fconline` & khóa `blocked_game_keys` trên server (đã deploy Worker & dọn D1, chưa `git commit` / `git push`)**:
  - Đã sửa/thêm:
    - Shared & Client: `src/shared/non-game-filter.ts`, `src/shared/game-identity.ts`, `src/main/discord-detectable.ts`.
    - Worker: `worker/src/blocked-games.ts`, `worker/src/routes/covers.ts`, `worker/src/routes/library.ts`, `worker/src/routes/community.ts`, `worker/src/routes/reviews.ts`.
    - Tests: `tests/game-identity.test.js`, `tests/worker-cover-persistence.test.js`.
  - Trạng thái kiểm tra & deploy:
    - `npx tsc --noEmit`, `npx tsc --noEmit -p worker/tsconfig.json`, `npm test`: Pass (`1082 pass, 0 fail, 4 skipped`).
    - Worker + Web Admin + Web Community: Đã deploy lên Cloudflare (Version ID `9800d053-432c-4344-9df5-fb38493c3cf9`).
    - D1 production (`game-vault-d1`): Đã xóa & block 6 key rác (`t_tslgamebe`, `t_skypeforbusiness`, `t_localaihostformicrosoft365andplatformx64`, `t_gamepp`, `t_wpsspreadsheets`, `t_heartbeatbb2gamelive`), xóa mục lỗi `t_`, xóa trùng `4585330` & `4711740`, gộp `t_fconlinevietnam` → `t_fconline` & `t_starcraftiibattlechest` → `t_starcraftii`, và bổ sung ảnh cho `4747510`, `t_starcraftii`, `t_dldlhsdj`, `t_slmsea`.
  - Việc còn lại: `git commit` & `git push` lên remote.
- **Tối ưu D1 Reads, Snapshot Rankings & Admin/Community Cache (chưa `git commit` / `git push`)**:
  - Đã sửa/thêm:
    - Migrations & Schema: `worker/migrations/0040_player_rankings.sql`, `worker/migrations/0041_community_rank_snapshots.sql`, `worker/migrations/0042_admin_user_list.sql`, `worker/schema.sql`.
    - Worker: `worker/src/ranking-snapshots.ts`, `worker/src/index.ts`, `worker/src/public-cache.ts`, `worker/src/routes/community.ts`, `worker/src/routes/users.ts`, `worker/src/routes/covers.ts`, `worker/src/monthly-rankings.ts`, `worker/src/game-metadata.ts`.
    - Web Admin: `admin-web/src/App.tsx`, `admin-web/src/api.ts`, `admin-web/src/components/UsersPanel.tsx`.
    - App Desktop (client-side): `src/main/cloud-db.ts`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/GameInviteModal.tsx`, `src/renderer/community/desktop-adapter.ts`, `src/renderer/community/ranking-cache.ts`, `src/renderer/community/game-suggestions.ts`.
    - Tests & Benchmark: `tests/community.test.js`, `tests/community-live-client.test.js`, `tests/monthly-rankings.test.js`, `tests/worker-public-hardening.test.js`, `tests/game-metadata.test.js`, `scripts/bench-community-d1.mjs`.
  - Trạng thái kiểm tra & deploy:
    - `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: Pass (0 lỗi).
    - `npm test`: Pass (`1080 pass, 0 fail, 4 skipped`).
    - Migrations `0040_player_rankings.sql`, `0041_community_rank_snapshots.sql`, & `0042_admin_user_list.sql`: Đã apply thành công lên D1 production (`game-vault-d1 --remote`).
    - Worker + Web Admin + Web Community: Đã deploy lên Cloudflare (`npm run deploy:worker`, Version ID `9800d053-432c-4344-9df5-fb38493c3cf9`).
  - Việc còn lại: `git commit` & `git push` lên remote (không động vào `shop-inbox/*`); cân nhắc phát hành bản `.exe` mới khi muốn phân phối thêm tối ưu client-side trong `src/`.
- **Gỡ bỏ hoàn toàn Tutorial 11 bước (`FeatureTourOverlay`) khỏi app desktop & community renderer (chưa `git commit` / `git push` / `deploy:worker`)**:
  - Đã xóa: `src/renderer/components/FeatureTourOverlay.tsx`.
  - Đã sửa:
    - Desktop UI & Main/Preload/Shared: `src/renderer/App.tsx`, `src/renderer/components/AuthBadge.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/TimelineView.tsx`, `src/renderer/scan-prompt.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`.
    - Community (dùng chung cho `community-web`): `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/PostComposer.tsx`, `src/renderer/community/discord-prompt.ts`.
    - Tests: `tests/discord-invites.test.js`, `tests/local-game-scanner.test.js`.
    - Giữ nguyên `FirstRunSetupModal.tsx` (đăng nhập Google + chọn ổ/phím chụp), `shop_missions` `onboarding`, và endpoint Worker `POST /me/tutorial` để tương thích ngược cho bản app cũ.
  - Trạng thái kiểm tra & deploy:
    - `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: Pass (0 lỗi).
    - `npm run build`, `npm run build:admin`, `npm run build:community`: Pass.
    - `npm test`: Pass (`1083 pass, 0 fail, 4 skipped`).
    - `npm run deploy:worker`: Chưa deploy được do tài khoản Wrangler hiện tại (`son62320@gmail.com` / `7b7f41e24c4ae11a418a9629fe7fd636`) không khớp `account_id` trong `wrangler.toml` (`56aee61715618184fb5702ec502aa333`).
  - Việc còn lại: Đăng nhập đúng tài khoản Cloudflare chứa `account_id` `56aee61715618184fb5702ec502aa333` rồi chạy `npm run deploy:worker` (để cập nhật `community-web` bundle), sau đó `git commit` & `git push`.
- **Tối ưu Auto-Ingest tránh vượt trần 10ms CPU / HTTP 503 trên Cloudflare Free Tier (chưa `git commit` / `git push` / `deploy:worker`)**:
  - Đã sửa:
    - Worker: `worker/src/routes/covers.ts` (đặt `handleAdminBatchIngest` mặc định `limit = 1`, tối đa `3`, slice `requestedKeys` tối đa `3`; sửa thêm strict null check `(rows.results || []).length` ở dòng 1161).
    - Web Admin: `admin-web/src/App.tsx` (chuyển `handleBatchIngest` sang chạy từng game một `limit: 1` / `[brokenKeys[i]]` với giãn nhịp `150ms`, tự retry 2 lần `800ms`/`1600ms` khi gặp `503`/`502`/`429`, giữ và hiển thị tiến độ đã lưu Cloud nếu gặp lỗi giữa chừng).
  - Trạng thái kiểm tra & deploy:
    - `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: Pass (0 lỗi).
    - `npx vite build --config admin-web/vite.config.ts --emptyOutDir false`: Pass (do `npm run build:admin` gặp `EPERM` khi xóa file cũ `worker/admin-assets/assets/index-B23K8aPt.js`).
    - `npm run build:community`: Pass.
    - `npm test`: Pass (`1083 pass, 0 fail, 4 skipped`).
    - `npx wrangler deploy`: Chưa deploy được do Wrangler đang đăng nhập `son62320@gmail.com` (`7b7f41e24c4ae11a418a9629fe7fd636`), không khớp `account_id` `56aee61715618184fb5702ec502aa333` trong `wrangler.toml` (`Authentication error [code: 10000]`).
  - Việc còn lại: Đăng nhập đúng tài khoản Cloudflare chứa `account_id` `56aee61715618184fb5702ec502aa333` rồi chạy `npm run deploy:worker`, sau đó `git commit` & `git push`.
<!-- PENDING_ITEMS_END -->
