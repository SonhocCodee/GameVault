# Push Sync Log (2-Machine Handoff)

File này lưu tóm tắt mỗi lượt đẩy code (`git push`) để đồng bộ ngữ cảnh giữa **2 máy làm việc**.
Quy tắc đi kèm được lưu tại `.agents/rules/push-sync-log.md`.

> **Quy ước:**
> - **Mục mới nhất luôn nằm trên cùng**, chèn ngay bên dưới thẻ `<!-- LATEST_FIRST -->
<!-- LATEST_FIRST -->
## [2026-12-28 22:10] —  — dev

- PoE2 Epic #21: thêm Kiểm tra lại sau Verify, ghi kích thước index và SHA bundle vào báo lỗi. Cho phép khôi phục thủ công từ bản sao cục bộ đúng SHA gốc, lưu riêng index cũ. Sửa poe2-patch, IPC, VietnamesePatch và test diagnostics.
- TypeScript và build đạt, 27/27 test PoE2 và release đạt. Thử khôi phục, cài và gỡ v8 thật trên thư mục Epic mô phỏng. npm test đạt 1172/1179, lỗi ở cloud-covers, community, status-worker và worker-discovery-igdb (file chưa track).
- Chưa có index thật của #21 để kiểm tra. Không thêm SHA lạ vào catalog. Chưa tạo tag phát hành.

## [2026-12-25 20:31] —  — dev → main (tag v1.0.74)

- PoE2 v8 cho build 27643583 chuyển Việt hóa từ Deutsch sang English để cửa hàng online dùng tiếng Anh. Giữ 150 mục dịch mới của v7. Đã tải gói lên kho riêng VietHoa và đối chiếu SHA-256.
- Cập nhật catalog Worker, hướng dẫn VietnamesePatch, changelog, phiên bản và kiểm thử.
- Đạt 26/26 test, TypeScript app và Worker, build app, đọc lại 872/872 tệp. Đã thử nâng cấp, gỡ và cài mới trên bản sao. Máy này đã nâng lên v8 và chọn English. Chưa kiểm tra shop trong game.

## [2026-12-24 19:27] — DESKTOP-BU4IIOC — dev → main (tag `v1.0.73`)

- Sửa #19 trong poe2-patch.ts. Khi index gốc, không có backup của build và không có mod khác, cài thủ công sẽ giữ bundle lạ ở Bundles2/0.bundle.GameVault-<uuid>.bak. Không đổi gói v7.
- Cập nhật changelog, kiểm thử Epic và thông số v7 trong release-script.test.js.
- 26/26 test PoE2 và release đạt, tsc app + Worker và build đạt. Thử cài/gỡ trên thư mục Epic mô phỏng với index 27643583 và payload v7 thật. Chưa chạy client Epic.
- Bộ test tổng còn lỗi cloud-covers, community, status-worker và file chưa track worker-discovery-igdb. Theo dõi workflow phát hành.


## [2026-12-24 15:20] — DESKTOP-BU4IIOC — dev → main (tag `v1.0.72`)

- Worker báo thay đổi bài admin qua WebSocket. Desktop nhận popup trong app hoặc thông báo Windows khi chạy nền, tôn trọng cài đặt và chế độ chơi game.
- Thay đổi admin-notice-monitor, community-notifications, main, preload, AdminNotice, community-live, routes/community, changelog và kiểm thử.
- Build app và kiểm tra TypeScript app/Worker đạt. 50/50 kiểm thử liên quan đạt. Chưa thử thông báo Windows thực tế trên bản cài.
- Theo dõi workflow phát hành và kiểm tra popup bằng bài tiếp theo. Không cần thay gói VH v7.

## [2026-12-24 15:00] — DESKTOP-BU4IIOC — dev → main (tag `v1.0.71`)

- Gộp thông báo quản trị từ dev và VH PoE2 v7 cho build 27643583. Chọn Deutsch để bật tiếng Việt, English giữ bản gốc.
- Cập nhật VietnamesePatch.tsx, worker/src/translation.ts, kiểm thử catalog, phiên bản app và xác minh tài khoản trước deploy.
- Đã build app, 23/23 test PoE2 và thông báo đạt, thử nâng cấp v6, gỡ và cài v7 trên bản sao. Đã kiểm tra 1.006 tệp trong gói.
- Cần kiểm tra hiển thị trong game. Gói riêng SonhocCodee/VietHoa, 85/235 mục mới giữ nguyên tiếng Anh.

## [2026-12-22 17:09] — Máy: MacPro — Branch: dev → main (tag `v1.0.69`)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.69**:
  - **Tối đa tốc độ sao lưu ảnh & video lên Google Drive (`src/main/drive.ts`):** nâng `CONCURRENCY` từ `3` → `10` luồng song song, tăng `CHUNK_SIZE` resumable upload từ `8 MB` → `32 MB` (dùng `Buffer.allocUnsafe(Math.min(CHUNK_SIZE, fileSize))`), chuyển đọc tệp sang bất đồng bộ (`fs.promises.open/read` & `fs.promises.readFile`), và thêm retry tối đa 4 lần kèm exponential backoff cho lỗi tạm thời (`429`, `rateLimitExceeded`, `userRateLimitExceeded`, `500/502/503/504`, lỗi mạng) với hoàn trừ `bytesUploaded` chính xác trước khi retry.
  - Gồm luôn bản sửa chống treo `Not Responding` khi kéo/quét ảnh từ ổ ảo Google Drive Desktop (`769ad16`) và hiển thị rõ lỗi phiên Google hết hạn trên thanh dung lượng Drive.
- Nâng version `1.0.68` → `1.0.69` trong `package.json`, `package-lock.json` và thêm mục release notes trong `src/shared/changelog.ts`.

### File chính đã thay đổi
- `src/main/drive.ts`
- `package.json`
- `package-lock.json`
- `src/shared/changelog.ts`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `ELECTRON_RUN_AS_NODE=1 electron.cmd --test tests/auth.test.js tests/drive-media.test.js`: **35/35 PASS**
- `npm run build`: PASS (`3.32s`)
- `npm run build:admin`: PASS (`2.27s`)
- `npm run build:community`: PASS (`2.47s`)

### Bàn giao cho máy kia (Notes / Next)
- GitHub Actions đã được kích hoạt từ tag `v1.0.69` (`https://github.com/SonhocCodee/GameVault/actions`).
- Trên `MacPro` có thể tắt bản `v1.0.68` rồi chạy `npm run dev` để đẩy ngay với tốc độ 10 luồng + chunk 32 MB (dùng chung DB, login Google và thư mục `GameVault/Media`; file đã lên tự bỏ qua).
- Không stage/commit 4 file untracked sẵn có trên `MacPro`.

---

## [2026-12-22 16:57] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Sửa lỗi **treo app (`Not Responding`)** khi bấm kéo/quét ảnh từ ổ ảo Google Drive for Desktop (`H:\My Drive\GameVault`):
  - `src/main/drive.ts`: Thêm `copyFileAsync()` dùng `node:stream/promises` `pipeline()` + ghi `.part` rồi rename nguyên tử (tự xóa `.part` khi abort). Chuyển toàn bộ thao tác quét/stat/copy trong `syncMediaFromLocalGoogleDrive()` và `listDriveMediaGames()` từ đồng bộ (`fs.readdirSync`, `fs.statSync`, `fs.copyFileSync`) sang bất đồng bộ (`fs.promises.*`, stream) để không bao giờ khóa main thread của Electron.
  - Sửa luôn chuỗi hardcoded `'Đang quét Google Drive ảo (G:)...'` thành `'Đang quét ổ Google Drive Desktop...'`.
- Sửa thanh dung lượng Google Drive trong `SyncModal.tsx` khi refresh token hết hạn/bị thu hồi: hiện rõ lỗi `"Phiên Google hết hạn — hãy Đăng xuất & Đăng nhập lại"` (kèm `AlertCircle`) thay vì nuốt lỗi im lặng ở nút *"Kiểm tra dung lượng"*.
- Thêm unit test `copyFileAsync copies atomically and removes .part file when aborted` trong `tests/drive-media.test.js`.

### File chính đã thay đổi
- `src/main/drive.ts`
- `src/renderer/components/SyncModal.tsx`
- `tests/drive-media.test.js`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `ELECTRON_RUN_AS_NODE=1 electron.cmd --test tests/auth.test.js tests/drive-media.test.js`: **35/35 PASS**
- `npm run build`: PASS (exit 0, `4.31s`)

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên `origin/dev`; chưa cắt tag mới (chờ người dùng test thực tế trên `MacPro`).
- Trên `MacPro` (v1.0.68 hiện tại), nhớ **Đăng xuất → Đăng nhập lại bằng Google** trước để cấp lại refresh token mới và hiện dung lượng 5 TB.
- Không stage/commit 4 file untracked sẵn có trên `MacPro`.

---

## [2026-12-22 16:41] — Máy: MacPro — Branch: dev → main (tag `v1.0.68`)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.68**: gộp đồng bộ ảnh/video Google Drive về 1 bản duy nhất `My Drive/GameVault/Media/<Game>` (dùng chung cho cả Google Drive for Desktop và máy không cài Drive Desktop), hiển thị dung lượng trống Google Drive ngay trên các tab cửa sổ Đồng bộ, gỡ hoàn toàn scope `drive.readonly`, cùng các bản sửa đường dẫn lưu trữ theo từng thiết bị đã có trên `dev`.
- Nâng version trong `package.json` và `package-lock.json` từ `1.0.67` → `1.0.68`, thêm mục release notes `1.0.68` vào `src/shared/changelog.ts`.
- Fast-forward `main` lên `dev` và đẩy tag `v1.0.68` để kích hoạt GitHub Actions release workflow (deploy Worker + build Windows installers/portable + publish release).

### File chính đã thay đổi
- `package.json`
- `package-lock.json`
- `src/shared/changelog.ts`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `ELECTRON_RUN_AS_NODE=1 electron.cmd --test tests/auth.test.js tests/drive-media.test.js`: **34/34 PASS**
- `npm run build`: PASS (`7.57s`)
- `npm run build:admin`: PASS (`5.17s`)
- `npm run build:community`: PASS (`5.66s`)

### Bàn giao cho máy kia (Notes / Next)
- Theo dõi tiến trình build release `v1.0.68` tại GitHub Actions (`https://github.com/SonhocCodee/GameVault/actions`).
- Sau khi `v1.0.68` publish xong, cập nhật trực tiếp trong app trên cả 2 máy. Trên `MacPro`, bấm **Đồng bộ → Ảnh & Video → Sao lưu lên Drive** 1 lần để đẩy vào `GameVault/Media`, kiểm tra đủ file rồi xóa các thư mục game cũ ngoài `H:\My Drive\GameVault\Media`.
- Không stage/commit 4 file untracked sẵn có trên `MacPro`.

---

## [2026-12-22 16:38] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Gộp toàn bộ luồng upload ảnh/video Google Drive về **1 bản duy nhất** tại `My Drive/GameVault/Media/<Game>` qua `drive.file` API để **cả Google Drive for Desktop** (ổ ảo `H:\My Drive\GameVault\Media\<Game>`) **lẫn máy không cài Drive Desktop** (kéo trực tiếp qua API) đều dùng chung 1 nguồn, không bị x2 dung lượng Drive.
- `src/main/drive.ts`:
  - `uploadMediaToDrive()` luôn đẩy qua Google Drive API vào `GameVault/Media/<Game>` (bỏ nhánh copy thẳng ra `syncMediaToLocalGoogleDrive` và xóa hàm chết này). Vẫn giữ `forceApi?: boolean` trên type để tương thích ngược.
  - `listDesktopMediaFolders()` (export để test) quét `GameVault/Media/<Game>` **trước**, sau đó mới fallback sang các thư mục cũ `GameVault/<Game>`.
  - `getDriveMediaStats()` dùng `listDesktopMediaFolders()` thay vì `fs.readdirSync` thô (tránh đếm nhầm thư mục `Media` thành 1 game rỗng), và fallback sang `listDriveMediaGames()` nếu Drive Desktop chưa có thư mục game nào.
- `src/renderer/components/SyncModal.tsx`: Đơn giản hóa `handleUploadMediaToDrive()` (bỏ `forceApi`), gỡ nút phụ `"Đẩy qua Drive API"`, cập nhật nút chính **"Sao lưu lên Drive"** và mô tả `'Đẩy vào GameVault/Media (dùng chung mọi máy)'`.
- `src/renderer/components/GameDetail.tsx`: Cập nhật toast và hộp thoại hướng dẫn Cách 2 trỏ sang **"Sao lưu lên Drive"** (1 bản `GameVault/Media` dùng chung cho cả máy có và không có Drive Desktop).
- `tests/drive-media.test.js`: Đổi test mặc định kiểm tra `uploadMediaToDrive()` (không cần `forceApi`) tạo `GameVault/Media/<Game>`, và thêm test `listDesktopMediaFolders` ưu tiên `GameVault/Media/<Game>` hơn thư mục cũ `GameVault/<Game>`.

### File chính đã thay đổi
- `src/main/drive.ts`
- `src/renderer/components/SyncModal.tsx`
- `src/renderer/components/GameDetail.tsx`
- `tests/drive-media.test.js`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `ELECTRON_RUN_AS_NODE=1 electron.cmd --test tests/auth.test.js tests/drive-media.test.js`: **34/34 PASS**
- `npm run build`: PASS (exit 0, `3.28s`)

### Bàn giao cho máy kia (Notes / Next)
- Trên máy gốc (`MacPro`), mở app → **Đồng bộ** → **Ảnh & Video** → bấm **"Sao lưu lên Drive"** 1 lần để đẩy vào `GameVault/Media`.
- Sau khi kiểm tra đủ ảnh trong `H:\My Drive\GameVault\Media`, có thể xóa các thư mục game cũ nằm ngoài `H:\My Drive\GameVault\Media` để giải phóng dung lượng (tránh x2).
- Không stage/commit 4 file untracked sẵn có trên `MacPro` (`HANDOFF_POE2_LAUNCHER.md`, `scripts/pack-poe2-patch.mjs`, `scripts/test-poe2-patch.mjs`, `tests/worker-discovery-igdb.test.js`).

---

## [2026-12-22 16:24] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Gỡ hoàn toàn scope restricted `drive.readonly` khỏi OAuth (hết giới hạn 100 user & hết màn hình cảnh báo đỏ chưa xác minh của Google), đồng thời hỗ trợ **cả 2 cách đồng bộ ảnh Google Drive**:
  - **Cách 1 (Google Drive for Desktop):** Khi máy chưa cài Drive Desktop mà không tìm thấy ảnh trên Drive API, `SyncModal` hiện banner kèm nút **"Tải Google Drive for Desktop"** và **"Quét lại ổ Drive"**; `GameDetail` hiện hộp thoại hướng dẫn và nút mở trang tải Google Drive for Desktop. Cài & đăng nhập xong app tự nhận ổ ảo và kéo đúng cấu trúc thư mục game.
  - **Cách 2 (Thuần `drive.file` API):** Thêm tùy chọn `forceApi?: boolean` cho `uploadMediaToDrive` và nút **"Đẩy qua Drive API (cho máy không cài Drive Desktop)"** trong `SyncModal` khi máy đã mount Drive Desktop. `downloadMediaFromDrive` tự fallback sang Drive API và trả về `source` (`'desktop' | 'api' | 'none'`) + `desktopDriveMissing`.
- Gỡ `hasDriveReadAccess`, `requestDriveRead`, `driveReadGranted` và tham số `requestAccess` của `listDriveMediaGames`.
- Cập nhật unit test trong `tests/auth.test.js` (xác nhận chỉ dùng `drive.file`/`drive.appdata`, không còn `drive.readonly`) và `tests/drive-media.test.js` (test `forceApi: true`, `source`, `desktopDriveMissing`).

### File chính đã thay đổi
- `src/main/auth.ts`
- `src/main/drive.ts`
- `src/main/main.ts`
- `src/preload/preload.ts`
- `src/shared/types.ts`
- `src/renderer/components/SyncModal.tsx`
- `src/renderer/components/GameDetail.tsx`
- `tests/auth.test.js`
- `tests/drive-media.test.js`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `tests/auth.test.js` + `tests/drive-media.test.js`: PASS (33/33)
- `npm run build`: PASS (exit 0, built in 3.32s)

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên `origin/dev` (chưa tạo tag release mới).
- Máy kia chỉ cần `git pull` và build lại:
  - Muốn kéo ảnh đã sync qua ổ ảo Drive: cài **Google Drive for Desktop** (cùng Gmail) rồi bấm **Quét lại ổ Drive** hoặc **Kéo từ Drive**.
  - Muốn máy không cài Drive Desktop vẫn kéo trực tiếp: trên máy gốc mở *Đồng bộ → Ảnh & Video* và bấm **"Đẩy qua Drive API (cho máy không cài Drive Desktop)"**.

## [2026-12-22 16:10] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Sửa triệt để luồng kéo ảnh/video từ Google Drive để hoạt động tốt cho **cả 2 trường hợp** (có cài Google Drive for Desktop và không cài):
  - `src/main/drive.ts`:
    - `downloadMediaFromDrive()`: ưu tiên đọc ổ ảo Google Drive for Desktop nếu có, nhưng nếu thư mục Drive Desktop trống hoặc không có game đang tìm (`gamesRestored === 0`), **tự fallback sang Google Drive API**.
    - `listDriveMediaGames()`: nếu quét ổ Drive Desktop không thấy game nào (`entries.length === 0`), **tự fallback sang Google Drive API**.
  - `src/main/main.ts`:
    - `drive:downloadMedia`: nếu kéo không thấy game nào (`!res.gamesRestored && !res.cancelled`) và phiên hiện tại chưa có quyền đọc `drive.readonly`, tự bật hộp thoại `requestDriveRead()` (xin quyền rõ ràng từ Google) và **tự thử kéo lại ngay** sau khi người dùng chấp nhận.

### File chính đã thay đổi
- `src/main/drive.ts`
- `src/main/main.ts`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `tests/drive-media.test.js` + `tests/auth.test.js`: PASS (33/33)
- `npm run build`: PASS (exit 0, built in 3.32s)

### Bàn giao cho máy kia (Notes / Next)
- Trên máy **không cài Google Drive Desktop** (hoặc cài nhưng ổ Drive trống), khi bấm **"Kéo từ Drive"** nếu chưa cấp quyền `drive.readonly`, app sẽ tự hiện hộp thoại hỏi quyền đọc Drive rồi kéo lại luôn.
- Đảm bảo scope `https://www.googleapis.com/auth/drive.readonly` đã được bật trong Google Cloud Console (OAuth Consent Screen) để Google không chặn khi bấm cấp quyền.
- Đã push lên `origin/dev` (chưa tạo tag release mới).

## [2026-12-22 15:46] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Cải thiện giao diện dung lượng Google Drive trong `SyncModal.tsx`:
  - Đưa thanh **dung lượng Google Drive** ra cố định ngay dưới thanh tab của modal Đồng bộ (mở vào thấy ngay, không còn bị giấu trong tab 2).
  - Hiển thị thêm nhãn **Còn trống ...** (`limitBytes - usageBytes`) bên cạnh `Đã dùng / Tổng` và `%`.
  - Gọi `detectGoogleDriveDesktop()` khi mở modal để hiển thị đúng đường dẫn ổ Google Drive thực tế (vd: `H:\My Drive\GameVault`) và nhãn tab `Gom ảnh` thay vì hardcode `G:`.
  - Bỏ card dung lượng bị lặp trong tab `Ảnh & Video (Google Drive)`.

### File chính đã thay đổi
- `src/renderer/components/SyncModal.tsx`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npm run build`: PASS (exit 0, built in 3.82s)

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên nhánh `dev` (chưa tạo tag release mới).
- Các file untracked có sẵn (`HANDOFF_POE2_LAUNCHER.md`, `scripts/pack-poe2-patch.mjs`, `scripts/test-poe2-patch.mjs`, `tests/worker-discovery-igdb.test.js`) không được đưa vào commit.

## 2026-12-22 | v1.0.67

- Share the admin email check across desktop and Worker. Deliver admin posts to all eligible accounts while preserving blocks and suspensions.
- Include the PoE2 v5 catalog and prevent Intel LMS.exe from being tracked as a game.
- Keep the pending game key migration and catalog consolidation out of this release.

## [2026-12-21 08:52] — Máy: Windows — Branch: dev

### Tóm tắt công việc
- Tối ưu ảnh thumbnail kết quả tìm kiếm Steam:
  - Ưu tiên `shared.akamai.steamstatic.com` (0.38s) thay vì `shared.fastly.steamstatic.com` (4.77s, có lúc timeout >8s), fallback lần lượt sang Cloudflare → Fastly → `capsule_231x87.jpg` → `capsule_sm_120.jpg`.
  - Thêm `CatalogThumb.tsx` dùng chung với skeleton `animate-pulse` + icon `Gamepad2`, bỏ `loading="lazy"`, fade-in mượt khi `onLoad`, và hỗ trợ proxy Worker cho ảnh IGDB Non-Steam.
- Gộp các thay đổi đã hoàn thiện trong `PENDING_PUSH.md`:
  - Sửa thông báo cộng đồng bị tạm dừng bởi `quietMode` khi đang chơi game & cải thiện realtime WebSocket (`post-created`, `onReconnect`).
  - Cập nhật UI và chặn cài Việt hóa PoE 2 trên thư mục GGG Launcher không được hỗ trợ.
  - Cải thiện giao diện thống kê Điện năng theo ngày (`PowerStatsView.tsx`, `PowerComponentsView.tsx`).
  - Cập nhật workflow `.github/workflows/release.yml` build song song `installers` / `portable` và kiểm tra đủ asset trước khi publish.
- Nâng phiên bản lên **`v1.0.66`**, cập nhật `src/shared/changelog.ts`, commit, push `dev` & `main` và gắn tag `v1.0.66`.

### File chính đã thay đổi
- `src/renderer/utils/catalog-thumb.ts`
- `src/renderer/components/CatalogThumb.tsx`
- `src/renderer/components/Navbar.tsx`
- `src/renderer/App.tsx`
- `src/main/community-notifications.ts`
- `src/main/main.ts`
- `src/main/poe2-patch.ts`
- `src/renderer/community/CommunityHub.tsx`
- `src/renderer/community/PostCard.tsx`
- `src/renderer/community/live-feed.ts`
- `src/renderer/components/VietnamesePatch.tsx`
- `src/renderer/components/PowerStatsView.tsx`
- `src/renderer/components/power/PowerComponentsView.tsx`
- `tests/poe2-diagnostics.test.js`
- `tests/power-ui.test.js`
- `.github/workflows/release.yml`
- `package.json`
- `src/shared/changelog.ts`
- `PENDING_PUSH.md`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS
- `npm run build`: PASS
- `electron --test tests/poe2-diagnostics.test.js tests/poe2-patch-classify.test.js tests/community-live-client.test.js tests/power-ui.test.js`: PASS (50/50)

### Bàn giao cho máy kia (Notes / Next)
- Tag `v1.0.66` đã được push lên GitHub để kích hoạt build & publish release mới (tự động thông báo update cho người dùng).
- Các file nháp/tài nguyên untracked (`image-compare.html`, `image-sample.js`, `shop-inbox/*`) không được đưa vào commit.

## [2026-12-20 19:00] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Pull `origin/dev` lên commit `fcaa002` (bao gồm `v1.0.64` và PoE2 v4) trước khi cập nhật.
- Thêm công tắc **"Tự động đồng bộ Google Drive"** (`autoDriveSyncEnabled` / DB key `auto_drive_sync_enabled`) trong *Cài đặt → Lưu trữ & Drive*, **mặc định TẮT (`false`) cho tất cả người dùng** (cả mới và cập nhật từ bản cũ).
- Khi tắt tự động đồng bộ Drive:
  - Ngừng tự upload save backup lên Drive sau khi thoát game và trong `saves:scanAndBackupAll` (vẫn backup cục bộ theo `autoBackupSaves`).
  - Ngừng mirror ảnh chụp F6 sang ổ Google Drive (`G:`) trong `F6CaptureManager`.
  - Ngừng tự gọi `syncUnsyncedSaveBackupsToDrive` / `uploadMediaToDrive` khi bấm đồng bộ thư viện hoặc gom ảnh F6 trong `SyncModal` và `GameDetail`, đồng thời cập nhật toast cho đúng trạng thái.
  - Các nút thao tác Drive thủ công (Sao lưu lên Drive / Kéo từ Drive / Upload từng bản save) vẫn hoạt động bình thường.
- Nâng phiên bản lên **`v1.0.65`**, cập nhật `src/shared/changelog.ts`, commit, push `dev` & `main` và gắn tag `v1.0.65`.

### File chính đã thay đổi
- `src/shared/types.ts`
- `src/main/settings.ts`
- `src/main/f6-capture.ts`
- `src/main/main.ts`
- `src/renderer/components/SettingsModal.tsx`
- `src/renderer/components/SyncModal.tsx`
- `src/renderer/components/GameDetail.tsx`
- `tests/settings.test.js`
- `tests/f6-capture.test.js`
- `package.json`
- `src/shared/changelog.ts`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npm run build`: PASS (exit 0, built in 3.71s)
- `$env:ELECTRON_RUN_AS_NODE='1'; npx electron --test tests/drive-media.test.js tests/settings-storage.test.js`: PASS (35/35)
- Inline smoke test `loadAppSettings` / `saveAppSettings` cho `autoDriveSyncEnabled`: PASS (`{ defaultVal: false, afterOn: true, afterOff: false }`)
- Lưu ý: `tests/settings.test.js` và `tests/f6-capture.test.js` gặp lỗi pre-existing trên `dev` do `src/main/cloud-db.ts` import `./poe2-catalog.js` (không liên quan thay đổi này).

### Bàn giao cho máy kia (Notes / Next)
- WIP trước khi pull đã được cất an toàn trong `git stash` (`wip-before-pull-drive-sync-toggle`) để không lẫn vào commit phát hành `v1.0.65`.
- Tag `v1.0.65` đã được push lên GitHub để kích hoạt bản release mới.
## [2026-12-19 15:46] — Máy: DESKTOP-BU4IIOC — Branch: dev

### Tóm tắt công việc
- Nâng chất lượng nén ảnh cộng đồng từ JPEG `1600px` sang **WebP `1920px`** (`q = 0.84 → 0.76 → 0.65`, fallback JPEG nếu trình duyệt không hỗ trợ xuất WebP) để giảm mạnh dung lượng và hạn chế nhiễu khối/bệt vùng tối (đã đo trên ảnh 2K 5.03 MB thực tế: giảm từ `136.7 KB` JPEG xuống `~85–99 KB` WebP mà nét hơn).
- Tăng giới hạn ảnh đính kèm mỗi bài viết cộng đồng từ **3 → 5 ảnh** trên cả client, Electron IPC và Worker (tăng giới hạn ảnh pending chưa gắn bài từ `6` → `10`).
- Bổ sung layout CSS lưới 6 cột cho bài **5 ảnh** (2 ảnh trên + 3 ảnh dưới, `aspect-ratio: 16 / 10`).
- Đổi header `Cache-Control` của `GET /api/community/images/:key` từ `no-store` → `private, max-age=604800, immutable` để client cache 7 ngày, giảm tải lượt đọc D1 & Worker.
- Cập nhật assertion `Cache-Control` trong `tests/community.test.js`.

### File chính đã thay đổi
- `src/renderer/community/client.ts`
- `src/renderer/community/PostComposer.tsx`
- `src/renderer/community/ScreenshotShare.tsx`
- `src/renderer/community/community.css`
- `src/main/main.ts`
- `worker/src/routes/community.ts`
- `tests/community.test.js`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0, built in 3.66s)
- `npm run build:community`: PASS (exit 0, built in 2.69s)
- `$env:ELECTRON_RUN_AS_NODE='1'; npx electron --test tests/community.test.js`: **57/58 PASS** (1 lỗi duy nhất ở `tests/community.test.js:1517` do WIP chưa commit trong `worker/src/routes/discovery.ts` có sẵn trên máy).

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên nhánh `dev` (chưa deploy Worker mới và chưa phát hành bản app mới; cần deploy Worker + `community-web` để giới hạn 5 ảnh và `Cache-Control` có hiệu lực trên server).
- Ảnh cũ đã đăng trước đây chỉ lưu bản JPEG đã nén (không còn file gốc), nên không thể khôi phục độ nét; chuẩn WebP 1920px chỉ áp dụng cho bài đăng mới.
- Các file WIP khác trên máy không nằm trong lượt commit này.

## [2026-12-19 15:31] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Ghi handoff vào `PENDING_PUSH.md` (theo `.agents/rules/pending-push-handoff.md`) hướng dẫn session/máy tiếp theo áp dụng D1 migration `0045_user_power_daily.sql`, deploy Worker cho `/api/power/daily` (`5b81391`), xác minh production và đóng gói vào bản desktop tiếp theo (`v1.0.64+`).

### File chính đã thay đổi
- `PENDING_PUSH.md`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- Thay đổi chỉ gồm tài liệu handoff; giữ nguyên kết quả verify từ commit `5b81391` (`tsc` client/worker PASS, `npm run build` PASS, `tests/power-sync.test.js` 6/6 PASS).

### Bàn giao cho máy kia (Notes / Next)
- Đọc `PENDING_PUSH.md` trước khi chạy migration/deploy Worker hoặc release `v1.0.64+`.

## [2026-12-19 15:28] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Bổ sung tính năng **đồng bộ Điện năng theo ngày lên D1 (Daily Power Cloud Sync)** — chỉ 1 dòng/máy/ngày để nhẹ D1, tự động đẩy ngầm khi mở app / định kỳ 6h có jitter ngẫu nhiên / lúc tắt app:
  - **D1 migration & schema (`worker/migrations/0045_user_power_daily.sql`, `worker/schema.sql`)**: thêm bảng `user_power_daily` khóa `(uid, machine_key, local_date)` kèm index `idx_user_power_daily_uid_date`.
  - **Worker API (`worker/src/routes/power.ts`)**: thêm `GET /api/power/daily` (lọc theo `since`, `limit`) và `POST /api/power/daily` (validate chặt, rate-limit `ACCOUNT_WRITE_RATE_LIMITER`, upsert batch vào D1).
  - **Client sync (`src/main/power/power-sync.ts`, `src/main/db.ts`, `src/main/main.ts`)**: gộp `power_buckets` cục bộ theo ngày (loại trừ dòng `cloud:%`), merge bản cloud về DB local dưới khóa `cloud:<machineKey>:<date>:(idle|gaming)` không ghi đè dữ liệu local của cùng máy, giữ nguyên tổng kWh + tỷ lệ Gaming vs Idle trong `getPowerStatsDashboard()`.
  - **Unit test (`tests/power-sync.test.js`)**: kiểm thử Worker API (401/400/upsert/get), gộp dữ liệu, merge đa máy, và sync end-to-end (bắt & sửa lỗi `Number(null)` làm `limit` mặc định thành `1`).

### File chính đã thay đổi
- `worker/migrations/0045_user_power_daily.sql`
- `worker/schema.sql`
- `worker/src/routes/power.ts`
- `src/main/power/power-sync.ts`
- `src/main/db.ts`
- `src/main/main.ts`
- `tests/power-sync.test.js`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0, built in 3.68s)
- `$env:ELECTRON_RUN_AS_NODE='1'; npx electron --test tests/power-sync.test.js`: **6/6 PASS** (exit 0)

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên nhánh `dev`. **Chưa** chạy migration `0045_user_power_daily.sql` lên D1 remote và **chưa** deploy Worker mới cho `/api/power/daily`.
- Các file WIP khác trên máy MacPro không nằm trong lượt commit này.

## [2026-12-19 14:52] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Gộp & làm gọn tab **Thư mục & Lưu trữ** trong `SettingsModal.tsx`: gom `Chế độ HDD` cùng 2 bước **Lưu tạm khi đang chơi (SSD)** / **Lưu trữ chính sau khi chơi xong (HDD)** vào 1 thẻ `Ảnh & Video (Media)`, tách rõ `Save Game (Save Vault)` bên dưới.
- Bổ sung `dlhoangsonw@gmail.com` vào `ADMIN_EMAILS` (`src/shared/types.ts`) và `isAdminUser()` (`worker/src/auth.ts`) để tài khoản mới sau khi migrate D1 giữ nguyên quyền Admin.

### File chính đã thay đổi
- `src/renderer/components/SettingsModal.tsx`
- `src/shared/types.ts`
- `worker/src/auth.ts`
- `PUSH_LOG.md`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0, built in 4.46s)

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên nhánh `dev` (chưa deploy Worker mới — khi deploy Worker sẽ có hiệu lực quyền Admin cho `dlhoangsonw@gmail.com` trên server; chưa phát hành bản app mới).
- Các file WIP khác trên máy MacPro không nằm trong lượt commit này.

## [2026-12-17 09:49] — Máy: MacPro — Branch: dev

### GameVault v1.0.62
- Việt hóa PoE 2 v3 cho Steam 27434897. Giữ tiếng Anh ở phần mới và bảng mappins đổi cấu trúc. Đã thử đến màn hình đăng nhập.
- App tra danh sách gói theo SHA256 index, giữ backup riêng từng build, kiểm tra lại hash trước khi gỡ. Giữ API cũ cho app trước 1.0.62.
- Lần sau thêm gói vào cuối POE2_SPECS trong worker/src/translation.ts, dùng npm run release -- --patch-only --patch <file.bin> rồi triển khai Worker. Không cần tag app nếu định dạng gói giữ nguyên.

## [2026-12-17 08:37] — Máy: MacPro — Branch: dev

### GameVault v1.0.61
- Sửa thông báo Việt hóa PoE 2. Chỉ Steam đã được kiểm thử. GGG Launcher tự xác minh và xóa bản dịch. Epic chưa kiểm thử thực tế.
- Giữ nguyên cơ chế kiểm tra tệp và gói dịch.

## [2026-12-17 08:33] — Máy: MacPro — Branch: dev

### GameVault v1.0.60
- Đồng bộ dev tới bd8206a. Bổ sung log lỗi Việt hóa PoE 2, sao chép và gửi chẩn đoán có xác nhận qua mục Báo lỗi hiện có.
- Kiểm thử Epic giả lập cho lỗi thiếu index, sai hash và mod khác. Chưa thử Epic thật. Giữ nguyên gói dịch.

## [2026-12-16 22:42] — Máy: MacPro — Branch: dev

### Tóm tắt công việc
- Bổ sung **thả tim & bình luận realtime qua WebSocket `/api/community/live`** theo kiến trúc push-payload (không làm client refetch hàng loạt, không lưu thêm vào DO storage, gần như 0 tăng D1 row read/write):
  - **Shared event types (`src/shared/community-live.ts`)**: thêm `CommunityPostLikeUpdated` (`post-like`), `CommunityCommentCreated` (`comment-created`), `CommunityCommentDeleted` (`comment-deleted`), `CommunityLivePostEvent`, `CommunityBroadcastEvent`.
  - **Durable Object `CommunityLive` (`worker/src/community-live.ts`)**: thêm `normalizeBroadcastEvent()` kiểm tra chặt chẽ payload, hỗ trợ batch `{ events }` trên `POST /broadcast` và helper `broadcastCommunityLiveEvents()` để gộp sự kiện tim/bình luận + `notify` thành **1 lần gọi DO duy nhất** (0 storage write).
  - **Community API (`worker/src/routes/community.ts`)**:
    - `PUT/DELETE /posts/:id/like`: trả về `{ success: true, likes, liked }` và broadcast `post-like` (gộp chung `notify` nếu cần).
    - `POST /posts/:id/comments`: trả về `{ id, comment, commentsCount }` và broadcast `comment-created` kèm đầy đủ object bình luận + `notify` trong 1 batch.
    - `DELETE /comments/:id` & `deleteReportedContent` (comment): tính `deletedCount` (gồm cả reply cascade) + `commentsCount` mới và broadcast `comment-deleted`.
  - **Client realtime bus & UI (`src/renderer/community/live-feed.ts`, `live-post-context.ts`, `CommunityHub.tsx`, `PostCard.tsx`, `GameHub.tsx`, `ProfileActivity.tsx`)**:
    - `subscribeToFeed` xử lý `post-like`, `comment-created`, `comment-deleted`.
    - `createLivePostBus()`, `patchPostWithLiveEvent()`, `applyLiveCommentCreatedToPage()`, `applyLiveCommentDeletedFromPage()`, `mergeCommentPages()` cập nhật state trong RAM ngay lập tức (idempotent, chống trùng với người vừa thao tác, tôn trọng tài khoản đã chặn và phân trang bình luận).
  - **Unit test**: bổ sung test cho DO `/broadcast`, Worker API routes và client helpers.

### File chính đã thay đổi
- `PUSH_LOG.md`, `src/shared/community-live.ts`
- `worker/src/community-live.ts`, `worker/src/routes/community.ts`
- `src/renderer/community/live-feed.ts`, `src/renderer/community/live-post-context.ts`
- `src/renderer/community/CommunityHub.tsx`, `src/renderer/community/PostCard.tsx`, `src/renderer/community/GameHub.tsx`, `src/renderer/community/ProfileActivity.tsx`
- `tests/community-live-client.test.js`, `tests/worker-now-playing.test.js`, `tests/community.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `npm run build:community`: PASS (exit 0)
- `$env:ELECTRON_RUN_AS_NODE='1'; npx electron --test tests/community-live-client.test.js tests/worker-now-playing.test.js tests/community.test.js`: **65/66 PASS** (`community-live-client.test.js` 10/10 PASS, `worker-now-playing.test.js` 4/4 PASS, test mới `likes and comments emit batched push-payload live events and return inline state` PASS; 1 lỗi duy nhất ở `tests/community.test.js:1269` do WIP chưa commit trong `worker/src/routes/discovery.ts` có sẵn trên máy).

### Bàn giao cho máy kia (Notes / Next)
- Đã push lên nhánh `dev` (chưa bump version, chưa deploy Worker, chưa merge `main`). Khi deploy Worker/community-web bản web sẽ có realtime ngay; app desktop sẽ có khi phát hành bản cập nhật tiếp theo (`v1.0.60`).

## [2026-12-16 20:04] — Máy: MacPro — Branch: dev → main (v1.0.59)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.59** khắc phục triệt để lỗi GPU AMD (đặc biệt **RX 9070 XT** chạy driver **AMD Software: PRO Edition** bản xanh) hiển thị `0.0 W` / `Chưa có cảm biến`:
  - **Windows PDH GPU Load fallback (`src/main/power/gpu-power.ts`)**: thêm `initPdhGpu()` / `samplePdhGpuLoad()` đọc `\GPU Engine(*)\Utilization Percentage` qua `pdh.dll` (`koffi`, không spawn PowerShell) khi toàn bộ cảm biến công suất phần cứng (`ADLX`, `ADL2`, `HWiNFO`, `LHM`) không khả dụng.
  - **Ước tính công suất theo TDP + Load (`src/main/power/gpu-power.ts`)**: mở rộng bước fallback số 7 dùng `loadPct` từ PDH (hoặc LHM) kết hợp `estimateGpuTdpFromName()` (có sẵn RX 9070 XT = 300W) để trả về `watts` thực tế (`source: 'estimated'`) thay vì `0.0 W`.
  - **Log chẩn đoán 1 lần (`src/main/power/gpu-power.ts`)**: ghi `[GpuPower]` vào `gamevault.log` khi `ADLX` hoặc `ADL2` khởi tạo thất bại.
  - **Unit test (`tests/power-monitor-edid.test.js`)**: thêm test xác minh fallback PDH/TDP cho `AMD Radeon RX 9070 XT`.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `PUSH_LOG.md`
- `src/main/power/gpu-power.ts`, `tests/power-monitor-edid.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `npm test`: **1083/1084 PASS** (1 lỗi duy nhất ở `tests/community.test.js:1269` do WIP chưa commit trong `worker/src/routes/discovery.ts` có sẵn trên máy, không thuộc đợt push này); toàn bộ `tests/power-monitor-edid.test.js` + `tests/power-overlay-optimization.test.js` **19/19 PASS**.

### Bàn giao cho máy kia (Notes / Next)
- Đã push `dev`, `main` và tag `v1.0.59` kích hoạt GitHub Actions release Windows Installer.

## [2026-12-16 15:41] — Máy: CNTT-PM6 — Branch: dev -> main (v1.0.58)

### Tóm tắt công việc
- Gộp tính năng tự nhận diện Path of Exile 2 đã Việt hóa + manifest động từ Worker (`6fc88c1`) cùng bản sửa thông báo tin nhắn riêng + âm thanh kiểu Discord, phát hành `v1.0.58`:
  - **Thông báo chat chạy nền ở Main process (`src/main/chat-notifications.ts`)**: giữ kết nối WebSocket `/api/community/chat/live` cả khi thu gọn app xuống System Tray, lưu `lastNotified` vào `chat-notifications.json` để báo tin nhắn đến lúc offline và không báo trùng, click thông báo tự mở đúng cuộc trò chuyện.
  - **Âm thanh pop-chime kiểu Discord (`src/main/chat-sound.ts`)**: tổng hợp WAV 44.1 kHz 16-bit mono 3 nốt và phát qua Win32 `PlaySoundW` (`winmm.dll` qua `koffi`).
  - **Phát hành `v1.0.58`**: nâng version trong `package.json` / `package-lock.json`, cập nhật `src/shared/changelog.ts`, push `dev`, `main` và tag `v1.0.58`.

### File chính đã thay đổi
- `PUSH_LOG.md`, `PENDING_PUSH.md`, `package.json`, `package-lock.json`, `src/shared/changelog.ts`
- `src/main/chat-notifications.ts`, `src/main/chat-sound.ts`, `src/main/main.ts`
- `src/preload/preload.ts`, `src/shared/types.ts`
- `src/renderer/chat/chat.ts`, `src/renderer/chat/ChatDock.tsx`
- `tests/chat-notifications.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm test`: **1073 pass, 0 fail, 4 skipped** (1077 tests)
- `npm run build`: PASS (Electron + Vite build)

### Bàn giao cho máy kia (Notes / Next)
- Đã push `dev`, `main` và tag `v1.0.58`; GitHub Actions `.github/workflows/release.yml` sẽ tự deploy Worker (`/manifest` & `/latest`) và build/publish bộ cài Windows `v1.0.58`.

## [2026-12-16 15:34] — Máy: MacPro — Branch: dev (chưa tạo release v1.0.58)

### Tóm tắt công việc
- Đẩy code lên nhánh `dev` (chưa bump version, chưa push `main`, chưa tạo tag/phát hành update):
  - **Tự nhận diện ngay khi mở tab Việt hóa (`src/main/poe2-auto-upgrade.ts`, `src/main/main.ts`, `src/renderer/components/VietnamesePatch.tsx`)**: thêm action `detect` tự quét `poe2-patch.json`, thư viện local và `libraryfolders.vdf` khi mở tab; hiển thị sẵn thư mục + trạng thái (`Cài Việt hóa` / `Cập nhật Việt hóa` / `Kiểm tra cập nhật` + `Gỡ Việt hóa`), đổi nút thành **Đổi thư mục**.
  - **Manifest động từ Worker (`worker/src/translation.ts`, `worker/src/index.ts`, `src/main/cloud-db.ts`, `src/main/poe2-patch.ts`, `src/shared/types.ts`)**: thêm `/api/patches/poe2/27404403/manifest` và `/api/patches/poe2/27404403/latest` để các đợt Việt hóa sau không cần phát hành bản app mới vẫn tự nhận bản mới và nâng cấp được.

### File chính đã thay đổi
- `PUSH_LOG.md`, `src/shared/types.ts`
- `src/main/poe2-patch.ts`, `src/main/cloud-db.ts`, `src/main/poe2-auto-upgrade.ts`, `src/main/main.ts`
- `src/renderer/components/VietnamesePatch.tsx`
- `worker/src/translation.ts`, `worker/src/index.ts`
- `tests/poe2-patch-classify.test.js`, `tests/poe2-patch-worker.test.js`

### Kiểm tra (Verify)
- `tests/poe2-patch-classify.test.js`, `tests/poe2-patch-worker.test.js`, `tests/release-script.test.js`: **18/18 PASS**.
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `git diff --check`: PASS (exit 0)

### Bàn giao cho máy kia (Notes / Next)
- Code đã ở trên nhánh `dev`; khi nào sẵn sàng phát hành `v1.0.58` mới bump version, cập nhật `src/shared/changelog.ts`, push `main` và tag `v1.0.58` (lúc đó `deploy-worker` trong Actions cũng sẽ tự đẩy `/manifest` & `/latest` lên production).

## [2026-12-16 15:07] — Máy: MacPro — Branch: dev → main (v1.0.57 hotfix migration 0039)

### Tóm tắt công việc
- Sửa lỗi SQL trong `worker/migrations/0039_blocked_game_keys.sql`: bỏ cột `updated_at = datetime('now')` khi cập nhật bảng `community_library` (do `community_library` trong `worker/schema.sql` và D1 remote không có cột `updated_at`, gây lỗi `SQLITE_ERROR [code: 7500]` ở bước `Apply remote D1 migrations` của workflow `v1.0.57`) và kích hoạt lại tag `v1.0.57`.

### File chính đã thay đổi
- `worker/migrations/0039_blocked_game_keys.sql`, `PUSH_LOG.md`

### Kiểm tra (Verify)
- Chạy thử `worker/schema.sql` + dữ liệu mẫu `t_tft` + `worker/migrations/0039_blocked_game_keys.sql` trên `node:sqlite` (`:memory:`): PASS (`MIGRATION_0039_LOCAL_SQLITE_OK`).

### Bàn giao cho máy kia (Notes / Next)
- Theo dõi run mới của `Release Windows Installer (Prod)` cho tag `v1.0.57` trên GitHub Actions.

## [2026-12-16 15:00] — Máy: MacPro — Branch: dev → main (v1.0.57)

### Tóm tắt công việc
- Phát hành **GameVault v1.0.57** nâng cấp tự động **Việt hóa Path of Exile 2** lên bản mới (`v2` — Quest EN, giữ tên nhiệm vụ/vật phẩm/địa danh tiếng Anh và giữ hướng dẫn tiếng Việt) và tự động hóa quy trình phát hành:
  - **Cơ chế nâng cấp đa phiên bản & tự động chạy ngầm (`src/main/poe2-patch.ts`, `src/main/poe2-auto-upgrade.ts`, `src/main/main.ts`, `src/main/local-game-scanner.ts`)**:
    - Phân loại trạng thái `clean`, `current`, `outdated` (gồm cả trạng thái rách `v1+v2`), `recoverable`; tái tạo index `v2` (`659B...94B1`, `143.382.016` B) + bundle (`52C8...056E`, `18.734.641` B) từ `_.index.GameVault-27404403.bak` gốc (`5D46...C7A4`).
    - Tự kiểm tra khi khởi động (`+45s`), định kỳ mỗi 30 phút và sau khi kết thúc phiên chơi (`+60s`); nếu PoE 2 đang chạy thì hoãn và chờ chơi xong, chỉ nâng cấp máy đã cài `v1` và hiển thị thông báo Windows khi xong.
  - **Worker & Loader (`worker/src/translation.ts`, `worker/src/index.ts`, `src/main/cloud-db.ts`)**:
    - Giữ nguyên route `/api/patches/poe2/27404403` cho client `v1.0.56` và thêm route `/api/patches/poe2/27404403/v2` (`poe2-27404403-v2`, asset `poe2-27404403-v2.bin`, `83.444.725` B).
  - **UI & IPC (`src/renderer/components/VietnamesePatch.tsx`, `src/preload/preload.ts`, `src/shared/types.ts`, `src/shared/changelog.ts`)**:
    - Hỗ trợ trạng thái `outdated`, nút **Cập nhật Việt hóa**, cập nhật dung lượng `79,6 MiB`, sự kiện `poe2:patch-updated`.
  - **Quy trình phát hành gộp (`scripts/release.mjs`, `.github/workflows/release.yml`, `package.json`)**:
    - Thêm `npm run release` tự xác minh & upload `.bin` lên GitHub Release private `SonhocCodee/VietHoa` (bỏ qua nếu đã có), kiểm tra an toàn git/tag/`PUSH_LOG.md`, push `dev`, fast-forward `main` và push tag `v*`.
    - Cập nhật `.github/workflows/release.yml` chạy job `deploy-worker` (D1 migrations + `npm run deploy:worker` + verify `/api/health` và `/api/patches/poe2/...`) trước `build-windows`.

### File chính đã thay đổi
- `package.json`, `package-lock.json`, `src/shared/changelog.ts`, `PENDING_PUSH.md`, `PUSH_LOG.md`
- `src/main/poe2-patch.ts`, `src/main/poe2-auto-upgrade.ts`, `src/main/cloud-db.ts`, `src/main/local-game-scanner.ts`, `src/main/main.ts`
- `src/preload/preload.ts`, `src/shared/types.ts`, `src/renderer/components/VietnamesePatch.tsx`
- `worker/src/translation.ts`, `worker/src/index.ts`
- `scripts/release.mjs`, `.github/workflows/release.yml`
- `tests/poe2-patch-classify.test.js`, `tests/poe2-patch-worker.test.js`, `tests/release-script.test.js`

### Kiểm tra (Verify)
- `npx tsc --noEmit`: PASS (exit 0)
- `npx tsc --noEmit -p worker/tsconfig.json`: PASS (exit 0)
- `npm run build`: PASS (exit 0)
- `npm test`: **1069/1069 PASS** (177 suites, 0 failed, 0 skipped; khi tách tạm 4 file WIP discovery/covers + `tests/worker-discovery-igdb.test.js` không thuộc `v1.0.57`).
- E2E nâng cấp PoE2 v1 → v2 trên bản sao sạch (`test-poe2-v2-upgrade.mjs`) & `node scripts/release.mjs --dry-run --patch ...QuestEN-Gemini.zip`: PASS.

### Bàn giao cho máy kia (Notes / Next)
- Đã nạp secret `CLOUDFLARE_API_TOKEN` trên GitHub Actions `SonhocCodee/GameVault`; sau khi tag `v1.0.57` chạy xong, Worker (kèm D1 migration `0039` từ `dev`) và Windows Installer sẽ tự động lên production.
- Lưu ý: giữ nguyên các file local `HANDOFF_POE2_LAUNCHER.md`, `scripts/pack-poe2-patch.mjs`, `scripts/test-poe2-patch.mjs` và nhóm WIP discovery/covers ở working tree cục bộ (không commit vào `v1.0.57`).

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


---
> Các lượt push cũ hơn được lưu tại [docs/archive/PUSH_LOG_ARCHIVE.md](docs/archive/PUSH_LOG_ARCHIVE.md).
