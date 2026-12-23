# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Deploy Telegram monitor (`0051_telegram.sql` + Worker + Admin Web)**: Code đã push lên `dev` & `main` (`v1.0.70`), chưa deploy do `wrangler` hiện không đăng nhập đúng tài khoản Cloudflare `56aee61715618184fb5702ec502aa333` (`code: 7403`). Khi đăng nhập đúng tài khoản (`npx wrangler login`), chạy trong `GameVault/`:
  - `npx wrangler d1 migrations apply game-vault-d1 --remote`
  - `npm run deploy:worker`
- **Deploy `status-worker` (navbar & bỏ tab Admin/CF_API_TOKEN khỏi `/dashboard`)**: Chạy `npx wrangler deploy` trong `GameVault/status-worker/` bằng tài khoản Cloudflare `56aee61715618184fb5702ec502aa333`.
<!-- PENDING_ITEMS_END -->
