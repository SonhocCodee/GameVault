# Push Sync Log (2-Machine Handoff)

File này lưu tóm tắt mỗi lượt đẩy code (`git push`) để đồng bộ ngữ cảnh giữa **2 máy làm việc**.
Quy tắc đi kèm được lưu tại `.agents/rules/push-sync-log.md`.

> **Quy ước:**
> - **Mục mới nhất luôn nằm trên cùng**, chèn ngay bên dưới thẻ `<!-- LATEST_FIRST -->
<!-- LATEST_FIRST -->
## [2026-12-15 21:51] — Máy: MacPro — Branch: dev → main (v1.0.56)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.56** tích hợp trình cài đặt & gỡ **Việt hóa Path of Exile 2** (Steam build `27404403`) trực tiếp trong ứng dụng:
  - **Worker Signed URL qua GitHub Private Repo (`worker/src/translation.ts`, `worker/src/index.ts`, `worker/src/types.ts`, `wrangler.toml`)**: thêm route `GET /api/patches/poe2/27404403` xác thực người dùng (`requireUser`), rate limit (`EXPENSIVE_RATE_LIMITER`), dùng secret `PATCH_GH_TOKEN` + `PATCH_GH_REPO` (`SonhocCodee/VietHoa`) lấy Signed URL tạm thời (`.githubusercontent.com`), cache `assetId` 5 phút trong bộ nhớ.
  - **Electron Main & Loader (`src/main/poe2-patch.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`)**: tải stream từ Signed URL kèm tiến trình `poe2:patch-progress`, kiểm tra `PathOfExileSteam.exe`, kiểm tra game đang chạy, kiểm tra tối thiểu 350 MB dung lượng trống, kiểm tra SHA-256 trước/sau khi vá `_.index.bin` + ghi `LibGGPK3/0.bundle.bin`, tự dọn file tạm `_.index.GameVault-27404403.*.tmp` và phục hồi trạng thái cài dở nếu bị gián đoạn, hỗ trợ gỡ hoàn nguyên byte-exact từ bản sao gốc.
  - **UI tab Việt hóa (`src/renderer/components/VietnamesePatch.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/community/GameHub.tsx`)**: hiển thị tab `Việt hóa` cho PoE 2 (Steam ID `2694490`) trên trang chi tiết game & trang cộng đồng desktop kèm thanh tiến trình tải/cài.
  - **Triển khai Cloudflare Worker & D1**: đã áp dụng D1 migrations `0037_shop_missions_rebalance.sql` & `0038_shop_missions_v2.sql` lên `game-vault-d1`, nạp secrets `PATCH_GH_TOKEN` & `PATCH_GH_REPO`, deploy `game-vault-worker` (`6ed415ec-6ec0-4cfe-8298-385a86c51d39`), làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `PENDING_PUSH.md`, `PUSH_LOG.md`
- `src/main/poe2-patch.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`
- `src/renderer/components/VietnamesePatch.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/community/GameHub.tsx`
- `worker/src/translation.ts`, `worker/src/index.ts`, `worker/src/types.ts`, `wrangler.toml`, `tests/poe2-patch-worker.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `npm test`: 1058/1059 PASS (1 fail ở `tests/community.test.js:1269` do thay đổi WIP chưa commit ở `worker/src/routes/discovery.ts`, không thuộc phạm vi `v1.0.56`; `tests/poe2-patch-worker.test.js` 5/5 PASS).

### Bàn giao cho máy kia (Notes / Next)
- Đã đẩy `dev`, `main` và tag `v1.0.56` kích hoạt GitHub Actions phát hành Windows Installer.
- Các file local `HANDOFF_POE2_LAUNCHER.md`, `scripts/pack-poe2-patch.mjs`, `scripts/test-poe2-patch.mjs` và các thay đổi WIP khác trong working tree được giữ lại cục bộ, không commit lên repo.

## [2026-12-15 19:48] — Máy: MacPro — Branch: dev → main (v1.0.55)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.55** sửa lỗi không đo được công suất GPU AMD thế hệ mới (RDNA 4 / Radeon RX 9070 XT) và bảo vệ shortcut khởi động Windows khi chạy dev:
  - **Đọc cảm biến AMD ADLX gốc (`src/main/power/gpu-power.ts`)**: bổ sung `initAdlx()` / `sampleAdlx()` gọi trực tiếp `amdadlx64.dll` qua `koffi` (`ADLXInitialize`, `IADLXPerformanceMonitoringServices::GetCurrentGPUMetrics`, `GPUTotalBoardPower`, `GPUPower`, `GPUUsage`, `GPUTemperature`), ưu tiên GPU rời và giải phóng COM refcount đúng chuẩn; giữ `sampleAdl()` (`atiadlxx.dll`, mở rộng 64 adapter) làm fallback.
  - **Cập nhật bảng TDP dự phòng (`src/main/power/gpu-power.ts`)**: thêm RX 9070 XT / 9070 / 9060 XT / 9060 và NVIDIA RTX 50-series vào `estimateGpuTdpFromName()`.
  - **Bảo vệ Windows Startup & Playtime Watch (`src/main/main.ts`, `src/main/settings.ts`, `tests/settings.test.js`)**: chỉ tạo/sửa shortcut Windows Startup và Playtime Watch khi `app.isPackaged` là `true`, tôn trọng `appStartupEnabled` khi sửa shortcut.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`
- `src/main/power/gpu-power.ts`, `src/main/main.ts`, `src/main/settings.ts`, `tests/settings.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `npm test`: 1050/1050 PASS (177 suites, 0 failed, 0 skipped)
- `npx electron scripts/probe-power-hardware.mjs` (trên AMD Radeon RX 7800 XT): `gpu` đọc thành công qua `adlx` (`55 W`, `5% load`, `49°C`).

### Bàn giao cho máy kia (Notes / Next)
- Đã đẩy `dev`, `main` và tag `v1.0.55` kích hoạt workflow release Windows Installer trên GitHub.
- Lưu ý trong `PENDING_PUSH.md` cho phần Worker của v1.0.52 vẫn giữ nguyên nếu máy có quyền Cloudflare API cần đối chiếu.

## 2026-12-14 — GameVault v1.0.54 (dev → main)

- Ship private desktop chat with player search, real-time delivery, message history, unread counts, blocking and Windows notifications.
- The API Worker already runs the chat changes on top of the previous production bundle. Chat uses a dedicated D1 database and a separate Durable Object. Keep pending shop changes separate.
- Two local Electron clients exchanged messages against the deployed Worker code using isolated D1 and WebSocket sessions.

## [2026-12-14 16:11] — Máy: CNTT-PM6 — Branch: dev → main (v1.0.53)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.53**:
  - **Khóa cứng tắt tiếng video nền theme (`src/renderer/components/ThemeMotionVideo.tsx`)**: thêm `enforceMute` (`defaultMuted = true`, `muted = true`, `volume = 0`, giữ attribute `muted`) trên `ref`, `useEffect` và các sự kiện `onLoadStart`, `onLoadedMetadata`, `onPlay`, `onPlaying`, `onVolumeChange` để chặn triệt để trường hợp phát âm thanh từ `wallpaper.webm`.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`
- `src/renderer/components/ThemeMotionVideo.tsx`
- `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS
- `npm run build`: PASS
- `npm test`: 1046 tests (1042 pass, 0 fail, 4 skipped)

### Bàn giao cho máy kia (Notes / Next)
- Tiếp tục giữ lưu ý trong `PENDING_PUSH.md` cho phần Worker của v1.0.52 (chạy `npx wrangler d1 migrations apply game-vault-d1 --remote` và `npm run deploy:worker` trên máy có quyền Cloudflare API).

## [2026-12-14 16:03] — Máy: CNTT-PM6 — Branch: dev → main (v1.0.52)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.52**:
  - **Sửa lỗi xem thử theme 10s (`src/renderer/community/ShopView.tsx`)**: bỏ reset `previewShopTheme` khi `ShopView` unmount để `startMainScreenThemeDemo` giữ nguyên theme trong 10s.
  - **Thiết kế lại hệ thống nhiệm vụ (`src/shared/shop.ts`, `worker/src/routes/shop.ts`, `worker/src/routes/community.ts`, `worker/src/shop-missions.ts`, `worker/src/index.ts`, `worker/migrations/0037_shop_missions_rebalance.sql`, `worker/migrations/0038_shop_missions_v2.sql`, `ShopMissions.tsx`, `CoinQuestsPopover.tsx`)**:
    - Tối đa **40 xu/ngày**: chơi game 1h/ngày (`15p: +8`, `30p: +6`, `60p: +6` = `20 xu`), đăng bài kèm ảnh + gắn game (`+10 xu/ngày`), thả tim + bình luận (`+2 xu/lượt`, tối đa `10 xu/ngày` tổng cả 2).
    - Onboarding (`50 xu`): bỏ `profile`, giữ `library: 10`, `play: 15`, `equip: 5`, `community: 12`, `like: 8`.
    - Thưởng Top 5 giờ chơi theo tuần (`settleWeeklyTopRewards` trong cron): `50 / 40 / 30 / 20 / 10 xu`.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `src/shared/shop.ts`
- `src/renderer/community/ShopView.tsx`, `src/renderer/community/ShopMissions.tsx`, `src/renderer/components/CoinQuestsPopover.tsx`
- `worker/src/routes/shop.ts`, `worker/src/routes/community.ts`, `worker/src/shop-missions.ts`, `worker/src/index.ts`
- `worker/migrations/0037_shop_missions_rebalance.sql`, `worker/migrations/0038_shop_missions_v2.sql`
- `tests/shop.test.js`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS
- `tests/shop.test.js`: 13/13 PASS
- `npm run build` & `npm test`: chạy trước khi push

### Bàn giao cho máy kia (Notes / Next)
- Máy hiện tại chưa ủy quyền Cloudflare API (`wrangler` lỗi `7403`), nên đã ghi chú vào `PENDING_PUSH.md` để máy có quyền Cloudflare chạy `npx wrangler d1 migrations apply game-vault-d1 --remote` và `npm run deploy:worker`.

## [2026-12-14 15:40] — Máy: CNTT-PM6 — Branch: dev → main (v1.0.51)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.51** siết điều kiện nhập mã giới thiệu xuống **3 ngày** và cập nhật trang mời live trên `gametracking.id.vn`:
  - **Giới hạn 3 ngày nhập mã mời (`worker/src/routes/referrals.ts`, `src/renderer/community/ShopReferrals.tsx`, `status-worker/pages/invite.html`, `tests/shop-referrals.test.js`)**: đổi từ `+7 days` sang `+3 days`, chặn mọi tài khoản tạo quá 3 ngày và khóa 1 lần nhập duy nhất.
  - **Deploy live**: đã deploy `game-vault-worker` (`57f71027-98ce-4f72-b85c-6f63fcffb75f`) và `status-worker` (`72f74a89-1b40-4f9b-b524-a2b3d92e0bb3`) lên `gametracking.id.vn`.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`
- `worker/src/routes/referrals.ts`, `src/renderer/community/ShopReferrals.tsx`, `status-worker/pages/invite.html`, `status-worker/index.js`, `tests/shop-referrals.test.js`
- `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS
- `tests/shop-referrals.test.js`: 6/6 PASS
- `npm run build`: PASS

### Bàn giao cho máy kia (Notes / Next)
- Đã kích hoạt workflow release GitHub cho `v1.0.51` trên `main`; `PENDING_PUSH.md` đã được làm sạch.

## [2026-12-14 15:15] — Máy: CNTT-PM6 — Branch: dev → main (status-worker invite UI)

### Tóm tắt công việc
- Nâng cấp giao diện trang lời mời (`status-worker/pages/invite.html` & `status-worker/index.js`) với nền aurora chuyển động, shimmer badge `+200 xu`, animation xuất hiện mượt mà và hiệu ứng sao chép mã, đã deploy `status-worker` (`91251e92-c6de-48a9-a9b6-e701f055a257`).

### File chính đã thay đổi
- `status-worker/pages/invite.html`, `status-worker/index.js`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `node bundle_worker.cjs` & `npx wrangler deploy` (`status-worker`): PASS (`91251e92-c6de-48a9-a9b6-e701f055a257`).

### Bàn giao cho máy kia (Notes / Next)
- Theo dõi run GitHub Actions `v1.0.50` hoàn tất publish trên GitHub Releases.

## [2026-12-14 15:08] — Máy: CNTT-PM6 — Branch: dev → main (v1.0.50)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.50** sửa lỗi nhảy UI chuyển tab và đồng bộ hiển thị avatar/khung trên DEV mode:
  - **Sửa lỗi nhảy UI khi chuyển từ Cộng đồng về Thư viện (`src/renderer/App.tsx`, `src/renderer/phantom-blade-zero.css`)**:
    - Bỏ `<React.ViewTransition name="gv-page">` bọc `<main>` và đưa `CompletionReminderBanner` vào trong `<main>` để tránh lệch tọa độ dọc (~49px) khi thanh Secondary Bar của `Navbar` bật/tắt giữa các tab.
    - Đổi `@container (min-width: 860px)` trên `.gv-library-home` sang `@media (min-width: 900px)` để nút `.gv-bulk-actions` không bị reflow trễ 1 frame khi chuyển về Thư viện trên theme Phantom Blade Zero.
  - **Đồng bộ `shopLook` ở chế độ DEV (`src/renderer/community/PostCard.tsx`)**:
    - Hiển thị đúng `me.shopLook` từ `localStorage` cho bài đăng và bình luận của tài khoản `DEV`.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`
- `src/renderer/App.tsx`, `src/renderer/phantom-blade-zero.css`, `src/renderer/community/PostCard.tsx`
- `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm test`: 1041/1045 PASS (0 fail, 4 skipped)
- `npm run build`: PASS

### Bàn giao cho máy kia (Notes / Next)
- Đã kích hoạt workflow release GitHub cho `v1.0.50` trên `main`; `PENDING_PUSH.md` đã được làm sạch.

## [2026-12-14 14:35] — Máy: CNTT-PM6 — Branch: dev → main (v1.0.49)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.49** (mở lại Cửa hàng, bộ Theme **Phantom Blade Zero**, mã mời nhận xu, xem thử theme 10s trên app thật & thống kê điện năng theo kỳ):
  - **Bộ Theme Phantom Blade Zero (`phantom-blade-zero`)**: thêm bộ trang bị gồm nền video động (`theme-phantom-blade-zero`, 400 xu), khung avatar (`frame.png` với `frameInset: -17.5%`), banner, 3 avatar (`avatar.webp`, `avatar-2.webp`, `avatar-3.webp`), font bundled, hiệu ứng giấy xé nhám (`phantom-blade-zero.css`, `paper-selection.ts`), skill `.agents/skills/gamevault-theme` và tài liệu `docs/THEME_CREATION_GUIDE.md`.
  - **Cửa hàng, Nhiệm vụ & Mã mời (`0034`, `0035`, `0036`)**: mở lại Cửa hàng (`enabled = 1`), bổ sung nhiệm vụ cày xu (`ShopMissions.tsx`, `CoinQuestsPopover.tsx`, `worker/src/shop-missions.ts`) và cơ chế mời bạn nhận xu (+400/+200 xu) qua deep link (`ShopReferrals.tsx`, `ReferralReviews.tsx`, `src/main/invite-link.ts`, `worker/src/routes/referrals.ts`, `status-worker/pages/invite.html`).
  - **Xem thử theme trên màn hình chính (10s)**: cho phép thử trực tiếp theme lên giao diện app thật kèm đếm ngược 10 giây và tự động hoàn nguyên (`ShopView.tsx`, `shop-theme.ts`, `App.tsx`).
  - **Thống kê điện năng theo kỳ & tối ưu UI**: lọc `Hôm nay` / `Tháng này` / `Tất cả` trong `PowerStatsView.tsx` (`src/main/db.ts`, `src/shared/power.ts`), cập nhật `ThemeUpdateIntroDialog.tsx` (`v1.0.49`), `changelog.ts`, tối ưu theme `rebirth-tsushima.css` và `ThemeMotionVideo.tsx`.
  - **Deploy & cấp thưởng D1**: đã chạy migration `0034`, `0035`, `0036` trên `game-vault-d1 --remote`, deploy Worker (`c395f3b0-2e32-442b-a996-90dfd054823a`), và cấp sẵn `theme-phantom-blade-zero` cho người chơi Top 1 hiện tại (**PawPaw**, UID `114122668104914476172`).

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `src/shared/shop.ts`, `src/shared/shop-game-sets.json`, `src/shared/referrals.ts`, `src/shared/power.ts`, `src/shared/types.ts`
- `src/main/main.ts`, `src/main/db.ts`, `src/main/cloud-db.ts`, `src/main/invite-link.ts`, `src/preload/preload.ts`
- `src/renderer/App.tsx`, `src/renderer/shop-theme.ts`, `src/renderer/game-themes.css`, `src/renderer/phantom-blade-zero.css`, `src/renderer/rebirth-tsushima.css`, `src/renderer/index.css`, `src/renderer/community/ShopView.tsx`, `src/renderer/community/ShopMissions.tsx`, `src/renderer/community/ShopReferrals.tsx`, `src/renderer/components/ThemeUpdateIntroDialog.tsx`, `src/renderer/components/PowerStatsView.tsx`
- `worker/migrations/0034_shop_missions.sql`, `worker/migrations/0035_shop_referrals.sql`, `worker/migrations/0036_shop_open.sql`, `worker/src/routes/shop.ts`, `worker/src/routes/referrals.ts`, `worker/src/routes/users.ts`, `worker/src/shop-missions.ts`
- `PENDING_PUSH.md`, `PUSH_LOG.md`, `tests/*`, `docs/*`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm test`: 1041/1045 PASS (0 fail, 4 skipped)
- `npm run build`: PASS
- `npx wrangler d1 migrations apply game-vault-d1 --remote -y` & `npm run deploy:worker`: PASS (`c395f3b0-2e32-442b-a996-90dfd054823a`)

### Bàn giao cho máy kia (Notes / Next)
- Đã kích hoạt workflow release GitHub cho `v1.0.49` trên `main`; `PENDING_PUSH.md` đã được làm sạch.

## [2026-12-12 22:05] — Máy: DESKTOP-BU4IIOC — Branch: dev → main (v1.0.48)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.48** sửa lỗi bố cục & padding theo theme, tối ưu nạp ảnh/media và hoàn thiện bộ quét game cục bộ:
  - **Sửa bố cục & padding Thư viện** (`src/renderer/App.tsx`, `src/renderer/components/GameRowSection.tsx`, `src/renderer/game-themes.css`):
    - Gộp nút `Chọn nhiều để xóa` (và cụm nút chọn/xóa) vào `headerActions` cùng hàng điều khiển với `Xem bộ lọc`, `Mở rộng 3 hàng`, `<`, `>` khi có danh sách `Game chơi gần đây`, bỏ hàng toolbar tách riêng phía trên và giảm padding đầu trang Thư viện (`pt-4 pb-8`) để không bị tách 2 dòng và đẩy danh sách game xuống xa.
    - Sửa padding theo theme trong `game-themes.css`: gỡ `padding-inline: 12px` áp đại trà lên các nút trong theme **FF7 Rebirth** (tránh bóp icon nút vuông `<` `>` `h-7 w-7` và phình nút nhỏ), thu gọn padding tab `.gv-library-status-tabs button`, tách `.gv-game-detail .bg-amd-dark.rounded-lg` khỏi thanh hình thang `padding-inline: 22px`; tinh chỉnh `letter-spacing` nút trên theme **Ghost of Tsushima** để hạn chế rớt dòng, kèm bộ lọc viền `#gv-got-fray-panel` trong `index.html`.
  - **Tối ưu hiệu năng UI, nạp ảnh HDD chậm & media** (`src/renderer/components/ProgressiveImage.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/community/CommunityHub.tsx`, `src/main/media.ts`, `src/main/protocol.ts`, `src/main/thumbnails.ts`):
    - Bổ sung `ProgressiveImage` (`IntersectionObserver` lazy viewport + tự retry khi HDD spin-up), `React.memo` cho `GameCard`, giữ mount tab Cộng đồng / Chi tiết game, quét media bất đồng bộ (`scanMediaFilesAsync`), cache realpath trong `protocol.ts` và chỉ mục thumbnail nhanh (`getCachedThumbnailFast`).
  - **Bộ quét game cục bộ** (`src/main/local-game-scanner.ts`, `scripts/dry-run-scan.mjs`, `tests/local-game-scanner.test.js`, `tests/dry-run-scan.test.js`):
    - Chặn Steam AppID placeholder / `Spacewar` (`480`), lọc thư mục save nhiễu và bổ sung quy tắc chống trùng tên viết tắt/shortcut.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `index.html`, `PUSH_LOG.md`
- `src/renderer/App.tsx`, `src/renderer/game-themes.css`, `src/renderer/components/GameRowSection.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/components/ProgressiveImage.tsx`, `src/renderer/community/CommunityHub.tsx`
- `src/main/local-game-scanner.ts`, `src/main/media.ts`, `src/main/protocol.ts`, `src/main/thumbnails.ts`
- `scripts/dry-run-scan.mjs`, `tests/local-game-scanner.test.js`, `tests/dry-run-scan.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `npm test`: 1016/1016 PASS (175 suites, 0 failed, 0 skipped)

### Bàn giao cho máy kia (Notes / Next)
- Đã đẩy `dev`, `main` và tag `v1.0.48` kích hoạt workflow `Release Windows Installer (Prod)` trên GitHub.

## [2026-12-12 20:30] — Máy: ADMIN — Branch: dev → main (v1.0.47)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.47** tối ưu hiệu năng Theme video, sửa cache video & giao diện:
  - **Cache video theme offline** (`src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`, `src/renderer/components/ThemeMotionVideo.tsx`): bổ sung IPC `shop:resolveVideo` tải 1 lần và lưu `.webm` vào `userData/shop-cache/sets/<id>/wallpaper.webm`, các lần sau nạp thẳng từ ổ đĩa (`file://`), bỏ `hidden` (`display: none`) khi buffer.
  - **Tối ưu RAM/CPU/GPU** (`src/renderer/game-themes.css`, `src/renderer/index.css`, `src/renderer/App.tsx`): gỡ `filter: blur(3px)` per-frame trên `<video>` và gỡ `backdrop-filter` trên các thẻ/header; tạm dừng `ThemeBackdrop` khi ở trang Chi tiết game (`view === 'detail'`).
  - **Sửa bố cục Thư viện & Chi tiết game** (`src/renderer/game-themes.css`, `src/renderer/components/GameDetail.tsx`): xóa `padding-top` thừa đầu trang Thư viện khi bật video theme; thêm nền đồng bộ `.gv-game-detail` để video nền không lọt qua trang Chi tiết game; chuyển nút nổi `Quay lại Thư viện` sang góc dưới phải (`bottom-6 right-6`).
  - **Worker routing** (`wrangler.toml`): thêm `!/community/shop/*` vào `run_worker_first` và đã deploy Worker (`2bb29e54-0f67-46f9-82a9-0100bde19c05`).

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `src/shared/types.ts`
- `src/main/main.ts`, `src/preload/preload.ts`, `src/renderer/App.tsx`, `src/renderer/components/ThemeMotionVideo.tsx`, `src/renderer/components/GameDetail.tsx`
- `src/renderer/game-themes.css`, `src/renderer/index.css`, `wrangler.toml`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`, `npx tsc --noEmit -p worker/tsconfig.json`, `npm test`, `npm run build` (xem kết quả chạy trước khi push).

### Bàn giao cho máy kia (Notes / Next)
- Đã kích hoạt workflow release GitHub cho `v1.0.47`; `PENDING_PUSH.md` đã được làm sạch.

## [2026-12-12 16:32] — Máy: CNTT-PM6 — Branch: main (v1.0.46)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.46** (merge `dev` → `main` & push tag `v1.0.46`):
  - Chỉnh giá `0 xu` (tặng miễn phí) toàn bộ 2 bộ **Final Fantasy VII Rebirth** và **Ghost of Tsushima** trong `src/shared/shop-game-sets.json` và đã deploy Worker (`32341a54-e0d3-4c5d-a628-494260d62fd3`).
  - Tăng version lên `1.0.46` trong `package.json` & `package-lock.json`, cập nhật release notes trong `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.
  - Cập nhật `tests/shop.test.js` phù hợp với giá `0 xu` của 2 bộ theme tặng miễn phí.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `src/shared/shop-game-sets.json`, `tests/shop.test.js`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npx cross-env ELECTRON_RUN_AS_NODE=1 npx electron --test tests/shop.test.js tests/theme-backdrop-freeze.test.js`: 14/14 PASS
- `npm run build` & `npm run deploy:worker` (Version ID `32341a54-e0d3-4c5d-a628-494260d62fd3`): PASS

### Bàn giao cho máy kia (Notes / Next)
- Đã kích hoạt workflow release trên GitHub cho `v1.0.46`; `PENDING_PUSH.md` đã được làm sạch.

## [2026-12-12 16:28] — Máy: CNTT-PM6 — Branch: dev

### Tóm tắt công việc
- Đẩy toàn bộ thay đổi trên nhánh `dev` lên `origin/dev`:
  - Cập nhật thiết kế nút & animation kiểu **System Settings Bar** (Mẫu 2) cho theme **Final Fantasy VII Rebirth** (`game-themes.css`), đồng thời mở rộng selector cho cả 2 theme **FF7 Rebirth** và **Ghost of Tsushima** để áp dụng đầy đủ cho các nút/tab trong `ProfileEditor` (`.gv-profile-mode-tab`, `.gv-profile-slot-tabs`, `.gv-profile-segmented`, `.gv-profile-reset-btn`, `.gv-modal-actions`) và `SettingsModal` (`nav button`, `[aria-current='page']`).
  - Bao gồm các thay đổi sẵn có trên nhánh `dev`: chế độ Video Theme Cách 4 (kết hợp), video 1080p FF7 Rebirth & Ghost of Tsushima, tối ưu dung lượng `.exe` (stream video từ CDN), bộ khung `ThemeUpdateIntroDialog`, tối ưu UI/UX `ProfileEditor` 2 cột, `ElectricityIntroDialog` / PowerStatsView, và khóa cửa hàng giữ nguyên tích xu (`0033_shop_keep_earning_when_closed.sql` đã deploy Worker).

### File chính đã thay đổi
- `src/renderer/game-themes.css`, `src/renderer/shop-theme.ts`, `src/renderer/index.css`, `index.html`
- `src/renderer/community/ProfileEditor.tsx`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/ShopView.tsx`, `src/renderer/community/ThemePreview.tsx`, `src/renderer/community/community.css`
- `src/renderer/components/Navbar.tsx`, `src/renderer/components/ThemeBackdrop.tsx`, `src/renderer/components/ThemeMotionVideo.tsx`, `src/renderer/components/ThemeUpdateIntroDialog.tsx`, `src/renderer/components/ElectricityIntroDialog.tsx`, `src/renderer/components/PowerStatsView.tsx`, `src/renderer/App.tsx`
- `src/shared/shop.ts`, `src/shared/shop-game-sets.json`, `worker/src/routes/shop.ts`, `worker/migrations/0033_shop_keep_earning_when_closed.sql`
- `tests/shop.test.js`, `tests/theme-backdrop-freeze.test.js`, `tests/power-ui.test.js`, `tests/hardware-power-specs.test.js`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npx cross-env ELECTRON_RUN_AS_NODE=1 npx electron --test tests/shop.test.js tests/theme-backdrop-freeze.test.js`: 14/14 PASS
- `npm run build` & `npm run build:community`: PASS

### Bàn giao cho máy kia (Notes / Next)
- Khi sẵn sàng phát hành bản `1.0.46+`: kiểm tra `PENDING_PUSH.md` (chỉnh `price: 0` cho 2 bộ theme tặng free + deploy worker, cập nhật `version` & `changelog.ts`), merge `dev` → `main` và push tag.

## [2026-12-11 17:28] — Máy: CNTT-PM6 — Branch: dev

### Tóm tắt công việc
- Đẩy nhánh `dev` (chưa merge `main` / chưa tag phát hành) để test thực tế trên máy khác & máy NVIDIA:
  - Bổ sung quét game theo thư mục file save (`scanSaveFolderGames` trong `src/main/local-game-scanner.ts`): hỗ trợ Steam `userdata`, Steam Emu (`Goldberg`, `GSE`, `SmartSteamEmu`, `CODEX`, `RUNE`, `EMPRESS`, `OnlineFix`, `SKIDROW`, `RLD!`, `FLT`, `TENOKE`), `shadPS4` (`Bloodborne`), và các thư mục save Windows (`My Games`, `Saved Games`, `LocalLow`, `Roaming`, `Local`, `Documents`, `OneDrive\Documents`), kèm kiểm tra evidence save (`inspectFolderEvidence`) và lọc thư mục Electron/desktop (`Local Storage`, `Session Storage`, `sentry`, `crashpad`...).
  - Cập nhật `scanWindowsGameConfigStore` khôi phục game đã gỡ trên ổ đĩa khi khớp chuẩn qua `matchDiscordDetectableGame` (kèm `findDiscordDetectableByTitle` & `findDiscordDetectableBySteamId` trong `src/main/discord-detectable.ts`).
  - Gia cố chống trùng game đang có (chuẩn hóa Unicode không dấu, số La Mã ↔ Ả Rập, alias `.exe`/Riot, và chặn gộp nhầm phần tiếp theo như `Outlast` / `Outlast 2`, `Fallout` / `Fallout: New Vegas`, `Portal` / `Portal Knights`).
  - Bổ sung luồng tự động mở `ScanReviewModal` 1 lần sau khi cập nhật phiên bản mới (`src/renderer/scan-prompt.ts`, `src/renderer/App.tsx`, `src/renderer/components/ScanReviewModal.tsx`).
  - Thêm tài liệu hướng dẫn + prompt kiểm thử `TEST_SCAN_GUIDE.md` và script dry-run read-only `scripts/dry-run-scan.mjs`.
  - Bao gồm các thay đổi sẵn có trong working tree (đọc playtime/achievement từ file save `save-playtime-reader.ts`, HTTP retry/cloud-db/auth, và fix lọc `paused`/`dropped` trong `worker/src/routes/community.ts` & `discovery.ts` đã deploy lên `game-vault-worker` v`e39212b0-44e7-49c5-ad0c-df5520b1319c`).

### File chính đã thay đổi
- `src/main/local-game-scanner.ts`, `src/main/discord-detectable.ts`, `src/main/save-manager.ts`, `src/main/main.ts`, `src/main/save-playtime-reader.ts`
- `src/renderer/App.tsx`, `src/renderer/scan-prompt.ts`, `src/renderer/components/ScanReviewModal.tsx`, `src/renderer/components/FirstRunSetupModal.tsx`, `src/renderer/components/GameDetail.tsx`
- `src/shared/types.ts`, `src/shared/game-identity.ts`, `src/shared/http-retry.ts`
- `worker/src/routes/community.ts`, `worker/src/routes/discovery.ts`
- `TEST_SCAN_GUIDE.md`, `scripts/dry-run-scan.mjs`, `tests/local-game-scanner.test.js`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `electron scripts/dry-run-scan.mjs`: PASS (`TBH: Task Bar Hero`, `Vampire Survivors` `[windows,saves]`, `Half-Life`, `Bongo Cat`; không lẫn `GitKraken\sentry`)
- `npm test`: 997 passed, 4 skipped, 1 pre-existing `tests/security.test.js:35` (`esbuild: The service was stopped` dưới `ELECTRON_RUN_AS_NODE=1` trên Windows)
- `npm run deploy:worker`: PASS (Version ID `e39212b0-44e7-49c5-ad0c-df5520b1319c`)

### Bàn giao cho máy kia (Notes / Next)
- Kéo nhánh `dev` về máy thật / máy NVIDIA và chạy theo `TEST_SCAN_GUIDE.md` (`scripts/dry-run-scan.mjs` + `npm run dev`).
- Chỉ merge `dev` → `main`, tăng `version` trong `package.json`, cập nhật `src/shared/changelog.ts`, và tag `v*` khi đã xác nhận không trùng game cũ và không nhận nhầm app rác trên máy thật.

## [2026-12-11 16:53] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- Phát hành GameVault `v1.0.45` sửa lỗi nhận diện nhầm trình duyệt Cốc Cốc và tiến trình nền thành game:
  - Thêm `browser.exe` và `coccoc.exe` vào `ignoreList` trong `src/main/tracker.ts` và bỏ qua trong `findBestGameExecutable` (`src/main/local-game-scanner.ts`).
  - Sửa `matchRulesForExe` trong `src/main/discord-detectable.ts` luôn lọc `!r.hasSubpath` khi match theo basename (kể cả khi `exePath = null` lúc quét tiến trình nền), chặn nhận nhầm `awc.exe` thành `Assemble With Care`.
  - Thêm 2 unit test hồi quy trong `tests/tracker.test.js`, cập nhật `package.json`/`package-lock.json` lên `1.0.45` và thêm release notes trong `src/shared/changelog.ts`.

### File chính đã thay đổi
- `src/main/tracker.ts`, `src/main/discord-detectable.ts`, `src/main/local-game-scanner.ts`
- `src/shared/changelog.ts`, `tests/tracker.test.js`, `package.json`, `package-lock.json`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `electron --test tests/tracker.test.js`: PASS (50/50)
- `npm test`: 986 passed, 4 skipped, 1 pre-existing `tests/security.test.js:35` (`esbuild: The service was stopped` khi load `vite.config.ts` dưới `ELECTRON_RUN_AS_NODE=1` trên Windows)

### Release
- Tag `v1.0.45` kích hoạt workflow build bộ cài Windows và auto-update.

## [2026-12-11 15:55] — Machine: CNTT-PM6 — Branch: main

### Summary

- Prepared GameVault `v1.0.44` with a curated release calendar, release notifications for followed games, per-game RTSS frame limits, overlay frametime samples, and additional power statistics ranges.
- Included the media management changes from `8827f30` for local files and Google Drive.
- Updated the app version in `package.json` and `package-lock.json` and added the in-app release notes in `src/shared/changelog.ts`.

### Verification

- Desktop and Worker type checks passed. Desktop, Admin, and Community builds passed. The test suite reported 985 passed, 4 skipped, and 0 failures.
- Production D1 had already applied migrations `0031` and `0032`. Deployed `game-vault-worker` version `a653626c-103c-4e96-b771-d11a728c3b10` and verified the health endpoint, public release timeline, Admin bundle, and anonymous session rejection.

### Release

- Tag `v1.0.44` triggers the Windows installer and auto-update publication workflow.

## [2026-12-09 22:18] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Thêm tính năng xóa trực tiếp ảnh/video (đơn lẻ & hàng loạt) trên máy và Google Drive trong Thư viện Media, Lightbox & VideoPlayer, kèm mở thư mục Google Drive for Desktop**:
  - **Backend (`src/main/media.ts`, `src/main/drive.ts`)**: thêm `trashOrUnlinkFile()`, `openDirectoryPath()`, `deleteLocalMediaFile()`, `deleteDriveMediaFile()` (chuyển vào Thùng rác Drive qua `PATCH { trashed: true }`, fallback `DELETE` cho `appDataFolder`, hỗ trợ Google Drive for Desktop với kiểm tra chống path traversal & phần mở rộng hợp lệ), `deleteMediaFiles()` (xóa song song tối đa 4 luồng), `openDriveDesktopGameFolder()` và trả `desktopFolderPath` trong `getDriveGameMedia()`.
  - **IPC & Types (`src/shared/types.ts`, `src/main/main.ts`, `src/preload/preload.ts`)**: thêm `DeleteMediaFileTarget`, `DeleteMediaFileItemResult`, `DeleteMediaFilesResult`, `media:deleteFiles` và `drive:openDesktopFolder`.
  - **UI (`src/renderer/components/GameDetail.tsx`, `Lightbox.tsx`, `VideoPlayer.tsx`)**: thêm nút xóa trên từng card/Lightbox/VideoPlayer, chế độ **Chọn nhiều** (`Xóa đã chọn`), nút **`Xóa hết trên Drive (N)`** trong tab `Trên Drive`, modal xác nhận thông minh (mặc định tick `Xóa luôn bản sao trên Google Drive` khi ảnh local đã sync lên Drive), và hỗ trợ nút **`Mở thư mục Drive`** cho Drive Desktop.

### File chính đã thay đổi
- `src/main/media.ts`, `src/main/drive.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`
- `src/renderer/components/GameDetail.tsx`, `src/renderer/components/Lightbox.tsx`, `src/renderer/components/VideoPlayer.tsx`
- `tests/drive-media.test.js`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/drive-media.test.js tests/media.test.js`: PASS (**52/52** pass across 7 suites, 0 failed)
- `npm run build` (`node scripts/build.js && vite build`): PASS (exit 0)

### Bàn giao cho máy kia (Notes / Next)
- Đã đẩy code tính năng lên `origin/main` (chưa bump version / chưa tạo tag release `v1.0.44`). Nếu muốn phát hành bản cài đặt auto-update, có thể bump `1.0.43` → `1.0.44` và gắn tag `v1.0.44`.

## [2026-12-09 21:56] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.43` — Sửa lỗi giật màn hình khi di chuột trong tab Điện năng, nâng cấp UI mục Đang chơi & ảnh trong cửa sổ Mời chơi, tách thông báo `@everyone` chỉ bắn kênh Discord và gửi tin nhắn riêng Discord Bot DM cho lời mời đích danh / yêu cầu stream**:
  - **Sửa lỗi giật màn hình tab Điện năng (`src/renderer/components/PowerStatsView.tsx`, `tests/power-ui.test.js`)**:
    - Chuyển `onMouseLeave` và `onBlur` (`e.currentTarget.contains(e.relatedTarget)`) lên container cha của danh sách **Theo tựa game**, **Theo phiên chơi** và cụm cột **Biểu đồ xu hướng** để di chuột qua khe hở `6px` giữa các dòng/cột không reset về mục `#1`.
    - Khóa chiều cao cố định `h-[528px]` (`flex h-[528px] flex-col overflow-hidden`), cố định tiêu đề `h-7 shrink-0`, thêm `truncate` và cuộn nội bộ phần **Phân bổ linh kiện** (`min-h-0 flex-1 overflow-y-auto`) cho 2 khung chi tiết bên phải để không thay đổi `scrollHeight` trang khi đổi mục hover.
  - **Sửa lỗi UI mục "Đang chơi" (`src/renderer/community/community.css`, `src/renderer/community/CommunityHub.tsx`, `tests/ui.test.js`)**:
    - Đổi `.gv-now-playing-list`, `.gv-now-playing-game`, `.gv-now-playing-card`, `.gv-now-playing-group-players` từ `display: grid` sang `display: flex; flex-direction: column` kèm `flex-shrink: 0` để vùng cuộn dọc không ép dẹt thẻ.
    - Nâng độ tương phản badge `Online`/`Offline` thành pill tối bo tròn, tăng chiều cao `.gv-now-playing-game-head` lên `112px` và giữ `.gv-now-playing-header-actions` không xuống dòng lệch.
  - **Sửa ảnh trong `GameInviteModal` & tách `@everyone` (`src/renderer/community/invite-media.ts`, `GameInviteModal.tsx`, `App.tsx`, `CommunityHub.tsx`, `worker/src/routes/community.ts`, `tests/discord-invites.test.js`)**:
    - Chuẩn hóa URL `/api/images/...`, IGDB proxy, preset avatar, đường dẫn local desktop (`formatLocalUrl` / `publicBase`) và fallback `steamId` + icon sạch khi lỗi tải ảnh.
    - `POST /api/community/invites/send` khi `broadcastAll: true` (`@everyone`) chỉ đăng Webhook kênh Discord chung (0 D1 writes vào `community_notifications`, không bắn WS/Windows toast làm phiền người không bị tag).
  - **Tin nhắn riêng Discord Bot DM (`src/shared/discord.ts`, `worker/src/discord-webhook.ts`, `worker/src/types.ts`, `worker/src/routes/community.ts`, `wrangler.toml`, `tests/discord-invites.test.js`)**:
    - Thêm `buildDiscordDirectMessagePayload`, `sendDiscordDirectMessages` và `deliverDiscordActivity` định tuyến lời mời đích danh (`POST /invites/send` khi `broadcastAll: false`, `POST /now-playing/invite`) và yêu cầu stream (`POST /now-playing/stream-request`) sang gửi DM 1-1 qua Discord Bot API v10 (không đăng ra kênh chung kể cả khi user khóa DM).
  - **Nâng `version` `1.0.42` → `1.0.43` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/renderer/components/PowerStatsView.tsx`, `src/renderer/community/community.css`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/GameInviteModal.tsx`, `src/renderer/community/invite-media.ts` (mới), `src/renderer/App.tsx`
- `src/shared/discord.ts`, `src/shared/changelog.ts`
- `worker/src/discord-webhook.ts`, `worker/src/routes/community.ts`, `worker/src/types.ts`, `wrangler.toml`
- `tests/power-ui.test.js`, `tests/ui.test.js`, `tests/discord-invites.test.js`
- `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: **PASS** (exit 0).
- `npm run build` (`2224` modules): **PASS** (exit 0; đã xóa `dist-electron/cloud-config.json` & `*.map`).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/power-ui.test.js tests/ui.test.js tests/discord-invites.test.js tests/discord-invites-challenger.test.js tests/worker-now-playing.test.js`: **PASS** (**90/90** pass, `27` suites, `0` fail).
- Worker `game-vault-worker` đã deploy (Version ID: `e0e64a10-45d2-4941-af35-2a22d5fff6e3`); đã nạp & xác minh secret `DISCORD_BOT_TOKEN` trên Cloudflare (Bot `GameVault`, ID `1580151810977701962`).

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.43` để kích hoạt `.github/workflows/release.yml` (tự động build, publish bản cài đặt Windows auto-update lên GitHub Releases và bắn sự kiện `app-update` real-time). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.43` hoàn tất phát hành.

## [2026-12-09 17:07] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.42` — Push cập nhật real-time khi phát hành release mới (WebSocket `CommunityLive` + GitHub Release Hook + Smart Retry) & Mời chơi chủ động (gợi ý người chơi cùng game, nút Mời chơi trên Navbar/thẻ đang chơi & mời tổng `@everyone`)**:
  - **Push cập nhật real-time & chống trễ cache GitHub (`src/shared/community-live.ts`, `worker/src/community-live.ts`, `worker/src/index.ts`, `worker/src/request-limits.ts`, `worker/src/types.ts`, `wrangler.toml`, `.github/workflows/release.yml`)**:
    - Thêm kiểu sự kiện `CommunityAppUpdateAnnouncement` (`type: "app-update"`), `APP_RELEASE_VERSION_RE`, `normalizeAppVersion`, `compareSemver`.
    - Thêm `POST /api/internal/release-notify` (xác thực Bearer `RELEASE_NOTIFY_SECRET`, giới hạn qua `LOGIN_RATE_LIMITER`, 0 D1 reads/writes) gọi Durable Object `CommunityLive` lưu `latestAppRelease`, chặn downgrade, replay cho client mới kết nối và broadcast `app-update` qua WebSocket; gắn bước gọi cuối `.github/workflows/release.yml` sau `gh release edit --draft=false`.
  - **Electron auto-updater & UI trạng thái tải (`src/main/community-notifications.ts`, `src/main/updater.ts`, `src/main/main.ts`, `src/renderer/components/BugAndUpdateModal.tsx`, `src/renderer/components/SettingsModal.tsx`)**:
    - Giữ WebSocket `CommunityLive` trên bản đóng gói để nhận `app-update` ngay khi phát hành (vẫn tắt poll cộng đồng nếu user tắt thông báo hoặc chưa đăng nhập).
    - Thêm `handleRemoteUpdateAnnouncement`, retry backoff (`15s, 30s, 45s, 60s`) khi GitHub edge chưa kịp cập nhật (`update-not-available` / lỗi tạm thời), hoãn khi bật Gaming Quiet Mode và re-check khi mở lại cửa sổ (`retryPendingAnnouncedUpdateIfNeeded`), log `[updater]`, và hiện thanh tiến trình + khóa nút Kiểm tra cập nhật ngay từ trạng thái `available`.
  - **Mời chơi chủ động & mời tổng `@everyone` (`src/shared/community.ts`, `src/shared/discord.ts`, `worker/src/routes/community.ts`, `src/renderer/community/GameInviteModal.tsx`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/App.tsx`)**:
    - Thêm `GET /api/community/invite/suggestions` và `POST /api/community/invites/send` hỗ trợ mời ngay cả khi chưa có ai đang chơi, gợi ý người chơi cùng game trong cộng đồng, nút Mời chơi nhanh trên Navbar/mục Đang chơi và mời tổng `@everyone` kèm cooldown 120s.
  - **Nâng `version` `1.0.41` → `1.0.42` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/shared/community-live.ts`, `src/shared/community.ts`, `src/shared/discord.ts`, `src/shared/changelog.ts`
- `src/main/community-notifications.ts`, `src/main/updater.ts`, `src/main/main.ts`
- `src/renderer/App.tsx`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/GameInviteModal.tsx` (mới), `src/renderer/components/BugAndUpdateModal.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/components/SettingsModal.tsx`
- `worker/src/community-live.ts`, `worker/src/index.ts`, `worker/src/request-limits.ts`, `worker/src/routes/community.ts`, `worker/src/types.ts`, `wrangler.toml`
- `.github/workflows/release.yml`, `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`
- `tests/realtime-app-update.test.js` (mới), `tests/discord-invites.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: **PASS** (exit 0).
- `npm run build` (`2223` modules): **PASS** (exit 0; đã xóa `dist-electron/cloud-config.json` & `*.map`).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/realtime-app-update.test.js tests/background-updater.test.js tests/discord-invites.test.js tests/discord-invites-challenger.test.js tests/worker-now-playing.test.js tests/worker-public-hardening.test.js tests/window-lifecycle.test.js tests/community-scroll-restore.test.js tests/ui.test.js`: **PASS** (**107/107** pass, `31` suites, `0` fail).
- Đã nạp secret `RELEASE_NOTIFY_SECRET` trên Cloudflare & GitHub Actions; đã deploy Worker `game-vault-worker` (Version ID: `10cc8dd0-54a0-4740-b939-c2559dc2b914`) và smoke-test `POST /api/internal/release-notify` không auth trả HTTP `401`.

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.42` để kích hoạt `.github/workflows/release.yml` (tự động build, publish bản cài đặt Windows auto-update lên GitHub Releases và bắn sự kiện `app-update` real-time tới các client đang chạy từ `v1.0.42` trở đi). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.42` hoàn tất phát hành.

## [2026-12-09 16:37] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.41` — Mời chơi game online (đa kênh in-app + Windows + Discord), Yêu cầu stream game offline qua Discord, Liên kết Discord 1-click (OAuth2), nâng cấp thẻ Discord Webhook & Top game mặc định Offline**:
  - **Phân loại game Online/Offline & làm giàu metadata Đang chơi (`src/shared/game-classification.ts`, `src/shared/community-live.ts`, `src/main/now-playing.ts`, `worker/src/community-live.ts`, `worker/src/routes/community.ts`)**:
    - Thêm `resolveNowPlayingPlayMode` phân biệt `online` (`Mời chơi`) và `offline`/`hybrid` (`Yêu cầu stream`), giữ nguyên 0 D1 writes và không lộ raw `discord_id` ra snapshot công khai.
  - **Mời chơi & Yêu cầu stream đa kênh (`worker/src/routes/community.ts`, `worker/src/discord-webhook.ts`, `src/main/community-notifications.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/renderer/community/CommunityHub.tsx`)**:
    - Thêm `POST /api/community/now-playing/invite` và `POST /api/community/now-playing/stream-request` cho cá nhân và nhóm đang chơi (không chặn cứng người chưa liên kết Discord): gửi thông báo vào `community_notifications`, ping WebSocket real-time + thông báo Windows vượt Gaming Quiet Mode, và bắn Discord Webhook có `@mention` (`<@discordId>`) hoặc tên trong app.
    - Nâng cấp thẻ Discord Webhook (`src/shared/discord.ts`, `public/brand-icon.png`): hiển thị logo + tên `GameVault`, avatar người mời, ảnh banner/thumbnail game, bố cục 1 cột dễ đọc và footer sạch (bỏ mã nội bộ `t_...`).
  - **Liên kết Discord 1-click (OAuth2) & luồng nhắc không chặn (`worker/src/routes/community.ts`, `src/renderer/community/DiscordLinkModal.tsx`, `src/renderer/community/discord-prompt.ts`, `src/renderer/community/ProfileEditor.tsx`, `src/renderer/App.tsx`, `worker/migrations/0030_discord_and_invites.sql`)**:
    - Thêm `POST /me/discord/oauth/start`, `GET /discord/oauth/callback` và `PUT`/`DELETE /me/discord`; tự gợi ý liên kết ở lần mở app/đăng nhập tiếp theo (`shouldPromptDiscordOnLogin`), hiện nút **Tham gia nhóm Discord** ngay sau khi liên kết xong và gắn nút **Nhóm Discord** trong mục Đang chơi & Hồ sơ.
  - **Top game cộng đồng (`src/renderer/community/CommunityHub.tsx`) & tối ưu bundle (`vite.config.ts`, `community-web/vite.config.ts`)**:
    - Đặt mặc định bộ lọc `Chế độ chơi` là `Offline` (`Offline → Online → Tất cả`) và tách chunk build production.
  - **Nâng `version` `1.0.40` → `1.0.41` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/shared/discord.ts` (mới), `src/shared/game-classification.ts` (mới), `src/shared/community.ts`, `src/shared/community-live.ts`, `src/shared/types.ts`, `src/shared/changelog.ts`
- `src/main/cloud-db.ts`, `src/main/community-notifications.ts`, `src/main/main.ts`, `src/main/now-playing.ts`, `src/preload/preload.ts`
- `src/renderer/App.tsx`, `src/renderer/community/DiscordLinkModal.tsx` (mới), `src/renderer/community/discord-prompt.ts` (mới), `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/ProfileEditor.tsx`, `src/renderer/community/community.css`, `src/renderer/community/live-feed.ts`
- `worker/migrations/0030_discord_and_invites.sql` (mới), `worker/schema.sql`, `worker/src/discord-webhook.ts` (mới), `worker/src/community-live.ts`, `worker/src/routes/community.ts`, `worker/src/types.ts`, `wrangler.toml`
- `public/brand-icon.png` (mới), `vite.config.ts`, `community-web/vite.config.ts`, `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`
- `tests/discord-invites.test.js` (mới), `tests/discord-invites-challenger.test.js` (mới)

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: **PASS** (exit 0).
- `npm run build` (`2222` modules): **PASS** (exit 0; đã xóa `dist-electron/cloud-config.json` & `*.map`).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/discord-invites.test.js tests/discord-invites-challenger.test.js tests/ui.test.js tests/community-scroll-restore.test.js`: **PASS** (**61/61** pass, `16` suites, `0` fail).
- D1 Migration `0030_discord_and_invites.sql` đã áp dụng lên remote `game-vault-d1`; Worker `game-vault-worker` đã deploy bản mới (Version ID: `5f1f97b2-bc88-49cb-af29-7b3f958cb42e`); đã nạp 2 secret `DISCORD_WEBHOOK_URL` & `DISCORD_CLIENT_SECRET` trên Cloudflare.

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.41` để kích hoạt `.github/workflows/release.yml` (tự động build & publish bản cài đặt Windows auto-update lên GitHub Releases). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.41` hoàn tất phát hành.

## [2026-12-09 15:15] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.40` — Nền hệ thống (Mainboard + RAM + SSD/HDD) tự nhận diện phần cứng, sửa mượt lỗi giật hover trong tab Điện năng & đồng bộ đăng nhập / trang Hồ sơ web (`gametracking.id.vn`)**:
  - **Đo công suất Nền hệ thống (`src/shared/power.ts`, `src/shared/types.ts`, `src/main/power/system-base.ts`, `src/main/power/power-service.ts`, `src/main/db.ts`, `src/main/settings.ts`, `src/main/account-library.ts`, `src/main/main.ts`, `power-chart-utils.ts`, `PowerStatsView.tsx`, `SettingsModal.tsx`)**:
    - Thêm `SystemBaseDetector` + probe WMI/PnP 1 lần (cached) đọc `Win32_BaseBoard`, chipset PCI (`Get-PnpDevice`), `Win32_PhysicalMemory` (`DDR3/4/5`, `LPDDR4/5`, `DIMM`/`SO-DIMM`), `MSFT_PhysicalDisk` / `Win32_DiskDrive` + `DEVPKEY_PciDevice_CurrentLinkSpeed` (`NVMe Gen 3/4/5`, `SATA SSD`, `HDD 3.5"/2.5"`, loại trừ USB/ổ ảo) cùng regex họ chipset tương lai (`Z*90`, `B*50/*60M`, `Q*70`, `H*10/*70`, `X*70E`, `A*20`...).
    - Tích hợp `systemBaseWatts` vào đường DC của `computePowerAggregate` trước khi chia hiệu suất PSU, thêm cột SQLite `system_base_wh` & `avg_system_base_w` (auto-migration + `mergeGameSessions`), hiển thị thành phần `Hệ thống` (`#14b8a6`) trên biểu đồ tròn / cột 24/7 / Sparkline / Top game / Phiên chơi / Inspector, và thêm thẻ Bật/Tắt + nhập tay `0–150 W` trong Cài đặt.
  - **Sửa lỗi giật layout khi hover trong `PowerStatsView.tsx`**:
    - Khóa chiều cao cố định cho khung Component Inspector (`h-[148px]`, cuộn nội bộ cho nhiều màn hình) và vùng Sparkline readout (`h-[46px]`), chuyển `onMouseLeave`/`onBlur` lên container cha của danh sách linh kiện và nhóm `<g>` donut để không bị giật về VGA/100% qua khe hở `6px`.
  - **Đồng bộ đăng nhập & sửa nút Back trên hệ thống web `gametracking.id.vn` (`status-worker/*`, `community-web/*`, `admin-web/*`)**:
    - Bổ sung route `/profile/`, đồng bộ session qua `gv_dash_session_token` / `gv_admin_session_token` / `gv_web_user_cache` kèm `pageshow`/`storage` và làm mới token ngầm, giữ phiên khi lỗi 403/5xx/mạng, bỏ qua replay `LANDING_REBUILD` khi Back, và chặn thoát domain trên `privacy`/`terms`.
  - **Nâng `version` `1.0.39` → `1.0.40` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/shared/power.ts`, `src/shared/types.ts`, `src/shared/changelog.ts`, `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`
- `src/main/power/system-base.ts` (mới), `src/main/power/power-service.ts`, `src/main/db.ts`, `src/main/settings.ts`, `src/main/account-library.ts`, `src/main/main.ts`
- `src/renderer/components/PowerStatsView.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/power/power-chart-utils.ts`
- `status-worker/bundle_worker.cjs`, `status-worker/index.js`, `status-worker/landing-rebuild.html`, `status-worker/pages/*`, `community-web/src/*` (`webAuth.ts` mới), `admin-web/src/*`
- `tests/power-calculations.test.js`, `tests/power-db.test.js`, `tests/power-ui.test.js`, `tests/settings.test.js`, `tests/status-worker.test.js`, `tests/web-auth-flow.test.js` (mới)

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: **PASS** (exit 0).
- `node scripts/build.js` & `npx vite build --target esnext --minify false` (`2218` modules): **PASS** (exit 0; đã xóa `dist-electron/cloud-config.json` & `*.map`).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test` trên 10 file test (`power-*`, `settings`, `status-worker`, `web-auth-flow`, `worker-public-hardening`): **PASS** (**122/122** pass, `26` suites, `0` fail).
- Probe phần cứng thực tế (`SystemBaseDetector`): **PASS** (`Dell 0G80H2 (Q670)` 16.0 W + `2×16GB DDR5-5600` 6.0 W + `NVMe EG6 KIOXIA 512GB Gen4` 3.0 W = `25.0 W`).
- Đã deploy `game-vault-worker` (Version ID: `7f378b7e-4f26-41ee-86a4-296ba08316f3`) và `muddy-paper-5770` (`gametracking.id.vn`).

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.40` để kích hoạt `.github/workflows/release.yml` (tự động build & publish bản cài đặt Windows auto-update lên GitHub Releases). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.40` hoàn tất phát hành.

## [2026-12-09 10:58] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.39` — Đo điện mặc định 80 Plus Silver (88%), LED quạt tản 5W theo loại máy, tự bỏ qua hao hụt khi laptop chạy pin, tìm kiếm Non-Steam IGDB, nâng cấp UI "Đang chơi", tối ưu cache tab Cộng đồng & sửa Top Chơi đơn / Timeline**:
  - **Đo công suất & tiết kiệm pin/điện (`src/shared/power.ts`, `src/main/power/device-cooling.ts`, `src/main/power/power-service.ts`, `src/main/power/cpu-power.ts`, `src/main/settings.ts`, `src/main/account-library.ts`, `src/main/main.ts`, `src/main/db.ts`, `SettingsModal.tsx`, `PowerStatsView.tsx`, `power-chart-utils.ts`)**:
    - Đặt mặc định hiệu suất nguồn PC sang **80 Plus Silver (`0.88`, `psuEfficiencyEnabled: true`)** và bổ sung migration 1 lần `applyDefaultPsuSilver` (`power_psu_silver_default_v1`) cho máy nâng cấp từ bản cũ (giữ nguyên PSU custom đã bật sẵn và opt-out sau này).
    - Tự động **bỏ qua hao hụt PSU (`100% / 0 W`)** khi laptop/handheld rút sạc chạy pin (`shouldBypassPsuEfficiencyOnBattery`), trong khi vẫn giữ `88%` khi cắm sạc hoặc desktop dùng UPS.
    - Thêm ước tính **LED quạt tản `5.0 W`** dựa trên nhận diện phần cứng `DeviceCoolingDetector` (Desktop tower có quạt tản rời → `5 W`, có ngoại lệ UPS USB và lọc quạt GPU `!/gpu/i`; **khóa cứng `0 W`** cho `laptop`, `handheld`, `mini_pc`, và mặc định `0 W` khi BIOS `unknown`), kèm migration SQLite `fan_led_wh` / `avg_fan_led_w` và hiển thị trên biểu đồ/Inspector.
  - **Tìm kiếm game Non-Steam qua IGDB (`src/shared/catalog-search.ts`, `worker/src/routes/covers.ts`, `src/main/wishlist.ts`, `src/main/covers.ts`, `AddGameModal.tsx`, `WishlistModal.tsx`, `AddGameDetailsModal.tsx`, `Navbar.tsx`, `CommunityHub.tsx`)**:
    - Thêm endpoint `GET /api/catalog/non-steam-search` (Edge Cache, 0 D1 reads/writes) và nút `Tìm thêm Non-Steam` dưới mục Steam để tìm game Epic, Minecraft, Valorant, Console... với URL ảnh trực tiếp từ IGDB.
  - **Nâng cấp UI mục "Đang chơi" (Now Playing) + Chơi gần đây 24h (`src/shared/community-live.ts`, `worker/src/community-live.ts`, `now-playing-media.ts`, `CommunityHub.tsx`, `community.css`, `NowPlayingPanel.tsx`)**:
    - Truyền `bannerUrl`, hiển thị thẻ showcase hero artwork, poster 2:3 và tự hiển thị mục `Chơi gần đây (24 giờ qua)` lưu trên Durable Object (0 D1 writes) khi không có ai đang chơi trực tiếp.
  - **Tối ưu chuyển tab Cộng đồng & giữ vị trí cuộn (`tab-cache.ts`, `scroll-restore.ts`, `live-feed.ts`, `public-cache.ts`, `game-metadata.ts`, `CommunityHub.tsx`, `MonthlyRankings.tsx`, `PlayerBoard.tsx`, `ShopView.tsx`)**:
    - Client Cache TTL + WebSocket `post-deleted` / `notify` invalidation + Edge Cache cho `/rankings/monthly`, `/shop/catalog`, `/players` + cooldown 30 phút làm mới metadata; giữ nguyên vị trí cuộn và danh sách phân trang khi mở chi tiết game/hồ sơ/bài viết rồi bấm `Esc` / Quay lại.
  - **Sửa Top Chơi đơn, Fortnite & Timeline (`worker/src/monthly-rankings.ts`, `worker/src/game-metadata.ts`, `src/shared/game-identity.ts`, `src/shared/completion-reminder.ts`, `TimelineView.tsx`)**:
    - Đổi xếp hạng Top Chơi đơn theo tháng sang tổng giờ app ghi nhận; cải thiện `pickBestIgdbMatch` & bổ sung `Fortnite` (`t_fortnite -> online`); thay nhóm `"2020 về trước"` trong Timeline bằng `"Không có dữ liệu thời gian"` và giữ nguyên các năm hợp lệ `<= 2020`.
  - **Nâng `version` `1.0.38` → `1.0.39` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/shared/power.ts`, `src/shared/types.ts`, `src/shared/changelog.ts`, `src/shared/catalog-search.ts` (mới), `src/shared/community-live.ts`, `src/shared/completion-reminder.ts`, `src/shared/game-identity.ts`
- `src/main/power/device-cooling.ts` (mới), `src/main/power/power-service.ts`, `src/main/power/cpu-power.ts`, `src/main/settings.ts`, `src/main/account-library.ts`, `src/main/db.ts`, `src/main/main.ts`, `src/main/now-playing.ts`, `src/main/cloud-db.ts`, `src/main/covers.ts`, `src/main/wishlist.ts`, `src/preload/preload.ts`
- `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/PowerStatsView.tsx`, `src/renderer/components/power/power-chart-utils.ts`, `src/renderer/components/TimelineView.tsx`, `src/renderer/components/AddGameModal.tsx`, `src/renderer/components/WishlistModal.tsx`, `src/renderer/components/AddGameDetailsModal.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/App.tsx`, `src/renderer/utils/catalog-thumb.ts` (mới)
- `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/MonthlyRankings.tsx`, `src/renderer/community/PlayerBoard.tsx`, `src/renderer/community/ShopView.tsx`, `src/renderer/community/community.css`, `src/renderer/community/live-feed.ts`, `src/renderer/community/now-playing-media.ts` (mới), `src/renderer/community/scroll-restore.ts` (mới), `src/renderer/community/tab-cache.ts` (mới)
- `admin-web/src/components/NowPlayingPanel.tsx`, `worker/src/community-live.ts`, `worker/src/game-metadata.ts`, `worker/src/index.ts`, `worker/src/monthly-rankings.ts`, `worker/src/public-cache.ts`, `worker/src/request-limits.ts`, `worker/src/routes/community.ts`, `worker/src/routes/covers.ts`, `worker/src/routes/shop.ts`, `worker/src/routes/users.ts`
- `scripts/probe-power-hardware.mjs`, `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`
- `tests/*` (`power-*`, `settings.test.js`, `monthly-rankings.test.js`, `game-metadata.test.js`, `completion-reminder.test.js`, `community-live-client.test.js`, `community-scroll-restore.test.js`, `now-playing-publisher.test.js`, `worker-now-playing.test.js`, `worker-public-hardening.test.js`, `wishlist.test.js`, `catalog-search.test.js`, `worker-non-steam-search.test.js`, `ui.test.js`)

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test` trên 22 file test liên quan: PASS (**202/202** pass, `32` suites, `0` fail).
- `node scripts/build.js` & `npx vite build --target esnext --minify false` (`2218` modules): PASS (exit 0; đã xóa `dist-electron/cloud-config.json` & `*.map`).
- Probe phần cứng thực tế (`probe-power-hardware.mjs`): PASS (`deviceFormFactor: "desktop"`, `hasDiscreteFans: true`, `fanLed.watts: 5`, `psuEfficiencyApplied: 0.88`).
- Cloudflare Worker (`game-vault-worker`): đã deploy bản mới nhất lên production (Version ID `d2eb0a30-309f-49d0-895f-e5077eec4a3f`).

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.39` để kích hoạt `.github/workflows/release.yml` (tự động build & publish bản cài đặt Windows auto-update lên GitHub Releases). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.39` hoàn tất phát hành.

## [2026-12-08 20:25] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Release `v1.0.38` — Sửa đo công suất màn hình (lọc màn hình tắt / HDMI dummy plug), thêm preset `XMI27A1` và sửa chỉ số cảm biến AMD ADL/ADLX**:
  - **Lọc màn hình thực tế & chặn dummy plug (`src/main/power/monitor-power.ts`)**: thêm `queryActiveDisplayPaths()` dùng Windows `QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS)` + `DisplayConfigGetDeviceInfo` và `normalizeDisplayDevicePath()` để loại bỏ các bản ghi WMI không đang xuất hình (ví dụ khi Windows chọn *PC screen only*); thêm `isDummyOrVirtualMonitor()` chặn `BBC0104` / `HDP-V104`, `TMV0000`, `MTT1337`, `PSC0001`, `LNX0000`, `Parsec VDD`, `Dummy Plug`...; giữ fallback bỏ qua WMI không ghép được với `screen.getAllDisplays()` và chỉ dùng màn ảo `Default Display` khi `wmiList.length === 0`.
  - **Preset Xiaomi 27" (`src/shared/monitor-presets.ts`)**: bổ sung `monitorKeys: ['XMI27A1']` cho preset `Xiaomi 27"` (`28 W`) để `Mi Monitor` nhận trực tiếp `preset` thay vì fallback heuristic `32.6 W`.
  - **Sửa cảm biến AMD `ADL_PMLOG_SENSORS` (`src/main/power/gpu-power.ts`)**: export `ADL_PMLOG_SENSOR` + `parseAdlPmLogSensors()` dùng đúng index theo `adl_defines.h` (`BOARD_POWER = 73`, `ASIC_POWER = 23`, `GFX_POWER = 30`, `SOC_POWER = 17`, `TEMPERATURE_EDGE = 8`, `TEMPERATURE_HOTSPOT = 27`, `TEMPERATURE_GFX = 28`, `INFO_ACTIVITY_GFX = 19`) thay cho các index sai trước đó (`48`/`25`/`1`/`12` gây báo `0.0 W` và `126°C` trên RX 7800 XT), đồng thời chọn adapter công suất cao nhất qua tất cả adapter AMD đang hoạt động.
  - **Nâng `version` `1.0.37` → `1.0.38` trong `package.json`, `package-lock.json` và cập nhật `src/shared/changelog.ts`.**

### File chính đã thay đổi
- `src/main/power/monitor-power.ts`, `src/main/power/gpu-power.ts`, `src/shared/monitor-presets.ts`, `src/shared/changelog.ts`
- `tests/power-monitor-edid.test.js`, `tests/power-calculations.test.js`
- `package.json`, `package-lock.json`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npm run build`: PASS (`node scripts/build.js` 88ms + `vite build` 2213 modules in 4.06s; đã xóa `dist-electron/cloud-config.json`, `dist-electron/*.map`)
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/power-calculations.test.js tests/power-monitor-edid.test.js tests/power-db.test.js tests/power-ui.test.js tests/power-overlay-optimization.test.js tests/power-challenger.test.js`: PASS (**68/68** pass across 25 suites, 0 failed, 0 skipped)
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron scripts/probe-power-hardware.mjs` (live trên máy `DESKTOP-BU4IIOC` / RX 7800 XT + Mi Monitor `XMI27A1` + dummy `HDP-V104`): PASS (`monitors`: còn 1 màn `XMI27A1` `28 W` preset, loại bỏ hoàn toàn `BBC0104`; `gpu`: `74 W`, `Load 19%`, `51°C`, `source: "adlx"`)

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.38` lên `origin` để GitHub Actions (`.github/workflows/release.yml`) build & phát hành bản cài đặt Windows auto-update (không có thay đổi Worker).
- Lưu ý trên máy `DESKTOP-BU4IIOC` còn `stash@{0}` (`WIP local changes before pull 2026-12-08`) giữ nguyên chưa đụng tới.

## [2026-12-08 17:41] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.37` — Tái thiết kế UI tab Điện năng tối giản ưu tiên biểu đồ, Live FPS & Hardware Overlay + đo công suất/tiền điện 24/7, tối ưu tài nguyên nền/chơi game, tự cập nhật ngầm, dọn Navbar, tự tạm dừng 14 ngày & siết bảo mật tên miền `gametracking.id.vn`**:
  - **Tái thiết kế tab Điện năng (`PowerStatsView.tsx`, `src/renderer/components/power/power-chart-utils.ts`)**: chuyển sang bố cục 4 tầng tối giản dùng đúng design token của GameVault (`bg-amd-card`, `border-amd-border`, `text-amd-text`, hỗ trợ `theme-retro`); hợp nhất 4 KPI cốt lõi, biểu đồ sóng công suất realtime, biểu đồ donut phân bổ linh kiện, biểu đồ cột xếp chồng 24/7 (theo ngày/tháng) và biểu đồ thanh ngang theo game/phiên chơi kèm tooltip/pin Inspector giữ nguyên toàn bộ thông số.
  - **Live FPS & Hardware Overlay + Hệ thống đo công suất & tiền điện 24/7 (`src/shared/power.ts`, `src/main/power/*`, `src/main/overlay-window.ts`, `OverlayView.tsx`, `SettingsModal.tsx`, `worker/migrations/0029_power_pricing_and_monitors.sql`, `worker/src/routes/power.ts`, `admin-web/src/components/PowerPricingPanel.tsx`)**: đo VGA + CPU + Màn hình kèm hiệu suất PSU, giá điện 2 lớp EVN/Server + cá nhân, 3 bố cục overlay, độ đậm nền `0%–100%` (trong suốt hoàn toàn khi về 0%), áp dụng tức thì không cần bấm Lưu (`updateOverlayLive`), và quản trị giá điện trên Web Admin.
  - **Tối ưu tài nguyên Phase 1 & 2 (`window-lifecycle.ts`, `ThemeBackdrop.tsx`, `gaming-quiet-mode.ts`, `overlay-window.ts`, `power-service.ts`, `cpu-power.ts`, `gpu-power.ts`, `monitor-power.ts`)**: Lazy Window / Destroy-to-Tray, đóng băng hiệu ứng nền & CSS animation khi chơi game, Gaming Quiet Mode giảm tải polling & hạ priority process, tự hủy cửa sổ Overlay sau 5s ẩn, giãn chu kỳ đo công suất `1s -> 3s` khi ẩn và backoff LHM/nvidia-smi/DDC-CI.
  - **Tự động cập nhật trong nền (`background-updater.ts`, `updater.ts`, `main.ts`)**: tự cài đặt bản cập nhật khi app ẩn xuống tray, rảnh việc và thư mục cài đặt ghi được không cần UAC, khởi động lại ẩn vào system tray.
  - **Sửa lỗi & nâng trải nghiệm (`Navbar.tsx`, `AuthBadge.tsx`, `completion-reminder.ts`, `CompletionReminderBanner.tsx`, `fps-monitor.ts`, `resources/register-fps-task.ps1`, `build/installer.nsh`, `discord-detectable.ts`, `tracker.ts`, `now-playing.ts`)**: chuyển menu `Công cụ` vào Avatar dropdown mở rộng ô tìm kiếm Navbar; tự tạm dừng game `playing -> paused` sau 14 ngày không mở và auto-resume khi chơi lại; tách banner nhắc game Online vs Offline/Hybrid; sửa triệt để lỗi hiện banner nhắc `GameVaultFPS` mỗi lần mở app; chặn nhận nhầm tiến trình CLI/runtime (`sh.exe`, `ninja.exe`, `git.exe`, `java.exe`, `node.exe`, `python.exe`...); sửa lỗi treo `Online` khi đăng xuất/đổi nick/sleep & nâng nhạy Đang chơi 3s; gắn tên miền `gametracking.id.vn` / `api.gametracking.id.vn` & siết CORS/JWT/proxy auth/payload limit cho Worker + `status-worker`.
  - **Nâng `version` `1.0.36` → `1.0.37` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/renderer/components/PowerStatsView.tsx`, `src/renderer/components/power/power-chart-utils.ts` (mới), `src/renderer/components/OverlayView.tsx` (mới), `src/renderer/components/Navbar.tsx`, `src/renderer/components/AuthBadge.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/CompletionReminderBanner.tsx`, `src/renderer/components/ThemeBackdrop.tsx`, `src/renderer/App.tsx`, `src/renderer/index.css`, `src/renderer/main.tsx`, `src/renderer/community/client.ts`
- `src/shared/power.ts` (mới), `src/shared/monitor-presets.ts` (mới), `src/shared/cpu-tdp-presets.ts` (mới), `src/shared/changelog.ts`, `src/shared/completion-reminder.ts`, `src/shared/types.ts`
- `src/main/power/*` (mới), `src/main/overlay-window.ts` (mới), `src/main/window-lifecycle.ts` (mới), `src/main/gaming-quiet-mode.ts` (mới), `src/main/background-updater.ts` (mới), `src/main/main.ts`, `src/main/db.ts`, `src/main/tracker.ts`, `src/main/discord-detectable.ts`, `src/main/fps-monitor.ts`, `src/main/presentmon.ts`, `src/main/now-playing.ts`, `src/main/updater.ts`, `src/main/settings.ts`, `src/main/account-library.ts`, `src/main/auth.ts`, `src/main/cloud-db.ts`, `src/main/renderer-security.ts`, `src/preload/preload.ts`
- `worker/migrations/0029_power_pricing_and_monitors.sql` (mới), `worker/src/routes/power.ts` (mới), `worker/schema.sql`, `worker/src/index.ts`, `worker/src/auth.ts`, `worker/src/utils.ts`, `worker/src/request-limits.ts`, `worker/src/routes/*.ts`, `wrangler.toml`
- `admin-web/src/components/PowerPricingPanel.tsx` (mới), `admin-web/src/App.tsx`, `admin-web/src/api.ts`, `admin-web/src/components/LoginView.tsx`
- `status-worker/bundle_worker.cjs`, `status-worker/index.js`, `status-worker/pages/*.html`
- `build/installer.nsh` (mới), `resources/register-fps-task.ps1` (mới), `scripts/probe-power-hardware.mjs` (mới), `.gitignore`, `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`
- `tests/*` (các bộ test cho power, overlay, window-lifecycle, theme-backdrop, gaming-quiet-mode, background-updater, fps-monitor, tracker, completion-reminder, worker-power, worker-public-hardening, status-worker...)

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/power-ui.test.js tests/power-calculations.test.js tests/power-db.test.js tests/power-monitor-edid.test.js tests/overlay-config.test.js tests/power-overlay-optimization.test.js tests/power-challenger.test.js tests/worker-power.test.js tests/worker-power-challenger.test.js tests/window-lifecycle.test.js tests/theme-backdrop-freeze.test.js tests/gaming-quiet-mode.test.js tests/background-updater.test.js tests/fps-monitor.test.js tests/tracker.test.js tests/completion-reminder.test.js tests/now-playing-publisher.test.js tests/worker-public-hardening.test.js tests/status-worker.test.js tests/renderer-security.test.js`: PASS (**221/221** pass, `63` suites, `0` fail).
- `node scripts/build.js` & `npx vite build --target esnext --minify false`: PASS (exit 0; đã xóa `dist-electron/cloud-config.json`).
- Cloudflare kiểm tra live:
  - `game-vault-worker` (Version ID `3bfca624-683b-464b-a68f-2133b0be654c`, deploy `2026-12-08 17:06+07:00`) đã chạy code mới nhất; D1 `game-vault-d1` còn `0` migration chờ (`0029` đã áp dụng); đủ 5 secrets (`CF_API_TOKEN`, `PROXY_AUTH_SECRET`, `SESSION_SECRET`, `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`).
  - `muddy-paper-5770` (`gametracking.id.vn`) đang chạy bản deploy `2026-12-08 14:16+07:00`; kiểm tra live `https://api.gametracking.id.vn/health`, `/api/power/pricing`, `https://gametracking.id.vn/admin/`, `/community/` đều trả HTTP `200`.

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.37` để kích hoạt `.github/workflows/release.yml` (tự động build & publish bản cài đặt Windows auto-update lên GitHub Releases). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.37` hoàn tất phát hành.

## [2026-12-08 11:45] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.36` — Đang chơi thời gian thực qua WebSocket, nhắc Đã phá đảo / Drop (≥10h & ≥7 ngày), Preview/Kéo ảnh Google Drive theo game, D1 Image Sharding (`IMAGE_DB_1..3`) & Sửa kẹt `No Cover`**:
  - **Mục "Đang chơi" (Now Playing) thời gian thực qua WebSocket & Quyền riêng tư (`src/shared/community-live.ts`, `src/shared/types.ts`, `worker/src/community-live.ts`, `worker/src/routes/community.ts`, `worker/src/routes/users.ts`, `src/main/now-playing.ts`, `src/main/settings.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/community/live-feed.ts`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/community.css`, `admin-web/src/*`)**:
    - Mở rộng Durable Object `CommunityLive` lưu `nowPlaying` trên DO storage (0 D1 writes, tự hết hạn qua `alarm()` sau 25 phút), thêm `GET/PUT/DELETE /api/community/now-playing`, lọc `isNonGameEntry`, ẩn người bị block, và xóa khi xóa tài khoản.
    - Thêm `NowPlayingPublisher` (debounce 15s, gia hạn 15 phút khi đang chơi, clear ngay khi tắt game/thoát app/đổi tài khoản/tắt setting) và nút toggle **"Chia sẻ game đang chơi trên Cộng đồng"** (mặc định BẬT).
    - Hiển thị mục **Đang chơi** thời gian thực trên cả tab Cộng đồng (`CommunityHub.tsx`) và Web Admin (`/admin/` với `NowPlayingPanel.tsx` + `UsersPanel.tsx`).
  - **Cơ chế nhắc Đã phá đảo / Đánh dấu Drop 1 chạm (`src/shared/completion-reminder.ts`, `src/renderer/components/CompletionReminderBanner.tsx`, `src/renderer/App.tsx`, `src/renderer/components/FeatureTourOverlay.tsx`)**:
    - Phát hiện game `playing`/`paused` có `playtime_minutes >= 600` (≥10 giờ) và `last_played_at >= 7 ngày`, hiện banner 1 chạm (`Đã phá đảo`, `Đánh dấu Drop`, `Chi tiết`, `Để sau 7 ngày` lưu snooze theo tài khoản).
  - **Gộp các thay đổi đã hoàn thiện từ `PENDING_PUSH.md`**:
    - Chia đều ảnh sang `IMAGE_DB_1..3` (`worker/image-shard-schema.sql`, `worker/src/routes/images.ts`, `server-status.ts`, `ServerStatusPanel.tsx`).
    - Kéo & xem preview ảnh/video Google Drive theo từng game (`src/main/drive.ts`, `src/main/protocol.ts`, `SyncModal.tsx`, `GameDetail.tsx`, `Lightbox.tsx`, `VideoPlayer.tsx`).
    - Sửa lỗi kẹt `No Cover` & giữ URL bìa Steam có hash (`src/renderer/community/GameHub.tsx`, `client.ts`, `src/main/covers.ts`, `src/main/wishlist.ts`, `worker/src/routes/discovery.ts`).
  - **Nâng `version` `1.0.35` → `1.0.36` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/shared/community-live.ts`, `src/shared/completion-reminder.ts` (mới), `src/shared/changelog.ts`, `src/shared/types.ts`, `src/shared/community.ts`
- `worker/src/community-live.ts`, `worker/src/routes/community.ts`, `worker/src/routes/users.ts`, `worker/src/routes/images.ts`, `worker/src/routes/covers.ts`, `worker/src/routes/discovery.ts`, `worker/src/routes/reviews.ts`, `worker/src/routes/server-status.ts`, `worker/src/types.ts`, `worker/image-shard-schema.sql`, `wrangler.toml`
- `src/main/now-playing.ts` (mới), `src/main/settings.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/main/drive.ts`, `src/main/media.ts`, `src/main/protocol.ts`, `src/main/covers.ts`, `src/main/wishlist.ts`, `src/preload/preload.ts`
- `src/renderer/components/CompletionReminderBanner.tsx` (mới), `src/renderer/App.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/FeatureTourOverlay.tsx`, `src/renderer/components/SyncModal.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/components/Lightbox.tsx`, `src/renderer/components/VideoPlayer.tsx`
- `src/renderer/community/live-feed.ts`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/GameHub.tsx`, `src/renderer/community/ScreenshotShare.tsx`, `src/renderer/community/client.ts`, `src/renderer/community/community.css`
- `admin-web/src/App.tsx`, `admin-web/src/api.ts`, `admin-web/src/components/NowPlayingPanel.tsx` (mới), `admin-web/src/components/UsersPanel.tsx`, `admin-web/src/components/ServerStatusPanel.tsx`
- `tests/completion-reminder.test.js` (mới), `tests/worker-now-playing.test.js` (mới), `tests/now-playing-publisher.test.js` (mới), `tests/worker-image-sharding.test.js` (mới), `tests/community-live-client.test.js`, `tests/settings.test.js`, `tests/drive-media.test.js`, `tests/wishlist.test.js`, `tests/community.test.js`
- `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/completion-reminder.test.js tests/worker-now-playing.test.js tests/now-playing-publisher.test.js tests/community-live-client.test.js tests/settings.test.js tests/worker-image-sharding.test.js tests/drive-media.test.js tests/wishlist.test.js tests/community.test.js tests/account-deletion.test.js`: PASS (`104/104` pass, `0` fail).
- `npm run build:admin` + `npx vite build --config community-web/vite.config.ts --target esnext --minify false` + `node scripts/build.js` + `npx vite build --target esnext --minify false`: PASS.
- Cloudflare Worker `game-vault-worker`: đã deploy sẵn lên `https://game-vault-worker.gamevault-son.workers.dev` (Version ID `00a94568-c2c6-4cb8-864a-c64d12fda74d`).

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.36` để kích hoạt `.github/workflows/release.yml` (tự động build & publish bản cài đặt Windows auto-update lên GitHub Releases). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.36` hoàn tất phát hành.

## [2026-12-07 10:43] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.35` — Chặn triệt để tiến trình không phải game (anti-cheat, bootstrapper, crash reporter, launcher crack), tự dọn mục rác, tự sửa ảnh bìa Steam placeholder qua IGDB & dọn D1**:
  - **Chặn tiến trình phụ trợ / rác không phải game với 0% bắt nhầm game thật (`src/shared/non-game-filter.ts`, `src/main/tracker.ts`, `src/main/importer.ts`, `worker/src/routes/library.ts`, `worker/src/routes/covers.ts`)**:
    - Tạo bộ lọc dùng chung (`NON_GAME_TITLE_REGEX`, `BLOCKED_NON_GAME_KEYS`, `isNonGameTitle`, `isNonGameKey`, `isNonGameEntry`) chặn `Easy Anti-Cheat*`, `BattlEye*`, `Riot Vanguard*`, `Ubisoft Anti-Cheat*`, `BootstrapPackagedGame`, `nwjs`, `Crash reporting*` / `BsSndRpt*` / `CrashReportClient*` / `UnityCrashHandler*` / `UnrealCrashReporter*` / `BugSplat*`, `*LinkNeverDie*`, `__Start game + create shortcut`, Office/Media; bỏ qua mọi mục có `steamId` hợp lệ và bảo vệ các game thật (`Crash Bandicoot`, `Crashlands`, `Delta Force Client`, `Fortnite`, `VALORANT`, `クロネのとなり`).
    - Cập nhật `importer.ts` để `nw.exe` có `FileDescription = "nwjs"` tự lấy tên thư mục game (vd. `D:\Games\Omori\nw.exe` -> `Omori`); `tracker.ts` chặn thêm `start_protected_game.exe`, `*_eac_eos.exe`, `BsSndRpt*`, `CrashReportClient*`, `BootstrapPackagedGame.exe`, `*LinkNeverDie*` và cập nhật `cleanupNonGameEntries()` tự dọn rác local mà không ghi đè `exe_name` của các mục khớp theo tiêu đề (như `nwjs`/`nw.exe`) vào `deleted_games`.
    - Chặn từ phía Worker trên `/api/library/sync`, `/api/covers/cache`, `/api/admin/covers/discover` để máy dùng bản cũ không đẩy ngược rác lên Cloud.
  - **Sửa ảnh bìa Steam thiếu/placeholder qua IGDB & cập nhật Admin/GameCard (`src/main/covers.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/renderer/components/GameCard.tsx`, `worker/src/index.ts`, `worker/src/request-limits.ts`, `worker/src/routes/covers.ts`, `admin-web/src/*`)**:
    - Thêm `GET /api/covers/igdb-fallback` + `lookupCloudIgdbCover()` giúp `autoEnrichAllGameCovers(..., { includeRepaired: true })` tự thay thế ảnh Steam placeholder `<6KB` bằng ảnh IGDB; thêm nút sửa nhanh từng game và luồng batch-ingest mới trên `admin-web`; reset `imageError` trong `GameCard.tsx` khi `coverSrc` đổi.
  - **Nâng `version` `1.0.34` -> `1.0.35` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.**

### File chính đã thay đổi
- `src/shared/non-game-filter.ts` (mới), `src/shared/changelog.ts`
- `src/main/tracker.ts`, `src/main/importer.ts`, `src/main/covers.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`
- `src/renderer/components/GameCard.tsx`
- `worker/src/index.ts`, `worker/src/request-limits.ts`, `worker/src/routes/library.ts`, `worker/src/routes/covers.ts`
- `admin-web/src/App.tsx`, `admin-web/src/api.ts`, `admin-web/src/components/CoverEditorPanel.tsx`
- `tests/tracker.test.js`, `tests/library-sync.test.js`, `tests/cloud-covers.test.js`, `tests/media.test.js`
- `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `node scripts/build.js` + `npx vite build --target esnext --minify false` (và xóa `dist-electron/cloud-config.json`, `dist-electron/*.map`): PASS
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/tracker.test.js tests/importer.test.js tests/local-game-scanner.test.js tests/library-sync.test.js tests/cloud-covers.test.js tests/media.test.js tests/monthly-rankings.test.js tests/worker-public-hardening.test.js`: PASS (`160/162` pass, `2` skipped, `0` fail)
- Cloudflare Worker `game-vault-worker`: đã deploy sẵn lên `https://game-vault-worker.gamevault-son.workers.dev` (Version ID `07abb991-c734-4097-89d5-76f22daa43bf`, build `community-web` với `--target esnext --minify false`).
- D1 `game-vault-d1`: đã dọn sạch 12 key rác (`community_library`: 3, `user_sessions`: 15, `user_library`: 12, `game_covers`: 9, `game_metadata`: 10; xác nhận còn `0` dòng rác).

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.35` để kích hoạt `.github/workflows/release.yml` (tự động build & publish bản cài đặt Windows auto-update lên GitHub Releases). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.35` hoàn tất phát hành.

## [2026-12-05 13:45] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Thiết kế lại `/community/` thành trang Mạng xã hội Cộng đồng đồng bộ UI với `gametracking.id.vn` (xem trực tiếp, đăng bài trên App)**:
  - Gỡ bỏ hero/tính năng/thư viện ảnh landing trùng lặp khỏi `community-web/src/` (thay `LandingHeader.tsx` bằng `CommunityHeader.tsx`, cập nhật `index.html`, `i18n.ts`, `main.tsx`, `index.css`).
  - Dùng chung header/footer GameVault PRO (`#0c0e13`, `#13161f`, `#ff2a44`, font `Inter`, mobile nav, `VI/EN` switcher) đồng bộ với `https://gametracking.id.vn/`, hiển thị trực tiếp bảng tin bài viết, ảnh game, bình luận, đánh giá, Top game, Game tháng này, Top người chơi và hồ sơ công khai ngay trên web.
  - Thêm chế độ `webReadOnly` (mặc định `false`, không ảnh hưởng app Electron) trong `src/renderer/community/CommunityHub.tsx`, `GameHub.tsx` và `PostCard.tsx`: ẩn các nút cần đăng nhập (`Đã lưu`, `Đang theo dõi`, `Lưu`, tab Hồ sơ/Thông báo/Cửa hàng), bỏ nút đăng nhập trùng bên trong, giữ các bộ lọc công khai và hiển thị modal hướng dẫn dùng/tải ứng dụng GameVault Windows (`/api/download/latest`) khi bấm đăng bài, thả tim, bình luận, theo dõi hay đánh giá.

### File chính đã thay đổi
- `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/GameHub.tsx`, `src/renderer/community/PostCard.tsx`
- `community-web/index.html`, `community-web/src/CommunityHeader.tsx`, `community-web/src/i18n.ts`, `community-web/src/main.tsx`, `community-web/src/index.css` (xóa `community-web/src/LandingHeader.tsx`)
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build:admin` + `npx vite build --config community-web/vite.config.ts --target esnext --minify false` + `node scripts/build.js` + `npx vite build --target esnext --minify false`: PASS
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/community.test.js tests/worker-public-hardening.test.js tests/status-worker.test.js`: PASS (59/59)
- `npx wrangler deploy`: PASS lên `https://game-vault-worker.gamevault-son.workers.dev` (Version ID `a51fbd2a-1781-4ab9-814b-ec577056cb50`)
- Live check `curl.exe`: `/community/` HTTP `200 OK` (bundle `index-BJo5kcpV.js`), `/community/screenshots/library.jpg` HTTP `200 OK`, `/api/community/posts?limit=2` HTTP `200 OK`

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên `origin/main` (không tạo tag `v*` mới vì thay đổi chỉ dành cho web).

## [2026-12-05 13:38] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.34` — Chống tự logout Google OAuth, đồng nhất UI `gametracking.id.vn`, Privacy/Terms chuẩn codebase & pháp luật, tự xóa tài khoản (`DELETE /api/users/me`)**:
  - **Chống tự đăng xuất & cải thiện UX OAuth (`src/main/auth.ts`, `src/main/secure-storage.ts`, `src/main/cloud-db.ts`, `src/main/bugs.ts`, `src/main/logger.ts`, `src/main/main.ts`, `worker/src/auth.ts`, `worker/src/index.ts`, `worker/src/request-limits.ts`)**:
    - Tăng TTL JWT phiên Worker từ `7` ngày lên `30` ngày (`SESSION_TTL_SECONDS`) và bổ sung `POST /api/auth/refresh` (sliding session 0 D1 writes, rate-limit `LOGIN_RATE_LIMITER`, `Cache-Control: no-store`).
    - Thêm `refreshWorkerSession()` & `maybeRefreshSessionInBackground()` tự gia hạn phiên còn dưới 15 ngày (khi khởi động, wake/resume, và mỗi 12h); thêm single-flight lock chống race condition cho `getValidSessionToken()` / `getValidGoogleAccessToken()`, tạo tên file `.tmp.<pid>.<hex>` duy nhất trong `writePrivateFileAtomic()`, và tự retry 1 lần với `forceRefresh: true` khi gặp HTTP `401` trong `apiFetch()`, `bugs.ts`, `logger.ts`.
    - Bật/focus cửa sổ GameVault (`showMainWindow()`) khi nhận OAuth `/callback` và khi `auth:login` xong; dùng `history.replaceState` xóa query params trên trình duyệt và bỏ dòng đếm ngược tự đóng tab.
  - **Đồng nhất UI `https://gametracking.id.vn/` + Privacy/Terms chuẩn codebase/pháp luật + Tự xóa tài khoản (`status-worker/pages/*`, `status-worker/bundle_worker.cjs`, `status-worker/index.js`, `worker/src/routes/users.ts`, `worker/src/index.ts`, `community-web/src/*`)**:
    - Đồng nhất thiết kế GameVault PRO (`#0c0e13`, sticky header, mobile nav, `VI/EN` switcher `#btn-lang-vi`, footer thống nhất) cho `/`, `/privacy`, `/terms`, `/dashboard` (và `/profile`), giữ `LANDING_REBUILD` (`gv-rebuild-controls`) ở `/` và thêm header bảo mật (`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options`).
    - Viết lại `/privacy` và `/terms` song ngữ VI/EN đúng 100% theo mã nguồn (Google OAuth + Drive `drive.file`/`drive.appdata`, IGDB, Gemini BYOK, Cloudflare D1/R2, dữ liệu phần cứng/`GameVaultFPS`, logs) và tuân thủ Nghị định 13/2023/NĐ-CP cùng Google Limited Use.
    - Thêm `DELETE /api/users/me` (`handleDeleteAccount`, yêu cầu `authenticate`, `ACCOUNT_WRITE_RATE_LIMITER`, `{ confirm: "DELETE" }`) xóa sạch R2 `community/${key}`, D1 (xóa `ratings` trước `community_rating_history` do trigger `monthly_rating_delete`, cùng các bảng phụ nếu có), và gắn UI `#delete-account` / `#delete-modal` trên `/dashboard` (cũng cập nhật link footer Community Web).
  - Nâng `version` `1.0.33` -> `1.0.34` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/main/auth.ts`, `src/main/bugs.ts`, `src/main/cloud-db.ts`, `src/main/logger.ts`, `src/main/main.ts`, `src/main/secure-storage.ts`, `src/shared/changelog.ts`
- `worker/src/auth.ts`, `worker/src/index.ts`, `worker/src/request-limits.ts`, `worker/src/routes/users.ts`
- `community-web/src/i18n.ts`, `community-web/src/index.css`, `community-web/src/main.tsx`
- `status-worker/bundle_worker.cjs`, `status-worker/index.js`, `status-worker/pages/index.html`, `status-worker/pages/privacy.html`, `status-worker/pages/terms.html`
- `tests/auth.test.js`, `tests/cloud-db.test.js`, `tests/worker-auth.test.js`, `tests/account-deletion.test.js`, `tests/status-worker.test.js`
- `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `node scripts/build.js` + `npx vite build --target esnext --minify false`: PASS (dùng `--target esnext --minify false` do lỗi khóa `D:\Temp` `esbuild` cục bộ trên `CNTT-PM6`)
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/auth.test.js tests/cloud-db.test.js tests/worker-auth.test.js tests/account-deletion.test.js tests/worker-public-hardening.test.js tests/status-worker.test.js`: PASS (73/73)
- `game-vault-worker` (account `56aee61715618184fb5702ec502aa333`): đã deploy sẵn `https://game-vault-worker.gamevault-son.workers.dev` (Version ID `8fd3ece2-f06d-4585-b488-052dd19a0f9d`)
- `muddy-paper-5770` (`https://gametracking.id.vn/`, account `7b7f41e24c4ae11a418a9629fe7fd636`): đã deploy sẵn (`modified_on: 2026-12-05T05:08:45.424675Z`) + verified HTTP 200 & markers bằng `curl.exe`

### Bàn giao cho máy kia (Notes / Next)
- Đã push `main` và tag `v1.0.34` để kích hoạt `.github/workflows/release.yml` (tự động build & publish bản cài đặt Windows lên GitHub Releases). Kiểm tra tab Actions/Releases trên GitHub để xác nhận bản `v1.0.34` hoàn tất phát hành.
- Trên Google Cloud Console: chuyển OAuth Consent Screen từ `Testing` sang `In production` (Publish App) khi sẵn sàng để `refresh_token` Google Drive không bị hủy sau 7 ngày.

## [2026-12-05 11:14] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.33` — Sửa lỗi icon Electron trên thanh tác vụ Windows & sửa lỗi đăng trùng bài Cộng đồng đầu tiên trong ngày**:
  - Sửa lỗi Windows taskbar và shortcut hiển thị icon Electron mặc định (`src/main/settings.ts`, `src/main/main.ts`, `tests/settings.test.js`):
    - Thêm `repairWindowsAppShortcuts()` (chạy khi khởi động bản packaged trước `createWindow()` và sau `toggleAppStartup`) để xóa `Start Menu\Programs\Electron.lnk` cũ chiếm `AppUserModelID = com.gamevault.app`, cập nhật `Start Menu\Programs\GameVault.lnk` sang `com.gamevault.app` + icon `GameVault.exe`, và sửa `Startup\GameVault.lnk` khỏi đường dẫn icon trong `app.asar` sang `GameVault.exe`.
    - Đổi `getAppStartupLaunchInfo()` bản packaged dùng `iconPath: exePath` thay vì path bên trong `app.asar`; thêm `resolveAppIcon()` nạp qua `nativeImage` và gọi `mainWindow.setIcon(appIcon)` trên Windows.
  - Sửa lỗi đăng bài Cộng đồng đầu tiên trong ngày báo lỗi `409` dù đã lưu bài (gây đăng trùng 2 bài khi bấm lại) và deploy Cloudflare Worker (`worker/src/routes/community.ts`, `src/renderer/community/PostComposer.tsx`, `tests/community.test.js`):
    - Đổi kiểm tra sau `env.DB.batch(stmts)` ở `POST /api/community/posts` từ `meta.changes !== 1` thành `(result[0].meta?.changes ?? 0) < 1` (vì D1 tính cả dòng ghi vào `shop_ledger` từ trigger `shop_post_reward`).
    - Thêm `submittingRef` chống gửi trùng và chỉ auto-retry `409` khi có đính kèm ảnh (`keys.length > 0`).
  - Nâng `version` `1.0.32` -> `1.0.33` trong `package.json`, `package-lock.json`, cập nhật `src/shared/changelog.ts`, và làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/main/settings.ts`, `src/main/main.ts`, `src/renderer/community/PostComposer.tsx`, `src/shared/changelog.ts`
- `worker/src/routes/community.ts`
- `tests/settings.test.js`, `tests/community.test.js`
- `package.json`, `package-lock.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS
- `tests/settings.test.js` + `tests/community.test.js`: PASS (57/57)
- `node scripts/build.js` + `npx vite build --target esnext --minify false`: PASS (dùng `--target esnext --minify false` do lỗi khóa file tạm `esbuild` trên `D:\Temp` máy `CNTT-PM6`)
- `npm test`: 671 pass, 4 skipped, 1 fail cục bộ (`tests/security.test.js:35` do lỗi `esbuild`: `The service was stopped` trên `CNTT-PM6`)
- `npm run deploy:worker` (`game-vault-worker` + `admin-web` + `community-web` với `--target esnext --minify false` cho `community-web`): PASS (Version ID `a8ed730c-6578-472f-b710-a17d8ef3c626` trên `https://game-vault-worker.gamevault-son.workers.dev`)

### Bàn giao cho máy kia (Notes / Next)
- Đã deploy Worker và push `main` + tag `v1.0.33` để GitHub Actions (`.github/workflows/release.yml`) build & phát hành bản cài đặt Windows auto-update.

## [2026-12-04 21:27] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Release `v1.0.32` — Sửa triệt để đo FPS tự động & chia sẻ FPS công khai cho mọi máy + theo dõi song song nhiều game**:
  - Sửa lỗi đăng ký Scheduled Task `GameVaultFPS` qua UAC và chạy `PresentMon.exe` trên máy Windows có tên người dùng chứa khoảng trắng hoặc tiếng Việt có dấu (`buildElevatedSetupEncodedCommand` UTF-16LE `-EncodedCommand` & UTF-8 BOM cho `fps-task-setup.ps1` trong `src/main/fps-monitor.ts`; `Encode-PsCommand` trong `resources/fps-helper.ps1`; ưu tiên `process.resourcesPath` và dùng `import.meta.url` fallback khi không có `__dirname`).
  - Chống race condition khi tải `PresentMon.exe` song song bằng `inFlightDownload` và file `.tmp` theo PID/timestamp (`src/main/presentmon.ts`).
  - Thêm migration một lần `applyDefaultFpsPublicSharing()` (`fps_public_default_v1` trong `src/main/settings.ts`, gọi ở startup & `changeAccount()` trong `src/main/main.ts`) để tự bật `fps_auto_capture_enabled` và `fps_auto_share_enabled` cho tài khoản cũ nâng cấp, đồng thời tăng `maxUploads` mặc định lên `15` (`src/main/cloud-db.ts`, `src/main/main.ts`).
  - Thêm banner nhắc kích hoạt đo FPS 1 chạm ngay trên giao diện chính (`src/renderer/App.tsx`) khi Windows chưa cài hoặc task bị stale, tự gọi `setupFpsCapture()`, bật chia sẻ công khai và đồng bộ ngay các phiên FPS hiện có.
  - Tăng giới hạn body cho `POST /api/community/games/:gameKey/performance` từ `16 KB` lên `200 KB` (`worker/src/community-common.ts`, `worker/src/routes/discovery.ts`) để không bị `413` khi gửi kèm `configFiles`.
  - Gộp sẵn tính năng theo dõi song song nhiều game đang chạy cùng lúc (`src/main/tracker.ts`, `src/main/save-manager.ts`, `src/main/main.ts`, `src/renderer/App.tsx`, `Navbar.tsx`, `GameRowSection.tsx`, `TimelineView.tsx`, `src/shared/types.ts`).
  - Nâng `version` `1.0.31` -> `1.0.32` trong `package.json`, `package-lock.json` và cập nhật `src/shared/changelog.ts`.

### File chính đã thay đổi
- `src/main/fps-monitor.ts`, `src/main/presentmon.ts`, `src/main/settings.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/main/tracker.ts`, `src/main/save-manager.ts`, `resources/fps-helper.ps1`
- `src/renderer/App.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/components/GameRowSection.tsx`, `src/renderer/components/TimelineView.tsx`, `src/shared/types.ts`, `src/shared/changelog.ts`
- `worker/src/community-common.ts`, `worker/src/routes/discovery.ts`
- `tests/fps-monitor.test.js`, `tests/settings.test.js`, `tests/community.test.js`, `tests/tracker.test.js`
- `package.json`, `package-lock.json`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS
- `npm run build`: PASS
- `npm test`: PASS (**674/674** tests across 108 suites, 0 failed, 0 skipped)
- `npx wrangler whoami`: Xác nhận đúng tài khoản `56aee61715618184fb5702ec502aa333` (`Son623200@gmail.com's Account`)
- `npm run deploy:worker`: PASS (Version ID `50d6c37f-87a2-4eaa-abf7-7cbceed76281` trên `https://game-vault-worker.gamevault-son.workers.dev`)

### Bàn giao cho máy kia (Notes / Next)
- Đã deploy Worker và push commit + tag `v1.0.32` lên `origin/main` để GitHub Actions (`.github/workflows/release.yml`) build & phát hành bản cài đặt Windows auto-update.

<!-- LATEST_FIRST -->
## [2026-12-14 14:35] — Máy: CNTT-PM6 — Branch: dev → main (v1.0.48)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.48** (mở lại Cửa hàng, bộ Theme **Phantom Blade Zero**, mã mời nhận xu, xem thử theme 10s trên app thật & thống kê điện năng theo kỳ):
  - **Bộ Theme Phantom Blade Zero (`phantom-blade-zero`)**: thêm bộ trang bị gồm nền video động (`theme-phantom-blade-zero`, 400 xu), khung avatar (`frame.png` với `frameInset: -17.5%`), banner, 3 avatar (`avatar.webp`, `avatar-2.webp`, `avatar-3.webp`), font bundled, hiệu ứng giấy xé nhám (`phantom-blade-zero.css`, `paper-selection.ts`), skill `.agents/skills/gamevault-theme` và tài liệu `docs/THEME_CREATION_GUIDE.md`.
  - **Cửa hàng, Nhiệm vụ & Mã mời (`0034`, `0035`, `0036`)**: mở lại Cửa hàng (`enabled = 1`), bổ sung nhiệm vụ cày xu (`ShopMissions.tsx`, `CoinQuestsPopover.tsx`, `worker/src/shop-missions.ts`) và cơ chế mời bạn nhận xu (+400/+200 xu) qua deep link (`ShopReferrals.tsx`, `ReferralReviews.tsx`, `src/main/invite-link.ts`, `worker/src/routes/referrals.ts`, `status-worker/pages/invite.html`).
  - **Xem thử theme trên màn hình chính (10s)**: cho phép thử trực tiếp theme lên giao diện app thật kèm đếm ngược 10 giây và tự động hoàn nguyên (`ShopView.tsx`, `shop-theme.ts`, `App.tsx`).
  - **Thống kê điện năng theo kỳ & tối ưu UI**: lọc `Hôm nay` / `Tháng này` / `Tất cả` trong `PowerStatsView.tsx` (`src/main/db.ts`, `src/shared/power.ts`), cập nhật `ThemeUpdateIntroDialog.tsx` (`v1.0.48`), `changelog.ts`, tối ưu theme `rebirth-tsushima.css` và `ThemeMotionVideo.tsx`.
  - **Deploy & cấp thưởng D1**: đã chạy migration `0034`, `0035`, `0036` trên `game-vault-d1 --remote`, deploy Worker (`c395f3b0-2e32-442b-a996-90dfd054823a`), và cấp sẵn `theme-phantom-blade-zero` cho người chơi Top 1 hiện tại (**PawPaw**, UID `114122668104914476172`).

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `src/shared/shop.ts`, `src/shared/shop-game-sets.json`, `src/shared/referrals.ts`, `src/shared/power.ts`, `src/shared/types.ts`
- `src/main/main.ts`, `src/main/db.ts`, `src/main/cloud-db.ts`, `src/main/invite-link.ts`, `src/preload/preload.ts`
- `src/renderer/App.tsx`, `src/renderer/shop-theme.ts`, `src/renderer/game-themes.css`, `src/renderer/phantom-blade-zero.css`, `src/renderer/rebirth-tsushima.css`, `src/renderer/index.css`, `src/renderer/community/ShopView.tsx`, `src/renderer/community/ShopMissions.tsx`, `src/renderer/community/ShopReferrals.tsx`, `src/renderer/components/ThemeUpdateIntroDialog.tsx`, `src/renderer/components/PowerStatsView.tsx`
- `worker/migrations/0034_shop_missions.sql`, `worker/migrations/0035_shop_referrals.sql`, `worker/migrations/0036_shop_open.sql`, `worker/src/routes/shop.ts`, `worker/src/routes/referrals.ts`, `worker/src/routes/users.ts`, `worker/src/shop-missions.ts`
- `PENDING_PUSH.md`, `PUSH_LOG.md`, `tests/*`, `docs/*`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm test`: 1032/1036 PASS (0 fail, 4 skipped)
- `npm run build`: PASS
- `npx wrangler d1 migrations apply game-vault-d1 --remote -y` & `npm run deploy:worker`: PASS (`c395f3b0-2e32-442b-a996-90dfd054823a`)

### Bàn giao cho máy kia (Notes / Next)
- Đã kích hoạt workflow release GitHub cho `v1.0.48` trên `main`; `PENDING_PUSH.md` đã được làm sạch.

## [2026-12-03 17:27] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Release `v1.0.31` & Deploy Cloudflare Worker / D1**:
  - Phân loại lại game `online`/`hybrid` từ Steam & IGDB (`worker/src/game-metadata.ts`, `worker/src/monthly-rankings.ts`, migrations `0026` & `0028`).
  - Giới hạn tổng giờ chơi hợp lệ (`src/shared/playtime.ts`, `src/main/db.ts`, `GameDetail.tsx`, `worker/src/routes/library.ts`).
  - Phát hiện task `GameVaultFPS` bị stale trỏ nhầm thư mục dữ liệu (`src/main/fps-monitor.ts`, `SettingsModal.tsx`).
  - Bổ sung rate limit, cache xếp hạng công khai và kiểm soát dung lượng upload trên `game-vault-worker` và `status-worker`.
  - Nâng `version` `1.0.30` -> `1.0.31` và thêm changelog tương ứng.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `src/shared/playtime.ts`, `src/shared/types.ts`, `src/shared/community.ts`
- `src/main/db.ts`, `src/main/fps-monitor.ts`, `src/main/performance-context.ts`
- `src/renderer/components/GameDetail.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/BugAndUpdateModal.tsx`, `src/renderer/community/*`
- `worker/src/*`, `worker/migrations/0026_reclassify_online_hybrid.sql`, `worker/migrations/0028_requeue_thin_steam_modes.sql`, `wrangler.toml`
- `status-worker/index.js`, `status-worker/wrangler.toml`, `admin-web/src/components/BugReportsPanel.tsx`, `tests/*`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS
- `npm run build:admin` & `npm run build:community`: PASS (lưu ý `build:community` dùng tạm `target: "esnext", minify: false` lúc deploy do lỗi `esbuild` temp lock trên máy cục bộ, đã revert config sau deploy)
- `npm test`: 659 pass, 4 skipped, 2 fail cục bộ (`tests/security.test.js:35` & `tests/ui.test.js:114` do lỗi `esbuild` temp lock trên máy này)
- D1 migration `0028_requeue_thin_steam_modes.sql` (`--remote`): PASS
- `npx wrangler deploy` (`game-vault-worker` & `status-worker`): PASS

### Bàn giao cho máy kia (Notes / Next)
- Đã deploy Worker, D1 migration và push tag `v1.0.31` lên `main` để GitHub Actions (`.github/workflows/release.yml`) build & phát hành bản cài đặt Windows.

## [2026-12-03 11:52] - Machine: CNTT-PM6 - Branch: main

### Work summary
- Windows auto-start is now on by default: `loadAppSettings` returns
  `appStartupEnabled: true` when nothing is stored, and the new one-time
  `applyDefaultAppStartup()` step re-enables it for existing installs
  (marker `app_startup_default_v1`) and creates the `GameVault.lnk` Startup
  shortcut with `--hidden`, so the app starts in the tray.
- The Settings toggle and the first-run wizard keep working; choosing off
  persists, and the marker stops the app from forcing it back on.
- Bumped `version` `1.0.29` -> `1.0.30` and added the matching changelog
  entry.

### Main changed files
- `src/main/settings.ts`, `src/main/main.ts`, `src/shared/changelog.ts`,
  `tests/settings.test.js`, `package.json`, `package-lock.json`,
  `PUSH_LOG.md`

### Verification
- `npx tsc --noEmit`: PASS
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS
- `npm run build`: PASS (chunk-size warning only)
- `npm test`: PASS (656 tests, 652 pass, 4 skipped, 0 fail)

### Handoff notes for the other machine
- No Worker change; the tag `v1.0.30` releases the desktop app and every
  updated install turns auto-start on once.

## [2026-12-03 11:16] - Machine: CNTT-PM6 - Branch: main

### Work summary
- Release `v1.0.29`: Save Vault Google Drive backup batch (auto-upload after
  session, delta sync, parallel uploads, inline Drive backup list), monthly
  single-player rankings include unrated games, admin moderation queue grouped
  per reported content, and the dev-only taskbar icon fix.
- Bumped `version` `1.0.28` -> `1.0.29` in `package.json` and added the
  matching entry at the top of `src/shared/changelog.ts`.

### Main changed files
- `package.json`, `src/shared/changelog.ts`
- `src/main/main.ts`, `src/main/drive.ts`, `src/main/save-manager.ts`,
  `src/main/cloud-db.ts`, `src/main/db.ts`, `src/main/importer.ts`,
  `src/main/local-game-scanner.ts`, `src/main/tracker.ts`
- `src/preload/preload.ts`, `src/renderer/App.tsx`,
  `src/renderer/components/SaveVaultSection.tsx`,
  `src/renderer/components/ScanReviewModal.tsx`,
  `src/renderer/components/FirstRunSetupModal.tsx`,
  `src/renderer/community/MonthlyRankings.tsx`, `src/shared/types.ts`,
  `src/shared/community.ts`
- `admin-web/src/App.tsx`, `admin-web/src/api.ts`,
  `admin-web/src/components/ModerationPanel.tsx`
- `worker/src/routes/community.ts`, `worker/src/monthly-rankings.ts`,
  `worker/schema.sql`, `worker/migrations/0025_community_moderation_indexes.sql`
- `tests/community.test.js`, `tests/monthly-rankings.test.js`

### Verification
- `npx tsc --noEmit`: PASS
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS
- `npm run build`: PASS (chunk-size warning only)
- `npm test`: PASS (655 tests, 651 pass, 4 skipped, 0 fail)

### Handoff notes for the other machine
- Worker and migration `0025` were already deployed on 2026-12-03; this push
  only releases the desktop app.
- `v1.0.29` tag and the public GitHub release are produced by
  `.github/workflows/release.yml` after the push to `main`; auto-update
  reaches installed users once that run finishes.

## [2026-12-03 10:46] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Upload song song (6 luồng) & bỏ qua file đã có khi đẩy Save Backup lên Google Drive**:
  - Cập nhật `uploadBackupToDrive()` trong `src/main/drive.ts` để quét danh sách thư mục/file hiện có trên Drive (bỏ qua file trùng kích thước đã tải lên trước đó) và upload song song `UPLOAD_CONCURRENCY = 6` luồng thay vì tuần tự từng file.

### File chính đã thay đổi
- `src/main/drive.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- Đã chạy thực tế đẩy nốt 4 game cuối (*Forza Horizon 5*, *Crimson Desert*, *Red Dead Redemption 2*, *FINAL FANTASY VII REBIRTH*): 506 file (~854 MB), **0 lỗi** (tổng cộng toàn bộ 22/22 game mới quét + *The Last of Us Part I* đã lên Drive).

### Bàn giao cho máy kia (Notes / Next)
- Không có (đã đẩy code lên `main`).

## [2026-12-03 10:15] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Quét & Backup Save toàn bộ game offline + giới hạn giữ 1 bản auto-backup + timeout Drive upload**:
  - Thêm `scanAndBackupAllGames()` trong `src/main/save-manager.ts` và IPC `saves:scanAndBackupAll` (`src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`) để tự quét thư mục save cho toàn bộ game offline trong tài khoản (bỏ qua game online & Wishlist), backup và đẩy lên Google Drive.
  - Thêm nút **Quét & Backup Save** trên thanh công cụ Thư viện (`src/renderer/App.tsx`).
  - Giảm `MAX_AUTO_SESSION_BACKUPS` từ `10` xuống `1` trong `src/main/save-manager.ts` để tránh nhân nhiều lần dung lượng với các game save nặng (như *FF7 Rebirth*, *Elden Ring*).
  - Thêm `AbortSignal.timeout(120_000)` cho `uploadFile()` và sắp xếp ưu tiên upload từ bản nhỏ đến lớn trong `syncUnsyncedSaveBackupsToDrive()` (`src/main/drive.ts`).

### File chính đã thay đổi
- `src/main/save-manager.ts`, `src/main/drive.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`, `src/renderer/App.tsx`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/save-manager.test.js`: Pass (21/21).
- `npm run build`: Pass.
- Đã chạy `scanAndBackupAllGames()` trên máy: quét 45 game offline, backup được 23 game (~1.85 GB), đang tiếp tục đẩy nốt lên Google Drive.

### Bàn giao cho máy kia (Notes / Next)
- Không có (đã đẩy code lên `main`).

## [2026-12-03 09:40] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Cải thiện UI Lưu trữ Save (`SaveVaultSection.tsx`) hiển thị trực tiếp bản save Google Drive & trạng thái đồng bộ**:
  - Tự động gọi `listDriveGameBackups()` khi mở tab Save của game, hiển thị rõ số bản trên máy và số bản trên Google Drive ngay ở thanh tiêu đề.
  - Hiển thị trực tiếp các bản save trên Google Drive chưa có trên máy ngay trong Bước 2 kèm nút **Tải về máy** (không cần bấm nút ẩn).
  - Thêm badge `☁️ Đã lên Drive` (dựa trên `drive_synced_at` trong `SaveBackup` hoặc danh sách Drive) và nút có chữ `Đẩy lên Drive` / `Đẩy lại` rõ ràng; làm nổi bật tùy chọn **Chọn thư mục thủ công** ở Bước 1.

### File chính đã thay đổi
- `src/renderer/components/SaveVaultSection.tsx`, `src/shared/types.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` + `dist` built).

### Bàn giao cho máy kia (Notes / Next)
- Không có (đã đẩy code lên `main`).

## [2026-12-03 09:35] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Đồng bộ tất cả thay đổi (Delta Sync Thư viện + Save Game + Media) & bỏ qua game online khi auto-backup save**:
  - Thêm cột `drive_synced_at` vào `save_backups` (`src/main/db.ts`), `getLatestUnsyncedSaveBackups()` chỉ lấy tối đa 1 bản save mới nhất chưa đẩy Drive của mỗi game, và `syncUnsyncedSaveBackupsToDrive()` trong `src/main/drive.ts` (0 request khi đã đồng bộ, không ghi lên D1).
  - Bỏ qua các game online (`t_leagueoflegends`, `t_valorant`, `t_roblox`, `t_fconline`) trong `autoBackupAfterSession()` (`src/main/save-manager.ts`) và `syncUnsyncedSaveBackupsToDrive()`.
  - Cập nhật `SyncModal.tsx` để nút đồng bộ chạy trọn bộ Delta Sync (Cloudflare D1 Library + Google Drive Save Game + Google Drive Media).
- **Chống x2 game, đồng bộ tombstone đã xóa từ Cloud & thêm màn hình xác nhận khi quét game trên máy**:
  - Cập nhật `runSyncLibraryWithCloud()` (`src/main/cloud-db.ts`) lưu `isDeleted` tombstone từ Cloud vào bảng `deleted_games` local ngay cả ở lần kéo đầu trên máy mới.
  - Chuẩn hóa khớp trùng theo danh tính non-Steam (`isSameNonSteamIdentity` trong `src/shared/game-identity.ts`, ví dụ `Liên Minh Huyền Thoại` ↔ `League of Legends`) và hậu tố `- Shortcut` (`Sekiro: Shadows Die Twice` ↔ `sekiro - Shortcut`) trên `local-game-scanner.ts`, `importer.ts` và `tracker.ts`.
  - Tài khoản đã có sẵn game trên Cloud mặc định tắt tự quét trong `FirstRunSetupModal.tsx` / `App.tsx`.
  - Thêm `previewLocalGames()` / `importScannedCandidates()` và `ScanReviewModal.tsx` để hiển thị danh sách game + giờ chơi vừa quét được cho người dùng chọn giữ hoặc bấm **Bỏ qua** (tùy chọn không gợi ý lại).

### File chính đã thay đổi
- `src/main/db.ts`, `src/main/drive.ts`, `src/main/save-manager.ts`, `src/main/cloud-db.ts`, `src/main/local-game-scanner.ts`, `src/main/importer.ts`, `src/main/tracker.ts`, `src/main/main.ts`
- `src/preload/preload.ts`, `src/shared/game-identity.ts`, `src/shared/types.ts`
- `src/renderer/App.tsx`, `src/renderer/components/FirstRunSetupModal.tsx`, `src/renderer/components/SyncModal.tsx`, `src/renderer/components/ScanReviewModal.tsx`
- `tests/local-game-scanner.test.js`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/local-game-scanner.test.js tests/save-manager.test.js tests/importer.test.js tests/tracker.test.js tests/library-sync.test.js`: Pass (84/84).
- `npm run build`: Pass.
- Đã chạy đồng bộ save lên Google Drive cho tài khoản `son6232000@gmail.com`: upload thành công 1 bản backup (`The Last of Us Part I`, 37 file, 76.7 MB, 0 lỗi).

### Bàn giao cho máy kia (Notes / Next)
- Không có (đã đẩy code lên `main`; lưu ý cần build release mới nếu muốn đóng gói cho bản cài đặt Windows).

## [2026-12-03 09:07] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Tự động upload backup save game lên Google Drive (`GameVault/Save Game/<Tên Game>/<slot>`) sau mỗi phiên chơi**:
  - Cập nhật `uploadBackupToDrive()`, `downloadBackupFromDrive()`, `listDriveGameBackups()` trong `src/main/drive.ts` để lưu save game vào thư mục `GameVault/Save Game/<Game>/<slot>` trên Google Drive (vẫn hỗ trợ fallback đọc các bản cũ ở `GameVault/<Game>`).
  - Cập nhật hook sau khi đóng game trong `src/main/main.ts` để sau khi `autoBackupAfterSession()` sao lưu local thành công (game online không có save local sẽ tự bỏ qua), nếu đang đăng nhập Google thì tự động gọi `uploadBackupToDrive(backupRes.backupId)` đẩy lên Drive.

### File chính đã thay đổi
- `src/main/drive.ts`, `src/main/main.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` + `dist` built).

### Bàn giao cho máy kia (Notes / Next)
- Không có (đẩy code lên `main`; lưu ý thay đổi nằm ở desktop app `src/main/`, cần build bản mới nếu phát hành release).

## [2026-12-03 08:41] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Cho phép game chưa có đánh giá vẫn lên bảng xếp hạng Top Chơi đơn**:
  - Cập nhật `getMonthlyRankings()` trong `worker/src/monthly-rankings.ts` bỏ điều kiện bắt buộc `reviewCount > 0` đối với `singlePlayer`; game đã có đánh giá vẫn xếp trước theo điểm trung bình → số lượt đánh giá → tên game, game chưa có đánh giá (`averageScore === null`) xếp sau theo giờ chơi trong tháng → số người chơi → tên game.
  - Cập nhật `MonthlyRankings.tsx` để hiển thị `—` / `chưa đánh giá` và số người chơi cho game chưa có điểm, đồng thời sửa text footer/trạng thái trống.
  - Cập nhật unit tests trong `tests/monthly-rankings.test.js` và deploy Cloudflare Worker (`game-vault-worker`).

### File chính đã thay đổi
- `worker/src/monthly-rankings.ts`, `src/renderer/community/MonthlyRankings.tsx`, `tests/monthly-rankings.test.js`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/monthly-rankings.test.js`: Pass (19/19).
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass.
- `npm run deploy:worker`: Pass.

### Bàn giao cho máy kia (Notes / Next)
- Không có (đã deploy Worker và đẩy code lên `main`).

## [2026-12-02 16:46] — Machine: undefined — Branch: main

### Release
- GameVault v1.0.28 adds threaded comments, optional game tags on posts, game art as a profile banner, and theme selection with the free Neon theme.
- Monthly rankings include earlier eligible ratings. A rating-history migration preserves edit and deletion order when desktop and D1 clocks differ.
- The API Worker configuration pins the production Cloudflare account. Agent guidance maps the API/D1 and domain to their respective accounts.

### Verification and deployment
- Desktop and Worker typechecks, desktop and web builds, and 648 tests passed (4 skipped).
- D1 migrations 0023 and 0024 are applied. Worker version 9c2efd51-99b6-4c67-8dbd-2f6d73a13ee4 passed production health, community, and monthly-ranking checks.
- Tag v1.0.28 starts the Windows installer and auto-update release workflow.

## [2026-12-01 21:58] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Tự động retry khi đăng bài Cộng đồng gặp lỗi `409` (`Selected uploads changed`)**:
  - Cập nhật `src/renderer/community/PostComposer.tsx` để tự động retry 1 lần sau 350ms nếu `POST /posts` trả về lỗi `409` / `Selected uploads changed` trước khi xóa ảnh đã upload.
  - Cập nhật `communityError()` trong `src/renderer/community/client.ts` để hiển thị đúng thông báo `"Xung đột tạm thời khi đăng bài. Vui lòng thử lại."` thay vì báo nhầm mất kết nối.

### File chính đã thay đổi
- `src/renderer/community/PostComposer.tsx`, `src/renderer/community/client.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` + `dist` built).

### Bàn giao cho máy kia (Notes / Next)
- Không có (đẩy code lên `main`, chưa tạo tag release mới).

## [2026-12-01 21:33] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.27` — Sửa lỗi `TypeError: fetch failed` khi Báo lỗi (`bugs:list` / `bugs:submit`) & gửi log**:
  - Sửa `getWorkerBaseUrl(config?)` trong `src/main/auth.ts` để khi `config === undefined` tự động gọi `getCloudConfig()` thay vì fallback về `http://127.0.0.1:8787`, khắc phục lỗi `fetch failed` ở `src/main/bugs.ts` và `src/main/logger.ts`.
  - Bổ sung release notes `1.0.27` trong `src/shared/changelog.ts` (gồm proxy ảnh IGDB, đồng bộ Chỉnh sửa hồ sơ với Cửa hàng và bản sửa lỗi Báo lỗi).

### File chính đã thay đổi
- `src/main/auth.ts`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` + `dist` built).

### Bàn giao cho máy kia (Notes / Next)
- Đã đẩy tag `v1.0.27` để GitHub Actions `.github/workflows/release.yml` build bản cài đặt Windows `v1.0.27`.

## [2026-12-01 19:58] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Fix link tải bộ cài `.exe` trên `https://gametracking.id.vn/` & `community-web`**:
  - Khắc phục lỗi tải về `GameVault-Web-Setup-1.0.0.exe` bị hỏng (`The file or directory is corrupted and unreadable`) do `/downloads/GameVault-Web-Setup-1.0.0.exe` (trong `status-worker`) và `/community/downloads/GameVault-Web-Setup-1.0.0.exe` (trong `community-web/src/LandingHeader.tsx`) không tồn tại nên Worker trả về HTML trang chủ.
  - Thêm route `/downloads/*` trong `status-worker/index.js` (`bundle_worker.cjs`) và `/api/download/latest` trong `worker/src/index.ts` tự động lấy `GameVault-Setup-*.exe` mới nhất từ GitHub Releases (`SonhocCodee/GameVault/releases/latest`) và redirect 302.
  - Đã deploy cả `muddy-paper-5770` (`gametracking.id.vn`) và `game-vault-worker` (`community-web`).

### File chính đã thay đổi
- `status-worker/index.js`, `status-worker/bundle_worker.cjs`
- `worker/src/index.ts`, `community-web/src/LandingHeader.tsx`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npx wrangler deploy` (`status-worker`) & `npm run deploy:worker`: Pass.
- `curl -sI https://gametracking.id.vn/downloads/latest` & `/api/download/latest`: 302 redirect tới `GameVault-Setup-*.exe` trên GitHub Releases.

### Bàn giao cho máy kia (Notes / Next)
- Không có.

## [2026-12-01 17:38] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.27` — Proxy ảnh IGDB toàn app & đồng bộ Chỉnh sửa hồ sơ với Cửa hàng**:
  - **Proxy ảnh IGDB qua Cloudflare Worker (`src/renderer/community/client.ts`, `GameHub.tsx`, `GameCard.tsx`, `GameDetail.tsx`, `Navbar.tsx`)**: Thêm `proxyIgdbImageUrl` tự động chuyển các link `https://images.igdb.com/igdb/image/upload/(t_cover_big_2x|t_cover_big|t_1080p|t_720p)/...jpg` sang `/api/community/igdb-image/...`, khắc phục lỗi mất/đen poster (FC Online, Alan Wake 2...) ở cả Thư viện lẫn Cộng đồng/Bảng xếp hạng khi nhà mạng chặn `images.igdb.com`; bổ sung fallback `requirements.coverUrl` / `No Cover` trong `GameHub.tsx`.
  - **Chỉnh sửa hồ sơ chỉ dùng trang bị Cửa hàng (`src/renderer/community/ProfileEditor.tsx`, `CommunityHub.tsx`, `community.css`)**: Gỡ bỏ 20 icon & 20 nền preset mặc định; thay bằng danh sách trang bị trong Cửa hàng (`Avatar`, `Khung động`, `Nền hồ sơ`, `Tên RGB`) hiển thị trạng thái đã sở hữu hoặc bị khóa kèm giá xu, nhấn vào vật phẩm bị khóa sẽ hiện hộp thoại mua ngay bằng xu (hoặc mở Cửa hàng nếu thiếu xu).
  - Nâng `version` lên `1.0.27` trong `package.json`.

### File chính đã thay đổi
- `src/renderer/community/client.ts`, `src/renderer/community/GameHub.tsx`, `src/renderer/community/ProfileEditor.tsx`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/community.css`
- `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/components/Navbar.tsx`
- `package.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass (646 pass, 0 fail, 4 skipped).
- `npm run deploy:worker`: Đang/đã deploy `admin-web`, `community-web` và Worker.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự động build & phát hành bản cài đặt Windows `v1.0.27` khi push lên `main`.

## [2026-12-01 17:14] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.26` — Ra mắt Cửa hàng GameVault, Nhiệm vụ hằng ngày & Bộ tân thủ Arcade miễn phí**:
  - Thêm bộ trang bị tân thủ miễn phí (`arcade`: `avatar-arcade`, `frame-arcade`, `banner-arcade`, `name-arcade` với `price: 0` trong `src/shared/shop.ts`, tự động có trong tủ đồ và trang bị được ngay với `0 xu` trong `worker/src/routes/shop.ts`).
  - Nâng `version` lên `1.0.26` trong `package.json` và cập nhật `src/shared/changelog.ts` giới thiệu Cửa hàng GameVault, Nhiệm vụ hằng ngày kiếm xu và bộ trang bị Arcade miễn phí.
  - Gộp và đẩy toàn bộ thay đổi tồn đọng từ `PENDING_PUSH.md`: GameVault Shop + daily coin rewards (`0021_gamevault_shop.sql`), live feed (`CommunityLive` Durable Object), tối ưu D1 index (`0019`, `0020`), Admin quota/CF token feedback, Delta Sync cover fallback, xóa đồng nghĩa `game_key`, và multi-cursor swarm rebuild trên landing page.
  - Đã apply migration D1 (`0019`, `0020`, `0021`) lên `game-vault-d1`, deploy Worker (`c9c24989-ccbb-40b0-940b-daf8c5cec9a7`), và bật `shop_config.enabled = 1` trên production.

### File chính đã thay đổi
- `src/shared/shop.ts`, `src/shared/changelog.ts`, `package.json`
- `worker/src/routes/shop.ts`, `worker/migrations/0021_gamevault_shop.sql`, `worker/src/community-live.ts`
- `src/renderer/community/ShopView.tsx`, `src/renderer/community/CommunityHub.tsx`, `tests/shop.test.js`
- `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass (646 pass, 0 fail, 4 skipped).
- `npm run deploy:worker` + `GET /api/community/shop/catalog`: Pass (`enabled: true`).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ build và phát hành bản cài đặt Windows `v1.0.26` theo tag `v1.0.26`.

## [2026-11-30 21:15] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.25` — Sửa lỗi auto-update bị lệch SHA-512 checksum & treo UI ở 100%**:
  - Sửa `.github/workflows/release.yml` chỉ trigger theo tag `v*` (bỏ trigger song song theo branch `main`) và thêm `concurrency` theo `github.ref` để tránh 2 job build chạy đè nhau gây lệch checksum giữa `GameVault-Setup-*.exe` và `latest.yml`.
  - Sửa `src/renderer/App.tsx` để `updateBanner` xử lý trạng thái `error` (hiển thị thông báo lỗi + nút **Thử lại**) và `not-available` thay vì treo ở `100%`.
  - Tăng `version` lên `1.0.25` trong `package.json` và cập nhật `src/shared/changelog.ts`.

### File chính đã thay đổi
- `.github/workflows/release.yml`, `src/renderer/App.tsx`
- `package.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` + `dist` built).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ build 1 job duy nhất cho tag `v1.0.25` (nên không còn lỗi lệch SHA-512 như `v1.0.24`).

## [2026-11-30 20:49] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.24`**: Tăng `version` lên `1.0.24` trong `package.json` và đẩy tag `v1.0.24` để phát hành bản cập nhật (gồm fix Quét tự động, nút Chọn nhiều để xóa, và tắt tự gợi ý đăng bài kèm ảnh).

### File chính đã thay đổi
- `package.json`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- Đã kiểm tra `npx tsc --noEmit` & `npm run build` ở commit trước (`c11ebc9`).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.24`.
## [2026-11-30 20:47] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Cải thiện Quét tự động & Thêm xóa hàng loạt trong Thư viện**:
  - Lọc bỏ app hệ thống/media/Office (`Windows Media Player`, `Microsoft Word/Excel/PowerPoint/...`, `VLC`, `PotPlayer`, `OBS`, `PowerShell`, các `.exe` trong `:\Windows\`) trong `src/main/local-game-scanner.ts`.
  - Thêm chuẩn hóa tên gốc `normalizeBaseTitleKey` (bỏ hậu tố `Edition`, `Retail`, `Demo`, `Open Beta`, `Playtest`, `GOTY`, `Remastered`...) để không tạo bản sao khi game gốc đã có sẵn trong thư viện.
  - Thêm chế độ **Chọn nhiều để xóa** trên giao diện Thư viện (`src/renderer/App.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameRowSection.tsx`) giúp tick chọn và xóa hàng loạt.
- **Tắt tính năng tự chụp khoảnh khắc & gợi ý đăng bài kèm ảnh**:
  - Vô hiệu hóa `startHighlightCapture`, `updateHighlightCaptureConfig`, `beginHighlightSession` trong `src/main/highlight-capture.ts` và bỏ mục toggle tương ứng trong `src/renderer/components/SettingsModal.tsx`.

### File chính đã thay đổi
- `src/main/local-game-scanner.ts`, `src/main/highlight-capture.ts`
- `src/renderer/App.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameRowSection.tsx`, `src/renderer/components/SettingsModal.tsx`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.

### Bàn giao cho máy kia (Notes / Next)
- Không có.

## [2026-11-30 20:49] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.24`**: Tăng `version` lên `1.0.24` trong `package.json` và đẩy tag `v1.0.24` để phát hành bản cập nhật (gồm fix Quét tự động, nút Chọn nhiều để xóa, và tắt tự gợi ý đăng bài kèm ảnh).

### File chính đã thay đổi
- `package.json`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- Đã kiểm tra `npx tsc --noEmit` & `npm run build` ở commit trước (`c11ebc9`).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.24`.
## [2026-11-30 20:47] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Cải thiện Quét tự động & Thêm xóa hàng loạt trong Thư viện**:
  - Lọc bỏ app hệ thống/media/Office (`Windows Media Player`, `Microsoft Word/Excel/PowerPoint/...`, `VLC`, `PotPlayer`, `OBS`, `PowerShell`, các `.exe` trong `:\Windows\`) trong `src/main/local-game-scanner.ts`.
  - Thêm chuẩn hóa tên gốc `normalizeBaseTitleKey` (bỏ hậu tố `Edition`, `Retail`, `Demo`, `Open Beta`, `Playtest`, `GOTY`, `Remastered`...) để không tạo bản sao khi game gốc đã có sẵn trong thư viện.
  - Thêm chế độ **Chọn nhiều để xóa** trên giao diện Thư viện (`src/renderer/App.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameRowSection.tsx`) giúp tick chọn và xóa hàng loạt.
- **Tắt tính năng tự chụp khoảnh khắc & gợi ý đăng bài kèm ảnh**:
  - Vô hiệu hóa `startHighlightCapture`, `updateHighlightCaptureConfig`, `beginHighlightSession` trong `src/main/highlight-capture.ts` và bỏ mục toggle tương ứng trong `src/renderer/components/SettingsModal.tsx`.

### File chính đã thay đổi
- `src/main/local-game-scanner.ts`, `src/main/highlight-capture.ts`
- `src/renderer/App.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameRowSection.tsx`, `src/renderer/components/SettingsModal.tsx`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.

### Bàn giao cho máy kia (Notes / Next)
- Không có.
## [2026-11-30 17:30] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.23` — Sửa toàn diện UI/UX thả icon (sticker) bình luận & gom thay đổi pending**:
  - **Hiển thị icon bình luận lớn và rõ hơn**: `.gv-comment-sticker` tăng lên `52×52px` khi kèm chữ và `72×72px` khi bình luận chỉ có icon (`is-sticker-only` trong `CommentBody`), kèm đổ bóng nhẹ và hover scale.
  - **Không còn hiện mã thô `[sticker:pack/id]` trong ô nhập bình luận**: Tách danh sách icon đã chọn (`selectedStickers`) khỏi `text` trong `PostCard.tsx` và hiển thị dải chip ảnh xem trước (`CommentSelectedStickers`) có nút `×` xóa nhanh; khi gửi mới ghép token bằng `composeCommentPayload`.
  - **Làm mới UI bảng chọn icon đồng bộ với app & tự thu gọn khi gửi**: Sửa lỗi CSS specificity của `.gv-community label`, `.gv-community input` và `.gv-community button[aria-pressed="true"]` gây lệch ô tìm kiếm, đổi tab bộ game sang `role="tab"`, làm mỏng thanh cuộn, căn đều lưới icon, đặt nút `Icon` ngay cạnh ô nhập và tự động đóng `stickerPickerOpen` sau khi gửi bình luận.
  - Gom các thay đổi đã hoàn thiện từ `PENDING_PUSH.md` (lọc PUBG/BUBG, quản lý sticker pack admin/worker), tăng `version` lên `1.0.23` trong `package.json`, cập nhật `src/shared/changelog.ts` và làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/renderer/community/CommentStickerContent.tsx`, `src/renderer/community/PostCard.tsx`, `src/renderer/community/community.css`
- `src/main/wishlist.ts`, `worker/src/routes/discovery.ts`, `worker/src/routes/community.ts`, `worker/src/routes/comment-stickers.ts`, `worker/src/index.ts`, `admin-web/`
- `package.json`, `src/shared/changelog.ts`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `602/606` (`0` fail, `4` skipped).
- `npm run deploy:worker`: Đã deploy lên Cloudflare Worker.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.23`.

## [2026-11-30 16:19] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.22` — Tự động cập nhật ngầm kiểu Discord & sửa nhận diện FC Online**:
  - **Cập nhật nền kiểu Discord (Silent Install)**: Đổi `autoUpdater.quitAndInstall(false, true)` sang `autoUpdater.quitAndInstall(true, true)` trong `src/main/updater.ts` để bỏ wizard Next/Next khi cập nhật; thêm mục `"Cập nhật vX.Y.Z & Khởi động lại"` trên menu chuột phải System Tray (`src/main/main.ts`) và làm rõ mô tả trên banner cập nhật trong `src/renderer/App.tsx`.
  - **Sửa lỗi nhận nhầm FC Online sang Steam AppID `1361330` & siết chặt khớp tên Steam**: Gom các thay đổi từ `PENDING_PUSH.md` (`src/main/covers.ts`, `src/shared/game-identity.ts`, `src/main/db.ts`, `src/main/cloud-db.ts`, `worker/src/community-common.ts`, `worker/src/routes/discovery.ts`, `worker/src/routes/covers.ts`, `worker/migrations/0017_fix_fc_online_identity.sql`) cùng comment stickers & tests.
  - Tăng `version` lên `1.0.22` trong `package.json`, cập nhật `src/shared/changelog.ts` và làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/main/updater.ts`, `src/main/main.ts`, `src/renderer/App.tsx`, `src/shared/changelog.ts`
- `src/main/covers.ts`, `src/main/db.ts`, `src/main/cloud-db.ts`, `src/shared/game-identity.ts`
- `worker/src/community-common.ts`, `worker/src/routes/covers.ts`, `worker/src/routes/discovery.ts`, `worker/migrations/0017_fix_fc_online_identity.sql`
- `public/comment-stickers/`, `src/shared/comment-stickers.ts`, `src/shared/comment-sticker-packs.json`, `tests/`
- `package.json`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `594/598` (`0` fail, `4` skipped).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.22`.

## [2026-11-30 15:30] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.21` — Bố cục nhiều ảnh kiểu Steam & Lightbox, mở đúng thư mục ảnh khi đăng bài, sửa click thông báo Windows**:
  - **Bố cục nhiều ảnh bài viết cộng đồng & Lightbox chuyển ảnh**: Nâng cấp `.gv-images` (1 ảnh full-width `max-height: 560px`; 2 ảnh chia 2 cột `16/10`; 3 ảnh kiểu Steam với ảnh đầu full-width `16/9` phía trên và 2 ảnh `16/9` phía dưới); nâng cấp `ImageLightbox` hỗ trợ nút Trước/Sau, phím mũi tên + `Escape`, bộ đếm `1 / N`, dải thumbnail và `object-fit: contain`.
  - **Mở đúng thư mục ảnh của game khi chọn ảnh đăng bài**: Thêm IPC `community:pickPostImages` (`resolvePostImagesDefaultDir`) mở hộp thoại chọn ảnh thẳng vào `media_folder` của game đã chọn (fallback về `mediaRoot`), đọc tối đa 3 ảnh qua `readHighlightImagesAsBase64` và chuyển đổi bằng `base64ImagesToFiles`.
  - **Sửa click thông báo trên Windows**: Đặt `app.setAppUserModelId('com.gamevault.app')` trên Windows, nâng cấp `showMainWindow()` kéo cửa sổ lên foreground và giữ tham chiếu `Notification` trong `activeNotifications` ở `highlight-capture.ts` và `community-notifications.ts` tránh V8 GC trước khi người dùng bấm.
  - Tăng `version` lên `1.0.21` trong `package.json`, cập nhật `src/shared/changelog.ts` và làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/main/main.ts`, `src/main/highlight-capture.ts`, `src/main/community-notifications.ts`, `src/preload/preload.ts`, `src/shared/types.ts`, `src/shared/changelog.ts`
- `src/renderer/community/PostCard.tsx`, `src/renderer/community/CommunityWidgets.tsx`, `src/renderer/community/PostComposer.tsx`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/client.ts`, `src/renderer/community/community.css`
- `package.json`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `584/588` (`0` fail, `4` skipped).
- Worker đã deploy trước đó lên `game-vault-worker.gamevault-son.workers.dev`.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.21`.

## [2026-11-30 14:52] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.20` — Auto-backup Save Game sau phiên chơi, SaveVault cạnh Media, nhận diện Save đa tầng, Top Steam Offline/Online, Skip Tutorial, Multi-machine Hardware Profiles, User Online Presence & Trang Trạng thái Server**:
  - **Auto-backup Save Game & SaveVault cạnh thư mục Ảnh**: Đổi `DEFAULT_VAULT_ROOT` thành `E:\SaveVault` và tự suy ra `<Parent>\SaveVault` theo `mediaBaseDir`; thêm `autoBackupSaves` (`auto_session`, tối đa 10 bản mới nhất, fingerprint SHA-1 chống backup trùng); nâng cấp `detectSaveLocations` & `save-lookup-web.ts` (Unity `app.info`, Unreal, Steam, PCGamingWiki API, lọc folder rác/cache).
  - **Top Game Steam Offline / Online & lọc tìm kiếm**: Cập nhật `GET /api/community/steam-top` & `CommunityHub.tsx` chia 2 tab Offline / Online với nút Xem thêm (tối đa 30 game) và Thu gọn.
  - **Skip Tutorial lần đầu**: Mở khóa nút Bỏ qua ở mọi bước trong `FeatureTourOverlay.tsx`, tự dọn game mẫu `"Tutorial"` và lưu trạng thái hoàn thành.
  - **Multi-machine Hardware Profiles & User Online Presence**: Thêm migration `0015_user_hardware_profiles.sql` và `0016_user_presence.sql`, sync `machineKey`/`machineName`, heartbeat `POST /api/users/me/heartbeat` khi mở/thoát app, hiển thị trên Admin Web (`UsersPanel.tsx`).
  - **Trang Trạng thái Server (`/admin/?tab=status` & `/status`)**: Thêm `worker/src/routes/server-status.ts`, `ServerStatusPanel.tsx` và test `tests/worker-server-status.test.js`.
  - Tăng `version` lên `1.0.20` trong `package.json`, cập nhật `src/shared/changelog.ts` và làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/main/save-manager.ts`, `src/main/save-lookup-web.ts`, `src/main/settings.ts`, `src/main/main.ts`, `src/main/cloud-db.ts`, `src/main/wishlist.ts`
- `src/preload/preload.ts`, `src/shared/types.ts`, `src/shared/community.ts`, `src/shared/changelog.ts`
- `src/renderer/App.tsx`, `src/renderer/components/FeatureTourOverlay.tsx`, `src/renderer/components/FirstRunSetupModal.tsx`, `src/renderer/components/SaveVaultSection.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/PostCard.tsx`, `src/renderer/community/community.css`
- `worker/schema.sql`, `worker/src/index.ts`, `worker/src/types.ts`, `worker/src/routes/users.ts`, `worker/src/routes/covers.ts`, `worker/src/routes/community.ts`, `worker/src/routes/discovery.ts`, `worker/src/routes/server-status.ts`, `worker/migrations/0015_user_hardware_profiles.sql`, `worker/migrations/0016_user_presence.sql`, `wrangler.toml`
- `admin-web/src/App.tsx`, `admin-web/src/api.ts`, `admin-web/src/components/UsersPanel.tsx`, `admin-web/src/components/ServerStatusPanel.tsx`
- `tests/community.test.js`, `tests/save-lookup-web.test.js`, `tests/save-manager.test.js`, `tests/settings.test.js`, `tests/worker-auth.test.js`, `tests/worker-server-status.test.js`
- `package.json`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass (`dist-electron` 53ms + `vite build` 2.72s).
- `npm run build:admin`: Pass (2.14s).
- `npm test`: Pass `584/588` (`0` fail, `4` skipped).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.20`.
- Worker & migrations (`0015`, `0016`) đã được deploy lên production.

## [2026-11-30 11:05] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.19` — Interactive Walkthrough 11 bước, nâng cấp tìm kiếm & xem review cộng đồng, ảnh screenshot/IGDB cho GameHub, sửa Top 10 Offline & báo lỗi kèm ảnh**:
  - **Interactive Walkthrough 11 bước & lưu trạng thái theo nick trên D1**: Thêm `FeatureTourOverlay.tsx`, ảnh minh họa `public/tour/`, migration `0014_tutorial_completed.sql`, API `/api/community/me/tutorial`; nâng cấp chọn 10 sao (`0.5`) & chặn thêm trùng ở `AddGameModal.tsx` / `WishlistModal.tsx`; sửa `GameDetail.tsx` không tự lưu khi chưa bấm Lưu và hỏi lưu khi nhấn `ESC`.
  - **Sửa tìm kiếm số/phần tiếp theo & hiển thị đầy đủ trên Navbar**: Cập nhật `src/main/covers.ts` và `Navbar.tsx` để tìm được theo số phần/tiêu đề con (ví dụ `warhammer 4`, `space marine 2`) và hiển thị toàn bộ kết quả trong dropdown cuộn được; chia dropdown Navbar thành 2 mục ("Game của bạn" & "Game" Steam) mở thẳng `GameHub` xem review.
  - **Trang chi tiết game cộng đồng (`GameHub.tsx`) & Bảng tin (`CommunityHub.tsx`)**: Worker `/games/:gameKey/requirements` dùng `l=vietnamese`, trả `screenshots` và fallback IGDB + proxy `/api/community/igdb-image/:size/:imageId`; sửa UI Top 10 Game Offline sticky đều 10 dòng và phân trang bảng tin (`limit=10`).
  - **Gỡ tự đổi ảnh bìa/banner phía người dùng & chuẩn hóa danh tính game**: Xóa `CoverArtModal.tsx`, gỡ nút đổi cover/banner ở `GameDetail.tsx` & `Lightbox.tsx`; thêm `resolveCanonicalGameIdentity` ở `worker/src/community-common.ts` & `worker/src/routes/library.ts`.
  - **Báo lỗi đính kèm ảnh**: Thêm `0013_bug_report_screenshots.sql`, hỗ trợ dán tối đa 3 ảnh trong `BugAndUpdateModal.tsx` và hiển thị ở `admin-web/src/components/BugReportsPanel.tsx`.
  - Tăng `version` lên `1.0.19` trong `package.json`, cập nhật `src/shared/changelog.ts`, làm sạch `PENDING_PUSH.md` và deploy Cloudflare Worker.

### File chính đã thay đổi
- `src/renderer/components/FeatureTourOverlay.tsx`, `public/tour/*`, `src/renderer/components/Navbar.tsx`, `src/renderer/components/AddGameModal.tsx`, `src/renderer/components/WishlistModal.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/components/Lightbox.tsx`, `src/renderer/components/BugAndUpdateModal.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/TimelineView.tsx`, `src/renderer/components/ConfirmModal.tsx`, `src/renderer/components/AuthBadge.tsx`, `CoverArtModal.tsx` (đã xóa)
- `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/GameHub.tsx`, `src/renderer/community/PostComposer.tsx`, `src/renderer/community/community.css`, `src/renderer/App.tsx`
- `src/main/covers.ts`, `src/main/main.ts`, `src/main/bugs.ts`, `src/preload/preload.ts`, `src/shared/types.ts`, `src/shared/community.ts`, `src/shared/changelog.ts`
- `worker/src/index.ts`, `worker/src/community-common.ts`, `worker/src/routes/community.ts`, `worker/src/routes/discovery.ts`, `worker/src/routes/bugs.ts`, `worker/src/routes/library.ts`, `worker/migrations/0013_bug_report_screenshots.sql`, `worker/migrations/0014_tutorial_completed.sql`
- `admin-web/src/api.ts`, `admin-web/src/components/BugReportsPanel.tsx`
- `tests/community.test.js`, `tests/ui.test.js`, `tests/wishlist.test.js`, `package.json`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass (`dist-electron` 60ms + `vite build` 2.58s).
- `npm test`: Pass `570/574` (`0` fail, `4` skipped).
- `npx wrangler d1 migrations list game-vault-d1 --remote`: `No migrations to apply!` (`0013` và `0014` đã có trên remote D1).
- `npm run deploy:worker`: Đã chạy deploy Worker + admin-web + community-web.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` tự build và phát hành bản `v1.0.19`.

## [2026-11-29 21:43] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.18` — Gỡ công cụ F6 script ngoài, sửa chụp phím nóng ở HDD Mode & sửa gợi ý đăng bài khoảnh khắc**:
  - Gỡ bỏ hoàn toàn mục **Công cụ F6 ngoài Desktop (F6 Screenshot)** (`F6ScreenshotHotkey.ps1`, IPC `settings:getProcessStatus`/`toggleProcess`/`toggleStartup`, `F6ProcessStatus`) khỏi `SettingsModal.tsx`, `settings.ts`, `main.ts`, `preload.ts`, `types.ts`.
  - Cập nhật `src/main/f6-capture.ts`: tách `captureScreenToFile` + thêm `captureToBufferFolder` để khi bật HDD Mode, đổi sang bất kỳ phím nóng nào (`F7`, `F8`, `F12`, `PrtScn`...) vẫn tự chụp vào `screenshotsDir`; khi tắt `screenshotEnabled`, watcher bỏ qua không mirror/sync ảnh.
  - Cập nhật `src/main/highlight-capture.ts`: thêm `deliverPromptToWindow` để gửi thẳng `community:highlight-prompt` vào cửa sổ app (không phụ thuộc click thông báo Windows), giảm `PROMPT_COOLDOWN_MS` xuống `15` phút, `MIN_SESSION_MINUTES` xuống `5` phút, `FIRST_CAPTURE_DELAY_MS` xuống `2` phút; hoạt động độc lập hoàn toàn với công tắc phím nóng chụp màn hình.
  - Tăng `version` lên `1.0.18` trong `package.json` và thêm nhật ký `1.0.18` trong `src/shared/changelog.ts`.

### File chính đã thay đổi
- `src/main/f6-capture.ts`, `src/main/highlight-capture.ts`, `src/main/settings.ts`, `src/main/main.ts`
- `src/preload/preload.ts`, `src/shared/types.ts`, `src/renderer/components/SettingsModal.tsx`
- `package.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` 37ms + `vite build` 2.71s).
- `tests/f6-capture.test.js` + `tests/settings.test.js`: Pass `14/14`.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.18`.

## [2026-11-29 18:52] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.17` — Đẩy toàn bộ tính năng tự chụp khoảnh khắc (`highlight-capture`) & cập nhật Cộng đồng/Worker**:
  - Đưa vào `src/main/highlight-capture.ts`, tích hợp `highlightCaptureEnabled` trong `src/main/settings.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts` và nút bật/tắt **Tự chụp khoảnh khắc & gợi ý đăng bài** trong `src/renderer/components/SettingsModal.tsx` (tab Theo dõi & Hệ thống).
  - Đưa vào các cập nhật UI Cộng đồng (`CommunityHub.tsx`, `DesktopCommunity.tsx`, `PerformancePanel.tsx`, `CommunityView.tsx`, `GameRowSection.tsx`, `community-notifications.ts`) và Worker (`community-common.ts`, `monthly-rankings.ts`, `routes/community.ts`).
  - Tăng `version` lên `1.0.17` trong `package.json` và thêm nhật ký `1.0.17` trong `src/shared/changelog.ts`.

### File chính đã thay đổi
- `src/main/highlight-capture.ts`, `src/main/main.ts`, `src/main/settings.ts`, `src/main/community-notifications.ts`, `src/preload/preload.ts`, `src/shared/types.ts`
- `src/renderer/components/SettingsModal.tsx`, `src/renderer/components/CommunityView.tsx`, `src/renderer/components/GameRowSection.tsx`
- `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/DesktopCommunity.tsx`, `src/renderer/community/PerformancePanel.tsx`
- `worker/src/community-common.ts`, `worker/src/monthly-rankings.ts`, `worker/src/routes/community.ts`
- `package.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass (`dist-electron` + `vite build` 3.70s).
- `tests/monthly-rankings.test.js`: Pass `19/19`.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.17`.
- Nếu có thay đổi ở `worker/`, nhớ chạy `npm run deploy:worker` nếu cần cập nhật Cloudflare Worker.

## [2026-11-29 17:19] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.16` — Bump version & changelog cho tính năng bắt game ngoài Steam kiểu Discord**:
  - Tăng `version` lên `1.0.16` trong `package.json` và thêm nhật ký `1.0.16` trong `src/shared/changelog.ts`.
  - Đẩy lên `main` để GitHub Actions `.github/workflows/release.yml` tự build và phát hành bản `v1.0.16`.

### File chính đã thay đổi
- `package.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.16`.

## [2026-11-29 16:57] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Cải thiện tự động bắt game ngoài Steam khi chơi (kiểu Discord) & cập nhật thông báo quét game**:
  - Cập nhật `src/main/tracker.ts`: thêm `getProcessNameByPid(pid)` (cache 10s theo PID dùng `tasklist`) làm fallback khi `OpenProcess` bị từ chối bởi anti-cheat (Vanguard, Nexon Game Security...) hoặc tiến trình chạy quyền Admin, giúp vẫn lấy được tên `.exe` của cửa sổ đang mở để tự nhận diện & tính giờ chơi. Thêm `fconline[_-]?launcher.*` và `garenamessenger.*` vào `KNOWN_LAUNCHER_OR_CLIENT_REGEX`.
  - Cập nhật `src/main/discord-detectable.ts`: bổ sung `BUILTIN_DETECTABLE_APPS` làm fallback cho các game ngoài Steam/khu vực bị thiếu trên API công khai của Discord (như **FC Online** — `fconline.exe`, `fifazf.exe`, `fczf.exe`, **CrossFire**, **Audition**) và các game phổ biến (**League of Legends**, **VALORANT**, **Genshin Impact**, **Honkai: Star Rail**, **Zenless Zone Zero**, **Wuthering Waves**). Tính năng tự động phát hiện game mới khi khởi chạy (`autoDetectGames`) mặc định bật và vẫn có thể bật/tắt trong Cài đặt.
  - Cập nhật thông báo ở UI quét game (`AddGameModal.tsx`, `FirstRunSetupModal.tsx`, `Navbar.tsx`, `App.tsx`) để nêu rõ app vẫn cố gắng quét game từ Steam, Epic, GOG, Riot, Xbox, Windows/GPU, nhưng game ngoài Steam & Epic có thể không quét được sẵn và sẽ tự động phát hiện khi mở game.
  - Bổ sung unit test trong `tests/tracker.test.js` cho nhận diện `FC Online`, `League of Legends`, `VALORANT` khi `exePath = null` và từ chối launcher.

### File chính đã thay đổi
- `src/main/discord-detectable.ts`, `src/main/tracker.ts`
- `src/renderer/App.tsx`, `src/renderer/components/AddGameModal.tsx`, `src/renderer/components/FirstRunSetupModal.tsx`, `src/renderer/components/Navbar.tsx`
- `tests/tracker.test.js`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` + `vite build` 4.38s).
- `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/tracker.test.js tests/local-game-scanner.test.js`: Pass `37/37`.
- `npm test`: Pass `570/571` (`1` fail ở `tests/monthly-rankings.test.js:261` do file sửa dở `worker/src/monthly-rankings.ts` có sẵn trên working tree, không thuộc lượt commit này).

### Bàn giao cho máy kia (Notes / Next)
- Working tree trên `DESKTOP-BU4IIOC` vẫn giữ nguyên các file sửa dở từ trước chưa commit (`src/main/community-notifications.ts`, `src/main/highlight-capture.ts`, `src/main/main.ts`, `src/main/settings.ts`, `src/preload/preload.ts`, `src/renderer/community/PerformancePanel.tsx`, `src/renderer/components/GameRowSection.tsx`, `src/renderer/components/SettingsModal.tsx`, `src/shared/types.ts`, `worker/src/community-common.ts`, `worker/src/monthly-rankings.ts`, `worker/src/routes/community.ts`).

## [2026-11-29 13:43] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.15` — Đổi nhãn trạng thái `Đang chơi` → `Gần đây` & tự động đồng bộ giờ chơi khi tắt game**:
  - Đổi nhãn trạng thái `playing` từ `Đang chơi` sang `Gần đây` trên `GameCard.tsx`, `Navbar.tsx`, `App.tsx`, `AddGameModal.tsx`, `GameDetail.tsx`, `SyncModal.tsx`, `CommunityHub.tsx`, `GamePlayers.tsx` và `LibraryGames.tsx` để tránh gây hiểu nhầm với badge `● CHẠY` (game đang mở thực tế). Giữ nguyên các chỗ hiển thị tiến trình thực tế (`Đang chơi: <title>` trên Navbar, `Đang chơi nhiều nhất trên Steam`).
  - Cập nhật `src/main/main.ts` (`tracker.onSessionClosed`): sau khi kết thúc phiên chơi hợp lệ và hoàn tất `fpsMonitor.finishCapture`, tự động gọi `syncLibraryWithCloud()` (khi đã đăng nhập và không đang đổi tài khoản) để đẩy giờ chơi & phiên chơi lên server ngay lập tức, giúp bảng xếp hạng cập nhật kịp thời mà không phải chờ chu kỳ 1 giờ.
  - Tăng `version` lên `1.0.15` trong `package.json` và thêm nhật ký `1.0.15` trong `src/shared/changelog.ts`.

### File chính đã thay đổi
- `src/main/main.ts`, `src/renderer/App.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/components/AddGameModal.tsx`, `src/renderer/components/GameDetail.tsx`, `src/renderer/components/SyncModal.tsx`
- `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/GamePlayers.tsx`, `src/renderer/community/LibraryGames.tsx`
- `package.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass (`dist-electron` + `vite build` 8.97s).
- `npm test`: Pass `570/570` (`104` suites, `0` fail, `0` skipped).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.15`.
- Working tree trên `DESKTOP-BU4IIOC` vẫn giữ nguyên các file sửa dở từ trước chưa commit (`src/main/tracker.ts`, `src/renderer/community/PerformancePanel.tsx`, `src/renderer/components/GameRowSection.tsx`, `worker/src/community-common.ts`, `worker/src/monthly-rankings.ts`, `worker/src/routes/community.ts`).

## [2026-11-29 12:42] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Sửa lỗi tombstone `t_...` xóa nhầm game có `steam_id` ở local khi delta sync**:
  - Cập nhật `worker/src/routes/library.ts`: đổi `dedupeNonSteamStmt` sang `DELETE FROM user_library` thay vì `UPDATE ... SET is_deleted = 1` để không phát tombstone xóa nhầm game đang có `steam_id` về các client cũ.
  - Cập nhật `src/main/cloud-db.ts` (`syncLibrary` delta pull): bỏ qua tombstone `remote.isDeleted` của bản non-Steam (`!remote.steamId || remote.steamId <= 0`) nếu game khớp ở local đã có `steam_id > 0`.
  - Đã xóa cứng `t_finalfantasyviirebirth` và làm mới `server_updated_at` cho `2909400` (`FINAL FANTASY VII REBIRTH`) của `PawPaw` trên D1 để client tự động kéo lại game về Thư viện.

### File chính đã thay đổi
- `worker/src/routes/library.ts`, `src/main/cloud-db.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm test`: Pass `570/570` (`104` suites, `0` fail, `0` skipped).
- `npm run deploy:worker`: Pass (`Version ID: 3cb03e0a-1c24-4f16-a8c4-1a059ab49ce0`).

### Bàn giao cho máy kia (Notes / Next)
- Trên máy `PawPaw`, chỉ cần bấm đồng bộ lại (hoặc mở lại app) để kéo lại `FINAL FANTASY VII REBIRTH` (`2909400`) về Thư viện.

## [2026-11-29 12:25] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Sửa lỗi trùng lặp game `t_...` khi đồng bộ lên Cloud (`user_library` / `community_library`)**:
  - Cập nhật `worker/src/routes/library.ts` (`POST /api/library/sync`): khi nhận game active (`isDeleted = false`) đã có `steamId > 0`, tự động đánh dấu `is_deleted = 1` cho bản ghi cũ có `game_key LIKE 't_%'`, chưa có `steam_id` và trùng `LOWER(TRIM(title))` trong `user_library` của cùng `uid` trước khi chạy `refreshSharedLibrary`.
  - Đã dọn trực tiếp bản ghi trùng `t_finalfantasyviirebirth` của tài khoản `PawPaw` (`114122668104914476172`) trên D1 `game-vault-d1` (`user_library` & `community_library`) và deploy lại Worker (`22bc89b8-db6b-4445-ad7b-eaacbfe2f31d`).

### File chính đã thay đổi
- `worker/src/routes/library.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm test`: Pass `570/570` (`104` suites, `0` fail, `0` skipped).
- `npm run deploy:worker`: Pass (`Version ID: 22bc89b8-db6b-4445-ad7b-eaacbfe2f31d`).
- D1 query kiểm tra `community_library` của `PawPaw`: còn duy nhất 1 dòng `2909400` (`FINAL FANTASY VII REBIRTH`).

### Bàn giao cho máy kia (Notes / Next)
- Working tree trên `DESKTOP-BU4IIOC` vẫn còn các file sửa dở chưa commit từ trước (`src/main/tracker.ts`, `src/renderer/community/PerformancePanel.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameRowSection.tsx`, `worker/src/community-common.ts`, `worker/src/monthly-rankings.ts`, `worker/src/routes/community.ts`); lượt push này chỉ commit `worker/src/routes/library.ts` và `PUSH_LOG.md`.

## [2026-11-28 17:04] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.13` — Sửa hover `GameRowSection` & đồng bộ UI 2 tab `TimelineView`**:
  - Cập nhật `src/renderer/components/GameRowSection.tsx`: tăng `pt-2.5 -mt-1.5 px-1.5` ở khung cuộn ngang (`overflow-x-auto`) để hiệu ứng `hover:-translate-y-1.5` của `GameCard` không bị cắt phần đỉnh.
  - Cập nhật `src/renderer/components/TimelineView.tsx`: đồng bộ cùng tông đỏ `#ff2a44` cho cả 2 tab `Đã phá đảo` / `Tất cả game` và badge tiêu đề, đồng thời giữ cố định thanh `Năm` (hiển thị `—` khi trống) để thanh điều hướng không bị xô lệch khi đổi tab.
  - Tăng `version` lên `1.0.13` trong `package.json`, thêm changelog `1.0.13` trong `src/shared/changelog.ts` và làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/renderer/components/GameRowSection.tsx`, `src/renderer/components/TimelineView.tsx`
- `package.json`, `src/shared/changelog.ts`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`, `npx tsc --noEmit -p worker/tsconfig.json`, `npm run build`, `npm test` (chạy trước khi push `v1.0.13`).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.13`.

## [2026-11-28 16:47] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.12` — Quét ngày chơi cuối (`last_played_at`) & đồng bộ giao diện Dòng thời gian**:
  - Thêm cột `games.last_played_at` trong `src/main/db.ts` (`COALESCE(MAX(session.start_time), games.last_played_at)`) để các game quét từ máy hiển thị đúng tháng/năm chơi gần nhất thay vì rơi vào nhóm `2020 về trước`.
  - Cập nhật `src/main/local-game-scanner.ts` đọc thêm mốc ngày chơi/cập nhật cuối: Steam `localconfig.vdf` (`LastPlayed`) → `appmanifest_*.acf` (`LastUpdated`), GOG `GameTimes.lastPlayedDate`, AMD `RGStats.db` `GameSessions`, và fallback `mtimeMs` của file `.exe` / thư mục game (Epic, Riot, Xbox, Windows).
  - Làm lại header `src/renderer/components/TimelineView.tsx`: bỏ dòng chú thích dài dưới tiêu đề, đồng bộ bố cục giữa Thư viện và Hồ sơ Cộng đồng, nâng cấp thanh chọn `Năm` thành bộ lọc pill gọn gàng (`Tất cả`, `2026`, `≤ 2020`, ...).
  - Bổ sung kiểm tra `lastPlayedAt` / `last_played_at` trong `tests/local-game-scanner.test.js`, tăng `version` lên `1.0.12` trong `package.json` và thêm changelog `1.0.12` trong `src/shared/changelog.ts`.

### File chính đã thay đổi
- `src/main/db.ts`, `src/main/local-game-scanner.ts`, `src/renderer/components/TimelineView.tsx`
- `tests/local-game-scanner.test.js`, `package.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `566/570` (`0` fail, `4` skipped).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.12`. Người dùng chỉ cần bấm lại `Quét game trên máy` để cập nhật `last_played_at` cho các game đã quét trước đó.

## [2026-11-28 16:38] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.11` — Tự động quét game trên máy, gợi ý Top game & sửa badge Dòng thời gian**:
  - Thêm bộ quét đa nguồn không phụ thuộc GPU (`src/main/local-game-scanner.ts`): Steam (`libraryfolders.vdf`, `appmanifest_*.acf`, `localconfig.vdf` `Playtime`), Epic Games (`*.item`), GOG Galaxy (`galaxy-2.0.db` + `GameTimes`), Riot Games (`RiotClientInstalls.json`), Xbox (`MicrosoftGame.Config`), AMD Adrenalin (`RGStats.db` + `gmdb.blb` read-only) và Windows `GameConfigStore` (chỉ nhận `.exe` đã xác thực). Giờ chơi cũ nạp vào giờ cá nhân (`recorded_playtime_minutes = 0`), tôn trọng `deleted_games` và guest isolation.
  - Thêm IPC `games:scanLocal`, tùy chọn quét sẵn ở Bước 2 `FirstRunSetupModal.tsx`, nút `Quét game trên máy` ở màn hình thư viện trống, thanh công cụ `Tất cả game`, modal `+ Thêm game` (`AddGameModal.tsx`) và menu `Công cụ` (`Navbar.tsx`), cùng nút `Gợi ý game (Top game)` nối thẳng tới tab `Top game` (`CommunityHub.tsx`).
  - Sửa đè badge trạng thái & badge giờ chơi dài (4 chữ số) trên thẻ game ở `TimelineView.tsx` bằng flex layout, `formatCompactPlaytime`, badge `9.5px` và lưới `lg:grid-cols-6 xl:grid-cols-7` vừa gọn chiều cao vừa không bị cắt `...`.
  - Tăng `version` lên `1.0.11` trong `package.json`, thêm nhật ký `1.0.11` trong `src/shared/changelog.ts`, làm sạch `PENDING_PUSH.md`.

### File chính đã thay đổi
- `src/main/local-game-scanner.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`, `src/shared/changelog.ts`
- `src/renderer/App.tsx`, `src/renderer/components/AddGameModal.tsx`, `src/renderer/components/FirstRunSetupModal.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/components/TimelineView.tsx`
- `src/renderer/components/CommunityView.tsx`, `src/renderer/community/DesktopCommunity.tsx`, `src/renderer/community/CommunityHub.tsx`
- `tests/local-game-scanner.test.js`, `package.json`, `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `566/570` (`0` fail, `4` skipped).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.11` cho auto-update.

## [2026-11-28 15:03] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Làm gọn giao diện `GraphicsConfigBlock.tsx`**:
  - Mặc định ẩn danh sách pill chi tiết, chỉ hiển thị nút **Xem thông số (N)** + khung **File setting gốc** (`fileName`, `folderHint`, `Tải file`, `Copy đường dẫn`, `Mở thư mục`, `Áp dụng vào máy`).
  - Khi bấm **Xem thông số (N)** sẽ mở bảng lưới 2 cột có thanh cuộn thay vì rải pill tràn màn hình.
  - Đã build lại `community-web` & deploy Worker (`c0733e81-0d49-4dae-a95b-07d3ff1afcc2`).

### File chính đã thay đổi
- `src/renderer/community/GraphicsConfigBlock.tsx`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`, `npm run build`, `npm run deploy:worker`: Pass.

## [2026-11-28 14:56] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Full setting đồ họa, phiên bản game, tải/import file setting gốc & hướng dẫn thư mục**:
  - Nâng cấp `parseGraphicsConfig` (`src/main/game-settings.ts`): trích xuất toàn bộ key đồ họa/hiển thị an toàn (tối đa 80 mục), lọc bỏ credential/keybind/đường dẫn cá nhân.
  - Bổ sung `getGameExecutableVersion` (đọc ProductVersion/FileVersion từ `.exe` trên Windows), `collectSharedConfigFiles` (đính kèm tối đa 2 file setting gốc <= 64 KB đã khử đường dẫn user thành `%LOCALAPPDATA%` / `%APPDATA%` / `%USERPROFILE%` / `<Thư mục cài game>`), `openConfigFolderHint` & `importSharedConfigFile` (backup `.bak` trước khi ghi đè).
  - Cập nhật `src/shared/community.ts`, `src/shared/types.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/main/performance-context.ts`, `src/main/cloud-db.ts` (signature `'v3'`), và `worker/src/routes/discovery.ts` để lưu & validate `gameVersion`, `details` (80 mục) và `configFiles`.
  - Tạo `src/renderer/community/GraphicsConfigBlock.tsx` và tích hợp vào `src/renderer/community/GameHub.tsx`: hiển thị badge phiên bản game, nút **Xem tất cả (N)** / **Thu gọn**, và mục **File setting gốc & Hướng dẫn thư mục** (Tải file, Copy đường dẫn, Mở thư mục, Áp dụng vào máy).
  - Bổ sung unit test trong `tests/game-settings.test.js`, deploy Worker (`d731fd09-9d83-4491-89d5-3e0d18532a32`), và chạy sync toàn bộ (`SYNC_RESULT: {"synced":39}`).

### File chính đã thay đổi
- `src/main/game-settings.ts`, `src/main/performance-context.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/preload/preload.ts`
- `src/shared/community.ts`, `src/shared/types.ts`
- `src/renderer/community/GraphicsConfigBlock.tsx`, `src/renderer/community/GameHub.tsx`
- `worker/src/routes/discovery.ts`, `tests/game-settings.test.js`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `563/563` (103 suites, 0 fail, 0 skipped).
- `npx wrangler deploy`: Pass (`d731fd09-9d83-4491-89d5-3e0d18532a32`).
- Electron sync (`son6232000@gmail.com`): Pass (`SYNC_RESULT: {"synced":39}`).

### Bàn giao cho máy kia (Notes / Next)
- Pull `main` về và chạy `npm run build` để có UI mới (`GraphicsConfigBlock.tsx`) trên máy kia.

## [2026-11-28 14:49] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Nới rate limit upload báo cáo FPS trên Worker & hoàn tất đồng bộ dữ liệu máy `son6232000@gmail.com`**:
  - Cập nhật `worker/src/routes/discovery.ts`: nâng `rateLimit(env, user.uid, "performance", ...)` từ `5` lên `50` báo cáo / 300s.
  - Đã deploy `worker/` (`game-vault-worker`, Version ID `a584e330-bedc-4cbc-882f-d959b556e019`).
  - Đã chạy đồng bộ trực tiếp toàn bộ phiên FPS hợp lệ trên máy hiện tại lên Worker (`SYNC_RESULT: {"synced":5}` lượt đầu + `{"synced":2}` lượt hai).

### File chính đã thay đổi
- `worker/src/routes/discovery.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx wrangler deploy`: Pass (`a584e330-bedc-4cbc-882f-d959b556e019`).
- Electron performance sync (`son6232000@gmail.com`): Pass (`0` lỗi).

### Bàn giao cho máy kia (Notes / Next)
- Pull `main` về để đồng bộ `worker/src/routes/discovery.ts`.

## [2026-11-28 14:43] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Bổ sung file bị thiếu khi commit trước đó**: `git add src/main/community-notifications.ts` (file mới được import bởi `src/main/main.ts:30`).

### File chính đã thay đổi
- `src/main/community-notifications.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npm run build` đã pass với file này trên `CNTT-PM6`.

### Bàn giao cho máy kia (Notes / Next)
- Pull `main` về và chạy `npm run build` lại là được.

## [2026-11-28 14:30] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Hoàn thiện chia sẻ & hiển thị chi tiết setting đồ họa (`graphics.details`) trên Community Hub & phát hành `v1.0.10`**:
  - Bổ sung hiển thị `r.graphics.details` (tối đa 12 mục) trong danh sách báo cáo cộng đồng ở tab **Cấu hình & Hiệu năng (`specs`)** của `src/renderer/community/GameHub.tsx`.
  - Bump prefix `'v2'` trong `computePerformanceSignature` (`src/main/cloud-db.ts`) để các máy đã sync lên Worker cũ tự động re-upload đầy đủ `graphics.details` lên Worker mới.
  - Đã deploy `worker/` (`npm run deploy:worker`, Version ID `5ba2dd75-6cac-4996-8b66-41727cbac959`).
  - Gộp các thay đổi đang có trên máy (`admin-web` `CoverEditorPanel` + `ImageCropModal`, `worker` covers/community/discovery, `tracker.ts`, `MonthlyRankings.tsx`, `game-identity.ts`, `tests/community.test.js`), cập nhật `src/shared/changelog.ts` & bump `package.json` lên `1.0.10`.

### File chính đã thay đổi
- `src/renderer/community/GameHub.tsx`, `src/main/cloud-db.ts`, `src/shared/changelog.ts`, `package.json`
- `admin-web/src/components/CoverEditorPanel.tsx`, `admin-web/src/components/ImageCropModal.tsx`
- `worker/src/index.ts`, `worker/src/routes/community.ts`, `worker/src/routes/covers.ts`, `worker/src/routes/discovery.ts`
- `src/main/tracker.ts`, `src/renderer/community/MonthlyRankings.tsx`, `src/renderer/community/community.css`, `src/shared/game-identity.ts`, `tests/community.test.js`
- `PENDING_PUSH.md`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`, `npx tsc --noEmit -p worker/tsconfig.json`, `npm run build`, `npm test` (chạy trước khi push).

### Bàn giao cho máy kia (Notes / Next)
- Pull `main` về; mở app trên máy có nick `son6232000@gmail.com` để `v2` signature tự re-upload `graphics.details` lên Worker mới.

## [2026-11-28 11:17] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Đảm bảo auto-sync FPS lấy đủ setting chi tiết & tự re-upload lên Cộng đồng**:
  - Cập nhật `buildAutoCommunityPerformanceReport` (`src/main/performance-context.ts`): gộp `preview.context.details`, `preset`, `upscaling`, `frameGeneration`, `rayTracing` vào báo cáo ngay cả khi session cũ đã có `width`/`height`.
  - Cập nhật `syncLocalPerformanceToCommunity` & `computePerformanceSignature` (`src/main/cloud-db.ts`): tự động gọi `discoverGameConfigsAsync(gameId)` trước khi build báo cáo và hash thêm `upscaling`, `frameGeneration`, `rayTracing`, `details` để tự động re-upload khi phát hiện setting mới.

### File chính đã thay đổi
- `src/main/performance-context.ts`, `src/main/cloud-db.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `561/561` (103 suites, 0 fail, 0 skipped).

### Bàn giao cho máy kia (Notes / Next)
- Cần deploy `worker/` (`wrangler deploy`) lên Cloudflare Worker để endpoint `/api/community/games/:gameKey/performance` trên server live lưu trường `graphics.details`.

## [2026-11-28 11:14] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Tự động nhận diện file setting game (Save-dir + PCGamingWiki API) & hiển thị chi tiết setting đồ họa**:
  - Cập nhật `src/main/game-settings.ts`:
    - Bổ sung `scanSaveRelatedConfigs` quét tự động file cấu hình (`.ini`/`.cfg`/`.json`/`.xml`/`.settings`) trong thư mục save và thư mục anh em (`Config`/`Settings`) + thư mục cài đặt game, lọc credential qua `hasCredentialSettings`.
    - Bổ sung `discoverGameConfigsAsync` & `extractPcgwConfigPathsFromWikitext` tra cứu tự động đường dẫn file config trên PCGamingWiki API (cache 7 ngày trong `app_settings`).
    - Nâng cấp `parseGraphicsConfig` thành generic parser hỗ trợ INI/CFG/JSON/XML: trích xuất thêm `upscaling` (DLSS/FSR/FSR 3/XeSS), `frameGeneration`, `rayTracing` và `details` (Window Mode, VSync, FPS Cap, Textures, Shadows, AA, Effects, Post Processing, View Distance, Foliage, Reflections, AO, Volumetric Fog, Anisotropic, Motion Blur, Render Scale, FOV, HDR).
  - Expose IPC `gameSettings:discover` trong `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`.
  - Mở rộng `GraphicsContext.details` trong `src/shared/community.ts`, `src/main/performance-context.ts`, và `worker/src/routes/discovery.ts` (`validatePerformanceReport`).
  - Cập nhật `src/renderer/community/PerformancePanel.tsx` & `src/renderer/community/GameHub.tsx`: tự động chạy `discoverGameConfigs`, hiển thị chi tiết setting đọc được lên UI cá nhân và Cộng đồng, kèm nút **Chọn file setting...** dự phòng.
  - Bổ sung 3 unit test mới trong `tests/game-settings.test.js`.

### File chính đã thay đổi
- `src/main/game-settings.ts`, `src/main/performance-context.ts`, `src/main/main.ts`
- `src/preload/preload.ts`, `src/shared/community.ts`, `src/shared/types.ts`
- `src/renderer/community/PerformancePanel.tsx`, `src/renderer/community/GameHub.tsx`
- `worker/src/routes/discovery.ts`, `tests/game-settings.test.js`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `561/561` (103 suites, 0 fail, 0 skipped).

### Bàn giao cho máy kia (Notes / Next)
- Pull `main` về; nếu test thực tế với Cloudflare Worker thì cần deploy `worker/` để server nhận/lưu trường `graphics.details` mới (các trường cũ vẫn tương thích ngược).

## [2026-11-28 10:55] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Tự động nhận diện & khóa chỉnh sửa thủ công cấu hình máy + FPS theo máy đang đăng nhập**:
  - Cập nhật `src/renderer/components/AuthBadge.tsx`: bỏ toàn bộ ô nhập tay GPU/CPU/RAM và nút lưu thủ công; hiển thị chỉ đọc thông số phần cứng thực tế từ `getHardwareInfo()` (Card GPU + VRAM, CPU + nhân/luồng, RAM, Màn hình `width×height @ Hz`, OS) kèm nút **Tự nhận diện** để quét lại & đồng bộ lên cloud.
  - Thêm `syncCurrentMachineHardwareProfile` trong `src/main/cloud-db.ts` (expose qua `community:syncMyHardwareProfile` trong `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`), tự động chạy khi đăng nhập (`changeAccount`) và khi mở app đã đăng nhập (`app.whenReady()`), đảm bảo đổi máy đăng nhập sẽ tự nhận đúng cấu hình máy đó.
  - Cập nhật `src/renderer/components/CommunityView.tsx` & `submitReview` (`src/main/cloud-db.ts`): bỏ ô nhập tay FPS khi viết review, tự động lấy `fps_avg` đo được trên máy hiện tại (chỉ đọc).
- **Đồng bộ các thay đổi đang có trên `DESKTOP-BU4IIOC`**:
  - Bao gồm cập nhật auto-share performance (`PerformancePanel.tsx`, xóa `PerformanceShareForm.tsx`), AMD watcher/importer FPS, `SaveVaultSection.tsx`, `GameDetail.tsx`, `GameCard.tsx`, và `worker/src/routes/discovery.ts`.

### File chính đã thay đổi
- `src/renderer/components/AuthBadge.tsx`, `src/renderer/components/CommunityView.tsx`
- `src/main/cloud-db.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`
- Cùng các file đang sửa trên máy (`src/main/amd-watcher.ts`, `src/main/importer.ts`, `src/main/performance-context.ts`, `src/renderer/community/*`, `src/renderer/components/SaveVaultSection.tsx`, `worker/src/routes/discovery.ts`, `tests/amd-watcher.test.js`, `tests/game-settings.test.js`)
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass `558/558` (103 suites, 0 fail, 0 skipped).

### Bàn giao cho máy kia (Notes / Next)
- Pull `main` về và chạy `npm install` nếu có thay đổi `package-lock.json`.

## [2026-11-27 17:34] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Fix lỗi thiếu `latest.yml` trên GitHub Releases (`v1.0.6` bị 404 khi auto-update)**:
  - Cập nhật `.github/workflows/release.yml` để luôn chạy `gh release upload "v$version" "release/latest.yml" --clobber` trước khi mở draft (`gh release edit --draft=false`).
  - Cập nhật `src/shared/changelog.ts` thêm `1.0.8` và bump `package.json` lên `1.0.8`.

### File chính đã thay đổi
- `.github/workflows/release.yml`, `package.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- Phát hiện từ GitHub Releases API: `v1.0.6` thiếu asset `latest.yml` (trong khi `v1.0.5` có). Đã bổ sung bước upload `release/latest.yml` trực tiếp trong workflow.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions sẽ tự động build & publish `v1.0.8` kèm `latest.yml`.

## [2026-11-27 17:31] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Thêm mục Báo lỗi (Bug Report) trực tiếp trong app & Admin Web**:
  - Thêm D1 migration `worker/migrations/0012_bug_reports.sql` và route `worker/src/routes/bugs.ts` (`/api/bugs`, `/api/admin/bugs`, `/api/admin/bugs/:id`) có xác thực, rate-limit và index D1.
  - Thêm `src/main/bugs.ts` tự động đính kèm `gamevault.log` và thông tin OS/GPU khi người dùng gửi báo lỗi.
  - Thêm `src/renderer/components/BugAndUpdateModal.tsx` (tab **Báo lỗi (Bug)** với form gửi lỗi & danh sách theo dõi trạng thái `Mới` / `Đang sửa` / `Đã fix`) và tích hợp nút **Báo lỗi** vào `Navbar.tsx` & `App.tsx`.
  - Thêm `admin-web/src/components/BugReportsPanel.tsx` (tab **Báo lỗi (Bugs)** trong Admin Web) để đọc log đính kèm, cập nhật trạng thái, gắn phiên bản đã fix và viết ghi chú phản hồi.
- **Thêm mục Cập nhật & Nhật ký thay đổi (Changelog / Post-Update What's New)**:
  - Thêm `src/shared/changelog.ts` (`CHANGELOG_ENTRIES`) và cập nhật `src/main/updater.ts` (theo dõi `last_seen_version` trong SQLite, trích xuất `releaseNotes` từ `electron-updater` và fetch GitHub Releases).
  - Tự động bật tab **Cập nhật & Đã fix gì** khi người dùng vừa cập nhật lên phiên bản mới, kèm nút **Đã fix gì?** trên banner auto-update.
- **Bump version `1.0.7` & Deploy Worker/D1**:
  - Đã chạy `npx wrangler d1 migrations apply game-vault-d1 --remote` (`0012_bug_reports.sql`) và `npm run deploy:worker`.
  - Tăng `version` trong `package.json` lên `1.0.7` để GitHub Actions `.github/workflows/release.yml` tự động build & phát hành bản cài đặt Windows.

### File chính đã thay đổi
- `worker/migrations/0012_bug_reports.sql`, `worker/src/routes/bugs.ts`, `worker/src/index.ts`
- `src/shared/types.ts`, `src/shared/changelog.ts`
- `src/main/bugs.ts`, `src/main/updater.ts`, `src/main/main.ts`, `src/preload/preload.ts`
- `src/renderer/components/BugAndUpdateModal.tsx`, `src/renderer/components/Navbar.tsx`, `src/renderer/App.tsx`
- `admin-web/src/components/BugReportsPanel.tsx`, `admin-web/src/api.ts`, `admin-web/src/App.tsx`
- `package.json`, `PUSH_LOG.md`, `PENDING_PUSH.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build` & `npm run build:admin`: Pass.
- `npm test`: Pass `545/549` (4 skipped, 0 failed).
- `npx wrangler d1 migrations apply game-vault-d1 --remote` & `npm run deploy:worker`: Thành công.

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự động build & publish bản `v1.0.7` lên GitHub Releases sau khi push `main`.

## [2026-11-27 16:39] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Chống trùng lặp (x2 game trong DB) giữa thêm thủ công, Wishlist và Auto-detect**:
  - Thêm `findMatchingGame` và `mergeGameMetadata` trong `src/main/db.ts`, tích hợp vào `db:createGame` (`src/main/main.ts`) để đối chiếu theo `exe_name`, `steam_id`, `title` (NOCASE) và `normalizeForMatch(title)`, tự gộp metadata còn thiếu thay vì tạo bản ghi thứ 2.
  - Cập nhật `autoRegisterNewGame` trong `src/main/tracker.ts` để nhận diện `steam_id` sớm và đối chiếu cả theo `steam_id` lẫn tên chuẩn hóa trước khi tạo game mới.
  - Cập nhật `addWishlistGame` trong `src/main/wishlist.ts` dùng `findMatchingGame`.
- **Gộp chọn trạng thái ban đầu vào `AddGameModal.tsx`**:
  - Cho phép chọn trực tiếp 1 trong 5 trạng thái (`Đang chơi`, `Wishlist (Chờ chơi)`, `Đã phá đảo`, `Tạm dừng`, `Bỏ dở`), kèm đánh giá & ghi chú tùy chọn khi chọn `Đã phá đảo`.
- **Tối ưu tốc độ tìm kiếm Steam (`covers.ts`, `AddGameModal.tsx`)**:
  - Thêm `appCatalogMemoryCache` (cache trong RAM) và fast-path trong `searchSteamApps` để trả kết quả ngay (~0–5ms) từ catalog local mà không bị chặn 4–8s bởi các provider mạng; giảm debounce gõ phím xuống `150ms`.
- **Bump version `1.0.5`**:
  - Cập nhật `package.json` lên `1.0.5` để `.github/workflows/release.yml` tự động build & publish bản cài đặt Windows lên GitHub Releases.

### File chính đã thay đổi
- `src/main/db.ts`, `src/main/main.ts`, `src/main/tracker.ts`, `src/main/wishlist.ts`, `src/main/covers.ts`
- `src/renderer/components/AddGameModal.tsx`
- `tests/db.test.js`, `tests/tracker.test.js`, `package.json`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.
- `node --experimental-strip-types --test tests/db.test.js tests/tracker.test.js`: Pass.
- `node --experimental-strip-types --test tests/wishlist.test.js tests/cloud-covers.test.js`: Pass (29/29).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions workflow `.github/workflows/release.yml` sẽ tự động build & publish bản cài đặt `v1.0.5` lên GitHub Releases sau khi push `main`.
- Lưu ý: trên máy `CNTT-PM6` còn một số file sửa dở trước đó (`community-web/`, `status-worker/`, `worker/`, `SettingsModal.tsx`, `SyncModal.tsx`) chưa được commit trong lượt này.

## [2026-11-27 15:47] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Nâng cấp modal thêm game (`AddGameModal.tsx`)**:
  - Tách riêng `src/renderer/components/AddGameModal.tsx`, reset toàn bộ state & timer mỗi khi đóng/mở và bỏ `autoFocus` trực tiếp để tránh kẹt focus trên Electron Windows.
  - Tích hợp tìm kiếm trực tiếp qua Steam API (`searchWishlistGames`) và resolve cover/banner + `steam_id` trước khi gọi `createGame` (tránh race condition `updateGame` ngầm khi xóa game nhanh).
  - Thêm nút **"Chọn file .exe"** (`game:browseExe` IPC trong `src/main/main.ts` & `src/preload/preload.ts`) dùng `extractTitleFromExe` + `detectSteamAppIdCached` để tự nhận diện đúng tên game, `steam_id`, `exe_name` và `exe_path` từ file `.exe`.
- **Bump version `1.0.2`**:
  - Cập nhật `package.json` lên `1.0.2`.

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.

### Bàn giao / Tiếp theo cho máy kia
- Tạo tag `v1.0.2` (hoặc push tag `v1.0.2`) để GitHub Actions workflow `.github/workflows/release.yml` build & phát hành bản cài đặt Windows mới.

## [2026-11-27 14:24] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Fix treo/kẹt bấm sau khi xóa game & trên máy NVIDIA**:
  - Thêm `src/renderer/components/ConfirmModal.tsx` thay toàn bộ `window.confirm()` trong `App.tsx`, `GameDetail.tsx`, `SyncModal.tsx` (tránh lỗi kẹt focus/compositor của Chromium trên Electron Windows).
  - Reset sạch state modal `Thêm trò chơi mới` và bỏ `backdrop-blur-md` / `required` native trong `App.tsx`.
  - Chuyển `FpsMonitor.startCapture` (`src/main/fps-monitor.ts`) sang `async` (`execFile` + `setTimeout`), bỏ `spawnSync` + `Atomics.wait` chặn main thread.
  - Thêm listener `render-process-gone` và `child-process-gone` trong `src/main/main.ts`.
- **Hệ thống Log local + gửi log về Cloudflare Worker**:
  - Thêm `src/main/logger.ts` ghi `gamevault.log`, migration `worker/migrations/0010_client_logs.sql`, route `worker/src/routes/logs.ts` (`POST /api/logs`, `GET /api/admin/logs`), và nút **"Gửi log lỗi"** / **"Mở log"** trong `SettingsModal.tsx`.
- **Deploy Worker & Đóng gói `v1.0.1`**:
  - Đã chạy `0010_client_logs.sql` lên D1 remote (`game-vault-d1`) và `npm run deploy:worker`.
  - Tăng version `package.json` lên `1.0.1` và đóng gói sạch `GameVault/release/`.

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass (544 tests: 540 pass, 0 fail, 4 skipped).
- `npm run pack:win`: Pass (`GameVault-Setup-1.0.1.exe`, `GameVault-Web-Setup-1.0.1.exe`, `GameVault-Portable-1.0.1.exe`).

### Bàn giao / Tiếp theo cho máy kia
- Tạo GitHub Release `v1.0.1` trên `SonhocCodee/GameVault` và đính kèm `latest.yml`, `GameVault-Setup-1.0.1.exe`, `GameVault-Setup-1.0.1.exe.blockmap` để máy cài bản Setup tự động cập nhật.`

## [2026-11-26 19:34] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Security Hardening & Clean Packaging**:
  - Thêm `src/main/secure-storage.ts`, `.agents/rules/security-hardening.md`, `.agents/rules/release-packaging.md`.
  - Cập nhật `scripts/build.js`, `scripts/ensure-config.js`, `wrangler.toml`, `worker/src/auth.ts`, `src/main/auth.ts`, `src/main/settings.ts`, `src/main/main.ts` để mã hóa secret local, khóa quyền Worker và đóng gói sạch.
- **Public Profiles, Images, Follows & Community**:
  - Thêm `worker/migrations/0005_public_profiles_and_images.sql`, `0006_user_follows.sql`, `worker/src/routes/follows.ts`, `worker/src/routes/images.ts`.
  - Thêm `CommunitySearch.tsx`, `FollowButton.tsx`, `ProfileEditor.tsx`, `profile-presets.ts`, `scripts/generate-profile-presets.mjs`, `public/`.
- **Game Classification & Playtime Provenance**:
  - Thêm `worker/migrations/0007_game_classification.sql`, `0008_playtime_provenance.sql`, `worker/src/game-metadata.ts`, `HANDOFF_GAME_CLASSIFICATION.md`.
  - Cập nhật `src/main/tracker.ts`, `src/main/db.ts`, `src/main/cloud-db.ts`, `src/main/covers.ts`, `src/main/wishlist.ts` và các component UI liên quan.
- **Status Worker & Tests**:
  - Thêm `status-worker/` và các bộ test mới: `tests/security.test.js`, `tests/game-metadata.test.js`, `tests/playtime-provenance.test.js`, `tests/playtime-provenance-local.test.js`.

### Kiểm tra (Verify)
- Chưa chạy lại build/test trong lượt đẩy này (được yêu cầu push trực tiếp).

### Bàn giao / Tiếp theo cho máy kia
- Sau khi `git pull`, chạy `npm run build` và `npm test` trong `GameVault/` để xác nhận đồng bộ.
- Kiểm tra `HANDOFF_GAME_CLASSIFICATION.md` và các migration mới (`0005`–`0008`) nếu cần chạy trên D1 remote.`.
> - Đọc mục gần nhất sau khi `git pull` hoặc khi bắt đầu phiên làm việc mới.
> - Cập nhật file này và commit trước mỗi lần `git push`.

<details>
<summary>Mẫu entry (Template)</summary>

```markdown
## [YYYY-MM-DD HH:mm] — Máy: <HOSTNAME> — Branch: <branch>
- **Tóm tắt:** <Mô tả ngắn gọn lượt đẩy này đã làm những gì>
- **Thay đổi chính:**
  - `<file/path>`: <thay đổi gì>
- **Kiểm tra:** <đã chạy test/build gì, hoặc "Chưa chạy test/build">
- **Bàn giao / Tiếp theo:** <lưu ý cho máy kia nếu có>
```

</details>

---

<!-- LATEST_FIRST -->
## [2026-12-14 14:35] — Máy: CNTT-PM6 — Branch: dev → main (v1.0.48)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.48** (mở lại Cửa hàng, bộ Theme **Phantom Blade Zero**, mã mời nhận xu, xem thử theme 10s trên app thật & thống kê điện năng theo kỳ):
  - **Bộ Theme Phantom Blade Zero (`phantom-blade-zero`)**: thêm bộ trang bị gồm nền video động (`theme-phantom-blade-zero`, 400 xu), khung avatar (`frame.png` với `frameInset: -17.5%`), banner, 3 avatar (`avatar.webp`, `avatar-2.webp`, `avatar-3.webp`), font bundled, hiệu ứng giấy xé nhám (`phantom-blade-zero.css`, `paper-selection.ts`), skill `.agents/skills/gamevault-theme` và tài liệu `docs/THEME_CREATION_GUIDE.md`.
  - **Cửa hàng, Nhiệm vụ & Mã mời (`0034`, `0035`, `0036`)**: mở lại Cửa hàng (`enabled = 1`), bổ sung nhiệm vụ cày xu (`ShopMissions.tsx`, `CoinQuestsPopover.tsx`, `worker/src/shop-missions.ts`) và cơ chế mời bạn nhận xu (+400/+200 xu) qua deep link (`ShopReferrals.tsx`, `ReferralReviews.tsx`, `src/main/invite-link.ts`, `worker/src/routes/referrals.ts`, `status-worker/pages/invite.html`).
  - **Xem thử theme trên màn hình chính (10s)**: cho phép thử trực tiếp theme lên giao diện app thật kèm đếm ngược 10 giây và tự động hoàn nguyên (`ShopView.tsx`, `shop-theme.ts`, `App.tsx`).
  - **Thống kê điện năng theo kỳ & tối ưu UI**: lọc `Hôm nay` / `Tháng này` / `Tất cả` trong `PowerStatsView.tsx` (`src/main/db.ts`, `src/shared/power.ts`), cập nhật `ThemeUpdateIntroDialog.tsx` (`v1.0.48`), `changelog.ts`, tối ưu theme `rebirth-tsushima.css` và `ThemeMotionVideo.tsx`.
  - **Deploy & cấp thưởng D1**: đã chạy migration `0034`, `0035`, `0036` trên `game-vault-d1 --remote`, deploy Worker (`c395f3b0-2e32-442b-a996-90dfd054823a`), và cấp sẵn `theme-phantom-blade-zero` cho người chơi Top 1 hiện tại (**PawPaw**, UID `114122668104914476172`).

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `src/shared/shop.ts`, `src/shared/shop-game-sets.json`, `src/shared/referrals.ts`, `src/shared/power.ts`, `src/shared/types.ts`
- `src/main/main.ts`, `src/main/db.ts`, `src/main/cloud-db.ts`, `src/main/invite-link.ts`, `src/preload/preload.ts`
- `src/renderer/App.tsx`, `src/renderer/shop-theme.ts`, `src/renderer/game-themes.css`, `src/renderer/phantom-blade-zero.css`, `src/renderer/rebirth-tsushima.css`, `src/renderer/index.css`, `src/renderer/community/ShopView.tsx`, `src/renderer/community/ShopMissions.tsx`, `src/renderer/community/ShopReferrals.tsx`, `src/renderer/components/ThemeUpdateIntroDialog.tsx`, `src/renderer/components/PowerStatsView.tsx`
- `worker/migrations/0034_shop_missions.sql`, `worker/migrations/0035_shop_referrals.sql`, `worker/migrations/0036_shop_open.sql`, `worker/src/routes/shop.ts`, `worker/src/routes/referrals.ts`, `worker/src/routes/users.ts`, `worker/src/shop-missions.ts`
- `PENDING_PUSH.md`, `PUSH_LOG.md`, `tests/*`, `docs/*`

### Kiểm tra (Verify)
- `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm test`: 1032/1036 PASS (0 fail, 4 skipped)
- `npm run build`: PASS
- `npx wrangler d1 migrations apply game-vault-d1 --remote -y` & `npm run deploy:worker`: PASS (`c395f3b0-2e32-442b-a996-90dfd054823a`)

### Bàn giao cho máy kia (Notes / Next)
- Đã kích hoạt workflow release GitHub cho `v1.0.48` trên `main`; `PENDING_PUSH.md` đã được làm sạch.

## [2026-11-30 20:49] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.24`**: Tăng `version` lên `1.0.24` trong `package.json` và đẩy tag `v1.0.24` để phát hành bản cập nhật (gồm fix Quét tự động, nút Chọn nhiều để xóa, và tắt tự gợi ý đăng bài kèm ảnh).

### File chính đã thay đổi
- `package.json`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- Đã kiểm tra `npx tsc --noEmit` & `npm run build` ở commit trước (`c11ebc9`).

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions `.github/workflows/release.yml` sẽ tự build và phát hành bản `v1.0.24`.
## [2026-11-30 20:47] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Cải thiện Quét tự động & Thêm xóa hàng loạt trong Thư viện**:
  - Lọc bỏ app hệ thống/media/Office (`Windows Media Player`, `Microsoft Word/Excel/PowerPoint/...`, `VLC`, `PotPlayer`, `OBS`, `PowerShell`, các `.exe` trong `:\Windows\`) trong `src/main/local-game-scanner.ts`.
  - Thêm chuẩn hóa tên gốc `normalizeBaseTitleKey` (bỏ hậu tố `Edition`, `Retail`, `Demo`, `Open Beta`, `Playtest`, `GOTY`, `Remastered`...) để không tạo bản sao khi game gốc đã có sẵn trong thư viện.
  - Thêm chế độ **Chọn nhiều để xóa** trên giao diện Thư viện (`src/renderer/App.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameRowSection.tsx`) giúp tick chọn và xóa hàng loạt.
- **Tắt tính năng tự chụp khoảnh khắc & gợi ý đăng bài kèm ảnh**:
  - Vô hiệu hóa `startHighlightCapture`, `updateHighlightCaptureConfig`, `beginHighlightSession` trong `src/main/highlight-capture.ts` và bỏ mục toggle tương ứng trong `src/renderer/components/SettingsModal.tsx`.

### File chính đã thay đổi
- `src/main/local-game-scanner.ts`, `src/main/highlight-capture.ts`
- `src/renderer/App.tsx`, `src/renderer/components/GameCard.tsx`, `src/renderer/components/GameRowSection.tsx`, `src/renderer/components/SettingsModal.tsx`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.

### Bàn giao cho máy kia (Notes / Next)
- Không có.

## [2026-11-28 17:48] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Phát hành `v1.0.14` — Top 10 Game Offline (Steam) ở Bảng tin + logo app mới + sửa sidebar sticky**:
  - Thêm `GET /api/community/steam-top` trong `worker/src/routes/discovery.ts`: lấy Top 50 từ Steam `ISteamChartsService/GetMostPlayedGames/v1/`, lọc game Offline/Single-player qua `store.steampowered.com/api/appdetails`, cache metadata 14 ngày và kết quả Top 10 trong `community_steam_cache` 30 phút (Worker đã deploy từ session trước).
  - Bảng tin Cộng đồng (`CommunityHub.tsx`, `community.css`): layout 2 cột `.gv-feed-layout` với sidebar sticky bên phải hiển thị Top 10 Game Offline kèm số người đang chơi; sidebar giãn kín chiều dọc khi sticky, 10 dòng giãn đều, hết tràn ngang gây scrollbar (đã verify trên preview harness 5175 + mock 8787).
  - Đổi logo app: `assets/icon.png` (1024×1024 RGBA) + `assets/icon.ico` (7 kích thước 16→256) — icon đỏ bóng với tay cầm trắng, đồng hồ, biểu đồ cột; không đổi code (main.ts/community-notifications.ts/build.win.icon trỏ sẵn).
  - `status-worker/index.js`: đổi `lang="en"` → `lang="vi"` cho trang Privacy & Terms.
  - Tăng `version` lên `1.0.14` trong `package.json`, thêm changelog `1.0.14` trong `src/shared/changelog.ts`, làm sạch `PENDING_PUSH.md`, thêm `.config/` và `worker/admin-assets.bak/` vào `.gitignore`.

### File chính đã thay đổi
- `worker/src/routes/discovery.ts`, `src/shared/community.ts`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/community.css`
- `assets/icon.png`, `assets/icon.ico`, `status-worker/index.js`
- `package.json`, `src/shared/changelog.ts`, `PENDING_PUSH.md`, `PUSH_LOG.md`, `.gitignore`, `AI_WORKFLOW_GUIDE.md` (mới)

### Kiểm tra (Verify)
- `npx tsc --noEmit`, `npx tsc --noEmit -p worker/tsconfig.json`, `npm run build` — PASS.
- `npm test` — PASS 566/570 (0 fail, 4 skipped).

### Bàn giao cho máy kia (Notes / Next)
- Cloudflare Worker đã deploy trước đó cho endpoint steam-top, không cần deploy lại.
- GitHub Actions `release.yml` sẽ tự build và phát hành `v1.0.14` (exe nhúng icon mới qua electron-builder); Windows có thể cache icon cũ ở Explorer/taskbar khi chạy dev trực tiếp.

## [2026-11-27 16:18] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Đẩy game đang chạy lên giao diện ngay lập tức (`src/main/main.ts`, `src/renderer/App.tsx`)**:
  - Trong `tracker.onSessionStarted`, gửi ngay `game:updated` cho `mainWindow` khi phát hiện `.exe` game bắt đầu chạy (không còn đợi tới lúc thoát game `onSessionClosed` mới đẩy).
  - Trong `App.tsx`, `onGameUpdated` thực hiện upsert (thêm mới nếu chưa có trong `games`, cập nhật nếu đã có) và đồng bộ `getTrackerStatus()` ngay lập tức để game hiện lên mục **"Game chơi gần đây"** kèm huy hiệu **Đang chơi**.
- **Bump version `1.0.4`** (tự động build & release qua `.github/workflows/release.yml` trên nhánh `main`).

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.

### Bàn giao / Tiếp theo cho máy kia
- Kiểm tra release `v1.0.4` trên GitHub Releases.

## [2026-11-27 16:15] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Tách workflow CI (`dev`/`test`) và Auto-Release (`main` prod)**:
  - Thêm `.github/workflows/ci.yml` chạy `tsc`, `build`, `npm test` trên nhánh `dev`, `test` và Pull Request vào `main`.
  - Cập nhật `.github/workflows/release.yml` tự động build & publish bản cài đặt Windows lên GitHub Releases mỗi khi push lên `main` hoặc tag `v*` (tránh bị chặn bởi test `monthly-rankings.test.js` ngoài luồng desktop).

### Kiểm tra (Verify)
- Đã push `main` và tag `v1.0.3` để GitHub Actions tự publish bản `1.0.3`.

### Bàn giao / Tiếp theo cho máy kia
- Khi code/test thử nghiệm thì push lên nhánh `dev` (hoặc `test`); khi chốt phát hành cho người dùng thì bump `version` trong `package.json` và merge/push vào `main`.

## [2026-11-27 16:06] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Cấu hình `releaseType: "release"` trong `package.json`**:
  - Đảm bảo `electron-builder --win --publish always` phát hành bản chính thức (không bị giữ ở trạng thái Draft) để `electron-updater` nhận diện và tự động tải về cho người dùng.

### Kiểm tra (Verify)
- Re-push tag `v1.0.3` để GitHub Actions build & publish bản `1.0.3`.

### Bàn giao / Tiếp theo cho máy kia
- Chờ workflow `v1.0.3` hoàn tất trên GitHub Actions.

## [2026-11-27 16:02] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Auto-update kiểu Discord (`src/main/updater.ts`, `src/renderer/App.tsx`)**:
  - Kiểm tra cập nhật sau khi mở app `1.5s` và định kỳ mỗi `30 phút` (thay vì 4 giờ), giữ `autoDownload = true` và `autoInstallOnAppQuit = true`.
  - Hiển thị banner tiến trình tải bản cập nhật ngay trên giao diện chính (available / downloading % / downloaded → nút **Cập nhật & Khởi động lại**).
- **Bump version `1.0.3`**.

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npm run build`: Pass.

### Bàn giao / Tiếp theo cho máy kia
- Đã push tag `v1.0.3` để GitHub Actions build & publish bản cài đặt Windows mới.

## [2026-11-27 16:01] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Sửa workflow `.github/workflows/release.yml`**:
  - Bỏ `working-directory: GameVault` và đổi `cache-dependency-path: package-lock.json` để khớp với root repository trên GitHub Actions (fix lỗi `Setup Node.js` trên tag `v1.0.2`).

### Kiểm tra (Verify)
- Đã cập nhật và re-push tag `v1.0.2` để GitHub Actions build & publish Windows installer.

### Bàn giao / Tiếp theo cho máy kia
- Kiểm tra GitHub Actions / GitHub Releases `v1.0.2` hoàn tất.

## [2026-11-27 14:24] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Fix treo/kẹt bấm sau khi xóa game & trên máy NVIDIA**:
  - Thêm `src/renderer/components/ConfirmModal.tsx` thay toàn bộ `window.confirm()` trong `App.tsx`, `GameDetail.tsx`, `SyncModal.tsx` (tránh lỗi kẹt focus/compositor của Chromium trên Electron Windows).
  - Reset sạch state modal `Thêm trò chơi mới` và bỏ `backdrop-blur-md` / `required` native trong `App.tsx`.
  - Chuyển `FpsMonitor.startCapture` (`src/main/fps-monitor.ts`) sang `async` (`execFile` + `setTimeout`), bỏ `spawnSync` + `Atomics.wait` chặn main thread.
  - Thêm listener `render-process-gone` và `child-process-gone` trong `src/main/main.ts`.
- **Hệ thống Log local + gửi log về Cloudflare Worker**:
  - Thêm `src/main/logger.ts` ghi `gamevault.log`, migration `worker/migrations/0010_client_logs.sql`, route `worker/src/routes/logs.ts` (`POST /api/logs`, `GET /api/admin/logs`), và nút **"Gửi log lỗi"** / **"Mở log"** trong `SettingsModal.tsx`.
- **Deploy Worker & Đóng gói `v1.0.1`**:
  - Đã chạy `0010_client_logs.sql` lên D1 remote (`game-vault-d1`) và `npm run deploy:worker`.
  - Tăng version `package.json` lên `1.0.1` và đóng gói sạch `GameVault/release/`.

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass.
- `npm test`: Pass (544 tests: 540 pass, 0 fail, 4 skipped).
- `npm run pack:win`: Pass (`GameVault-Setup-1.0.1.exe`, `GameVault-Web-Setup-1.0.1.exe`, `GameVault-Portable-1.0.1.exe`).

### Bàn giao / Tiếp theo cho máy kia
- Tạo GitHub Release `v1.0.1` trên `SonhocCodee/GameVault` và đính kèm `latest.yml`, `GameVault-Setup-1.0.1.exe`, `GameVault-Setup-1.0.1.exe.blockmap` để máy cài bản Setup tự động cập nhật.

## [2026-11-27 10:15] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Bảng xếp hạng tháng (`MonthlyRankings`)**:
  - Thêm `MONTHLY_RANKINGS.md`, `worker/migrations/0009_monthly_rankings.sql`, `worker/src/monthly-rankings.ts`, `worker/src/ranking-eligibility.ts`, `src/shared/monthly.ts`, `src/renderer/community/MonthlyRankings.tsx`, `src/renderer/community/monthly.css`, `tests/monthly-rankings.test.js`.
  - Cập nhật `worker/schema.sql`, `worker/src/routes/community.ts`, `src/shared/community.ts`, `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/DesktopCommunity.tsx`, `src/renderer/community/GameHub.tsx`, `scripts/community-preview.js`, `tests/community.test.js`.
- **Cô lập thư viện theo tài khoản (`Account Library Isolation`)**:
  - Thêm `src/main/account-library.ts` và `tests/account-library.test.js`.
  - Cập nhật `src/main/auth.ts`, `src/main/cloud-db.ts`, `src/main/main.ts`, `src/main/tracker.ts`, `src/main/importer.ts`, `src/main/ptwatch.ts`, `src/main/fps-monitor.ts`, `src/main/performance-context.ts`, `tests/auth.test.js`, `tests/library-sync.test.js`.
- **Dọn UI & gỡ `ImportModal`**:
  - Xóa `src/renderer/components/ImportModal.tsx`; cập nhật `src/preload/preload.ts`, `src/renderer/App.tsx`, `src/renderer/components/Navbar.tsx`, `src/shared/types.ts`, `tests/ui.test.js`.

### Kiểm tra (Verify)
- `npx tsc --noEmit`: Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm run build`: Pass (`scripts/build.js` + `vite build`).
- `npm test`: Pass (544 tests: 540 pass, 0 fail, 4 skipped).

### Bàn giao / Tiếp theo cho máy kia
- Sau khi `git pull`, chạy `npm run build` và `npm test` trong `GameVault/` để xác nhận đồng bộ.
- Khi deploy bảng xếp hạng tháng lên production, chạy migration `worker/migrations/0009_monthly_rankings.sql` trên D1 trước khi `npm run deploy:worker` (chi tiết trong `MONTHLY_RANKINGS.md`).

## [2026-11-26 19:34] — Máy: CNTT-PM6 — Branch: main

### Tóm tắt công việc
- **Security Hardening & Clean Packaging**:
  - Thêm `src/main/secure-storage.ts`, `.agents/rules/security-hardening.md`, `.agents/rules/release-packaging.md`.
  - Cập nhật `scripts/build.js`, `scripts/ensure-config.js`, `wrangler.toml`, `worker/src/auth.ts`, `src/main/auth.ts`, `src/main/settings.ts`, `src/main/main.ts` để mã hóa secret local, khóa quyền Worker và đóng gói sạch.
- **Public Profiles, Images, Follows & Community**:
  - Thêm `worker/migrations/0005_public_profiles_and_images.sql`, `0006_user_follows.sql`, `worker/src/routes/follows.ts`, `worker/src/routes/images.ts`.
  - Thêm `CommunitySearch.tsx`, `FollowButton.tsx`, `ProfileEditor.tsx`, `profile-presets.ts`, `scripts/generate-profile-presets.mjs`, `public/`.
- **Game Classification & Playtime Provenance**:
  - Thêm `worker/migrations/0007_game_classification.sql`, `0008_playtime_provenance.sql`, `worker/src/game-metadata.ts`, `HANDOFF_GAME_CLASSIFICATION.md`.
  - Cập nhật `src/main/tracker.ts`, `src/main/db.ts`, `src/main/cloud-db.ts`, `src/main/covers.ts`, `src/main/wishlist.ts` và các component UI liên quan.
- **Status Worker & Tests**:
  - Thêm `status-worker/` và các bộ test mới: `tests/security.test.js`, `tests/game-metadata.test.js`, `tests/playtime-provenance.test.js`, `tests/playtime-provenance-local.test.js`.

### Kiểm tra (Verify)
- Chưa chạy lại build/test trong lượt đẩy này (được yêu cầu push trực tiếp).

### Bàn giao / Tiếp theo cho máy kia
- Sau khi `git pull`, chạy `npm run build` và `npm test` trong `GameVault/` để xác nhận đồng bộ.
- Kiểm tra `HANDOFF_GAME_CLASSIFICATION.md` và các migration mới (`0005`–`0008`) nếu cần chạy trên D1 remote.

## [2026-11-26 13:49] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- Đã chạy migration `worker/migrations/0004_library_sync_epoch.sql` lên D1 production (`game-vault-d1`) và deploy Worker mới (`7b123049-3441-4bf2-a1b6-fe66a157afbc`).

### Kiểm tra (Verify)
- `npx wrangler d1 execute game-vault-d1 --remote --file=worker/migrations/0004_library_sync_epoch.sql`: Thành công (`success: true`).
- `npm run deploy:worker`: Build `admin-web`, `community-web` và deploy `game-vault-worker` thành công (Version ID `7b123049-3441-4bf2-a1b6-fe66a157afbc`).

### Bàn giao / Tiếp theo cho máy kia
- Khi máy kia `git pull` về:
  1. Chạy `npm run build` rồi **thoát hẳn app GameVault đang chạy ngầm ở System Tray** (nếu có) và mở lại bản mới.
  2. Trên máy chuẩn (`DESKTOP-BU4IIOC`), mở **Đồng bộ** → bấm **Đặt máy này làm chuẩn (Ghi đè Cloud)** (1 lần).
  3. Trên máy kia, chỉ cần mở app hoặc bấm **Đồng bộ** bình thường: app sẽ tự nhận `sync_epoch` mới (`authoritativePull: true`), tự kéo lại toàn bộ thư viện & `sessions` chuẩn từ Cloud (tự sửa/giảm giờ chơi bị lệch và xóa game/session rác).

## [2026-11-26 13:46] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Bổ sung cơ chế Đồng bộ chuẩn hóa theo `sync_epoch` & Chế độ Ghi đè Cloud (`mode: 'overwrite'`)**:
  - Cho phép chọn **Đặt máy này làm chuẩn (Ghi đè Cloud)** trong `SyncModal` để xóa dữ liệu lệch (`user_library`, `user_sessions`) trên Cloud và nạp 100% dữ liệu từ máy chuẩn, đồng thời tăng `sync_epoch` trong `user_sync_state`.
  - Khi máy khác bấm **Đồng bộ** bình thường với `clientSyncEpoch < serverSyncEpoch`, Worker từ chối merge dữ liệu lệch từ máy đó lên và trả về `authoritativePull: true` kèm bản chuẩn từ Cloud; Client tự động mirror chính xác `playtime_minutes` (cho phép giảm giờ thừa), `status`, `completed_at`, xóa game/session rác và nạp lại `sessions` chuẩn.

### File chính đã thay đổi
- `worker/src/routes/library.ts`, `worker/schema.sql`, `worker/migrations/0004_library_sync_epoch.sql`: Thêm `user_sync_state`, xử lý `mode: 'overwrite'`, kiểm tra `clientSyncEpoch` và trả `authoritativePull`.
- `src/main/cloud-db.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`: Lưu `library_sync_epoch` trong `app_settings`, truyền `LibrarySyncOptions`, xử lý mirror toàn bộ thư viện & `sessions` khi `authoritativePull = true`.
- `src/renderer/components/SyncModal.tsx`: Thêm nút **Đặt máy này làm chuẩn (Ghi đè Cloud)** và thông báo khi kéo bản chuẩn từ Cloud.
- `tests/library-sync.test.js`: Bổ sung test kiểm tra luồng overwrite trên máy chuẩn → máy lệch tự động pull về khớp 100% → sync cộng thêm giờ sau đó bình thường.

### Kiểm tra (Verify)
- `npm run build` (Electron main/preload + Vite): Pass.
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
- `npm test`: **479/479 tests pass** (`96 suites`, `0 fail`, `0 skipped`).

### Bàn giao / Tiếp theo
- Chạy migration `worker/migrations/0004_library_sync_epoch.sql` lên D1 production (`game-vault-d1`) và `npm run deploy:worker`.
- Sau khi deploy: trên máy chuẩn bấm **Đặt máy này làm chuẩn (Ghi đè Cloud)** trong `SyncModal`; trên máy kia mở app (thoát hẳn Tray nếu đang mở bản cũ) và bấm **Đồng bộ** để tự kéo toàn bộ dữ liệu chuẩn về.

## [2026-11-26 13:42] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- **Lịch sử hoạt động (`ProfileActivity.tsx`)**: Thêm `excludeKind=review` khi tải `Bài đã đăng`, đảm bảo chỉ hiển thị bài đăng mạng xã hội từ Bảng tin (không lẫn bài đánh giá sao).
- **Loại bỏ app/game treo máy khỏi BXH giờ chơi (`worker/src/routes/community.ts`)**: Thêm bộ lọc `notIdleSql` / `IDLE_APP_KEYS` & `IDLE_APP_TITLES` (`TBH: Task Bar Hero`, `Wallpaper Engine`, `Lossless Scaling`, `Bongo Cat`, `Banana`, `Desktop Mate`, `VTube Studio`) ở `/rankings`, `/players`, `/me`, `/profiles/:uid` — nhờ vậy `Crimson Desert` (220h) đứng top #1 giờ chơi và làm banner chính xác.
- **Chuyển `Top game` & `Top người chơi` sang danh sách xếp hạng theo chiều dọc (`CommunityHub.tsx`, `PlayerBoard.tsx`, `community.css`)**:
  - `Top game`: Danh sách 1 cột xếp hạng từ trên xuống dưới (`.gv-game-list` / `.gv-game-row`), mỗi hàng có ảnh bìa nền mờ atmospheric, poster đứng lớn (`92×130` cho Top 3, `78×110` cho #4+), thông tin đánh giá và 3 ô thống kê + điểm.
  - `Top người chơi`: Danh sách 1 cột xếp hạng từ trên xuống dưới (`.gv-player-list` / `.gv-player-row`), hiển thị Top 3 game chơi nhiều nhất ở cột bên phải ngay trong hàng thay vì popup `position: absolute` bị cắt ở mép dưới màn hình.

### File chính đã thay đổi
- `src/renderer/community/ProfileActivity.tsx`
- `src/renderer/community/PlayerBoard.tsx`
- `src/renderer/community/CommunityHub.tsx`
- `src/renderer/community/community.css`
- `worker/src/routes/community.ts`

### Kiểm tra (Verify)
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass (exit 0).
- `npm run build`, `npm run build:admin`, `npm run build:community`: Pass.
- `npm test`: **478 pass / 0 fail / 0 skipped** (96 suites).

### Bàn giao cho máy kia (Notes / Next)
- Đã deploy Worker + `/community/` assets lên Cloudflare (`game-vault-worker`).
- Thoát hẳn GameVault Desktop (kể cả System Tray) và mở lại để nạp bản build UI mới.

## [2026-11-26 12:55] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- Thiết kế lại toàn bộ giao diện tab **Top game cộng đồng** (`CommunityHub.tsx` + `community.css`):
  - Gom thanh tìm kiếm và bộ lọc sắp xếp vào một toolbar full-width gọn gàng (`.gv-topgames-toolbar`).
  - Thay podium và danh sách hàng ngang ảnh nhỏ bằng **Card Showcase lưới 3 cột** (`.gv-podium-grid` cho Top 3 và `.gv-game-grid` cho hạng #4+): mỗi card có ảnh bìa rộng (`bannerUrl` / Steam header / blurred poster fallback), poster đứng kích thước lớn (`86×124` cho Top 3, `74×106` cho hạng #4+) chồng lên banner, huy hiệu hạng + điểm đánh giá nổi trên góc, và cụm 3 ô thống kê (`Giờ chơi`, `Người chơi`, `Phá đảo`) đầy đặn không còn khoảng trống thừa.
- Bổ sung trường `bannerUrl` trong `GET /api/community/rankings` (`worker/src/routes/community.ts` & `src/shared/community.ts`).

### File chính đã thay đổi
- `src/shared/community.ts`
- `worker/src/routes/community.ts`
- `src/renderer/community/CommunityHub.tsx`
- `src/renderer/community/community.css`

### Kiểm tra (Verify)
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass (exit 0).
- `npm run build`, `npm run build:admin`, `npm run build:community`: Pass.
- `npm test`: **478 pass / 0 fail / 0 skipped** (96 suites).

### Bàn giao cho máy kia (Notes / Next)
- Đã deploy Worker + `/community/` assets lên Cloudflare (`game-vault-worker`).
- Thoát hẳn GameVault Desktop (kể cả System Tray) và mở lại để nạp UI mới.

## [2026-11-26 12:51] — Máy: DESKTOP-BU4IIOC — Branch: main

### Tóm tắt công việc
- Thiết kế lại trang **Hồ sơ** (`Hồ sơ` tab & public profile) theo phong cách Discord / Threads / Facebook: cover banner (từ game chơi nhiều nhất), avatar chồng lên banner (`referrerPolicy="no-referrer"`), bio, thống kê (`Thư viện`, `Đã phá đảo`, `Giờ chơi`), sub-tabs (`Lịch sử hoạt động` | `Thư viện của tôi`), và nút **"Chỉnh sửa hồ sơ"** mở modal chỉnh sửa/riêng tư (không còn hiện form + nút "Lưu hồ sơ" thường trực).
- Thiết kế lại **Top người chơi** (`PlayerBoard.tsx`): thẻ player có cover banner, avatar, thống kê, game top #1, và hover để xem preview Top 3 game chơi nhiều giờ nhất (poster, tên, giờ chơi, trạng thái).
- Làm sạch **Lịch sử hoạt động** (`ProfileActivity.tsx` + `PostCard.tsx` prop `hideSave`): chỉ hiển thị lịch sử bài đăng và bình luận của bản thân, bỏ nút "Lưu" dư thừa.
- Bổ sung dữ liệu Worker (`worker/src/routes/community.ts` & `src/shared/community.ts`): trả `bannerUrl` + tổng thống kê ở `/me` và `/profiles/:uid`, và trả `bio`, `bannerUrl`, `topGames` ở `/players?includeTopGames=1` (giữ nguyên payload mặc định cho backward-compatibility).
- Khắc phục tải avatar Google (`Avatar` dùng `referrerPolicy="no-referrer"` và giữ fallback `photoUrl` từ shell auth trong `identity.ts`).

### File chính đã thay đổi
- `src/shared/community.ts`
- `worker/src/routes/community.ts`
- `src/renderer/community/CommunityWidgets.tsx`
- `src/renderer/community/identity.ts`
- `src/renderer/community/PostCard.tsx`
- `src/renderer/community/ProfileActivity.tsx`
- `src/renderer/community/PlayerBoard.tsx`
- `src/renderer/community/CommunityHub.tsx`
- `src/renderer/community/community.css`

### Kiểm tra (Verify)
- `npx tsc --noEmit -p worker/tsconfig.json`: Pass (exit 0).
- `npm run build` / `npm run build:admin` / `npm run build:community`: Pass.
- `npm test`: **478 pass / 0 fail / 0 skipped** (96 suites).

### Bàn giao cho máy kia (Notes / Next)
- Đã deploy Worker + `/community/` assets lên Cloudflare (`game-vault-worker`).
- Thoát hẳn GameVault Desktop (kể cả System Tray) và mở lại để nạp bản build UI mới.

## [2026-11-26 12:46] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Thiết kế lại card Top 3 & danh sách Top game rõ nhãn tiếng Việt (`Giờ chơi`, `Người chơi`, `Phá đảo`, `★ điểm/10`), sửa lỗi CSS specificity làm `.gv-rank-row` bị co giữa, đặt mặc định Top game sắp theo `Tổng giờ chơi` + tie-break theo điểm đánh giá, cập nhật `DesktopCommunity` tự refresh sau khi sync điểm, và bật `share_library = 1` + nạp `community_library` (55 game) cho tài khoản trên production D1.
- **Thay đổi chính:**
  - `src/renderer/community/community.css`: Thêm `!important` cho `.gv-rank-row` grid (`44px minmax(0, 1fr) auto`), `min-width: 0; width: 100%; overflow-x: hidden;` cho `.gv-community`/`.gv-stack`, và `.gv-stat-mini-grid` cho Top 3.
  - `src/renderer/community/CommunityHub.tsx`: Đổi sắp xếp mặc định Top game sang `hours` (`Tổng giờ chơi`), bỏ các pill số `0` tối nghĩa và thay bằng nhãn rõ ràng (`Giờ chơi`, `Người chơi`, `Phá đảo`, `X lượt đánh giá`, `★ X.X/10`).
  - `src/renderer/community/DesktopCommunity.tsx`: Refresh `reviewVersion` khi `syncReviews()` có `synced > 0 || migrated > 0`.
  - `worker/src/routes/community.ts`: Sắp xếp tie-break `/rankings` theo `COALESCE(r.averageScore,0) DESC, COALESCE(r.reviewCount,0) DESC`.
- **Kiểm tra:**
  - `npx tsc --noEmit -p worker/tsconfig.json`, `npm run build`, `npm run build:admin`, `npm run build:community`: Pass.
  - `npm test`: **478/478 tests pass** (`96 suites`, `0 fail`, `0 skipped`).
  - Cloudflare Production (`16cefe57-85f4-4684-ad04-542d07f6399b` & D1 `game-vault-d1`): Đã bật `share_library = 1` và đồng bộ `55` game vào `community_library`; kiểm tra live `/api/community/rankings?sort=hours` đã trả đủ `Crimson Desert` (`220 giờ`, `10 điểm`, `1 phá đảo`), `Sekiro` (`104 giờ`, `10 điểm`), `Red Dead Redemption 2` (`90 giờ`, `10 điểm`), `FFVII Rebirth` (`84 giờ`, `10 điểm`).
- **Bàn giao / Tiếp theo:** Thoát hẳn app GameVault (kể cả System Tray) rồi mở lại để nạp giao diện Top game mới và xem số liệu thực tế đầy đủ.

## [2026-11-26 11:39] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Sửa triệt để lỗi không load được ảnh trong tab Cộng đồng Desktop (`community:baseUrl`), tách riêng Bảng tin kiểu Facebook (ẩn review tự động, đặt khung đăng bài lên đầu), sửa layout Podium Top 3 game không bị rớt dòng, lọc trùng bản ghi `t_*` trong Top game (Alan Wake 2), và thêm nút 1-click bật chia sẻ giờ chơi lên BXH.
- **Thay đổi chính:**
  - `src/main/main.ts`: Truyền `getCloudConfig()` vào `getWorkerBaseUrl(getCloudConfig())` trong IPC `community:baseUrl` (fix nguyên nhân mọi ảnh `/api/images/...` bị trỏ về `127.0.0.1:8787`).
  - `worker/src/routes/community.ts`: Hỗ trợ `?excludeKind=review` ở `GET /api/community/posts` và loại bỏ bản ghi `t_*` trùng tên với game có `steam_id` trong `GET /api/community/rankings`.
  - `src/renderer/community/CommunityHub.tsx`, `PostComposer.tsx`, `community.css`: Bảng tin kiểu Facebook (khung đăng bài nhanh ngay đầu + truyền `excludeKind=review` để review nằm riêng trong từng game), sửa CSS `.gv-podium-card` chống rớt chữ dọc, thêm banner 1-click **"Công khai giờ chơi lên BXH ngay"** trên Top game.
  - `tests/community.test.js`: Bổ sung test cho `excludeKind=review` và chống trùng `t_*` trong `/rankings`.
- **Kiểm tra:**
  - `npx tsc --noEmit -p worker/tsconfig.json`, `npm run build`, `npm run build:admin`, `npm run build:community`: Pass.
  - `npm test`: **478/478 tests pass** (`96 suites`, `0 fail`, `0 skipped`).
- **Bàn giao / Tiếp theo:** Thoát hẳn app GameVault ở System Tray (nếu đang mở) rồi mở lại để nạp bản build mới (ảnh sẽ load đầy đủ), sau đó bấm **Công khai giờ chơi lên BXH ngay** trên Top game (hoặc bật trong Hồ sơ) để `Crimson Desert` 220h và toàn bộ 59 game hiện đủ trên BXH.

## [2026-11-26 11:32] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Hoàn thiện đồng bộ Cloud 100% (bao gồm `completed_at` và từng phiên chơi `user_sessions`), đại tu toàn diện giao diện & UX tab Cộng đồng (`CommunityHub`, `GameHub`, `PostCard`, `PostComposer`, `PlayerBoard`, `GamePlayers`, `PerformancePanel`, `ScreenshotShare`, `MonthlyPick`), chạy migration D1 + deploy Cloudflare Worker & `/community/` lên production.
- **Thay đổi chính:**
  - `worker/migrations/0003_user_sessions.sql`, `worker/schema.sql`, `worker/src/routes/library.ts`, `worker/src/types.ts`, `src/shared/types.ts`, `src/main/cloud-db.ts`: Thêm bảng `user_sessions` trên D1, chuẩn hóa `clientUpdatedAt` sang UTC ISO-8601, đồng bộ 2 chiều các phiên chơi thực tế (`source != 'manual'`) và gộp bằng `recalculatePlaytime` để lịch sử giờ chơi theo tháng giống nhau 100% giữa các máy; bỏ `last_played_at` sai khi tạo game mới.
  - `worker/src/routes/community.ts`, `worker/src/routes/discovery.ts`, `src/shared/community.ts`: Lọc bài review rỗng khỏi Bảng tin công khai, bổ sung `avatarUrl`, `reviewScore`, `reviewDropped`, `playtimeMinutes` (chỉ trả về khi có giá trị).
  - `src/renderer/community/*`: Thiết kế lại toàn bộ giao diện & tính năng Cộng đồng đồng bộ theme tối GameVault (`community.css`, `CommunityWidgets.tsx` với `ConfirmModal`, `ReportModal`, `ImageLightbox`, `Avatar`, `KindBadge`); `PostComposer` có tìm game + ảnh cover + preview/kéo-thả tối đa 3 ảnh; `PostCard` có huy hiệu chủ đề, điểm đánh giá, timestamp bình luận; Top game có podium Top 3 + danh sách thẻ poster; `GameHub` chia tab `Cấu hình & FPS` (parse cấu hình Steam 2 cột + thống kê FPS trung bình/PresentMon + lọc GPU/độ phân giải/preset), `Đánh giá` (chọn điểm 1–10 trực quan), `Bài viết & Ảnh`, `Người chơi`.
  - `src/main/drive.ts`, `src/renderer/components/SettingsModal.tsx`: Định dạng dung lượng TB/GB và hiển thị thông tin Drive Quota gọn hơn.
  - `tests/library-sync.test.js`: Bổ sung test đồng bộ `user_sessions` và `completed_at` giữa 2 máy.
- **Kiểm tra:**
  - `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
  - `npm run build`, `npm run build:admin`, `npm run build:community`: Pass.
  - `npm test`: **477/477 tests pass** (`96 suites`, `0 fail`, `0 skipped`).
  - Cloudflare Production (`game-vault-worker` Version `f3548af2-5475-4fc0-9ca2-99ece3ffbb9a`, D1 `game-vault-d1`): Đã ghi nhận `0002_completed_at.sql`, áp dụng `0003_user_sessions.sql`, deploy Worker + `/community/` static assets; kiểm tra `/health`, `/community/`, `/api/community/rankings`, `/api/community/posts` đều trả HTTP 200.
- **Bàn giao / Tiếp theo:** Mở app GameVault trên máy còn giữ đủ `completed_at` & lịch sử session và bấm **Sync** để đẩy toàn bộ `user_sessions` + `completed_at` lên Cloud, sau đó bấm **Sync** trên máy kia để kéo đồng bộ về.

## [2026-11-26 11:18] — Máy: CNTT-PM6 — Branch: main
- **Tóm tắt:** Hoàn thiện và đẩy toàn bộ tính năng Cộng đồng (`/community/` web & Desktop), chia sẻ hiệu năng/cấu hình game, đồng bộ `completed_at` lên Cloud (`0002_completed_at.sql`), nhận diện game qua Discord Detectable (`discord-detectable.ts`), và cải thiện độ bền vững lưu trữ cover trên Worker.
- **Thay đổi chính:**
  - `community-web/`, `src/renderer/community/`, `src/shared/community.ts`, `src/renderer/components/CommunityView.tsx`, `Navbar.tsx`, `AuthBadge.tsx`, `GameDetail.tsx`, `App.tsx`: Xây dựng giao diện Cộng đồng cho cả Desktop và Web công khai (`/community/`), bài viết gắn game, ảnh nén, spoiler, thích/bình luận/lưu bài, bảng xếp hạng, khám phá game và báo cáo hiệu năng.
  - `worker/src/routes/community.ts`, `worker/src/routes/discovery.ts`, `worker/src/community-common.ts`, `worker/schema.sql`, `worker/migrations/0001_community.sql`, `worker/migrations/0002_completed_at.sql`: Thêm API cộng đồng, discovery/Steam requirements, đồng bộ `completed_at` (`library.ts`, `src/main/cloud-db.ts`), và siết kiểm tra cover persistence (`covers.ts`, `images.ts`, `reviews.ts`, `leaderboard.ts`, `users.ts`).
  - `src/main/discord-detectable.ts`, `src/main/game-settings.ts`, `src/main/performance-context.ts`, `src/main/tracker.ts`, `src/main/db.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts`: Thêm nhận diện game từ danh sách Discord detectable, đọc cấu hình/hiệu năng máy & game.
  - `tests/`: Bổ sung `community.test.js`, `community-identity.test.js`, `game-settings.test.js`, `worker-cover-persistence.test.js` và cập nhật `cloud-db.test.js`, `library-sync.test.js`, `tracker.test.js`, `worker-backend.test.js`.
  - Tài liệu: `PRODUCT.md`, `DEPLOYMENT_HANDOFF.md`, `COMMUNITY_*.md`, `scripts/community-preview.js`, `wrangler.toml`, `package.json`, `.gitignore`.
- **Kiểm tra:**
  - `npm run build` (Electron main/preload + Vite renderer): Pass.
  - `npx tsc --noEmit -p worker/tsconfig.json`: Pass.
  - `npm test`: **472/476 tests pass** (`96 suites`, `0 fail`, `4 skipped`).
  - `npm run build:community`: Thất bại do lỗi khóa file Windows `EPERM` khi xóa `worker/admin-assets/community/assets/index-BPwW_uM4.css`.
- **Bàn giao / Tiếp theo:** `0001_community.sql` và Worker đã được deploy lên production trước đó; lưu ý kiểm tra/chạy migration `0002_completed_at.sql` lên D1 (`game-vault-d1`) và deploy Worker mới nhất để đồng bộ `completed_at` lên Cloud.

## [2026-11-26 10:57] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Thiết kế lại tab **Tất cả** trong thư viện: hàng đầu giữ **Game chơi gần đây**, phân cách rõ với phần dưới hiển thị **Tất cả game** dạng lưới đầy đủ kèm ô tìm kiếm, lọc trạng thái và sắp xếp (mặc định A - Z).
- **Thay đổi chính:**
  - `src/renderer/App.tsx`: Thêm `allSearchQuery`, `allStatusSubFilter`, `allSortBy` (`title_asc` mặc định, `title_desc`, `playtime_desc`, `recent_played`, `rating_desc`), `filteredAllGames`, vạch phân cách "Toàn bộ thư viện" và lưới `GameCard` đầy đủ cho toàn bộ game.
- **Kiểm tra:**
  - `npm run build`: Build Electron main/preload và Vite thành công.
  - `npm test`: **405/405 tests pass** (`93 suites`, `0 fail`).
- **Bàn giao / Tiếp theo:** Nếu app đang chạy ngầm ở System Tray trên máy `DESKTOP-BU4IIOC`, thoát hẳn rồi mở lại để dùng bản build mới.

## [2026-11-26 10:53] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Sửa tab "Theo dõi thời gian chơi" không còn dính các game chỉ chỉnh giờ thủ công (`manual` audit rows như Dark Souls III, Armored Core VI, Baldur's Gate 3, Forza Horizon 5, The Witcher 3, Ghost of Tsushima, Dead Space -1500m) vào Tháng 11, tính gộp khoảng thời gian (interval union) theo tháng để chống đếm trùng giữa `tracker` / `amd_import` / `ptwatch`, và bổ sung chống cộng giờ khi máy sleep/hibernate trong `PlaytimeTracker`.
- **Thay đổi chính:**
  - `src/renderer/components/TimelineView.tsx`: Bỏ qua các bản ghi `source === 'manual'` trong tab "Theo dõi thời gian chơi" và dùng `computeUnionMinutes` (interval union) thay vì cộng dồn thô `duration_minutes`.
  - `src/main/db.ts`: Loại trừ `source = 'manual'` khỏi truy vấn `last_played_at` trong `getGames()` để việc chỉnh giờ thủ công không làm sai ngày chơi gần nhất.
  - `src/main/tracker.ts`: Theo dõi `lastPollTime` trên `activeSession` và thêm `SLEEP_GAP_MS` (120s) trong `pollOnce()` để tự đóng session tại `lastPollTime + 30s` khi máy sleep/hibernate thay vì cộng cả thời gian ngủ vào giờ chơi.
  - `tests/tracker.test.js`, `tests/db.test.js`: Bổ sung test `pollOnce` sleep/hibernate gap và `getGames` `last_played_at` bỏ qua `manual`.
- **Kiểm tra:**
  - `npm test`: **405/405 tests pass** (`93 suites`, `0 fail`).
  - `npm run build`: Build Electron main/preload và Vite thành công.
- **Bàn giao / Tiếp theo:** Nếu app GameVault đang mở/chạy ngầm ở System Tray trên máy `DESKTOP-BU4IIOC`, cần thoát hẳn rồi mở lại để dùng bản build mới. Máy kia khi `git pull` vẫn cần ghép với bản sửa đồng bộ `completed_at` nếu chưa push.

## [2026-11-26 10:41] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Sửa fallback ngày trong `TimelineView.tsx` để game phá đảo hoặc thiếu session không bị nhảy nhầm sang tháng tạo DB (`created_at`), đồng thời phát sự kiện `game:updated` khi kết thúc phiên chơi trong `main.ts`.
- **Thay đổi chính:**
  - `src/renderer/components/TimelineView.tsx`: Gỡ fallback `created_at` ở tab "Tất cả game" và nhánh game chưa có session; với tab game phá đảo chỉ dùng `game.completed_at` thay vì fallback sang `last_played_at`.
  - `src/main/main.ts`: Gửi IPC `game:updated` về renderer trong `tracker.onSessionClosed` khi session hợp lệ (`!result.discarded && result.gameId`).
- **Kiểm tra:**
  - `npm test`: **403/403 tests pass** (`93 suites`, `0 fail`).
  - `npm run build`: Build Electron main/preload và Vite thành công.
- **Bàn giao / Tiếp theo:** Máy kia đang có bản sửa đồng bộ `completed_at` trên Cloud (`0002_completed_at.sql`, `library.ts`, `cloud-db.ts`, `TimelineView.tsx`, `library-sync.test.js`) chưa đẩy lên remote — khi máy kia `git pull` cần chú ý ghép `TimelineView.tsx`, sau đó migrate D1, deploy Worker, rồi mở app trên máy `DESKTOP-BU4IIOC` bấm Sync để đẩy toàn bộ `completed_at` lên Cloud.

## [2026-11-25 10:43] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Chặn triệt để ảnh ngang (landscape) vào slot Poster 2:3 từ gốc ở cả Worker & Desktop, tự động fallback IGDB (Twitch), và nâng cấp bộ lọc nhận diện game chống nhận nhầm IDE / Electron app (`Antigravity-x64`, `Cursor`, `Windsurf`, v.v.).
- **Thay đổi chính:**
  - `worker/src/routes/covers.ts`: Thêm `getImageDimensions` / `isLandscapeBytes` đọc header PNG/JPEG/WebP; `ingestExternalImage(..., { rejectLandscape: true })`, `handleCacheCover`, và `handleAdminBatchIngest` tự động từ chối ảnh ngang (`library_hero.jpg`, `header.jpg`, hoặc `width > height`) cho slot Poster và tự fallback sang IGDB (Twitch).
  - `src/main/covers.ts`: Gỡ fallback `art.bannerUrl` vào `posterUrl` trong `resolveWebCoversForGame` để không nhét ảnh ngang vào poster.
  - `src/main/tracker.ts`, `src/main/importer.ts`, `src/main/cloud-db.ts`, `resources/playtime-watch.ps1`: Thêm `isNonGameAppDirectory`, `hasElectronOrDesktopAppFingerprint` (chặn app có `resources/app.asar` hoặc `chrome_elf.dll` + `v8_context_snapshot.bin` không có SDK game), `NON_GAME_TITLE_REGEX`, chặn `antigravity*`, `cursor*`, `windsurf*`, `mremoteng*`, `putty*` ở cả tracker, AMD importer, ptwatch và cloud sync.
  - `tests/tracker.test.js`, `tests/cloud-covers.test.js`: Bổ sung test chặn IDE/Electron app và test từ chối ảnh ngang 16:9 vào slot Poster.
- **Kiểm tra:**
  - `npm run build` & `npm run deploy:worker`: Pass (Worker Version `c9bacad3-23d1-404f-8086-9aa6a22d8d76`).
  - `npm test`: **403/403 tests pass** (`93 suites`, `0 fail`).
  - Production D1: Đã xóa `t_antigravityx64` khỏi `user_library`, tự động sửa 3 poster ngang cuối (`2584270`, `3280350`, `4115450` → `528x704` portrait) qua `batch-ingest` & `sync-all` (`60/60` poster đều chuẩn dọc).
- **Bàn giao / Tiếp theo:** Trên máy đang chạy app, cần thoát hẳn tiến trình app cũ đang chạy ngầm ở System Tray rồi mở lại app mới build để `syncLibraryWithCloud()` dùng code mới kéo ảnh Cloud về.

## [2026-11-25 10:29] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Xây dựng Web Quản trị (`/admin`) phục vụ qua Cloudflare Workers Static Assets, nâng cấp đồng bộ cover toàn server D1, tích hợp IGDB (Twitch) trên Worker và đồng bộ toàn bộ 60/60 game lên Cloud.
- **Thay đổi chính:**
  - `admin-web/`: Tạo SPA Web Admin (`App.tsx`, `LoginView.tsx`, `CoverEditorPanel.tsx`, `api.ts`, `vite.config.ts`) hỗ trợ tìm kiếm nhanh, lọc trạng thái, Quét từ Server DB, Check ảnh lỗi (chunk 15 game/request), Auto-Ingest, tra cứu IGDB, kéo-thả/upload ảnh và Sync Toàn Server.
  - `worker/src/routes/covers.ts`, `worker/src/routes/library.ts`, `worker/src/index.ts`, `worker/src/auth.ts`, `worker/src/types.ts`, `worker/src/utils.ts`: Thêm `propagateCoverAcrossTables` đồng bộ `game_covers` sang `user_library`, `ratings`, `community_picks`, `community_votes`; auto-discover game từ DB trong `GET /api/admin/covers`; thêm `/api/admin/me`, `/api/admin/config`, `/api/admin/covers/:gameKey/upload`, `/api/admin/covers/discover`, `/api/admin/covers/igdb-search`, `/api/admin/covers/health-check`, `/api/admin/covers/batch-ingest`, `/api/admin/covers/sync-all`; ưu tiên Master Cover trong `handleGetLibrary`/`handleSyncLibrary`; serve `/admin` qua `env.ASSETS` và hỗ trợ `WEB_GOOGLE_CLIENT_ID` + `TWITCH_CLIENT_ID`/`TWITCH_CLIENT_SECRET`.
  - `src/main/cloud-db.ts`, `src/main/main.ts`, `src/preload/preload.ts`, `src/renderer/components/AuthBadge.tsx`, `src/shared/types.ts`: Cho phép `syncLibraryWithCloud()` ghi đè ảnh local lỗi/cũ khi có Master Cover hoặc `/api/images/...`; sửa `admin:uploadCover` gọi `/api/admin/covers/:gameKey/upload` + fix MIME `.png`; thêm nút **Mở Web Admin (`/admin`)** trong `AuthBadge`.
  - `wrangler.toml`, `package.json`, `.gitignore`: Cấu hình `[assets]` (`worker/admin-assets`, `run_worker_first = true`), thêm scripts `build:admin`, `dev:admin`, `deploy:worker`.
  - `tests/cloud-covers.test.js`: Bổ sung test `3.8`, `3.9` kiểm tra propagation toàn bảng, client sync overwrite, discover/health-check/batch-ingest/admin assets.
- **Kiểm tra:**
  - `npm run build` & `npm run build:admin`: Pass.
  - `npm test`: **401/401 tests pass** (`93 suites`, `0 fail`).
  - Cloudflare Production: Đã migrate `worker/schema.sql` lên D1 `game-vault-d1`, nạp secrets `TWITCH_CLIENT_ID` & `TWITCH_CLIENT_SECRET`, deploy Worker (Version `8f135fe7-6c38-4cc3-8cd5-cb88da2ed372`), và chạy sync toàn bộ `60/60` game (`128` ảnh trên Cloud, `healthy: 60`, `missing: 0`, `broken: 0`, `external: 0`, `user_library` đã sync `72` dòng).
- **Bàn giao / Tiếp theo:** Nếu muốn bấm nút Google Sign-In trực tiếp trên trình duyệt tại `/admin/` (thay vì mở qua App Desktop), tạo thêm OAuth Client loại *Web application* trên Google Cloud Console và thêm vào `WEB_GOOGLE_CLIENT_ID` trong `wrangler.toml`, rồi chạy `npm run deploy:worker`.

## [2026-11-25 08:35] — Máy: DESKTOP-BU4IIOC — Branch: main
- **Tóm tắt:** Thiết lập quy trình đồng bộ lịch sử push code và rule tự động cho AI khi làm việc trên 2 máy.
- **Thay đổi chính:**
  - `PUSH_LOG.md`: Tạo file nhật ký tóm tắt mỗi lượt đẩy code (mới nhất ở trên cùng).
  - `.agents/rules/push-sync-log.md`: Tạo workspace rule (`always_on`) nhắc AI đọc `PUSH_LOG.md` khi pull/bắt đầu phiên, bắt buộc cập nhật `PUSH_LOG.md` trước khi `git push`, và tự tạo global rule trên máy còn lại nếu chưa có.
  - Global rule trên máy `DESKTOP-BU4IIOC` (`~/.gemini/config/rules/push-sync-log.md`): Đã được thêm đồng bộ.
- **Kiểm tra:** Đã kiểm tra `git status` và nội dung các file rule theo đúng chuẩn Antigravity (`trigger: always_on`). Không sửa code app nên không chạy build.
- **Bàn giao / Tiếp theo:** Khi máy kia `git pull` về, AI bên máy kia sẽ tự động đọc `.agents/rules/push-sync-log.md` và tạo global rule tương ứng tại `~/.gemini/config/rules/push-sync-log.md`. (Commit nền trước đó trên repo: `345b127`).
