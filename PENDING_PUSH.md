# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Khóa cứng tắt tiếng cho video nền theme (`src/renderer/components/ThemeMotionVideo.tsx`)**:
  - Thêm `enforceMute` (`defaultMuted = true`, `muted = true`, `volume = 0`, giữ attribute `muted`) tại `ref`, `useEffect`, `onLoadStart`, `onLoadedMetadata`, `onPlay`, `onPlaying`, `onVolumeChange` để chặn triệt để trường hợp React/Chromium phát audio từ file `wallpaper.webm` của theme.
  - **Kiểm tra**: `npx tsc --noEmit` (pass).
- **Thiết kế lại hệ thống nhiệm vụ (tối đa 40 xu/ngày + Top 5 tuần) & sửa preview theme (`ShopView.tsx`, `src/shared/shop.ts`, `worker/src/routes/shop.ts`, `worker/src/routes/community.ts`, `worker/src/shop-missions.ts`, `worker/src/index.ts`, `worker/migrations/0037_shop_missions_rebalance.sql`, `worker/migrations/0038_shop_missions_v2.sql`, `ShopMissions.tsx`, `CoinQuestsPopover.tsx`, `tests/shop.test.js`)**:
  - Sửa lỗi bấm *"Xem thử trên màn hình chính (10s)"* bị `ShopView` unmount reset mất theme.
  - Nhiệm vụ ngày (tối đa **40 xu/ngày**): chơi game 1h/ngày (`15p: +8`, `30p: +6`, `60p: +6` = `20 xu`), đăng bài riêng `+10 xu/ngày` (bắt buộc kèm ảnh + gắn game tương ứng), thả tim + bình luận `+2 xu/lượt` (tối đa `10 xu/ngày` tổng cả 2).
  - Onboarding (tổng `50 xu`): bỏ `profile`, gồm `library: 10`, `play: 15`, `equip: 5`, `community: 12`, `like: 8`.
  - Top 5 giờ chơi tuần (`settleWeeklyTopRewards` trong cron hằng ngày): Top 1 `+50`, Top 2 `+40`, Top 3 `+30`, Top 4 `+20`, Top 5 `+10` xu.
  - **Kiểm tra**: `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/shop.test.js` (13/13 pass), `npx tsc --noEmit` & `npx tsc --noEmit -p worker/tsconfig.json` (pass).
  - **Cần chạy trước/khi deploy**:
    1. `npx wrangler d1 migrations apply game-vault-d1 --remote` (áp dụng `0037` và `0038`; máy hiện tại chưa ủy quyền Cloudflare API, lỗi `7403`).
    2. `npm run deploy:worker` trong `GameVault/`.
<!-- PENDING_ITEMS_END -->
