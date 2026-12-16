# Hướng dẫn Pull nhánh `dev` & Kiểm thử Quét Game (Save + Chống trùng + Xác nhận)

> Tài liệu này dùng để kiểm thử trên **máy thật / máy NVIDIA** trước khi chốt merge vào `main` và gắn tag phát hành.
> Nhánh `dev` chỉ chạy CI kiểm tra (`tsc`, `build`, `npm test`), **không** phát hành bản cập nhật tự động cho người dùng.

---

## 1. Các thay đổi cần kiểm thử trên nhánh `dev`

1. **Quét game từ thư mục file save (`scanSaveFolderGames`) & lịch sử Windows đã gỡ (`scanWindowsGameConfigStore`)**:
   - Hỗ trợ khôi phục game đã chơi rồi xóa (kể cả trên máy NVIDIA không có AMD `RGStats.db`), qua:
     - Steam `userdata/<uid>/<appid>`, Steam Emu (`Goldberg`, `GSE Saves`, `SmartSteamEmu`, `CODEX`, `RUNE`, `EMPRESS`, `OnlineFix`, `SKIDROW`, `RLD!`), `shadPS4` (`Bloodborne`).
     - Các thư mục save chuẩn (`Documents\My Games`, `Saved Games`, `AppData\LocalLow`, `AppData\Roaming`, `AppData\Local`, `Documents`, `OneDrive\Documents`).
   - Lọc chống app rác (kiểm tra file save thật qua `inspectFolderEvidence`, bỏ qua thư mục Electron/desktop như `Local Storage`, `Session Storage`, `sentry`, `crashpad`, vendor tools...).
2. **Chống trùng game đang có trong thư viện (`x2 Sekiro`, `x2 Liên Minh`, số La Mã ↔ Ả Rập)**:
   - Chuẩn hóa tiếng Việt không dấu (`Liên Minh Huyền Thoại` ↔ `Lien Minh Huyen Thoai` ↔ `League of Legends`), số La Mã ↔ Ả Rập (`DARK SOULS III` ↔ `Dark Souls 3`), khớp `.exe` stem (`sekiro.exe` ↔ `Sekiro`), và chặn gộp nhầm phần tiếp theo (`Outlast` ≠ `Outlast 2`, `Fallout` ≠ `Fallout: New Vegas`, `Portal` ≠ `Portal Knights`).
3. **Hiển thị danh sách xác nhận (`ScanReviewModal`)**:
   - Áp dụng cho người cài mới (`FirstRunSetupModal`), quét thủ công, và **tự động quét 1 lần sau khi cập nhật phiên bản mới** (`src/renderer/scan-prompt.ts` + `App.tsx`) — chỉ hiện modal nếu phát hiện game mới chưa có trong thư viện.

---

## 2. Lệnh kéo code & chạy kiểm thử thủ công

```powershell
cd GameVault
git fetch origin
git checkout dev
git pull origin dev
npm install
npm run build
```

### A. Chạy Dry-Run Read-Only (An toàn 100%, không sửa DB thật)
Script này tự copy tạm DB hiện có (nếu có) sang thư mục temp, quét toàn bộ game + save trên máy và in ra danh sách đối chiếu:

```powershell
cd GameVault
npx cross-env ELECTRON_RUN_AS_NODE=1 electron scripts/dry-run-scan.mjs
```

Cần kiểm tra kỹ đầu ra của `dry-run-scan.mjs`:
- Mục `--- Detected from Save Folders ---`: có nhận ra đúng các game đã xóa (vd: Elden Ring, Sekiro, Dark Souls, Bloodborne...) không? Có bị lẫn thư mục rác nào không?
- Mục `--- Preview vs DB copy ---`: các game đã có sẵn trong DB (vd: Sekiro, Liên Minh Huyền Thoại...) có được tính vào `matchedExisting` và **không** xuất hiện ở `+ [NEW]` không?

### B. Chạy unit tests
```powershell
cd GameVault
npx tsc --noEmit
npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/local-game-scanner.test.js tests/save-manager.test.js
```

### C. Chạy giao diện dev để test trực tiếp
```powershell
cd GameVault
npm run dev
```
- Bấm **Quét game có sẵn** để xem `ScanReviewModal` hiển thị nhãn `File save` và `Đã gỡ trên máy`.
- Thử bỏ tích vài mục không muốn rồi lưu, sau đó quét lại để chắc chắn không hiện lại mục đã bỏ qua và không tạo trùng game cũ.

---

## 3. Prompt mẫu để gửi cho AI ở máy kia

Copy nguyên đoạn dưới đây gửi cho AI ở máy cần test:

```text
Hãy đọc file GameVault/TEST_SCAN_GUIDE.md và làm theo các bước sau:
1. Trong thư mục GameVault, kiểm tra git status; nếu sạch thì fetch và checkout/pull nhánh `origin/dev` mới nhất về, rồi chạy `npm run build`.
2. Chạy `npx tsc --noEmit` và `npx cross-env ELECTRON_RUN_AS_NODE=1 electron --test tests/local-game-scanner.test.js tests/save-manager.test.js`.
3. Chạy lệnh dry-run read-only `npx cross-env ELECTRON_RUN_AS_NODE=1 electron scripts/dry-run-scan.mjs` trên máy này (không sửa DB thật) và báo cáo đầy đủ cho tôi:
   - Những game nào được phát hiện từ file save / Windows history (kể cả game đã xóa).
   - Có app rác hay thư mục nào nhận nhầm không.
   - Khi đối chiếu với DB hiện có trên máy, có game nào đã có sẵn (như Sekiro, Liên Minh Huyền Thoại...) bị nhận thành game mới (trùng x2) không.
4. Nếu có lỗi nhận nhầm hoặc trùng lặp thực tế trên máy này, báo rõ nguyên nhân và đề xuất fix trước khi merge vào main.
```
