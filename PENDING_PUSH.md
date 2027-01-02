# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Deploy `status-worker` (navbar & bỏ tab Admin/CF_API_TOKEN khỏi `/dashboard`)**: Chạy `npx wrangler deploy` trong `GameVault/status-worker/` bằng tài khoản Cloudflare `56aee61715618184fb5702ec502aa333`.
- **Tùy chọn bỏ proxy trung gian (`api.gametracking.id.vn/*`)**: Vào Cloudflare Dashboard → `gametracking.id.vn` → Workers Routes → đổi `api.gametracking.id.vn/*` từ `gamevault-landing` sang trực tiếp `game-vault-worker` (và đồng bộ lại `wrangler.toml` trước lần deploy `status-worker` kế tiếp).
<!-- PENDING_ITEMS_END -->
