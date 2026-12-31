# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Chờ release desktop (`v1.0.76` trên `main`)**: Toàn bộ thay đổi đã được merge với `origin/dev` (`v1.0.75`), deploy Worker/Admin Web/Community Web (`game-vault-worker`, Version ID `2464a15b-ecf7-4da3-ac1f-f735a73150a1`) và push lên `dev` (bao gồm gửi `exeName` + `appVersion` từ app desktop, `/api/admin/tracker` + `/api/tracker/blocked-exes`, gộp thẻ trùng `t_*`, Steam `.acf`, re-import game đã xóa, gọn hóa UI Điện năng & Thư viện, formatter lỗi tiếng Việt). Khi sẵn sàng phát hành cho người dùng auto-update, tăng `version` lên `1.0.76`, merge `dev` vào `main` và push. Lưu ý còn 6 test fail cần rà lại sau nếu phát hành: 4 test `tests/cloud-covers.test.js`, 1 test `tests/community.test.js` (PUBG/BUBG), 1 test `tests/status-worker.test.js`.
- **Deploy Telegram monitor (`0051_telegram.sql` + Worker + Admin Web)**: Code đã push lên `dev` & `main` (`v1.0.70`), chưa chạy migration D1 `0051_telegram.sql` trên remote. Khi cần kích hoạt Telegram monitor, chạy trong `GameVault/` với token `CLOUDFLARE_API_TOKEN_DB`:
  - `npx wrangler d1 migrations apply game-vault-d1 --remote`
- **Deploy `status-worker` (navbar & bỏ tab Admin/CF_API_TOKEN khỏi `/dashboard`)**: Chạy `npx wrangler deploy` trong `GameVault/status-worker/` bằng tài khoản Cloudflare `56aee61715618184fb5702ec502aa333`.
<!-- PENDING_ITEMS_END -->
