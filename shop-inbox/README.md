# Shop Asset Inbox (`shop-inbox/`)

Thư mục này dùng để **ném file thô** (ảnh, video, khung) vào trước khi AI xử lý và đưa vào app. Thư mục này **không bị đóng gói vào bộ cài `.exe`**.

## Cấu trúc từng bộ game

Mỗi game trong `elden-ring`, `cyberpunk-2077`, `black-myth-wukong`, `persona-5-royal`, `hollow-knight` có 3 thư mục con:

- `avatar-khung/` — Ném **avatar** và **khung avatar** vào đây (chung 1 file hoặc tách 2 file đều được).
- `nen-ho-so/` — Ném **ảnh ngang nền hồ sơ** (banner) vào đây.
- `video-nen/` — Ném **video nền** (`.mp4`, `.webm`, `.mov`...) và/hoặc **ảnh nền tĩnh** vào đây.

*(Nếu muốn thêm game mới chưa có sẵn, chỉ cần tạo thêm thư mục `shop-inbox/<ten-game>/` với 3 thư mục con tương tự.)*

---

## Quy trình cho AI khi người dùng báo đã bỏ file vào `shop-inbox/`

1. Kiểm tra các file mới trong `shop-inbox/<set-id>/`.
2. Chuẩn hóa & xuất sang `public/shop/sets/<set-id>/`:
   - `avatar-khung/` → `avatar.webp` (ảnh vuông đại diện) & `frame.png` (khung PNG nền trong suốt alpha; nếu chung 1 file ảnh thì tách/crop phần avatar và phần khung hoặc dùng theo chỉ dẫn của người dùng).
   - `nen-ho-so/` → `banner.webp` (ảnh ngang nền hồ sơ).
   - `video-nen/` → `wallpaper.webm` (video nền lặp mượt, không âm thanh, nén tối ưu < 1–1.5 MB) và `wallpaper.webp` (ảnh poster tĩnh trích từ frame đầu hoặc ảnh nền tĩnh).
3. Cập nhật `src/shared/shop-game-sets.json`:
   - Bổ sung mục `avatar`, `frame`, `banner` vào `items` của `<set-id>`.
   - Xóa `"media": []` (nếu đủ cả 5 file) hoặc liệt kê đúng danh sách media hiện có trong mảng `"media"`.
4. Chạy kiểm tra (`npx tsc --noEmit`, `tests/shop.test.js`, `npm run build`) và chạy `npm run deploy:worker` để đẩy asset mới (bao gồm `wallpaper.webm`) lên Cloudflare.
