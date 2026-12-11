# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Đã push nhánh `dev` (chờ test thực tế trên máy thật / máy NVIDIA trước khi merge `main` & phát hành)**:
  - Đã đẩy toàn bộ thay đổi (`worker/` đã deploy production Version ID `e39212b0-44e7-49c5-ad0c-df5520b1319c`, quét game từ file save + đọc playtime/achievement save + chống trùng + xác nhận sau update + `TEST_SCAN_GUIDE.md` + `scripts/dry-run-scan.mjs`) lên nhánh `dev`.
  - Việc còn lại trước khi phát hành cho người dùng: pull nhánh `dev` về máy thật / máy NVIDIA chạy test theo `TEST_SCAN_GUIDE.md`; nếu ổn thì merge `dev` → `main`, tăng `version` trong `package.json`/`package-lock.json`, cập nhật `src/shared/changelog.ts`, `PUSH_LOG.md`, push `main` + tag `v*` (và dọn sạch `PENDING_PUSH.md`).
<!-- PENDING_ITEMS_END -->
