export interface ChangelogEntry {
  version: string;
  date: string;
  summary: string;
  fixes: string[];
  features?: string[];
  improvements?: string[];
}

/**
 * Bundled release notes shown in the "Cập nhật & Đã fix gì" tab
 * and in the post-update "What's New" modal right after updating.
 * Keep newest version at index 0.
 */
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    version: '1.0.77',
    date: '2027-01-02',
    summary: 'Tối ưu gọi mạng nền cho danh sách chặn tiến trình và cải thiện độ ổn định máy chủ.',
    fixes: [
      'Chỉ đồng bộ danh sách chặn tiến trình (.exe) một lần khi mở ứng dụng thay vì hỏi lặp lại mỗi phút.',
    ],
    improvements: [
      'Bổ sung bộ nhớ đệm phía máy chủ và cập nhật thống kê tải chính xác trên trang quản trị.',
    ],
  },
  {
    version: '1.0.76',
    date: '2026-12-31',
    summary: 'Gửi tên file chạy trong trạng thái Đang chơi, cải thiện nhận diện game Steam và gọn hóa giao diện.',
    features: [
      'Gửi tên file chạy (.exe) và phiên bản ứng dụng trong trạng thái Đang chơi, hỗ trợ danh sách chặn tiến trình nhận nhầm từ xa.',
      'Cho phép xem và tích chọn lại các game đã từng xóa trong cửa sổ Quét game trên máy.',
    ],
    fixes: [
      'Sửa nhận diện và gộp thẻ trùng cho game Steam chạy nền (ví dụ TBH: Task Bar Hero).',
      'Chuẩn hóa thông báo lỗi tiếng Việt rõ ràng hơn trên các màn hình và hộp thoại.',
    ],
    improvements: [
      'Gọn hóa giao diện màn hình Thư viện và Điện năng, thêm bộ lọc sắp xếp ở mục Tất cả game.',
    ],
  },
  {
    version: '1.0.75',
    date: '2026-12-29',
    summary: 'Sửa lỗi GameVault không tự chạy khi đăng nhập Windows.',
    fixes: [
      'Bản portable dùng đúng file bạn đã tải về để khởi động cùng Windows.',
      'Khi bạn bật tự khởi động, GameVault kiểm tra và sửa lối tắt bị thiếu hoặc trỏ sai mỗi lần mở ứng dụng.',
      'Giữ nguyên lựa chọn của bạn nếu bạn đã tắt tự khởi động.',
    ],
  },
  {
    version: '1.0.74',
    date: '2026-12-25',
    summary: 'Việt hóa Path of Exile 2 v8 dùng ô English để cửa hàng online hiển thị tiếng Anh.',
    fixes: [
      'Sau khi cài v8, đổi Deutsch sang English trong Options → Language ở màn hình đăng nhập, lưu và khởi động lại game. Giữ nguyên Chat Language.',
    ],
  },
  {
    version: '1.0.73',
    date: '2026-12-24',
    summary: 'Sửa lỗi cài Việt hóa Path of Exile 2 trên Epic khi còn sót tệp 0.bundle.bin.',
    fixes: [
      'Nếu index game còn nguyên và chỉ còn một tệp 0.bundle.bin không xác định, bấm Cài Việt hóa để thử lại. GameVault giữ tệp cũ trong Bundles2 dưới tên 0.bundle.GameVault-….bak.',
    ],
  },
  {
    version: '1.0.72',
    date: '2026-12-24',
    summary: 'GameVault tự hiện thông báo mới từ admin ngay trong ứng dụng hoặc qua Windows khi chạy nền.',
    features: [
      'Khi GameVault chạy nền, bấm vào thông báo Windows để mở ứng dụng và đọc bài. Bạn có thể bật hoặc tắt tính năng này trong mục Thông báo cộng đồng khi chạy ngầm.',
    ],
    fixes: [
      'Khi đang chơi game, GameVault đợi bạn thoát game rồi mới báo. Mỗi bài chỉ gửi thông báo Windows một lần cho mỗi tài khoản trên máy.',
    ],
  },
  {
    version: '1.0.69',
    date: '2026-12-22',
    summary: 'Sửa lỗi treo ứng dụng khi kéo ảnh từ ổ Google Drive Desktop, đẩy tốc độ sao lưu lên Drive tối đa (10 luồng, chunk 32 MB) và báo rõ khi phiên Google hết hạn.',
    improvements: [
      'Tối đa tốc độ sao lưu ảnh & video lên Google Drive: nâng lên 10 luồng song song, chunk 32 MB, đọc tệp bất đồng bộ và tự động thử lại khi Google giới hạn tạm thời (429/5xx).',
      'Hiển thị rõ thông báo "Phiên Google hết hạn — hãy Đăng xuất & Đăng nhập lại" ngay trên thanh dung lượng Drive khi token bị thu hồi.',
    ],
    fixes: [
      'Chuyển toàn bộ thao tác quét và kéo ảnh từ ổ ảo Google Drive for Desktop sang bất đồng bộ (stream), sửa triệt để lỗi treo ứng dụng (Not Responding) và hỗ trợ hủy ngay lập tức.',
    ],
  },
  {
    version: '1.0.68',
    date: '2026-12-22',
    summary: 'Đồng bộ ảnh Google Drive 1 bản duy nhất (dùng chung Drive Desktop & API), hiển thị dung lượng trống ngay trong cửa sổ Đồng bộ và gỡ quyền nhạy cảm Google.',
    features: [
      'Gộp toàn bộ ảnh & video sao lưu về 1 thư mục duy nhất My Drive/GameVault/Media/<Game> qua drive.file API — dùng chung cho cả máy có Google Drive for Desktop (ổ ảo) và máy không cài Drive Desktop (kéo trực tiếp qua API), không bị nhân đôi dung lượng.',
    ],
    improvements: [
      'Hiển thị thanh dung lượng Google Drive (đã dùng / còn trống) và đúng ổ đĩa Drive Desktop đang gắn ngay phía trên các tab trong cửa sổ Đồng bộ.',
      'Khi chưa có Google Drive for Desktop và chưa thấy ảnh trên Drive API, hiển thị hướng dẫn kèm nút tải Google Drive for Desktop và nút Quét lại ổ Drive.',
      'Ưu tiên đọc thư mục GameVault/Media/<Game> trên ổ Google Drive Desktop và vẫn tương thích ngược với thư mục GameVault/<Game> cũ.',
    ],
    fixes: [
      'Gỡ hoàn toàn scope drive.readonly để không còn màn hình cảnh báo đỏ "Google chưa xác minh ứng dụng này" và không bị giới hạn 100 người dùng.',
      'Sửa lỗi đếm thống kê media trên Drive Desktop và lỗi tách đường dẫn lưu trữ theo từng thiết bị.',
    ],
  },
  {
    version: '1.0.67',
    date: '2026-12-22',
    summary: 'Cập nhật thông báo từ quản trị viên, Việt hóa PoE 2 và nhận diện trò chơi.',
    improvements: [
      'Bài đăng của quản trị viên hiện gửi thông báo đến mọi thành viên đủ điều kiện, kể cả khi cộng đồng vượt 500 người.',
    ],
    fixes: [
      'Đồng bộ danh sách quản trị viên giữa ứng dụng và máy chủ.',
      'Việt hóa PoE 2 v5 giữ nguyên tên nhóm vật phẩm tiếng Anh để tương thích với bộ lọc NeverSink.',
      'Sửa lỗi nhận nhầm dịch vụ Intel LMS.exe thành trò chơi Last Man Standing.',
    ],
  },
  {
    version: '1.0.66',
    date: '2026-12-21',
    summary: 'Tối ưu ảnh tìm kiếm Steam đa CDN, cải thiện thông báo cộng đồng realtime, chặn cài Việt hóa PoE 2 trên GGG Launcher và nâng cấp thống kê Điện năng.',
    features: [
      'Thêm component CatalogThumb dùng chung cho kết quả tìm kiếm: hiệu ứng skeleton animate-pulse + icon Gamepad2 khi đang tải và fallback tự động.',
    ],
    improvements: [
      'Ưu tiên tải ảnh tìm kiếm Steam từ Akamai CDN và fallback lần lượt sang Cloudflare → Fastly → capsule, giúp giảm đáng kể tình trạng ảnh đen/chậm tải.',
      'Bỏ loading="lazy" ở kết quả tìm kiếm trong thanh điều hướng và trang thư viện để ảnh hiển thị ngay lập tức.',
      'Cải thiện realtime cộng đồng: tự làm mới thông báo khi có bài viết mới và tự đồng bộ lại feed/bình luận đang mở sau khi WebSocket kết nối lại.',
      'Cải thiện giao diện thống kê Điện năng theo ngày (tóm tắt khoảng ngày và chi tiết chi phí từng linh kiện).',
      'Cập nhật quy trình phát hành CI để build song song bản cài đặt & bản portable và kiểm tra đủ file trước khi publish.',
    ],
    fixes: [
      'Gỡ việc tạm dừng thông báo cộng đồng khỏi quiet mode để không bị bỏ lỡ thông báo khi đang chơi game.',
      'Chặn rõ ràng thao tác cài Việt hóa Path of Exile 2 trên thư mục GGG Launcher không được hỗ trợ và cập nhật chỉ dẫn Steam / Epic Games.',
    ],
  },
  {
    version: '1.0.65',
    date: '2026-12-20',
    summary: 'Thêm công tắc Tự động đồng bộ Google Drive (mặc định tắt cho tất cả người dùng).',
    features: [
      'Thêm công tắc "Tự động đồng bộ Google Drive" trong Cài đặt > Lưu trữ & Drive, mặc định tắt cho cả người dùng mới và người dùng cập nhật từ bản cũ.',
    ],
    improvements: [
      'Khi tắt tự động đồng bộ Drive, app vẫn backup save game cục bộ sau khi thoát game và các nút sao lưu / kéo từ Drive thủ công vẫn hoạt động bình thường.',
    ],
    fixes: [
      'Ngừng tự động đẩy save backup, mirror ảnh chụp F6 sang ổ Google Drive (G:) và tự upload media khi đồng bộ thư viện hoặc gom ảnh trừ khi người dùng chủ động bật lại.',
    ],
  },
  {
    version: '1.0.64',
    date: '2026-12-19',
    summary: 'Hỗ trợ đăng tối đa 5 ảnh/bài với nén WebP thông minh, đồng bộ điện năng theo ngày lên cloud và làm rõ giao diện Chế độ HDD.',
    features: [
      'Đồng bộ dữ liệu điện năng theo ngày (Daily Power Cloud Sync) lên máy chủ, tự gộp thống kê nhiều máy không ghi đè dữ liệu cục bộ.',
      'Cho phép đính kèm tối đa 5 ảnh mỗi bài viết Cộng đồng với nén WebP tự động phân bổ ngân sách 600 KiB/bài.',
    ],
    improvements: [
      'Làm rõ giao diện Chế độ HDD và tách riêng thẻ Ảnh & Video / Save Game trong mục Cài đặt > Thư mục & Lưu trữ.',
      'Tối ưu Worker CPU, tách DB ảnh chat và giảm lượng D1 Rows Written.',
    ],
    fixes: [
      'Đồng bộ giới hạn dung lượng ảnh phía client với máy chủ để tránh lỗi HTTP 413 khi đăng nhiều ảnh từ bản desktop.',
    ],
  },
  {
    version: '1.0.59',
    date: '2026-12-16',
    summary: 'Bổ sung đo tải GPU qua Windows PDH và ước tính công suất theo TDP khi dùng driver AMD Software: PRO Edition.',
    improvements: [
      'Đọc % tải GPU trực tiếp qua Windows PDH (pdh.dll) làm fallback khi ADLX/ADL2 không khả dụng trên bản driver AMD PRO Edition hoặc driver tối giản, kết hợp ước tính công suất theo TDP (bao gồm RX 9070 XT) thay vì trả về 0.0 W.',
      'Thêm log chẩn đoán một lần cho ADLX/ADL2 trong gamevault.log để dễ kiểm tra lỗi cảm biến phần cứng.',
    ],
    fixes: [
      'Khắc phục trường hợp card AMD Radeon RX 9070 XT dùng driver AMD PRO Edition (xanh) vẫn bị 0.0 W trong mục Điện năng.',
    ],
  },
  {
    version: '1.0.58',
    date: '2026-12-16',
    summary: 'Tự động nhận diện Path of Exile 2 đã Việt hóa ngay khi mở tab Việt hóa và sửa thông báo tin nhắn kèm âm thanh mới.',
    features: [
      'Tự động quét và nhận diện thư mục Path of Exile 2 đã cài Việt hóa ngay khi mở tab Việt hóa, hiển thị sẵn trạng thái và nút "Cập nhật Việt hóa" / "Gỡ Việt hóa" mà không cần chọn lại thư mục.',
      'Thêm âm thanh thông báo pop-chime kiểu Discord cho tin nhắn riêng.',
    ],
    improvements: [
      'Hỗ trợ manifest Việt hóa động từ máy chủ để các bản dịch mới về sau tự nhận diện và nâng cấp mà không cần cập nhật app.',
    ],
    fixes: [
      'Khắc phục lỗi mất nhận diện game đã Việt hóa khi mở lại tab Việt hóa khiến không bấm cập nhật được.',
      'Sửa lỗi mất thông báo tin nhắn Windows khi thu gọn GameVault xuống khay hệ thống (System Tray) và khi có tin nhắn đến lúc offline; bấm vào thông báo sẽ mở thẳng đúng cuộc trò chuyện.',
    ],
  },
  {
    version: '1.0.57',
    date: '2026-12-16',
    summary: 'Tự động nâng cấp Việt hóa Path of Exile 2 lên bản mới khi game đã tắt và cập nhật bản dịch Quest EN.',
    features: [
      'Tự động phát hiện và nâng cấp gói Việt hóa Path of Exile 2 đang dùng bản cũ (v1) lên bản mới (v2) ở chế độ nền; nếu game đang chạy sẽ tự đợi chơi xong (hoặc cập nhật ở lần mở máy sau).',
      'Thêm nút "Cập nhật Việt hóa" trong tab Việt hóa để kiểm tra và nâng cấp thủ công bất cứ lúc nào.',
    ],
    improvements: [
      'Cập nhật bản dịch Path of Exile 2 mới (79,6 MiB): Giữ tên nhiệm vụ bằng tiếng Anh để dễ tìm hướng dẫn. Giữ tên vật phẩm và địa danh tiếng Anh để tiện tra cứu và giao dịch. Hướng dẫn nhiệm vụ vẫn bằng tiếng Việt.',
    ],
    fixes: [],
  },
  {
    version: '1.0.56',
    date: '2026-12-15',
    summary: 'Tích hợp trình cài đặt và gỡ Việt hóa Path of Exile 2 trực tiếp ngay trong GameVault.',
    features: [
      'Thêm tab Việt hóa trong trang chi tiết Path of Exile 2 (Thư viện & Cộng đồng) với thanh tiến trình tải và cài đặt tự động.',
      'Tự động sao lưu dữ liệu gốc (_.index.bin), kiểm tra checksum toàn vẹn, kiểm tra dung lượng đĩa và cho phép gỡ về bản gốc Steam chỉ với 1 nút bấm.',
    ],
    improvements: [
      'Tải gói Việt hóa qua đường dẫn tạm thời được xác thực từ máy chủ GameVault, không chia sẻ file thủ công và tự phục hồi nếu cài đặt bị gián đoạn.',
    ],
    fixes: [],
  },
  {
    version: '1.0.55',
    date: '2026-12-15',
    summary: 'Sửa lỗi đo công suất card đồ họa AMD thế hệ mới (RDNA 4 / Radeon RX 9070 XT) và bảo vệ shortcut khởi động Windows.',
    improvements: [
      'Bổ sung đọc cảm biến công suất, tải GPU và nhiệt độ trực tiếp qua AMD ADLX (amdadlx64.dll) với ưu tiên Total Board Power và GPU rời, giữ ADL2 (atiadlxx.dll) làm dự phòng.',
      'Cập nhật bảng ước tính TDP dự phòng cho các dòng card mới như AMD Radeon RX 9070 XT / 9070 / 9060 và NVIDIA RTX 50-series.',
    ],
    fixes: [
      'Khắc phục tình trạng card AMD Radeon RX 9070 XT hiển thị 0.0 W ("Chưa có cảm biến") trong mục Điện năng.',
      'Chỉ sửa/tạo shortcut Windows Startup và Playtime Watch khi chạy bản cài đặt chính thức (packaged), tránh ghi đè khi chạy bản dev.',
    ],
  },
  {
    version: '1.0.54',
    date: '2026-12-14',
    summary: 'Nhắn tin riêng ngay trong GameVault để rủ bạn chơi mà không cần liên kết Discord.',
    features: [
      'Bấm nút chat tròn ở góc dưới bên phải, tìm biệt danh rồi gửi tin nhắn, emoji, đường dẫn hoặc mã phòng.',
      'Mở cuộc trò chuyện ngay từ hồ sơ, danh sách người chơi hoặc mục Đang chơi.',
      'Xem lại lịch sử và số tin chưa đọc. Khi GameVault chạy nền, thông báo Windows chỉ hiện tên người gửi.',
      'Bạn có thể chặn hoặc bỏ chặn người chơi ngay trong khung chat.',
    ],
    fixes: [],
  },
  {
    version: '1.0.53',
    date: '2026-12-14',
    summary: 'Tắt tiếng triệt để cho video nền của các theme động.',
    fixes: [
      'Khóa cứng trạng thái tắt tiếng (muted, defaultMuted, volume = 0) trên ThemeMotionVideo để video nền của theme không bao giờ phát ra âm thanh.',
    ],
  },
  {
    version: '1.0.52',
    date: '2026-12-14',
    summary: 'Sửa lỗi xem thử theme trên màn hình chính và thiết kế lại hệ thống nhiệm vụ kiếm xu (tối đa 40 xu/ngày + thưởng Top 5 tuần).',
    fixes: [
      'Khắc phục lỗi bấm "Xem thử trên màn hình chính (10s)" không đổi giao diện do ShopView reset preview khi unmount.',
    ],
    improvements: [
      'Cân bằng lại nhiệm vụ ngày (tối đa 40 xu/ngày): chơi game 1 giờ/ngày (+20 xu), đăng bài kèm ảnh + gắn game (+10 xu), thả tim & bình luận (+2 xu/lượt, tối đa 10 xu/ngày).',
      'Bỏ nhiệm vụ viết giới thiệu hồ sơ, dồn xu sang nhiệm vụ đăng bài/bình luận và thả tim lần đầu.',
      'Thêm thưởng Top 5 giờ chơi theo tuần: Top 1 (+50 xu) giảm dần đến Top 5 (+10 xu).',
    ],
  },
  {
    version: '1.0.51',
    date: '2026-12-14',
    summary: 'Siết điều kiện nhập mã giới thiệu xuống 3 ngày đầu kể từ khi tạo tài khoản và nâng cấp giao diện trang mời trên web.',
    improvements: [
      'Cập nhật điều kiện nhận lời mời: tài khoản mới chỉ được nhập mã/xác nhận link mời 1 lần duy nhất trong vòng 3 ngày đầu.',
      'Nâng cấp trang web lời mời (gametracking.id.vn/invite/...) với hiệu ứng nền động và hướng dẫn trực quan.',
    ],
    fixes: [],
  },
  {
    version: '1.0.50',
    date: '2026-12-14',
    summary: 'Khắc phục hiện tượng nhảy/giật UI khi chuyển từ Cộng đồng về Thư viện (đặc biệt trên theme Phantom Blade Zero) và đồng bộ hiển thị avatar/khung trên bài đăng chế độ DEV.',
    fixes: [
      'Sửa lỗi nhảy bố cục khi chuyển từ tab Cộng đồng về Thư viện do thanh lọc phụ và ViewTransition lệch tọa độ dọc.',
      'Thay container query trên màn hình Thư viện của theme Phantom Blade Zero sang media query để nút thao tác không bị nhảy vị trí ở khung hình đầu tiên.',
      'Đồng bộ hiển thị avatar và khung đang trang bị trên bài viết/bình luận khi chạy ở chế độ DEV.',
    ],
  },
  {
    version: '1.0.49',
    date: '2026-12-14',
    summary: 'Mở lại Cửa hàng GameVault, ra mắt nền Phantom Blade Zero mới (400 xu), xem thử theme 10s trên app thật, cơ chế Mời bạn nhận xu (+400 xu / +200 xu) và thống kê điện năng theo kỳ.',
    features: [
      'Mở lại Cửa hàng GameVault với bộ giao diện Phantom Blade Zero: video nền thủy mặc huyết đao, nút giấy xé nhám nhiễu hạt (mở khóa nền app bằng 400 xu, kèm 3 Avatar, Khung rồng và Nền hồ sơ miễn phí).',
      'Thêm chế độ Xem thử trên màn hình chính (10s) để thử trực tiếp theme lên giao diện app thật trước khi mua.',
      'Ra mắt cơ chế Mời bạn nhận xu qua mã/link GV-XXXXXXXX: người mời nhận 400 xu, bạn mới nhận 200 xu sau khi thêm game và chơi tổng cộng 60 phút trong ít nhất 2 ngày.',
      'Nâng cấp hệ thống nhiệm vụ Kiếm xu và bổ sung bộ lọc theo kỳ (Hôm nay / Tháng này / Tất cả) trong Thống kê điện năng theo tựa game.',
    ],
    improvements: [
      'Cập nhật thông báo sau cập nhật giới thiệu nền Phantom Blade Zero mới, cơ chế mời bạn nhận xu và nút mở nhanh Cửa hàng.',
    ],
    fixes: [],
  },
  {
    version: '1.0.48',
    date: '2026-12-12',
    summary: 'Sửa bố cục & padding theo từng theme ở Thư viện, tối ưu nạp ảnh/media và hoàn thiện bộ quét game cục bộ.',
    improvements: [
      'Nạp ảnh thư viện & chi tiết game theo vùng nhìn (ProgressiveImage) kèm cơ chế tự thử lại trên ổ HDD chậm, kết hợp quét media bất đồng bộ và hàng đợi thumbnail nhanh.',
      'Giữ trạng thái tab Cộng đồng và Chi tiết game đã mở để chuyển tab tức thì.',
      'Tinh chỉnh khung viền cọ sờn Ghost of Tsushima và các panel vát góc FF7 Rebirth đồng nhất trên toàn giao diện.',
    ],
    fixes: [
      'Gộp nút "Chọn nhiều để xóa" lên cùng hàng điều khiển của "Game chơi gần đây" và giảm khoảng trống đầu trang Thư viện để không bị rớt 2 dòng và đẩy danh sách game xuống quá xa.',
      'Sửa lỗi theme FF7 Rebirth & Ghost of Tsushima áp dư padding-inline / letter-spacing làm bóp nút điều hướng carousel (< >) và phình nút lọc.',
      'Lọc bỏ Steam AppID placeholder/Spacewar (480), thư mục save nhiễu và bổ sung quy tắc chống trùng tên game viết tắt/shortcut khi quét cục bộ.',
    ],
  },
  {
    version: '1.0.47',
    date: '2026-12-12',
    summary: 'Tối ưu RAM/CPU cho Theme video, cache video offline trên máy, bỏ khoảng trống đầu Thư viện và sửa giao diện trang Chi tiết game.',
    improvements: [
      'Cache video theme (.webm) xuống ổ đĩa cục bộ sau lần tải đầu tiên để các lần mở sau phát tức thì (0ms) thay vì tải lại qua mạng.',
      'Loại bỏ bộ lọc blur(3px) theo từng khung hình trên video nền và gỡ backdrop-filter trên hàng loạt thẻ/panel để giảm mạnh mức dùng RAM/GPU/CPU.',
      'Tự động tạm dừng giải mã video nền khi đang ở trang Chi tiết game hoặc khi cửa sổ bị ẩn.',
    ],
    fixes: [
      'Xóa khoảng trống thừa phía trên danh sách game ở Thư viện khi bật theme video.',
      'Thêm nền đồng bộ cho trang Chi tiết game để không bị lọt nền video theme khác phía sau hero và nút bấm; chuyển nút Quay lại Thư viện nổi sang góc dưới phải để không che tab Ảnh & Video.',
    ],
  },
  {
    version: '1.0.46',
    date: '2026-12-12',
    summary: 'Ra mắt hệ thống Theme Game động (Final Fantasy VII Rebirth & Ghost of Tsushima tặng miễn phí 0 xu), nâng cấp giao diện Hồ sơ 2 cột và theo dõi Điện năng phần cứng.',
    features: [
      'Ra mắt 7 theme phong cách game trong Cửa hàng & Cá nhân hóa hồ sơ: tặng miễn phí 0 xu trọn bộ Final Fantasy VII Rebirth và Ghost of Tsushima (kèm video nền 1080p, avatar, khung và banner), cùng 5 theme Elden Ring, Cyberpunk 2077, Black Myth: Wukong, Persona 5 Royal, Hollow Knight.',
      'Thiết kế nút & animation riêng theo menu Settings từng game: System Settings Bar (FF7 Rebirth) và viền cọ sờn (Ghost of Tsushima), áp dụng đồng bộ từ màn hình chính đến Hồ sơ & Cài đặt.',
      'Chế độ Ngắm nền (Zen mode, nhấn Esc để thoát) và kính mờ cục bộ giúp nền video nổi bật mà vẫn đọc rõ nội dung.',
      'Thiết kế lại cửa sổ Cá nhân hóa hồ sơ theo bố cục Studio 2 cột với xem trước trực tiếp, lọc Đã có và hoàn tác nhanh.',
    ],
    improvements: [
      'Tối ưu dung lượng bộ cài bằng cách stream/cache video theme từ máy chủ cộng đồng thay vì đóng gói sẵn vào file cài đặt.',
      'Nâng cấp tab Điện năng với giới thiệu chi tiết và ước tính công suất linh kiện phần cứng.',
    ],
    fixes: [
      'Cải thiện độ tương phản chữ và bảng xếp hạng Cộng đồng khi dùng nền theme sáng/động.',
    ],
  },
  {
    version: '1.0.45',
    date: '2026-12-11',
    summary: 'Sửa lỗi nhận nhầm trình duyệt Cốc Cốc và tiến trình nền thành game khi theo dõi thời gian chơi.',
    fixes: [
      'Chặn hoàn toàn trình duyệt Cốc Cốc (browser.exe, coccoc.exe) khỏi hệ thống theo dõi giờ chơi và quét file chạy trong thư mục game.',
      'Siết chặt quy tắc nhận diện Discord Detectable khi quét tiến trình nền: không ghép theo tên file đơn lẻ đối với các game yêu cầu đường dẫn thư mục (tránh nhận nhầm tiến trình nền như awc.exe thành Assemble With Care).',
    ],
  },
  {
    version: '1.0.44',
    date: '2026-12-11',
    summary: 'Thêm lịch phát hành game, giới hạn FPS theo từng game qua RTSS và công cụ quản lý ảnh, video trong thư viện.',
    features: [
      'Xem lịch phát hành trong Cộng đồng, đánh dấu game quan tâm và nhận thông báo khi game ra mắt.',
      'Đặt giới hạn FPS theo từng game khi dùng RivaTuner Statistics Server (RTSS).',
      'Xóa ảnh và video trên máy hoặc Google Drive ngay trong thư viện, và mở thư mục Google Drive for Desktop từ trang chi tiết game.',
    ],
    improvements: [
      'Cải thiện biểu đồ thời gian khung hình trên overlay và mở rộng các khoảng thời gian xem thống kê điện năng.',
    ],
    fixes: [],
  },
  {
    version: '1.0.43',
    date: '2026-12-09',
    summary:
      'Sửa triệt để lỗi giật màn hình khi di chuột trong tab Điện năng, nâng cấp giao diện mục Đang chơi và hiển thị ảnh trong cửa sổ Mời chơi, tách lời mời tổng @everyone chỉ đăng kênh Discord, và hỗ trợ gửi tin nhắn riêng Discord Bot DM cho lời mời đích danh / yêu cầu stream.',
    features: [
      'Gửi tin nhắn riêng 1-1 qua Discord Bot DM (GameVault) cho lời mời đích danh và yêu cầu stream, không làm phiền kênh chung.',
    ],
    improvements: [
      'Cải thiện bố cục mục Đang chơi: thẻ không bị ép dẹt khi cuộn, nền pill tối rõ nét cho badge Online/Offline và nút + Mời chơi thẳng hàng.',
      'Tách lời mời tổng @everyone chỉ đăng lên kênh Discord chung, không bắn thông báo làm phiền trong app và Windows.',
    ],
    fixes: [
      'Sửa triệt để lỗi giật/nhảy màn hình khi di chuột qua các dòng Theo tựa game / Theo phiên chơi trong tab Điện năng.',
      'Sửa lỗi hiển thị ảnh game & avatar trong cửa sổ Mời chơi (hỗ trợ đường dẫn ảnh local desktop và fallback sạch khi lỗi tải ảnh).',
    ],
  },
  {
    version: '1.0.42',
    date: '2026-12-09',
    summary:
      'Bổ sung cơ chế bắn thông báo cập nhật real-time ngay khi có bản phát hành mới và nâng cấp tính năng Mời chơi chủ động (gợi ý người chơi cùng game, nút Mời chơi nhanh trên thanh điều hướng & mời tổng @everyone).',
    features: [
      'Nhận thông báo cập nhật real-time qua kết nối trực tiếp (WebSocket) ngay khi bản mới được phát hành, tự động kiểm tra và tải ngầm kèm cơ chế thử lại thông minh khi GitHub chưa kịp đồng bộ cache.',
      'Mời chơi chủ động ngay cả khi chưa có ai đang mở game: tự động gợi ý người chơi cùng game trong cộng đồng, bổ sung nút Mời chơi nhanh trên thanh điều hướng (Navbar) & mục Đang chơi, và hỗ trợ gửi lời mời tổng @everyone vào kênh Discord.',
    ],
    improvements: [
      'Hiển thị rõ trạng thái "Đang chuẩn bị tải..." cùng thanh tiến trình khi vừa phát hiện bản cập nhật mới và ghi đầy đủ nhật ký kiểm tra cập nhật vào file log.',
    ],
    fixes: [
      'Khắc phục tình trạng vừa phát hành bản mới nhưng bấm Kiểm tra cập nhật báo chưa có bản mới hoặc không khóa nút trong lúc chuẩn bị tải.',
    ],
  },
  {
    version: '1.0.41',
    date: '2026-12-09',
    summary:
      'Bổ sung tính năng Mời chơi (game online) và Yêu cầu stream (game offline) ngay tại mục Đang chơi trên Cộng đồng kèm thông báo trong app, thông báo Windows & thẻ Discord Webhook nâng cấp, hỗ trợ Liên kết Discord 1-click và đặt mặc định lọc Chế độ chơi Offline trong Top game cộng đồng.',
    features: [
      'Mời chơi game online (như League of Legends, VALORANT...) cho cá nhân hoặc cả nhóm đang chơi tại mục Đang chơi: gửi thông báo đồng thời vào trang Thông báo trong app, thông báo Windows (ưu tiên vượt chế độ yên lặng Gaming Quiet Mode) và thẻ thông báo Discord kèm ảnh banner game & @mention.',
      'Yêu cầu stream cho game offline ngay trên thẻ Đang chơi, tự động bắn thông báo kèm ảnh game & @mention vào kênh Discord cộng đồng.',
      'Liên kết Discord 1-click (Discord OAuth2) không cần copy ID thủ công, tự động gợi ý liên kết ở lần đăng nhập tiếp theo và hiển thị nút Tham gia nhóm Discord ngay sau khi liên kết (hoặc mở lại bất cứ lúc nào ở Đang chơi & Hồ sơ); người chưa liên kết vẫn gửi được lời mời bình thường.',
    ],
    improvements: [
      'Thẻ thông báo Discord Webhook hiển thị logo GameVault, avatar người gửi, ảnh banner/thumbnail game và ẩn mã kỹ thuật nội bộ.',
      'Đặt mặc định bộ lọc Chế độ chơi sang Offline (thứ tự Offline → Online → Tất cả) trong Top game cộng đồng.',
    ],
    fixes: [],
  },
  {
    version: '1.0.40',
    date: '2026-12-09',
    summary:
      'Bổ sung đo công suất Nền hệ thống (Mainboard + RAM + SSD/HDD) tự nhận diện phần cứng, sửa mượt lỗi giật giao diện khi di chuột trong tab Điện năng và đồng bộ đăng nhập / trang Hồ sơ xuyên suốt hệ thống web gametracking.id.vn.',
    features: [
      'Tự động đo và cộng công suất Nền hệ thống (Mainboard + RAM + SSD/HDD) vào đường DC (nhận diện Mainboard & họ chipset tương lai, RAM DDR3/4/5/LPDDR theo SMBIOS, ổ NVMe Gen 3/4/5 / SATA SSD / HDD nội bộ), hiển thị màu xanh ngọc trên biểu đồ/Inspector và cho phép bật/tắt hoặc nhập tay 0–150 W trong Cài đặt.',
      'Đồng bộ trạng thái đăng nhập xuyên suốt trang chủ, Cộng đồng, Admin và trang Hồ sơ (/profile/) trên gametracking.id.vn với tự động làm mới phiên ngầm.',
    ],
    fixes: [
      'Sửa triệt để lỗi giật/nhảy layout màn hình khi di chuột qua các mục linh kiện và biểu đồ sóng trực tiếp trong tab Điện năng (khóa chiều cao Inspector & Sparkline readout, loại bỏ nhấp nháy qua khe hở giữa các hàng và cung tròn).',
      'Sửa lỗi mất phiên đăng nhập web khi gặp lỗi mạng/5xx và khắc phục nút Back trên trang Chính sách / Điều khoản.',
    ],
  },
  {
    version: '1.0.39',
    date: '2026-12-09',
    summary:
      'Cập nhật mặc định đo điện sang 80 Plus Silver (88%) kèm ước tính LED quạt tản 5W an toàn theo loại máy (tự bỏ qua hao hụt khi laptop/handheld chạy pin), bổ sung tìm kiếm game Non-Steam qua IGDB, nâng cấp giao diện Đang chơi với hero artwork & lịch sử 24h, tối ưu chuyển tab Cộng đồng bằng cache & WebSocket và sửa xếp hạng Top Chơi đơn theo tháng.',
    features: [
      'Tìm kiếm game Non-Steam (Epic Games, Minecraft, Valorant, Console...) qua IGDB ngay dưới mục tìm kiếm Steam bằng nút Tìm thêm Non-Steam (tải ảnh trực tiếp từ IGDB, không tốn D1 reads/writes).',
      'Nâng cấp mục "Đang chơi" (Now Playing) trên App, Web Cộng đồng và Web Admin với hero artwork game lớn, banner ngang thật (bannerUrl), poster 2:3 và tự hiển thị mục "Chơi gần đây (24 giờ qua)" khi chưa có ai đang chơi trực tiếp.',
      'Đo công suất dùng mặc định hiệu suất nguồn 80 Plus Silver (88%, tự nâng cấp 1 lần cho máy cài bản cũ và tự bỏ qua hao hụt nguồn 100% khi laptop/handheld rút sạc chạy pin) cùng ước tính LED quạt tản 5W theo nhận diện thiết bị (khóa cứng 0W trên laptop/handheld/mini-PC).',
    ],
    improvements: [
      'Tối ưu tốc độ chuyển tab Cộng đồng bằng Client Cache, WebSocket Live Invalidation (xóa bài, thông báo), Edge Cache và cooldown 30 phút làm mới metadata để giảm tải đọc/ghi D1.',
      'Giữ nguyên vị trí cuộn trang và danh sách đang phân trang trong tab Cộng đồng khi mở chi tiết game, hồ sơ hoặc bài viết rồi bấm Esc / Quay lại.',
      'Đổi Top Chơi đơn theo tháng sang xếp hạng theo tổng giờ app ghi nhận trong tháng (vẫn hiển thị điểm trung bình và số đánh giá ở dòng phụ).',
    ],
    fixes: [
      'Sửa lỗi thiếu Fortnite trên Top Online nhờ cải thiện phân giải trùng tên IGDB và bổ sung định danh Non-Steam.',
      'Thay nhóm "2020 về trước" trong Dòng thời gian (Timeline) thành "Không có dữ liệu thời gian" và giữ đúng các mốc năm hợp lệ <= 2020.',
    ],
  },
  {
    version: '1.0.38',
    date: '2026-12-08',
    summary:
      'Sửa triệt để lỗi đo công suất màn hình cộng nhầm HDMI dummy plug / màn hình đang tắt (PC screen only), bổ sung preset màn hình Xiaomi 27" (XMI27A1) và sửa chỉ số cảm biến AMD ADL/ADLX cho GPU Radeon RX 7000 series.',
    improvements: [
      'Bổ sung mã EDID XMI27A1 (Mi Monitor 27") vào preset Xiaomi 27" (28 W) thay vì fallback ước tính heuristic.',
    ],
    fixes: [
      'Lọc chính xác màn hình đang xuất hình thực tế qua Windows QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS) và loại bỏ HDMI dummy plug / màn hình ảo (như HDP-V104 / BBC0104, Parsec VDD...) để không bị cộng nhầm 20 W khi đã chọn PC screen only hoặc dùng dummy plug.',
      'Sửa đúng chỉ số cảm biến AMD ADL_PMLOG_SENSORS (BOARD_POWER = 73, ASIC_POWER = 23, GFX_POWER = 30, TEMPERATURE_EDGE = 8, INFO_ACTIVITY_GFX = 19) và chọn adapter công suất cao nhất, khắc phục triệt để lỗi GPU Radeon (như RX 7800 XT) báo 0.0 W, Load -- và nhiệt độ ảo 126°C.',
    ],
  },
  {
    version: '1.0.37',
    date: '2026-12-08',
    summary:
      'Tái thiết kế tab Điện năng tối giản ưu tiên biểu đồ, bổ sung Live FPS & Hardware Overlay (độ trong suốt 0%–100%, áp dụng tức thì), đo công suất & tiền điện 24/7 theo từng game, tự động cập nhật ngầm, tối ưu tài nguyên khi chạy nền/chơi game, dọn gọn thanh điều hướng, tự tạm dừng game không chơi 14 ngày và chuyển hệ thống sang tên miền gametracking.id.vn.',
    features: [
      'Hệ thống đo công suất & tiền điện PC 24/7 và theo từng game (VGA + CPU + Màn hình, giá điện 2 lớp EVN/Server + cá nhân) cùng tab Điện năng thiết kế mới tối giản bằng biểu đồ tương tác (sóng công suất realtime, donut phân bổ linh kiện, biểu đồ cột 24/7 theo ngày/tháng, biểu đồ thanh ngang theo game/phiên).',
      'Live FPS & Hardware Overlay trong game với 3 bố cục (compact / detailed / horizontal), phím nóng toàn cục, độ đậm nền 0%–100% (hỗ trợ hoàn toàn trong suốt) và áp dụng ngay mọi thay đổi mà không cần bấm Lưu.',
      'Tự động cập nhật trong nền và khởi động lại ẩn xuống system tray (autoUpdateInBackground, kiểm tra quyền ghi tránh bật UAC).',
      'Tự động chuyển game Đang chơi sang Tạm dừng sau 14 ngày không mở và tự quay lại Đang chơi khi mở lại game; tách riêng banner nhắc cho game Online (Tạm dừng / Drop) so với Offline/Hybrid (Đã phá đảo / Drop).',
    ],
    improvements: [
      'Tối ưu tài nguyên khi chạy nền & chơi game: trì hoãn tạo/hủy cửa sổ khi thu xuống tray (Lazy Window / Destroy-to-Tray), tự đóng băng hiệu ứng nền & CSS animation khi chơi game, Gaming Quiet Mode giảm tải polling/tác vụ nền, tự hủy cửa sổ Overlay sau 5 giây ẩn và giãn chu kỳ đo công suất sang 3 giây khi ẩn.',
      'Gọn thanh điều hướng: chuyển menu Công cụ vào dropdown Avatar để mở rộng ô tìm kiếm Navbar.',
      'Nâng độ nhạy phát hiện Đang chơi chuẩn như Discord (debounce 3 giây, hỗ trợ Alt+Tab & sảnh lobby) và chuyển toàn bộ dịch vụ sang tên miền gametracking.id.vn / api.gametracking.id.vn kèm siết chặt bảo mật Worker.',
    ],
    fixes: [
      'Sửa triệt để lỗi hiện banner nhắc bật/cập nhật GameVaultFPS mỗi lần mở app (tự đồng bộ script vào %APPDATA%\\game-vault\\fps-runtime và đăng ký ngầm trong bộ cài NSIS).',
      'Chặn nhận nhầm các tiến trình CLI/runtime (sh.exe, ninja.exe, git.exe, java.exe, node.exe, python.exe...) thành game (SUPERHOT, Mini Ninjas, Illarion...).',
      'Sửa lỗi treo trạng thái Online khi đăng xuất, đổi tài khoản hoặc máy sleep.',
    ],
  },
  {
    version: '1.0.36',
    date: '2026-12-08',
    summary:
      'Bổ sung mục "Đang chơi" thời gian thực qua WebSocket trên Cộng đồng, cơ chế nhắc Đã phá đảo / Drop game chơi ≥ 10 giờ, xem preview & kéo ảnh Google Drive theo từng game, chia đều lưu trữ ảnh sang nhiều Cloudflare D1 Shards và sửa lỗi kẹt No Cover.',
    features: [
      'Mục "Đang chơi" thời gian thực qua WebSocket trên tab Cộng đồng (cả App và Web Admin): hiển thị game đang được mở cùng danh sách người chơi theo thời gian thực (0 D1 writes), kèm tùy chọn bật/tắt "Chia sẻ game đang chơi trên Cộng đồng" trong Cài đặt → Theo dõi & Hệ thống (mặc định bật).',
      'Cơ chế nhắc 1 chạm cho game đã chơi từ 10 giờ trở lên nhưng ≥ 7 ngày chưa mở lại: tự hiện banner trong Thư viện để đánh dấu nhanh Đã phá đảo, Đánh dấu Drop, mở Chi tiết chấm điểm hoặc ẩn nhắc trong 7 ngày.',
      'Kéo ảnh/video từ Google Drive theo từng game (hoặc chọn nhiều game cùng lúc, hỗ trợ hủy giữa chừng) và xem preview ảnh/video trực tiếp từ Drive ngay trong trang chi tiết game mà không cần tải hết về máy.',
    ],
    improvements: [
      'Chia đều lưu trữ ảnh Cloud sang nhiều Cloudflare D1 Image Shards (IMAGE_DB_1..3) với thống kê dung lượng từng DB trên Web Admin để mở rộng dung lượng miễn phí từ 500 MB lên nhiều GB.',
      'Cập nhật bảng tin & chi tiết game dùng chung 1 kết nối WebSocket /api/community/live, tự lọc game rác khỏi trạng thái Đang chơi.',
    ],
    fixes: [
      'Sửa lỗi kẹt "No Cover" và mất URL ảnh Steam có hash đối với các tựa game Steam 2025–2026 (như Phantom Blade Zero) trong tìm kiếm Wishlist và GameHub.',
    ],
  },
  {
    version: '1.0.35',
    date: '2026-12-07',
    summary:
      'Chặn triệt để tiến trình không phải game (anti-cheat, bootstrapper, crash reporter, launcher crack), tự dọn mục rác trong thư viện và tự sửa ảnh bìa Steam bị thiếu/placeholder qua IGDB.',
    improvements: [
      'Tự động phát hiện ảnh Steam placeholder/hỏng và dự phòng tìm ảnh bìa + banner chất lượng cao qua IGDB (/api/covers/igdb-fallback, Admin batch-ingest & nút sửa nhanh từng game).',
      'Đồng bộ chặn mục không phải game ở cả Cloudflare Worker để thiết bị chạy bản cũ không đẩy ngược rác lên Cloud và bảng xếp hạng.',
    ],
    fixes: [
      'Chặn theo dõi và nhân đôi giờ chơi từ các tiến trình phụ trợ (Easy Anti-Cheat Bootstrapper (EOS), start_protected_game.exe, *_eac_eos.exe, BootstrapPackagedGame, BsSndRpt.exe / Crash reporting Send Utility, CrashReportClient, LinkNeverDie.Com Launcher, __Start game + create shortcut) mà không bắt nhầm game thật (Fortnite, VALORANT, Crash Bandicoot, Crashlands, Delta Force Client, game NW.js/RPG Maker).',
      'Tự động dọn các mục không phải game từng lọt vào thư viện khi mở ứng dụng và không ghi đè nw.exe vào danh sách chặn để vẫn nhận đúng game NW.js/RPG Maker theo tên thư mục game.',
      'Sửa lỗi thẻ game (GameCard) không tải lại ảnh sau khi ảnh bìa được sửa/cập nhật URL mới.',
    ],
  },
  {
    version: '1.0.34',
    date: '2026-12-05',
    summary:
      'Chống tự đăng xuất tài khoản Google OAuth (phiên 30 ngày tự gia hạn), đồng nhất giao diện web gametracking.id.vn, cập nhật Chính sách bảo mật/Điều khoản dịch vụ chuẩn codebase và hỗ trợ tự xóa tài khoản vĩnh viễn.',
    features: [
      'Hỗ trợ tự xóa tài khoản vĩnh viễn ngay trên trang Dashboard (https://gametracking.id.vn/dashboard?tab=profile#delete-account) thông qua API DELETE /api/users/me (xóa sạch dữ liệu D1 và ảnh R2).',
      'Cập nhật Chính sách quyền riêng tư (/privacy) và Điều khoản dịch vụ (/terms) song ngữ VI/EN minh bạch 100% theo mã nguồn (Google OAuth/Drive, IGDB, Gemini BYOK, Cloudflare, dữ liệu phần cứng/FPS) và tuân thủ Nghị định 13/2023/NĐ-CP.',
    ],
    improvements: [
      'Tăng thời hạn phiên đăng nhập Worker JWT từ 7 ngày lên 30 ngày, tự động gia hạn nền qua POST /api/auth/refresh và tự thử lại 1 lần khi gặp lỗi 401.',
      'Tự động đưa cửa sổ GameVault lên trước khi hoàn tất đăng nhập Google OAuth và dọn sạch tham số callback trên trình duyệt.',
      'Đồng nhất giao diện GameVault PRO trên toàn bộ website gametracking.id.vn và liên kết chân trang Community Web.',
    ],
    fixes: [
      'Khắc phục race condition khi làm mới token song song và ghi đè file phiên local bằng khóa single-flight cùng tên file tạm duy nhất trong writePrivateFileAtomic.',
    ],
  },
  {
    version: '1.0.33',
    date: '2026-12-05',
    summary:
      'Sửa lỗi hiển thị nhầm icon Electron trên thanh tác vụ Windows và sửa lỗi đăng trùng bài viết Cộng đồng đầu tiên trong ngày.',
    fixes: [
      'Sửa lỗi thanh tác vụ (taskbar) và shortcut Windows hiển thị icon Electron mặc định (dọn shortcut Electron.lnk cũ, đồng bộ AppUserModelID và icon trên Start Menu & Startup GameVault.lnk, nạp icon cửa sổ qua nativeImage).',
      'Sửa lỗi bấm đăng bài Cộng đồng lần đầu trong ngày báo lỗi nhưng thực tế đã đăng (gây trùng 2 bài), đồng thời chặn gửi trùng trên giao diện soạn bài.',
    ],
  },
  {
    version: '1.0.32',
    date: '2026-12-04',
    summary:
      'Bật đo FPS tự động và chia sẻ công khai ổn định trên mọi máy Windows, đồng thời hỗ trợ theo dõi song song nhiều game.',
    features: [
      'Thanh nhắc bật đo FPS 1 chạm ngay trên giao diện chính cho tài khoản cập nhật từ bản cũ hoặc chưa kích hoạt PresentMon.',
      'Theo dõi song song nhiều game đang chạy cùng lúc (ưu tiên ghi nhận đúng game đang focus và tự chuyển phiên đo FPS khi tắt game chính).',
    ],
    improvements: [
      'Tự động bật chế độ đo FPS và chia sẻ FPS công khai lên Cộng đồng một lần cho các tài khoản nâng cấp (vẫn có thể tắt lại trong Cài đặt).',
      'Tăng giới hạn dung lượng báo cáo hiệu năng kèm file cấu hình game trên máy chủ Cộng đồng.',
    ],
    fixes: [
      'Sửa lỗi đăng ký tác vụ đo FPS (UAC) thất bại trên máy có tên người dùng Windows chứa dấu cách hoặc tiếng Việt có dấu.',
      'Chống xung đột tải trùng PresentMon.exe khi khởi động app và khi bấm kích hoạt cùng lúc.',
    ],
  },
  {
    version: '1.0.31',
    date: '2026-12-03',
    summary:
      'Phân loại chuẩn xác game online/hybrid cho bảng xếp hạng tháng, bảo vệ giới hạn giờ chơi và ổn định đo FPS.',
    improvements: [
      'Cập nhật phân loại game online và hybrid từ Steam/IGDB giúp bảng xếp hạng tháng tách đúng game chơi đơn và nhiều người chơi.',
      'Bổ sung giới hạn hợp lệ cho tổng giờ chơi và đồng bộ dữ liệu thư viện lên cloud.',
      'Tăng cường cache công khai, rate limit và kiểm soát dung lượng trên Cloudflare Worker.',
    ],
    fixes: [
      'Phát hiện task GameVaultFPS trỏ nhầm thư mục dữ liệu cũ (stale task) để đăng ký lại đúng từ Cài đặt.',
    ],
  },
  {
    version: '1.0.30',
    date: '2026-12-03',
    summary:
      'GameVault tự khởi động cùng Windows và chạy ngầm trong khay để không sót phút chơi nào.',
    improvements: [
      'Bật sẵn "Khởi động cùng Windows": app tự chạy ngầm ngay khi mở máy.',
      'Áp dụng cho mọi tài khoản sau khi cập nhật, kể cả máy từng tắt; vẫn tắt lại được trong Cài đặt.',
    ],
    fixes: [
      'Shortcut khởi động được tạo lại tự động nếu bị xóa khỏi thư mục Startup.',
    ],
  },
  {
    version: '1.0.29',
    date: '2026-12-03',
    summary:
      'Save Vault tự sao lưu lên Google Drive, xếp hạng tháng có cả game chưa đánh giá và hàng đợi kiểm duyệt gọn hơn.',
    features: [
      'Save Vault: quét và sao lưu hàng loạt file save của cả thư viện, xem bản sao lưu Google Drive ngay trong app và tự tải bản mới lên Drive sau khi thoát game.',
    ],
    improvements: [
      'Mỗi game chỉ giữ một bản sao lưu tự động mới nhất để đỡ tốn dung lượng.',
      'Chỉ đẩy file save thay đổi lên Drive, bỏ qua file đã có và tải song song nên nhanh hơn khoảng 6 lần.',
      'Thêm thời gian chờ cho mỗi lần tải lên Drive để lỗi mạng không làm treo app.',
    ],
    fixes: [
      'Bảng xếp hạng tháng của chế độ một người chơi tính cả game chưa có đánh giá.',
      'Quản trị viên chỉ thấy một thẻ cho mỗi nội dung bị báo cáo; xử lý một lần là đóng hết báo cáo của nội dung đó.',
    ],
  },
  {
    version: '1.0.28',
    date: '2026-12-02',
    summary: 'Bình luận theo luồng, tùy chỉnh giao diện và cập nhật bảng xếp hạng tháng.',
    features: [
      'Trả lời bình luận theo luồng và đăng bài cộng đồng mà không cần gắn game.',
      'Đổi theme ngay trong menu tài khoản hoặc phần Chỉnh sửa hồ sơ. Theme Phòng Máy Neon được mở miễn phí.',
      'Dùng ảnh bìa game làm nền hồ sơ và xem hiệu ứng động của các theme đã mở khóa.',
    ],
    fixes: [
      'Bảng xếp hạng tháng tính cả đánh giá hợp lệ từ các tháng trước và giữ đúng thứ tự khi sửa điểm liên tiếp.',
      'Tự thử lại khi đăng bài gặp xung đột tạm thời với ảnh đã tải lên.',
    ],
  },
  {
    version: '1.0.27',
    date: '2026-12-01',
    summary:
      'Proxy ảnh IGDB toàn app khắc phục mất poster, đồng bộ Chỉnh sửa hồ sơ với Cửa hàng và sửa lỗi gửi/tải Báo lỗi (Bug Report).',
    improvements: [
      'Tự động proxy ảnh IGDB qua Cloudflare Worker trên toàn app (Thư viện, Chi tiết game, Cộng đồng, Bảng xếp hạng) để tránh lỗi mất/đen poster.',
      'Chỉnh sửa hồ sơ đồng bộ trực tiếp với kho trang bị Cửa hàng (Avatar, Khung động, Nền hồ sơ, Tên RGB) kèm tùy chọn mua nhanh bằng xu.',
    ],
    fixes: [
      'Sửa lỗi getWorkerBaseUrl() không tự đọc getCloudConfig() gây lỗi TypeError: fetch failed khi mở danh sách hoặc gửi Báo lỗi (bugs:list / bugs:submit) và tải log.',
    ],
  },
  {
    version: '1.0.26',
    date: '2026-12-01',
    summary:
      'Ra mắt Cửa hàng GameVault & Nhiệm vụ hằng ngày kiếm xu: tặng miễn phí trọn bộ trang bị Arcade cho người mới, mở khóa avatar, khung động, nền hồ sơ, tên RGB và theme ứng dụng.',
    features: [
      'Cửa hàng GameVault (trong Cộng đồng → Cửa hàng): sưu tầm 45 món trang bị gồm Avatar, Khung động, Nền hồ sơ, Tên RGB và Theme app riêng tư.',
      'Nhiệm vụ hằng ngày: tự động nhận xu khi chơi game (tối đa 120 phút/ngày), đăng bài, bình luận và thả/nhận tim.',
      'Quà tân thủ miễn phí: tặng sẵn trọn bộ Arcade (Avatar Mèo máy pixel, Khung Điểm sáng chạy viền, Nền Lưới arcade, Tên RGB Arcade) trong Tủ đồ cho mọi tài khoản.',
    ],
    improvements: [
      'Hiển thị nền hồ sơ động khi rê chuột hoặc focus vào tác giả bình luận và đánh giá game.',
      'Cập nhật bảng tin cộng đồng theo thời gian thực (live feed) và tối ưu tốc độ tải bảng xếp hạng.',
    ],
    fixes: [
      'Sửa lỗi Delta Sync không pull ảnh bìa mới từ game_covers và bổ sung fallback khi poster/banner lỗi.',
      'Sửa lỗi lệch game_key khi đồng bộ xóa game giữa máy và cloud.',
    ],
  },
  {
    version: '1.0.25',
    date: '2026-11-30',
    summary:
      'Sửa lỗi lệch checksum khi auto-update lên v1.0.24, bổ sung hiển thị lỗi & nút Thử lại trên banner cập nhật, đồng thời gộp toàn bộ cải tiến quét game và xóa hàng loạt.',
    improvements: [
      'Cải thiện Quét tự động: lọc bỏ app hệ thống/media/Office và không tạo bản sao khi game gốc đã có sẵn trong thư viện.',
      'Thêm chế độ Chọn nhiều để xóa hàng loạt game trên giao diện Thư viện.',
      'Tắt tính năng tự chụp khoảnh khắc & gợi ý đăng bài kèm ảnh.',
    ],
    fixes: [
      'Sửa workflow phát hành trên GitHub Actions chỉ chạy 1 job theo tag v* (tránh 2 job chạy song song gây lệch sha512 giữa file cài đặt và latest.yml).',
      'Sửa banner cập nhật bị treo ở 100% khi tải lỗi, chuyển sang hiển thị thông báo lỗi kèm nút Thử lại.',
    ],
  },
  {
    version: '1.0.23',
    date: '2026-11-30',
    summary:
      'Làm mới toàn bộ giao diện chọn và hiển thị icon (sticker) bình luận, hiển thị ảnh xem trước thay vì mã text và tự thu gọn bảng chọn sau khi gửi.',
    improvements: [
      'Tăng kích thước icon bình luận rõ nét hơn (72×72px cho bình luận chỉ có icon, 52×52px khi đi kèm chữ) kèm đổ bóng và bố cục gọn đẹp.',
      'Hiển thị trực tiếp ảnh icon đã chọn ngay trong khung nhập bình luận kèm nút xóa nhanh thay vì hiện mã thô [sticker:...].',
      'Thiết kế lại bảng chọn icon đồng bộ giao diện tối của GameVault: thanh tìm kiếm căn thẳng hàng, tab bộ game gọn, lưới icon đều và tự động thu gọn sau khi bấm Gửi.',
    ],
    fixes: [
      'Khắc phục lỗi lệch bố cục ô tìm kiếm bộ icon, viền icon đầu tiên bị cắt và thanh cuộn ngang quá dày trên bảng chọn icon.',
      'Tích hợp bộ lọc tìm kiếm PUBG/BUBG vào bản phát hành desktop.',
    ],
  },
  {
    version: '1.0.22',
    date: '2026-11-30',
    summary:
      'Chuyển cơ chế cập nhật sang tự động cài ngầm kiểu Discord (không hiện wizard Next/Next) và sửa lỗi nhận nhầm game FC Online sang Steam AppID.',
    improvements: [
      'Tự động tải bản cập nhật ở nền, cài đặt im lặng (silent install) khi bấm Khởi động lại hoặc khi thoát hẳn app.',
      'Thêm nút Cập nhật & Khởi động lại ngay trên menu chuột phải của icon System Tray khi có bản mới sẵn sàng.',
    ],
    fixes: [
      'Sửa lỗi nhận nhầm FC Online sang Steam AppID 1361330 và siết chặt logic khớp tên game trên Steam.',
    ],
  },
  {
    version: '1.0.21',
    date: '2026-11-30',
    summary:
      'Nâng cấp hiển thị nhiều ảnh bài viết cộng đồng kiểu Steam kèm Lightbox chuyển ảnh, mở thẳng thư mục ảnh của game khi đăng bài, và sửa click thông báo trên Windows.',
    improvements: [
      'Bố cục hiển thị nhiều ảnh bài viết cộng đồng kiểu Steam (1 ảnh full-width, 2 ảnh chia đôi 16/10, 3 ảnh với 1 ảnh lớn phía trên và 2 ảnh phía dưới).',
      'Nâng cấp Lightbox xem ảnh với nút Trước/Sau, phím mũi tên trái/phải + Escape, bộ đếm 1 / N và dải thumbnail bên dưới.',
      'Khi bấm chọn ảnh đăng bài (PostComposer), hộp thoại tự mở thẳng vào thư mục ảnh của game đã chọn.',
    ],
    fixes: [
      'Sửa lỗi click thông báo gợi ý đăng ảnh và thông báo cộng đồng trên Windows không bật cửa sổ GameVault lên foreground.',
    ],
  },
  {
    version: '1.0.20',
    date: '2026-11-30',
    summary:
      'Tự động backup Save Game sau mỗi phiên chơi, nâng cấp nhận diện Save đa tầng, chia tab Top Game Steam Offline/Online (tối đa 30 game), cho phép bỏ qua Hướng dẫn lần đầu, lưu nhiều cấu hình PC theo máy và thêm trang Trạng thái Server.',
    features: [
      'Tự động backup Save Game sau mỗi phiên chơi (auto_session, giữ tối đa 10 bản mới nhất, bỏ qua nếu file save không đổi) và đặt thư mục SaveVault cùng cấp cạnh thư mục Media/Ảnh.',
      'Top Game Steam trên Bảng tin Cộng đồng chia 2 tab Offline / Online với nút Xem thêm (tối đa 30 game) và Thu gọn.',
      'Hỗ trợ lưu nhiều cấu hình phần cứng PC theo từng máy (machineKey / machineName) cho mỗi tài khoản và hiển thị trạng thái Online trên Admin.',
      'Thêm tab Trạng thái Server & Hạn mức Cloudflare Free trên Admin (/admin/?tab=status và /status).',
    ],
    improvements: [
      'Nâng cấp nhận diện đường dẫn Save đa tầng (Unity app.info, Unreal Saved/SaveGames, Steam appid/userdata, PCGamingWiki API) và lọc bỏ thư mục rác/cache.',
      'Cho phép người dùng bỏ qua Hướng dẫn sử dụng lần đầu (Tutorial) ở mọi bước và tự dọn game mẫu Tutorial.',
    ],
    fixes: [
      'Đồng bộ danh sách ảnh/kết quả tìm kiếm và lọc nội dung tìm kiếm cộng đồng theo cấu hình mới.',
    ],
  },
  {
    version: '1.0.19',
    date: '2026-11-30',
    summary:
      'Nâng cấp Hướng dẫn sử dụng tương tác 11 bước đồng bộ theo tài khoản, nâng cấp thanh tìm game xem cộng đồng/review, thêm gallery ảnh & fallback IGDB cho trang game cộng đồng, và đính kèm ảnh chụp màn hình khi báo lỗi.',
    features: [
      'Hướng dẫn sử dụng tương tác 11 bước bắt buộc lần đầu (đồng bộ trạng thái đã hoàn thành theo tài khoản trên server) kèm game mẫu Tutorial và bước thực hành đánh giá, Tree View, đăng bài.',
      'Thanh tìm game trên Navbar chia 2 mục ("Game của bạn" & "Game" trên Steam) giúp mở nhanh trang cộng đồng và xem review của bất kỳ game nào.',
      'Trang chi tiết game cộng đồng bổ sung gallery "Hình ảnh trong game" (lấy từ Steam tiếng Việt & fallback IGDB cho game độc quyền Epic/ngoài Steam).',
      'Báo lỗi hỗ trợ dán trực tiếp tối đa 3 ảnh chụp màn hình vào mô tả để Admin kiểm tra nhanh hơn.',
    ],
    improvements: [
      'Cải thiện chọn sao trong modal Thêm game (10 sao + thanh trượt bước 0.5) và chặn thêm trùng game trong Thêm game / Wishlist.',
      'Tối ưu bảng tin cộng đồng (phân trang 10 bài/lần, nút Xem thêm bài viết), chuẩn hóa danh tính game không phải Steam khi đồng bộ thư viện lên server.',
      'Gỡ chức năng tự đổi ảnh bìa & banner phía người dùng để đồng bộ thống nhất từ Master Catalog.',
    ],
    fixes: [
      'Sửa lỗi tìm kiếm game theo số phần hoặc tiêu đề con (như "warhammer 4", "space marine 2") và hiển thị đầy đủ kết quả cuộn được trên thanh tìm kiếm Navbar.',
      'Sửa UI cột Top 10 Game Offline trên Bảng tin Cộng đồng (sticky theo viewport, căn đều 10 dòng, hết tràn ngang) và sửa GameDetail không tự lưu khi chưa bấm Lưu.',
    ],
  },
  {
    version: '1.0.18',
    date: '2026-11-29',
    summary:
      'Gỡ bỏ công cụ F6 script ngoài, sửa lỗi đổi phím nóng chụp màn hình ở HDD Mode và sửa lỗi gợi ý đăng bài khoảnh khắc sau khi thoát game.',
    fixes: [
      'Gỡ bỏ mục Công cụ F6 ngoài Desktop (F6ScreenshotHotkey.ps1) khỏi Cài đặt để tránh phím F6 vẫn chụp khi đã tắt.',
      'Sửa lỗi đổi phím nóng chụp màn hình (F7, F8, F12...) không chụp được khi bật HDD Mode — GameVault tự chụp thẳng vào thư mục đệm SSD và dừng watcher khi tắt chức năng chụp.',
      'Sửa lỗi tự chụp khoảnh khắc không hiện gợi ý đăng bài khi thoát game: gửi thẳng gợi ý vào cửa sổ app (không chỉ phụ thuộc click thông báo Windows) và giảm cooldown từ 2 tiếng xuống 15 phút.',
    ],
  },
  {
    version: '1.0.17',
    date: '2026-11-29',
    summary:
      'Bổ sung tính năng tự chụp khoảnh khắc & gợi ý đăng bài (có nút bật/tắt trong Cài đặt), cải thiện UI Cộng đồng và chuẩn hóa canonical key.',
    features: [
      'Tự động chụp vài ảnh khoảnh khắc cục bộ khi chơi game và gợi ý đăng bài sau khi tắt game (có thể bật/tắt trong Cài đặt → Theo dõi & Hệ thống → Tự chụp khoảnh khắc & gợi ý đăng bài).',
    ],
    improvements: [
      'Cập nhật giao diện CommunityHub, DesktopCommunity, PerformancePanel, GameRowSection và thông báo cộng đồng.',
      'Chuẩn hóa canonical Steam ID (< 2147483647) trong worker monthly-rankings và community routes.',
    ],
    fixes: [],
  },
  {
    version: '1.0.16',
    date: '2026-11-29',
    summary:
      'Bắt game ngoài Steam chuẩn hơn khi đang chơi (kiểu Discord: Liên Minh Huyền Thoại, FC Online, VALORANT...) và cập nhật thông báo ở phần quét game.',
    features: [
      'Bổ sung nhận diện dự phòng cho các game ngoài Steam/khu vực (FC Online, Liên Minh Huyền Thoại, VALORANT, Genshin Impact, Honkai: Star Rail, Zenless Zone Zero, Wuthering Waves, CrossFire, Audition).',
    ],
    improvements: [
      'Bổ sung fallback lấy tên tiến trình qua PID khi game chạy quyền Admin hoặc bị anti-cheat (Vanguard, Nexon Game Security...) chặn OpenProcess.',
      'Cập nhật thông báo ở phần quét game: vẫn cố gắng quét game trên máy và giải thích rõ game ngoài Steam & Epic sẽ tự động phát hiện khi mở game.',
    ],
    fixes: [
      'Chặn nhầm launcher của FC Online và Garena Messenger thành game.',
    ],
  },
  {
    version: '1.0.15',
    date: '2026-11-29',
    summary:
      'Đổi nhãn trạng thái "Đang chơi" thành "Gần đây" để tránh nhầm với game đang chạy và tự động đồng bộ giờ chơi lên server ngay khi tắt game.',
    improvements: [
      'Đổi nhãn trạng thái "Đang chơi" trên thẻ game, bộ lọc và các màn hình thư viện thành "Gần đây" để phân biệt rõ với badge "● CHẠY" khi game đang mở.',
    ],
    fixes: [
      'Tự động đồng bộ thư viện và thời gian chơi lên server ngay khi tắt game (tracker.onSessionClosed) để bảng xếp hạng cộng đồng cập nhật kịp thời.',
    ],
  },
  {
    version: '1.0.14',
    date: '2026-11-28',
    summary:
      'Bảng tin Cộng đồng thêm Top 10 Game Offline đang hot trên Steam, bộ logo ứng dụng mới và sửa sidebar sticky.',
    features: [
      'Bảng tin Cộng đồng hiển thị cột phải "Top 10 Game Offline" lấy từ bảng xếp hạng Steam, kèm số người đang chơi cập nhật liên tục.',
      'Bộ logo ứng dụng mới (icon cửa sổ, taskbar, tray và file cài đặt).',
    ],
    fixes: [
      'Sửa card Top 10 Game Offline khi sticky không chiếm kín chiều dọc: 10 dòng giờ giãn đều và hết tràn ngang gây scrollbar.',
    ],
  },
  {
    version: '1.0.13',
    date: '2026-11-28',
    summary: 'Sửa cắt viền khi hover thẻ game ở hàng ngang và đồng bộ giao diện 2 tab Dòng thời gian.',
    fixes: [
      'Sửa lỗi thẻ game bị cắt phần viền trên và hiệu ứng phát sáng khi hover trong hàng Game chơi gần đây (GameRowSection).',
      'Đồng bộ giao diện và màu sắc giữa 2 tab Đã phá đảo / Tất cả game trên thanh Dòng thời gian, giữ cố định vị trí thanh Năm khi chuyển tab.',
    ],
  },
  {
    version: '1.0.12',
    date: '2026-11-28',
    summary: 'Đồng bộ mốc ngày chơi cuối từ Steam/GOG/AMD/thư mục game và làm gọn thanh Dòng thời gian + bộ lọc năm.',
    fixes: [
      'Tự động lấy ngày chơi/cập nhật cuối (Steam LastPlayed / LastUpdated, GOG lastPlayedDate, AMD GameSessions, thời gian file .exe) để xếp game vào đúng tháng/năm thay vì dồn vào "2020 về trước".',
      'Đồng bộ giao diện thanh Dòng thời gian giữa Thư viện và Hồ sơ Cộng đồng, bỏ chú thích dài và nâng cấp thanh chọn Năm thành bộ lọc pill gọn đẹp.',
    ],
  },
  {
    version: '1.0.11',
    date: '2026-11-28',
    summary: 'Tự động quét game có sẵn trên máy (kèm giờ chơi cá nhân), thêm nút Gợi ý game khi thư viện trống và sửa đè badge giờ chơi ở Dòng thời gian.',
    features: [
      'Tự động quét sẵn game trên máy (Steam, Epic Games, GOG Galaxy, Riot Games, Xbox & Windows/AMD) ngay khi hoàn tất thiết lập lần đầu và qua nút "Quét game trên máy" ở màn hình trống hoặc menu Công cụ.',
      'Tự đọc giờ chơi cá nhân trên máy (Steam localconfig.vdf, GOG GameTimes, AMD RGStats/gmdb) và giữ nguyên quy tắc giờ xếp hạng Cộng đồng chỉ tính khi app theo dõi.',
      'Thêm nút "Gợi ý game (Top game)" ở màn hình thư viện trống để mở thẳng tab Top game trong Cộng đồng.',
    ],
    fixes: [
      'Sửa lỗi badge trạng thái và badge giờ chơi dài (4 chữ số) đè lên nhau trên thẻ game ở chế độ Dòng thời gian (TimelineView).',
    ],
  },
  {
    version: '1.0.10',
    date: '2026-11-28',
    summary: 'Đồng bộ đầy đủ chi tiết cấu hình đồ họa khi chia sẻ FPS lên Cộng đồng và cải thiện giao diện Community Hub.',
    features: [
      'Hiển thị đầy đủ các thiết lập đồ họa chi tiết (graphics.details) trong tab Cấu hình & Hiệu năng trên Community Game Hub.',
    ],
    fixes: [
      'Tự động đồng bộ lại báo cáo FPS kèm chi tiết cấu hình đồ họa lên Worker mới.',
    ],
  },
  {
    version: '1.0.8',
    date: '2026-11-27',
    summary: 'Khắc phục lỗi thiếu file latest.yml khi phát hành bản cập nhật tự động.',
    fixes: [
      'Sửa workflow phát hành (.github/workflows/release.yml) để luôn upload latest.yml trước khi công bố release, khắc phục lỗi 404 Cannot find latest.yml khi auto-update.',
    ],
  },
  {
    version: '1.0.7',
    date: '2026-11-27',
    summary: 'Thêm mục Báo lỗi (Bug Report) trực tiếp trong app và Nhật ký cập nhật (Changelog) thông báo chi tiết bản mới đã sửa gì.',
    features: [
      'Thêm mục Báo lỗi (Bug Report) cho phép gửi mô tả lỗi kèm log hệ thống và theo dõi trạng thái xử lý (Mới / Đang sửa / Đã fix).',
      'Thêm mục Cập nhật & Đã fix gì hiển thị nhật ký thay đổi từng phiên bản và tự động thông báo các lỗi đã sửa ngay sau khi cập nhật lên bản mới.',
      'Thêm tab quản lý Bug Reports trong Admin Portal để kiểm tra log và đánh dấu phiên bản đã fix.',
    ],
    fixes: [
      'Hoàn thiện kết nối IPC cho gửi log chẩn đoán (gamevault.log) và mở thư mục log.',
    ],
  },
  {
    version: '1.0.6',
    date: '2026-11-27',
    summary: 'Cải thiện tốc độ khởi động và đồng bộ.',
    improvements: [
      'Tối ưu hóa delta sync và index cơ sở dữ liệu cloud.',
    ],
    fixes: [
      'Sửa các lỗi ổn định chung trong quá trình đồng bộ.',
    ],
  },
  {
    version: '1.0.5',
    date: '2026-11-27',
    summary: 'Chống trùng lặp game (x2) và tăng tốc tìm kiếm Steam.',
    fixes: [
      'Khắc phục tình trạng trùng lặp (x2) game trong thư viện giữa thêm thủ công, Wishlist và Auto-detect.',
      'Tự động gộp metadata còn thiếu thay vì tạo bản ghi thứ hai khi nhận diện cùng một game.',
    ],
    features: [
      'Cho phép chọn trực tiếp 1 trong 5 trạng thái ban đầu ngay trong modal Thêm game mới.',
    ],
    improvements: [
      'Thêm bộ nhớ đệm RAM (appCatalogMemoryCache) giúp tìm kiếm game Steam phản hồi gần như tức thì (~0–5ms).',
    ],
  },
  {
    version: '1.0.2',
    date: '2026-11-27',
    summary: 'Nâng cấp modal thêm game và sửa lỗi kẹt bấm trên Windows.',
    fixes: [
      'Sửa lỗi treo/kẹt bấm sau khi xóa game trên Windows / GPU NVIDIA bằng ConfirmModal riêng thay cho window.confirm().',
      'Khắc phục lỗi race condition khi thêm game từ Steam và xóa nhanh.',
    ],
    features: [
      'Thêm nút "Chọn file .exe" để tự động nhận diện tên game, Steam AppID và exe.',
    ],
  },
];

export function getChangelogForVersion(version: string): ChangelogEntry | undefined {
  const normalized = version.replace(/^v/i, '').trim();
  return CHANGELOG_ENTRIES.find((entry) => entry.version === normalized);
}
