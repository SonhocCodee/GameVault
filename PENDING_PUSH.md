# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Sửa phân loại CS2 / game online-only & cấm vĩnh viễn PUBG (khóa tài khoản + gửi yêu cầu mở khóa + gỡ Việt hóa PoE2)**:
  - **Phân loại Online vs Offline (không hardcode)**:
    - [game-metadata.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/game-metadata.ts): `classifyIgdb()` đánh dấu MMO (`ids.has(5)`) là `hardOnline`; `mergeClassifications()` không cho tag `singlePlayer` từ IGDB (do chế độ bot/practice) hạ cấp game mà Steam tự khai báo online-only (`singlePlayer=false` + `online/multiplayer=true`) thành `hybrid`.
    - [0047_fix_cs2_metadata_and_pubg_ban.sql](file:///D:/Son/Vibe/Gamevault/GameVault/worker/migrations/0047_fix_cs2_metadata_and_pubg_ban.sql): Tạo bảng `account_bans` & `account_unban_appeals` (kèm index D1), sửa lại các dòng `game_metadata` bị `steam+igdb` hạ cấp nhầm từ `online` -> `hybrid` (gồm CS2 `730`), chặn & xóa PUBG (`578080`, `622590`, `750170`, `t_pubg`, `t_pubgbattlegrounds`, `t_playerunknownsbattlegrounds`) khỏi `blocked_game_keys`, `game_covers`, `community_library`, `user_library`, `ratings`, `community_rating_history`, `game_metadata`, và xóa cache `community_rank_snapshots`.
  - **Cấm PUBG toàn diện & khóa tài khoản + gỡ Việt hóa PoE2**:
    - [banned-games.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/shared/banned-games.ts): Helper dùng chung (`PUBG_STEAM_IDS`, `PUBG_GAME_KEYS`, `PUBG_EXE_NAMES`, `isBannedPubgProcess`, `isBannedPubgGame`, `PUBG_BAN_WARNING_MESSAGE`).
    - [account-bans.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/account-bans.ts), [index.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/index.ts): Thêm API `/api/account/ban-status`, `/api/account/ban/pubg`, `/api/account/unban-appeal`, `/api/admin/bans`, `/api/admin/bans/:uid/unban`, `/api/admin/bans/:uid/reject`.
    - [translation.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/translation.ts): Chặn 403 toàn bộ endpoint Việt hóa Path of Exile 2 nếu tài khoản đang bị cấm.
    - [ranking-eligibility.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/ranking-eligibility.ts), [discovery.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/routes/discovery.ts), [community.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/routes/community.ts), [library.ts](file:///D:/Son/Vibe/Gamevault/GameVault/worker/src/routes/library.ts), [wishlist.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/wishlist.ts), [local-game-scanner.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/local-game-scanner.ts): Gỡ logic đổi tên `"Game Chó Rách"`, loại bỏ hoàn toàn PUBG khỏi search/ranking/wishlist/scanner/sync; chặn `POST /api/library/sync` (403) khi tài khoản bị cấm.
    - [tracker.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/tracker.ts): Luôn phát hiện tiến trình PUBG (`TslGame.exe`, `tslgame_be.exe`, `tslgame_zk.exe`, `execpubg.exe`, `pubg.exe`) trong `pollOnce()` kể cả khi user đã xóa PUBG khỏi thư viện hoặc tắt auto-detect; không thêm vào DB; xóa sạch bản ghi PUBG cũ trong `cleanupNonGameEntries()`.
    - [poe2-auto-upgrade.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/poe2-auto-upgrade.ts): Thêm `revokePoe2TranslationForBannedAccount()` gỡ Việt hóa PoE2 hoàn toàn offline (hỗ trợ đầy đủ hash v1–v5).
    - [cloud-db.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/cloud-db.ts), [main.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/main.ts), [preload.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/preload/preload.ts), [types.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/shared/types.ts), [AccountBannedOverlay.tsx](file:///D:/Son/Vibe/Gamevault/GameVault/src/renderer/components/AccountBannedOverlay.tsx), [App.tsx](file:///D:/Son/Vibe/Gamevault/GameVault/src/renderer/App.tsx): Khóa app bằng màn hình cảnh báo toàn màn hình, thông báo OS, gọi server ban theo tài khoản, tự gỡ Việt hóa PoE2, form gửi yêu cầu mở khóa tài khoản.
    - [api.ts](file:///D:/Son/Vibe/Gamevault/GameVault/admin-web/src/api.ts), [UsersPanel.tsx](file:///D:/Son/Vibe/Gamevault/GameVault/admin-web/src/components/UsersPanel.tsx): Thêm khung quản lý tài khoản bị cấm / duyệt mở khóa / từ chối kèm ghi chú admin; tái phạm lần 2 (`offense_count >= 2`) tự động **cấm vĩnh viễn** (`permanent = 1`), chặn gửi yêu cầu mở khóa và ẩn nút mở khóa trên Admin Web.
  - **Cần chạy khi deploy (bằng tài khoản Cloudflare sở hữu account `56aee61715618184fb5702ec502aa333`)**:
    - `cd GameVault && npx wrangler d1 migrations apply game-vault-d1 --remote`
    - `cd GameVault && npm run deploy:worker`
    - Khi phát hành bản desktop mới: tăng `version` trong `GameVault/package.json` và push/merge vào `main`.
  - **Trạng thái kiểm tra**:
    - `npx tsc --noEmit`: PASS (`APP_TSC=0`)
    - `npx tsc --noEmit -p worker/tsconfig.json`: PASS (`WORKER_TSC=0`)
    - `npm run build`: PASS (`BUILD_EXIT=0`)
    - `tests/game-metadata.test.js`, `tests/account-bans-and-pubg.test.js`, `tests/tracker.test.js`: 61/61 PASS
- **Sửa lỗi UI navbar vỡ dòng & gỡ tab "Quản trị Server" / form `CF_API_TOKEN` khỏi `gametracking.id.vn/dashboard`**:
  - [bundle_worker.cjs](file:///D:/Son/Vibe/Gamevault/GameVault/status-worker/bundle_worker.cjs): Gỡ bỏ `#admin-tab-btn`, `#tab-admin`, `#cf-setup-box`, `loadAdminServerStatus()` khỏi `/dashboard` (admin dùng `/admin/`). Sửa navbar: thêm `whitespace-nowrap shrink-0`, `hidden lg:block` cho subtitle, giảm padding (`px-2.5`, `gap-3`), đổi `Admin Covers ↗` → `Admin` đồng bộ với các trang còn lại.
  - [index.html](file:///D:/Son/Vibe/Gamevault/GameVault/status-worker/pages/index.html), [privacy.html](file:///D:/Son/Vibe/Gamevault/GameVault/status-worker/pages/privacy.html), [terms.html](file:///D:/Son/Vibe/Gamevault/GameVault/status-worker/pages/terms.html): Thêm `whitespace-nowrap shrink-0` và `hidden lg:block` cho header (cả khi đã đăng nhập).
  - Đã re-bundle [index.js](file:///D:/Son/Vibe/Gamevault/GameVault/status-worker/index.js) (`node status-worker/bundle_worker.cjs` PASS).
  - **Cần deploy**: Chạy `npx wrangler deploy` trong `GameVault/status-worker/` bằng tài khoản Cloudflare sở hữu account `56aee61715618184fb5702ec502aa333` (`muddy-paper-5770`). Hiện `wrangler` đang đăng nhập account `7b7f41e24c4ae11a418a9629fe7fd636` nên bị lỗi `Authentication error [code: 10000]`.
- **Fix nhận nhầm `LMS.exe` (Intel Local Management Service / LM Studio CLI) thành game *Last Man Standing* (`506540`)**:
  - [discord-detectable.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/discord-detectable.ts): Thêm `'lms.exe'` vào `GENERIC_GAME_EXE_NAMES` để không match theo tên file đơn lẻ (vẫn disambiguate nếu đường dẫn thực sự chứa `Last Man Standing`).
  - [tracker.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/tracker.ts):
    - Thêm `'lms.exe'` vào `PlaytimeTracker.ignoreList`.
    - Thêm `\\program files\\intel\\` và `\\program files (x86)\\intel\\` vào `isNonGameAppDirectory()`.
    - Thêm `getProcessPathByPid(pid)` và kiểm tra `isPathIgnored(procExePath)` trong `pollOnce()` trước khi auto-register game chạy nền từ Discord Detectable.
    - Cập nhật `cleanupNonGameEntries()` để tự động xóa bản ghi `Last Man Standing` (`LMS.exe`) có `exe_path` rỗng hoặc nằm trong thư mục hệ thống/Intel và ghi tombstone vào `deleted_games` để sync xóa trên cloud.
  - [cloud-db.ts](file:///D:/Son/Vibe/Gamevault/GameVault/src/main/cloud-db.ts): Sửa import sẵn có `./poe2-catalog.js` → `./poe2-catalog.ts` để test suite chạy được trên Electron Node.
  - [tracker.test.js](file:///D:/Son/Vibe/Gamevault/GameVault/tests/tracker.test.js): Thêm 3 test case kiểm tra chặn `LMS.exe`, chặn auto-register nền theo đường dẫn hệ thống/Intel và `cleanupNonGameEntries()`.
  - **Deploy / Push**: Không cần deploy Worker (không sửa `worker/` hoặc `src/shared/`). Khi sẵn sàng phát hành app desktop thì tăng `version` trong `GameVault/package.json` và push/merge vào `main` (hoặc push `dev` để CI kiểm tra trước).
  - **Trạng thái kiểm tra**:
    - `npx tsc --noEmit`: PASS
    - `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/tracker.test.js`: PASS
    - `npm test`: 1134 pass, 4 skipped, 1 fail sẵn có không liên quan (`tests/release-script.test.js`: `parseLatestPoe2Spec` trả `'v4'` thay vì `'v3'`).
<!-- PENDING_ITEMS_END -->
