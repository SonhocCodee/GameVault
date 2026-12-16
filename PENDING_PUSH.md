# Pending Push & Deploy Handoff

> File này lưu các thay đổi đã code xong nhưng **chưa push / chưa deploy** để các session AI sau biết và xử lý tiếp.
> Sau khi push & deploy xong toàn bộ các mục bên dưới, session thực hiện phải **tự làm sạch** nội dung danh sách này.

<!-- PENDING_ITEMS_START -->
- **Chờ deploy Cloudflare Worker & D1 migration `0039` (code đã push lên nhánh `dev`)**:
  - Máy hiện tại chưa ủy quyền Cloudflare API cho account `56aee61715618184fb5702ec502aa333` (lỗi `7403`), nên chưa thể chạy từ máy này.
  - **Cần chạy trên máy có quyền Cloudflare**:
    1. `npx wrangler d1 migrations apply game-vault-d1 --remote` (áp dụng `0039_blocked_game_keys.sql` và các migration chưa chạy nếu có).
    2. `npm run deploy:worker` trong `GameVault/`.
<!-- PENDING_ITEMS_END -->
