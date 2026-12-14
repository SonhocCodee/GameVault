const HOME_HTML = "<!DOCTYPE html>\n<html lang=\"vi\" class=\"scroll-smooth\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>GameVault - Thư viện Game &amp; Theo dõi Giờ chơi</title>\n  <meta name=\"description\" content=\"GameVault giúp bạn tự động đếm giờ chơi, quản lý thư viện game, vẽ dòng thời gian phá đảo và kết nối cộng đồng game thủ.\">\n  <script src=\"https://cdn.tailwindcss.com\"></script>\n  <link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n  <link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>\n  <link href=\"https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap\" rel=\"stylesheet\">\n  <style>\n    :root {\n      --gv-bg: #0c0e13;\n      --gv-surface: #13161f;\n      --gv-surface-2: #191d28;\n      --gv-accent: #ff2a44;\n      --gv-accent-hover: #e11d48;\n      --gv-border: rgba(255, 255, 255, 0.08);\n    }\n    html { color-scheme: dark; }\n    body {\n      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;\n      background-color: var(--gv-bg);\n      color: #f1f3f7;\n    }\n    .gv-glow {\n      background: radial-gradient(ellipse 75% 45% at 50% 0%, rgba(255, 42, 68, 0.16) 0%, rgba(14, 165, 233, 0.06) 45%, rgba(12, 14, 19, 0) 75%);\n    }\n    .gv-card {\n      background-color: var(--gv-surface);\n      border: 1px solid var(--gv-border);\n    }\n    .gv-card-hover:hover {\n      border-color: rgba(255, 42, 68, 0.4);\n    }\n  </style>\n</head>\n<body class=\"min-h-screen flex flex-col antialiased selection:bg-[#ff2a44]/40 selection:text-white\">\n\n  <!-- Header -->\n  <header class=\"border-b border-white/[0.08] bg-[#0c0e13]/85 backdrop-blur-md sticky top-0 z-50\">\n    <div class=\"max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4\">\n      <a href=\"/\" class=\"flex items-center gap-3 group shrink-0\">\n        <div class=\"w-9 h-9 rounded-xl bg-gradient-to-br from-[#ff2a44] to-[#be123c] flex items-center justify-center font-black text-sm text-white shadow-lg shadow-[#ff2a44]/30\">\n          GV\n        </div>\n        <div>\n          <div class=\"flex items-center gap-1.5\">\n            <span class=\"font-extrabold text-base tracking-wide text-white\">GAMEVAULT</span>\n            <span class=\"text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ff2a44]/15 text-[#ff5c70] border border-[#ff2a44]/35\">PRO</span>\n          </div>\n          <div class=\"text-[11px] text-slate-400 hidden sm:block\">Permanent Playtime &amp; Media</div>\n        </div>\n      </a>\n\n      <nav class=\"hidden md:flex items-center gap-1 text-sm font-semibold\" aria-label=\"Primary\">\n        <a href=\"/\" aria-current=\"page\" class=\"px-3 py-1.5 rounded-lg bg-white/[0.07] text-white transition-colors\" data-i18n=\"navHome\">Trang chủ</a>\n        <a href=\"/community/\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n        <a href=\"/privacy\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navPrivacy\">Bảo mật</a>\n        <a href=\"/terms\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navTerms\">Điều khoản</a>\n      </nav>\n\n      <div class=\"flex items-center gap-2\">\n        <div class=\"inline-flex bg-[#13161f] border border-white/[0.08] rounded-lg p-0.5\" role=\"group\" aria-label=\"Language\">\n          <button type=\"button\" id=\"btn-lang-vi\" onclick=\"setLang('vi')\" class=\"px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm\">\n            VI\n          </button>\n          <button type=\"button\" id=\"btn-lang-en\" onclick=\"setLang('en')\" class=\"px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white\">\n            EN\n          </button>\n        </div>\n\n        <span id=\"nav-auth-slot\" class=\"hidden sm:inline-flex items-center gap-1.5\">\n          <a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all\">\n            <span data-i18n=\"navLogin\">Đăng nhập / Hồ sơ</span>\n          </a>\n        </span>\n\n        <a href=\"#download\" class=\"inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-[#ff2a44]/30\">\n          <svg class=\"w-4 h-4 shrink-0\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" viewBox=\"0 0 24 24\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"></path><polyline points=\"7 10 12 15 17 10\"></polyline><line x1=\"12\" y1=\"15\" x2=\"12\" y2=\"3\"></line></svg>\n          <span data-i18n=\"navDownload\">Tải về</span>\n        </a>\n      </div>\n    </div>\n    <nav class=\"md:hidden border-t border-white/[0.06] bg-[#0c0e13]/95 px-5 py-2 flex items-center gap-2 overflow-x-auto text-xs font-semibold\" aria-label=\"Mobile navigation\">\n      <a href=\"/\" aria-current=\"page\" class=\"px-2.5 py-1 rounded-md bg-white/[0.07] text-white shrink-0\" data-i18n=\"navHome\">Trang chủ</a>\n      <a href=\"/community/\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n      <a id=\"nav-auth-mobile\" href=\"/dashboard?tab=profile\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navProfileShort\">Hồ sơ</a>\n      <a href=\"/privacy\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navPrivacy\">Bảo mật</a>\n      <a href=\"/terms\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navTerms\">Điều khoản</a>\n    </nav>\n  </header>\n\n  <main class=\"flex-1 gv-glow\">\n    <!-- Hero Section -->\n    <section class=\"max-w-6xl mx-auto px-5 pt-14 pb-12 lg:pt-20 lg:pb-16\">\n      <div class=\"grid grid-cols-1 lg:grid-cols-12 gap-10 items-center\">\n        <div class=\"lg:col-span-6\">\n          <div class=\"inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#ff2a44]/30 bg-[#ff2a44]/10 text-[#ff6b7d] text-xs font-bold mb-5\">\n            <span class=\"w-2 h-2 rounded-full bg-emerald-400 animate-pulse\"></span>\n            <span data-i18n=\"heroBadge\">GameVault Desktop cho Windows</span>\n          </div>\n\n          <h1 class=\"text-3xl sm:text-5xl font-extrabold tracking-tight text-white mb-5 leading-[1.15]\">\n            <span data-i18n=\"heroTitle1\">Lưu giữ trọn vẹn</span><br>\n            <span class=\"bg-gradient-to-r from-[#ff2a44] via-[#fb7185] to-[#fda4af] bg-clip-text text-transparent\" data-i18n=\"heroTitle2\">\n              hành trình chơi game của bạn\n            </span>\n          </h1>\n\n          <p class=\"text-slate-400 text-base leading-relaxed mb-7 max-w-xl\" data-i18n=\"heroDesc\">\n            Tự động đếm giờ chơi chính xác, quản lý thư viện đa nền tảng, vẽ dòng thời gian phá đảo và kết nối cùng cộng đồng game thủ.\n          </p>\n\n          <div class=\"flex flex-wrap items-center gap-3 mb-7\">\n            <a href=\"#download\" class=\"px-6 py-3 rounded-xl bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-sm transition-all shadow-lg shadow-[#ff2a44]/30 flex items-center gap-2\">\n              <svg class=\"w-4 h-4 shrink-0\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" viewBox=\"0 0 24 24\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"></path><polyline points=\"7 10 12 15 17 10\"></polyline><line x1=\"12\" y1=\"15\" x2=\"12\" y2=\"3\"></line></svg>\n              <span data-i18n=\"heroDownload\">Tải GameVault cho Windows</span>\n            </a>\n            <a href=\"#screenshots\" class=\"px-5 py-3 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-200 font-semibold text-sm transition-all\" data-i18n=\"heroPreviewBtn\">\n              Xem giao diện App\n            </a>\n          </div>\n\n          <div class=\"flex flex-wrap items-center gap-5 text-xs text-slate-400\">\n            <div class=\"flex items-center gap-2\">\n              <span class=\"w-1.5 h-1.5 rounded-full bg-[#ff2a44]\"></span>\n              <span data-i18n=\"stat1\">Tự động đếm giờ chơi</span>\n            </div>\n            <div class=\"flex items-center gap-2\">\n              <span class=\"w-1.5 h-1.5 rounded-full bg-emerald-400\"></span>\n              <span data-i18n=\"stat2\">Dòng thời gian phá đảo</span>\n            </div>\n            <div class=\"flex items-center gap-2\">\n              <span class=\"w-1.5 h-1.5 rounded-full bg-sky-400\"></span>\n              <span data-i18n=\"stat3\">Đồng bộ đám mây</span>\n            </div>\n          </div>\n        </div>\n\n        <div class=\"lg:col-span-6\">\n          <button type=\"button\" onclick=\"openLightbox('/community/screenshots/library.jpg', currentLang === 'vi' ? 'Thư viện & Game chơi gần đây' : 'Library & Recent Games')\" class=\"block w-full text-left rounded-2xl overflow-hidden border border-white/15 bg-[#13161f] shadow-2xl shadow-black/60 hover:border-[#ff2a44]/50 transition-all group\">\n            <img src=\"/community/screenshots/library.jpg\" alt=\"GameVault Desktop Library\" class=\"w-full h-auto block group-hover:scale-[1.01] transition-transform duration-300\">\n          </button>\n        </div>\n      </div>\n    </section>\n\n    <!-- Features Grid -->\n    <section id=\"features\" class=\"max-w-6xl mx-auto px-5 py-12 border-t border-white/[0.06] scroll-mt-16\">\n      <div class=\"mb-10\">\n        <h2 class=\"text-2xl sm:text-3xl font-extrabold text-white mb-2\" data-i18n=\"featuresTitle\">Mọi thứ bạn cần trong một ứng dụng</h2>\n        <p class=\"text-slate-400 text-sm\" data-i18n=\"featuresSub\">Thiết kế tối ưu cho game thủ PC: nhẹ, đẹp, không quảng cáo và đồng bộ tức thì.</p>\n      </div>\n\n      <div class=\"grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4\">\n        <div class=\"p-5 rounded-2xl gv-card gv-card-hover transition-all\">\n          <span class=\"inline-block text-[11px] font-bold px-2.5 py-1 rounded-md bg-[#ff2a44]/15 text-[#ff6b7d] mb-3\">Tracker</span>\n          <h3 class=\"text-base font-bold text-white mb-1.5\" data-i18n=\"f1Title\">Theo dõi giờ chơi tự động</h3>\n          <p class=\"text-slate-400 text-xs sm:text-sm leading-relaxed\" data-i18n=\"f1Desc\">\n            Tự động nhận diện game đang chạy trên Windows và ghi nhận từng phút chơi thực tế.\n          </p>\n        </div>\n\n        <div class=\"p-5 rounded-2xl gv-card gv-card-hover transition-all\">\n          <span class=\"inline-block text-[11px] font-bold px-2.5 py-1 rounded-md bg-amber-500/15 text-amber-400 mb-3\">Timeline</span>\n          <h3 class=\"text-base font-bold text-white mb-1.5\" data-i18n=\"f2Title\">Dòng thời gian phá đảo</h3>\n          <p class=\"text-slate-400 text-xs sm:text-sm leading-relaxed\" data-i18n=\"f2Desc\">\n            Nhìn lại những tựa game đã chinh phục theo từng tháng, từng năm kèm điểm đánh giá.\n          </p>\n        </div>\n\n        <div class=\"p-5 rounded-2xl gv-card gv-card-hover transition-all\">\n          <span class=\"inline-block text-[11px] font-bold px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-400 mb-3\">Library</span>\n          <h3 class=\"text-base font-bold text-white mb-1.5\" data-i18n=\"f3Title\">Thư viện &amp; Trạng thái</h3>\n          <p class=\"text-slate-400 text-xs sm:text-sm leading-relaxed\" data-i18n=\"f3Desc\">\n            Phân loại Đang chơi, Đã phá đảo, Chờ chơi, Tạm dừng hay Bỏ dở cực kỳ trực quan.\n          </p>\n        </div>\n\n        <div class=\"p-5 rounded-2xl gv-card gv-card-hover transition-all\">\n          <span class=\"inline-block text-[11px] font-bold px-2.5 py-1 rounded-md bg-sky-500/15 text-sky-400 mb-3\">Community</span>\n          <h3 class=\"text-base font-bold text-white mb-1.5\" data-i18n=\"f4Title\">Cộng đồng &amp; Bảng xếp hạng</h3>\n          <p class=\"text-slate-400 text-xs sm:text-sm leading-relaxed\" data-i18n=\"f4Desc\">\n            Chia sẻ khoảnh khắc, viết cảm nhận và so tài giờ chơi thực tế với mọi người.\n          </p>\n        </div>\n      </div>\n    </section>\n\n    <!-- App Screenshots Showcase -->\n    <section id=\"screenshots\" class=\"max-w-6xl mx-auto px-5 py-12 border-t border-white/[0.06] scroll-mt-16\">\n      <div class=\"mb-10\">\n        <h2 class=\"text-2xl sm:text-3xl font-extrabold text-white mb-2\" data-i18n=\"shotsTitle\">Trải nghiệm thực tế trên GameVault</h2>\n        <p class=\"text-slate-400 text-sm\" data-i18n=\"shotsSub\">Nhấn vào từng ảnh để phóng to và xem chi tiết giao diện ứng dụng Desktop.</p>\n      </div>\n\n      <div class=\"grid grid-cols-1 md:grid-cols-2 gap-5\">\n        <button type=\"button\" onclick=\"openLightbox('/community/screenshots/library.jpg', currentLang === 'vi' ? 'Thư viện & Game chơi gần đây' : 'Library & Recent Games')\" class=\"text-left rounded-2xl gv-card gv-card-hover overflow-hidden transition-all group\">\n          <div class=\"aspect-video overflow-hidden bg-[#090b10] border-b border-white/[0.08]\">\n            <img src=\"/community/screenshots/library.jpg\" alt=\"Library\" loading=\"lazy\" class=\"w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300\">\n          </div>\n          <div class=\"p-4\">\n            <h3 class=\"text-sm sm:text-base font-bold text-white mb-1\" data-i18n=\"s1Title\">Thư viện &amp; Game chơi gần đây</h3>\n            <p class=\"text-xs sm:text-sm text-slate-400\" data-i18n=\"s1Desc\">Quản lý toàn bộ game với trạng thái, điểm đánh giá sao và tổng thời gian chơi.</p>\n          </div>\n        </button>\n\n        <button type=\"button\" onclick=\"openLightbox('/community/screenshots/timeline.jpg', currentLang === 'vi' ? 'Dòng thời gian phá đảo' : 'Completion Timeline')\" class=\"text-left rounded-2xl gv-card gv-card-hover overflow-hidden transition-all group\">\n          <div class=\"aspect-video overflow-hidden bg-[#090b10] border-b border-white/[0.08]\">\n            <img src=\"/community/screenshots/timeline.jpg\" alt=\"Timeline\" loading=\"lazy\" class=\"w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300\">\n          </div>\n          <div class=\"p-4\">\n            <h3 class=\"text-sm sm:text-base font-bold text-white mb-1\" data-i18n=\"s2Title\">Dòng thời gian phá đảo</h3>\n            <p class=\"text-xs sm:text-sm text-slate-400\" data-i18n=\"s2Desc\">Lưu dấu cột mốc phá đảo theo từng tháng/năm cùng tổng thời lượng.</p>\n          </div>\n        </button>\n\n        <button type=\"button\" onclick=\"openLightbox('/community/screenshots/community.jpg', currentLang === 'vi' ? 'Bảng tin Cộng đồng' : 'Community Feed')\" class=\"text-left rounded-2xl gv-card gv-card-hover overflow-hidden transition-all group\">\n          <div class=\"aspect-video overflow-hidden bg-[#090b10] border-b border-white/[0.08]\">\n            <img src=\"/community/screenshots/community.jpg\" alt=\"Community\" loading=\"lazy\" class=\"w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300\">\n          </div>\n          <div class=\"p-4\">\n            <h3 class=\"text-sm sm:text-base font-bold text-white mb-1\" data-i18n=\"s3Title\">Bảng tin Cộng đồng</h3>\n            <p class=\"text-xs sm:text-sm text-slate-400\" data-i18n=\"s3Desc\">Đăng ảnh game, chia sẻ cảm nhận, hỏi đáp và khoe thành tích vừa phá đảo.</p>\n          </div>\n        </button>\n\n        <button type=\"button\" onclick=\"openLightbox('/community/screenshots/leaderboard.jpg', currentLang === 'vi' ? 'Top người chơi GameVault' : 'Top Players Leaderboard')\" class=\"text-left rounded-2xl gv-card gv-card-hover overflow-hidden transition-all group\">\n          <div class=\"aspect-video overflow-hidden bg-[#090b10] border-b border-white/[0.08]\">\n            <img src=\"/community/screenshots/leaderboard.jpg\" alt=\"Leaderboard\" loading=\"lazy\" class=\"w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300\">\n          </div>\n          <div class=\"p-4\">\n            <h3 class=\"text-sm sm:text-base font-bold text-white mb-1\" data-i18n=\"s4Title\">Top người chơi GameVault</h3>\n            <p class=\"text-xs sm:text-sm text-slate-400\" data-i18n=\"s4Desc\">Xếp hạng minh bạch dựa trên số game phá đảo và giờ chơi app ghi nhận.</p>\n          </div>\n        </button>\n      </div>\n    </section>\n\n    <!-- Download Section -->\n    <section id=\"download\" class=\"max-w-4xl mx-auto px-5 py-14 scroll-mt-16\">\n      <div class=\"p-8 sm:p-12 rounded-3xl bg-gradient-to-b from-[#161923] to-[#13161f] border border-[#ff2a44]/30 text-center relative overflow-hidden shadow-2xl\">\n        <div class=\"inline-block px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-bold mb-4\" data-i18n=\"dlBadge\">\n          Bản phát hành mới nhất · Tự động cập nhật\n        </div>\n        <h2 class=\"text-2xl sm:text-3xl font-extrabold text-white mb-3\" data-i18n=\"dlTitle\">Tải xuống GameVault Desktop</h2>\n        <p class=\"text-slate-400 text-sm sm:text-base max-w-xl mx-auto mb-8\" data-i18n=\"dlDesc\">\n          Hỗ trợ Windows 10 &amp; 11 (64-bit). Miễn phí, gọn nhẹ, không quảng cáo và luôn có thể dùng ngoại tuyến.\n        </p>\n\n        <div class=\"flex flex-col sm:flex-row items-center justify-center gap-3\">\n          <a href=\"/downloads/latest\" class=\"w-full sm:w-auto px-8 py-3.5 rounded-xl bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-sm transition-all shadow-lg shadow-[#ff2a44]/30 flex items-center justify-center gap-2\">\n            <svg class=\"w-5 h-5 shrink-0\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" viewBox=\"0 0 24 24\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"></path><polyline points=\"7 10 12 15 17 10\"></polyline><line x1=\"12\" y1=\"15\" x2=\"12\" y2=\"3\"></line></svg>\n            <span data-i18n=\"dlBtn\">Tải bản cài đặt mới nhất (.exe)</span>\n          </a>\n          <a id=\"dl-profile-cta\" href=\"/dashboard?tab=profile\" class=\"w-full sm:w-auto px-6 py-3.5 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-200 font-semibold text-sm transition-all\" data-i18n=\"dlProfile\">\n            Đăng nhập / Hồ sơ\n          </a>\n        </div>\n      </div>\n    </section>\n\n    <!-- Privacy & Self-Service Account Control -->\n    <section class=\"max-w-4xl mx-auto px-5 pb-16\">\n      <div class=\"p-6 sm:p-8 rounded-2xl gv-card flex flex-col lg:flex-row lg:items-center justify-between gap-5\">\n        <div>\n          <h3 class=\"text-base sm:text-lg font-bold text-white mb-1\" data-i18n=\"supportTitle\">Minh bạch dữ liệu &amp; Tự xóa tài khoản bất kỳ lúc nào</h3>\n          <p class=\"text-slate-400 text-xs sm:text-sm leading-relaxed\" data-i18n=\"supportDesc\">\n            Xem chi tiết dữ liệu ứng dụng đọc cục bộ và đồng bộ lên máy chủ, hoặc tự xóa vĩnh viễn tài khoản của bạn trực tiếp trên trang Hồ sơ.\n          </p>\n        </div>\n        <div class=\"flex flex-wrap items-center gap-2.5 shrink-0\">\n          <a href=\"/dashboard?tab=profile#delete-account\" class=\"px-4 py-2.5 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-[#ff2a44]/35 text-[#ff6b7d] font-semibold text-xs sm:text-sm transition-all\" data-i18n=\"supportDeleteBtn\">\n            Quản lý / Xóa tài khoản\n          </a>\n          <a href=\"/privacy\" class=\"px-4 py-2.5 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-200 font-semibold text-xs sm:text-sm transition-all\" data-i18n=\"supportPrivacyBtn\">\n            Chính sách bảo mật\n          </a>\n          <a href=\"mailto:son62320@gmail.com\" class=\"px-4 py-2.5 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-300 font-semibold text-xs sm:text-sm transition-all\">\n            son62320@gmail.com\n          </a>\n        </div>\n      </div>\n    </section>\n  </main>\n\n  <!-- Lightbox Modal -->\n  <div id=\"lightbox\" class=\"fixed inset-0 z-[100] hidden bg-black/85 backdrop-blur-sm items-center justify-center p-4\" onclick=\"closeLightbox()\">\n    <div class=\"max-w-5xl w-full rounded-2xl bg-[#13161f] border border-white/15 overflow-hidden shadow-2xl\" onclick=\"event.stopPropagation()\">\n      <div class=\"flex items-center justify-between px-4 py-3 border-b border-white/10\">\n        <strong id=\"lightbox-title\" class=\"text-sm sm:text-base text-white\"></strong>\n        <button type=\"button\" onclick=\"closeLightbox()\" class=\"px-3 py-1.5 rounded-lg bg-[#191d28] hover:bg-[#222736] border border-white/10 text-xs font-semibold text-slate-200\" data-i18n=\"closeBtn\">Đóng</button>\n      </div>\n      <img id=\"lightbox-img\" src=\"\" alt=\"\" class=\"w-full max-h-[78vh] object-contain bg-[#080a0e]\">\n    </div>\n  </div>\n\n  <!-- Footer -->\n  <footer class=\"border-t border-white/[0.06] bg-[#0c0e13] py-8 text-slate-500 text-xs sm:text-sm\">\n    <div class=\"max-w-6xl mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-4\">\n      <div data-i18n=\"footerCopy\">© 2026 GameVault. Lưu giữ kỷ niệm &amp; thời gian chơi game bền vững.</div>\n      <div class=\"flex flex-wrap items-center justify-center gap-x-5 gap-y-2\">\n        <a href=\"/\" class=\"text-slate-300 transition-colors\" data-i18n=\"navHome\">Trang chủ</a>\n        <a href=\"/downloads/latest\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navDownload\">Tải về</a>\n        <a href=\"/dashboard?tab=profile#delete-account\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"footerAccount\">Hồ sơ &amp; Xóa tài khoản</a>\n        <a href=\"/community/\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n        <a href=\"/privacy\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navPrivacy\">Bảo mật</a>\n        <a href=\"/terms\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navTerms\">Điều khoản</a>\n        <a href=\"mailto:son62320@gmail.com\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"footerContact\">Liên hệ</a>\n      </div>\n    </div>\n  </footer>\n\n  <script>\n    const enDict = {\n      docTitle: 'GameVault - Game Library & Playtime Tracker',\n      navHome: 'Home',\n      navCommunity: 'Community ↗',\n      navProfileShort: 'Profile',\n      navPrivacy: 'Privacy',\n      navTerms: 'Terms',\n      navLogin: 'Sign in / Profile',\n      navDownload: 'Download',\n      heroBadge: 'GameVault Desktop for Windows',\n      heroTitle1: 'Preserve every moment',\n      heroTitle2: 'of your gaming journey',\n      heroDesc: 'Automatically track real playtime, organize your multi-platform library, visualize your completion timeline, and connect with fellow gamers.',\n      heroDownload: 'Download GameVault for Windows',\n      heroPreviewBtn: 'View App Screenshots',\n      stat1: 'Auto playtime tracking',\n      stat2: 'Completion timeline',\n      stat3: 'Cloud sync & backup',\n      featuresTitle: 'Everything you need in one place',\n      featuresSub: 'Built for PC gamers: fast, clean, ad-free, and seamlessly synced.',\n      f1Title: 'Auto Playtime Tracker',\n      f1Desc: 'Detects running games on Windows and records every minute of real gameplay.',\n      f2Title: 'Completion Timeline',\n      f2Desc: 'Relive every game you finished by month and year with your personal ratings.',\n      f3Title: 'Smart Game Library',\n      f3Desc: 'Organize games by Playing, Completed, Backlog, On Hold, or Dropped effortlessly.',\n      f4Title: 'Community & Leaderboard',\n      f4Desc: 'Share screenshots, write reviews, and compare verified playtime with others.',\n      shotsTitle: 'Inside GameVault Desktop',\n      shotsSub: 'Click any screenshot to inspect the full desktop interface.',\n      s1Title: 'Library & Recent Games',\n      s1Desc: 'Manage your entire collection with status badges, star ratings, and playtime.',\n      s2Title: 'Completion Timeline',\n      s2Desc: 'Track your finished games month by month with total hours played.',\n      s3Title: 'Community Feed',\n      s3Desc: 'Post screenshots, share reviews, ask questions, and celebrate completions.',\n      s4Title: 'Top Players Leaderboard',\n      s4Desc: 'Fair rankings based on completed games and verified app playtime.',\n      dlBadge: 'Latest Auto-Updating Release',\n      dlTitle: 'Download GameVault Desktop',\n      dlDesc: 'Compatible with Windows 10 & 11 (64-bit). Free, lightweight, ad-free, and fully usable offline.',\n      dlBtn: 'Download Latest Installer (.exe)',\n      dlProfile: 'Sign in / Profile',\n      supportTitle: 'Data Transparency & Self-Service Account Deletion',\n      supportDesc: 'Review exactly what the app reads locally vs. syncs to servers, or permanently delete your account yourself anytime from your Profile page.',\n      supportDeleteBtn: 'Manage / Delete Account',\n      supportPrivacyBtn: 'Privacy Policy',\n      closeBtn: 'Close',\n      footerCopy: '© 2026 GameVault. Permanent Playtime & Gaming Memories.',\n      footerAccount: 'Profile & Delete Account',\n      footerContact: 'Contact'\n    };\n\n    const viTitle = document.title;\n    let currentLang = localStorage.getItem('gamevault.web.lang') === 'en' ? 'en' : 'vi';\n\n    const LS_DASH_TOKEN = 'gv_dash_session_token';\n    const LS_ADMIN_TOKEN = 'gv_admin_session_token';\n    const LS_USER_CACHE = 'gv_web_user_cache';\n\n    function escAuth(s) {\n      return String(s ?? '').replace(/[&<>\"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n    }\n\n    function decodeJwtPayload(token) {\n      if (!token || typeof token !== 'string') return null;\n      const parts = token.split('.');\n      if (parts.length !== 3) return null;\n      try {\n        let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');\n        while (b64.length % 4) b64 += '=';\n        const bin = atob(b64);\n        const bytes = new Uint8Array(bin.length);\n        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);\n        const p = JSON.parse(new TextDecoder().decode(bytes));\n        if (!p || typeof p.uid !== 'string' || !p.uid.trim()) return null;\n        if (!Number.isSafeInteger(p.exp) || p.exp <= Math.floor(Date.now() / 1000)) return null;\n        return p;\n      } catch {\n        return null;\n      }\n    }\n\n    function readWebSession() {\n      const d = localStorage.getItem(LS_DASH_TOKEN);\n      const a = localStorage.getItem(LS_ADMIN_TOKEN);\n      const raw = d || a;\n      if (!raw) return null;\n      const payload = decodeJwtPayload(raw);\n      if (!payload) {\n        localStorage.removeItem(LS_DASH_TOKEN);\n        localStorage.removeItem(LS_ADMIN_TOKEN);\n        localStorage.removeItem(LS_USER_CACHE);\n        return null;\n      }\n      if (!d) localStorage.setItem(LS_DASH_TOKEN, raw);\n      if (!a) localStorage.setItem(LS_ADMIN_TOKEN, raw);\n      let cache = null;\n      try {\n        const parsed = JSON.parse(localStorage.getItem(LS_USER_CACHE) || 'null');\n        if (parsed && (!parsed.uid || parsed.uid === payload.uid)) cache = parsed;\n      } catch {}\n      const displayName = cache?.displayName || payload.displayName || payload.email || 'GameVault User';\n      return {\n        uid: payload.uid,\n        email: cache?.email || payload.email || '',\n        displayName,\n        avatarUrl: cache?.avatarUrl || '',\n        isAdmin: Boolean(cache?.isAdmin),\n      };\n    }\n\n    function gvWebSignOut() {\n      localStorage.removeItem(LS_DASH_TOKEN);\n      localStorage.removeItem(LS_ADMIN_TOKEN);\n      localStorage.removeItem(LS_USER_CACHE);\n      syncHeaderAuth();\n    }\n\n    function syncHeaderAuth() {\n      const user = readWebSession();\n      const slot = document.getElementById('nav-auth-slot');\n      const mobileLink = document.getElementById('nav-auth-mobile');\n      const dlCta = document.getElementById('dl-profile-cta');\n      const isEn = currentLang === 'en';\n      if (slot) {\n        if (user) {\n          const initial = escAuth((user.displayName || 'G').trim().charAt(0).toUpperCase() || 'G');\n          const safeAvatar = user.avatarUrl && (user.avatarUrl.startsWith('https://') || user.avatarUrl.startsWith('/'))\n            ? '<img src=\"' + escAuth(user.avatarUrl) + '\" alt=\"\" class=\"w-5 h-5 rounded-full object-cover border border-[#ff2a44]/60 shrink-0\">'\n            : '<span class=\"w-5 h-5 rounded-full bg-[#ff2a44]/25 text-[#ff8594] text-[10px] font-bold inline-flex items-center justify-center shrink-0\">' + initial + '</span>';\n          const adminHtml = user.isAdmin\n            ? '<a href=\"/admin/\" class=\"px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold transition-all\">Admin</a>'\n            : '';\n          slot.innerHTML =\n            '<a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-[#191d28] hover:bg-[#222736] text-white text-xs font-semibold transition-all max-w-[190px]\" title=\"' + escAuth(user.email || user.displayName) + '\">' +\n              safeAvatar +\n              '<span class=\"truncate\">' + escAuth(user.displayName) + '</span>' +\n            '</a>' +\n            adminHtml +\n            '<button type=\"button\" onclick=\"gvWebSignOut()\" class=\"px-2.5 py-1.5 rounded-lg border border-white/10 bg-[#13161f] hover:bg-[#222736] text-slate-300 text-xs font-semibold transition-all cursor-pointer\">' +\n              (isEn ? 'Sign out' : 'Đăng xuất') +\n            '</button>';\n        } else {\n          slot.innerHTML =\n            '<a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all\">' +\n              '<span>' + (isEn ? 'Sign in / Profile' : 'Đăng nhập / Hồ sơ') + '</span>' +\n            '</a>';\n        }\n      }\n      if (mobileLink) {\n        mobileLink.textContent = user ? user.displayName : (isEn ? 'Profile' : 'Hồ sơ');\n      }\n      if (dlCta) {\n        dlCta.textContent = user\n          ? (isEn ? 'Open Profile (' + user.displayName + ')' : 'Mở Hồ sơ (' + user.displayName + ')')\n          : (isEn ? 'Sign in / Profile' : 'Đăng nhập / Hồ sơ');\n      }\n    }\n\n    function setLang(lang) {\n      currentLang = lang;\n      localStorage.setItem('gamevault.web.lang', lang);\n      document.documentElement.lang = lang;\n      document.title = lang === 'en' ? enDict.docTitle : viTitle;\n      document.querySelectorAll('[data-i18n]').forEach((el) => {\n        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.textContent;\n        const key = el.getAttribute('data-i18n');\n        el.textContent = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;\n      });\n      const viBtn = document.getElementById('btn-lang-vi');\n      const enBtn = document.getElementById('btn-lang-en');\n      if (lang === 'vi') {\n        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';\n        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';\n      } else {\n        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';\n        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';\n      }\n      syncHeaderAuth();\n    }\n\n    window.addEventListener('pageshow', syncHeaderAuth);\n    window.addEventListener('storage', (e) => {\n      if (!e.key || e.key === LS_DASH_TOKEN || e.key === LS_ADMIN_TOKEN || e.key === LS_USER_CACHE) {\n        syncHeaderAuth();\n      }\n    });\n\n    function openLightbox(src, title) {\n      const box = document.getElementById('lightbox');\n      document.getElementById('lightbox-img').src = src;\n      document.getElementById('lightbox-title').textContent = title;\n      box.classList.remove('hidden');\n      box.classList.add('flex');\n    }\n\n    function closeLightbox() {\n      const box = document.getElementById('lightbox');\n      box.classList.add('hidden');\n      box.classList.remove('flex');\n    }\n\n    setLang(currentLang);\n  </script>\n</body>\n</html>\n";
const INVITE_HTML = "<!doctype html>\r\n<html lang=\"vi\">\r\n<head>\r\n  <meta charset=\"utf-8\">\r\n  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\r\n  <meta name=\"robots\" content=\"noindex\">\r\n  <meta name=\"theme-color\" content=\"#0c0e13\">\r\n  <title>Lời mời tham gia GameVault · Nhận 200 xu</title>\r\n  <link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\r\n  <link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>\r\n  <link href=\"https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap\" rel=\"stylesheet\">\r\n  <style>\r\n    :root {\r\n      --bg: #0c0e13;\r\n      --surface: rgba(19, 22, 31, 0.86);\r\n      --surface-2: rgba(25, 29, 40, 0.9);\r\n      --border: rgba(255, 255, 255, 0.09);\r\n      --accent: #ff2a44;\r\n      --accent-soft: #ff6b7d;\r\n      --gold: #ffcf68;\r\n      --emerald: #34d399;\r\n      --text: #f1f3f7;\r\n      --muted: #a6aec0;\r\n    }\r\n    * { box-sizing: border-box }\r\n    html { color-scheme: dark }\r\n    body {\r\n      margin: 0;\r\n      min-height: 100vh;\r\n      display: grid;\r\n      place-items: center;\r\n      padding: 28px 18px;\r\n      background: var(--bg);\r\n      color: var(--text);\r\n      font: 15px/1.6 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;\r\n      overflow-x: hidden;\r\n      position: relative;\r\n    }\r\n\r\n    /* Animated atmospheric backdrop */\r\n    .bg-aurora {\r\n      position: fixed;\r\n      inset: -25%;\r\n      z-index: -2;\r\n      pointer-events: none;\r\n      background:\r\n        radial-gradient(ellipse 46% 36% at 22% 18%, rgba(255, 42, 68, 0.22), transparent 70%),\r\n        radial-gradient(ellipse 42% 34% at 80% 24%, rgba(255, 207, 104, 0.14), transparent 70%),\r\n        radial-gradient(ellipse 50% 40% at 50% 88%, rgba(56, 189, 248, 0.10), transparent 72%);\r\n      animation: gv-aurora 16s ease-in-out infinite alternate;\r\n      will-change: transform;\r\n    }\r\n    .bg-grid {\r\n      position: fixed;\r\n      inset: 0;\r\n      z-index: -1;\r\n      pointer-events: none;\r\n      background-image:\r\n        linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),\r\n        linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);\r\n      background-size: 48px 48px;\r\n      mask-image: radial-gradient(ellipse 72% 68% at 50% 42%, #000 35%, transparent 100%);\r\n    }\r\n\r\n    main {\r\n      width: min(100%, 580px);\r\n      position: relative;\r\n    }\r\n\r\n    .topbar {\r\n      display: flex;\r\n      align-items: center;\r\n      justify-content: space-between;\r\n      gap: 12px;\r\n      margin-bottom: 22px;\r\n      animation: gv-rise .55s cubic-bezier(.16, 1, .3, 1) both;\r\n    }\r\n    .brand {\r\n      display: inline-flex;\r\n      align-items: center;\r\n      gap: 10px;\r\n      text-decoration: none;\r\n      color: var(--text);\r\n    }\r\n    .brand-mark {\r\n      width: 36px;\r\n      height: 36px;\r\n      border-radius: 10px;\r\n      background: linear-gradient(135deg, #ff2a44, #be123c);\r\n      display: grid;\r\n      place-items: center;\r\n      font-weight: 900;\r\n      font-size: 13px;\r\n      color: #fff;\r\n      box-shadow: 0 8px 24px rgba(255, 42, 68, 0.35);\r\n    }\r\n    .brand-name {\r\n      font-size: 16px;\r\n      font-weight: 800;\r\n      letter-spacing: .04em;\r\n    }\r\n    .brand-name span { color: var(--accent) }\r\n    .home-link {\r\n      font-size: 13px;\r\n      font-weight: 600;\r\n      color: var(--muted);\r\n      text-decoration: none;\r\n      padding: 7px 12px;\r\n      border-radius: 9px;\r\n      border: 1px solid var(--border);\r\n      background: rgba(255, 255, 255, 0.03);\r\n      transition: color .18s ease, border-color .18s ease, background .18s ease;\r\n    }\r\n    .home-link:hover {\r\n      color: #fff;\r\n      border-color: rgba(255, 255, 255, 0.2);\r\n      background: rgba(255, 255, 255, 0.07);\r\n    }\r\n\r\n    .card {\r\n      background: var(--surface);\r\n      border: 1px solid var(--border);\r\n      border-radius: 22px;\r\n      padding: 28px;\r\n      backdrop-filter: blur(18px);\r\n      box-shadow: 0 24px 70px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.07);\r\n      position: relative;\r\n      overflow: hidden;\r\n      animation: gv-rise .65s cubic-bezier(.16, 1, .3, 1) .06s both;\r\n    }\r\n    .card::before {\r\n      content: '';\r\n      position: absolute;\r\n      inset: 0 0 auto 0;\r\n      height: 2px;\r\n      background: linear-gradient(90deg, transparent, var(--accent), var(--gold), transparent);\r\n      opacity: .85;\r\n    }\r\n\r\n    .pill {\r\n      display: inline-flex;\r\n      align-items: center;\r\n      gap: 8px;\r\n      padding: 6px 12px;\r\n      border-radius: 999px;\r\n      background: rgba(255, 207, 104, 0.11);\r\n      border: 1px solid rgba(255, 207, 104, 0.32);\r\n      color: var(--gold);\r\n      font-size: 12px;\r\n      font-weight: 700;\r\n      letter-spacing: .02em;\r\n      animation: gv-rise .6s cubic-bezier(.16, 1, .3, 1) .12s both;\r\n    }\r\n    .pill-dot {\r\n      width: 7px;\r\n      height: 7px;\r\n      border-radius: 50%;\r\n      background: var(--gold);\r\n      box-shadow: 0 0 10px var(--gold);\r\n      animation: gv-pulse 1.9s ease-in-out infinite;\r\n    }\r\n\r\n    h1 {\r\n      margin: 16px 0 10px;\r\n      font-size: clamp(28px, 6vw, 40px);\r\n      line-height: 1.15;\r\n      letter-spacing: -.03em;\r\n      font-weight: 900;\r\n      animation: gv-rise .65s cubic-bezier(.16, 1, .3, 1) .16s both;\r\n    }\r\n    .reward-highlight {\r\n      background: linear-gradient(95deg, #ffe08a, #ffb347 45%, #ff6b7d);\r\n      background-size: 200% auto;\r\n      -webkit-background-clip: text;\r\n      background-clip: text;\r\n      color: transparent;\r\n      animation: gv-shimmer 4.5s linear infinite;\r\n      white-space: nowrap;\r\n    }\r\n\r\n    .lead {\r\n      margin: 0 0 22px;\r\n      color: var(--muted);\r\n      font-size: 14.5px;\r\n      animation: gv-rise .65s cubic-bezier(.16, 1, .3, 1) .20s both;\r\n    }\r\n    .lead b { color: #fff }\r\n\r\n    .steps {\r\n      list-style: none;\r\n      padding: 0;\r\n      margin: 0 0 22px;\r\n      display: grid;\r\n      gap: 10px;\r\n      animation: gv-rise .65s cubic-bezier(.16, 1, .3, 1) .25s both;\r\n    }\r\n    .steps li {\r\n      display: grid;\r\n      grid-template-columns: 28px 1fr;\r\n      gap: 12px;\r\n      align-items: start;\r\n      padding: 11px 13px;\r\n      border-radius: 12px;\r\n      background: rgba(255, 255, 255, 0.025);\r\n      border: 1px solid rgba(255, 255, 255, 0.06);\r\n      color: #d6dbe6;\r\n      font-size: 13.5px;\r\n      transition: border-color .2s ease, transform .2s ease, background .2s ease;\r\n    }\r\n    .steps li:hover {\r\n      border-color: rgba(255, 42, 68, 0.35);\r\n      background: rgba(255, 255, 255, 0.045);\r\n      transform: translateX(3px);\r\n    }\r\n    .step-num {\r\n      width: 26px;\r\n      height: 26px;\r\n      border-radius: 8px;\r\n      background: rgba(255, 42, 68, 0.16);\r\n      border: 1px solid rgba(255, 42, 68, 0.38);\r\n      color: var(--accent-soft);\r\n      font-weight: 800;\r\n      font-size: 12px;\r\n      display: grid;\r\n      place-items: center;\r\n      margin-top: 1px;\r\n    }\r\n\r\n    .invite-box {\r\n      background: var(--surface-2);\r\n      border: 1px solid rgba(255, 255, 255, 0.1);\r\n      border-radius: 16px;\r\n      padding: 18px;\r\n      animation: gv-rise .65s cubic-bezier(.16, 1, .3, 1) .30s both;\r\n    }\r\n    .key-row {\r\n      display: flex;\r\n      align-items: center;\r\n      justify-content: space-between;\r\n      flex-wrap: wrap;\r\n      gap: 10px;\r\n      padding: 12px 14px;\r\n      border-radius: 12px;\r\n      background: rgba(9, 11, 16, 0.85);\r\n      border: 1px dashed rgba(255, 207, 104, 0.42);\r\n      margin-bottom: 14px;\r\n      position: relative;\r\n      overflow: hidden;\r\n    }\r\n    .key-row::after {\r\n      content: '';\r\n      position: absolute;\r\n      inset: 0;\r\n      background: linear-gradient(110deg, transparent 30%, rgba(255, 207, 104, 0.09) 50%, transparent 70%);\r\n      transform: translateX(-100%);\r\n      animation: gv-sweep 5s ease-in-out infinite;\r\n      pointer-events: none;\r\n    }\r\n    code {\r\n      font: 800 20px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\r\n      letter-spacing: 1.5px;\r\n      color: var(--gold);\r\n      user-select: all;\r\n    }\r\n\r\n    .copy-btn {\r\n      display: inline-flex;\r\n      align-items: center;\r\n      gap: 6px;\r\n      border: 1px solid rgba(255, 255, 255, 0.16);\r\n      border-radius: 9px;\r\n      padding: 8px 12px;\r\n      color: #fff;\r\n      background: rgba(255, 255, 255, 0.06);\r\n      font: 600 13px/1 inherit;\r\n      cursor: pointer;\r\n      transition: transform .15s ease, background .18s ease, border-color .18s ease, color .18s ease;\r\n    }\r\n    .copy-btn:hover {\r\n      background: rgba(255, 255, 255, 0.13);\r\n      border-color: rgba(255, 255, 255, 0.3);\r\n      transform: translateY(-1px);\r\n    }\r\n    .copy-btn.copied {\r\n      background: rgba(52, 211, 153, 0.16);\r\n      border-color: rgba(52, 211, 153, 0.55);\r\n      color: var(--emerald);\r\n    }\r\n\r\n    .cta-group {\r\n      display: grid;\r\n      gap: 10px;\r\n    }\r\n    .cta {\r\n      display: flex;\r\n      align-items: center;\r\n      justify-content: center;\r\n      gap: 8px;\r\n      border-radius: 12px;\r\n      padding: 13px 16px;\r\n      font: 700 14.5px/1.2 inherit;\r\n      text-decoration: none;\r\n      position: relative;\r\n      overflow: hidden;\r\n      transition: transform .16s cubic-bezier(.16, 1, .3, 1), box-shadow .2s ease, background .18s ease, border-color .18s ease;\r\n    }\r\n    .cta-primary {\r\n      background: linear-gradient(135deg, #ff2a44, #d91436);\r\n      color: #fff;\r\n      border: 1px solid rgba(255, 110, 128, 0.45);\r\n      box-shadow: 0 10px 28px rgba(255, 42, 68, 0.35);\r\n    }\r\n    .cta-primary::after {\r\n      content: '';\r\n      position: absolute;\r\n      inset: 0;\r\n      background: linear-gradient(110deg, transparent 25%, rgba(255, 255, 255, 0.24) 50%, transparent 75%);\r\n      transform: translateX(-110%);\r\n      transition: transform .55s ease;\r\n    }\r\n    .cta-primary:hover {\r\n      transform: translateY(-2px);\r\n      box-shadow: 0 14px 34px rgba(255, 42, 68, 0.48);\r\n    }\r\n    .cta-primary:hover::after {\r\n      transform: translateX(110%);\r\n    }\r\n    .cta-secondary {\r\n      background: rgba(255, 255, 255, 0.04);\r\n      color: #f1f3f7;\r\n      border: 1px solid rgba(255, 255, 255, 0.14);\r\n    }\r\n    .cta-secondary:hover {\r\n      background: rgba(255, 255, 255, 0.09);\r\n      border-color: rgba(255, 255, 255, 0.28);\r\n      transform: translateY(-1px);\r\n    }\r\n\r\n    small {\r\n      display: block;\r\n      margin-top: 14px;\r\n      color: var(--muted);\r\n      font-size: 12.5px;\r\n      line-height: 1.5;\r\n    }\r\n\r\n    @keyframes gv-aurora {\r\n      0% { transform: translate3d(-2%, -1%, 0) scale(1); }\r\n      100% { transform: translate3d(3%, 2%, 0) scale(1.06); }\r\n    }\r\n    @keyframes gv-rise {\r\n      from { opacity: 0; transform: translateY(14px); }\r\n      to { opacity: 1; transform: translateY(0); }\r\n    }\r\n    @keyframes gv-pulse {\r\n      0%, 100% { opacity: 1; transform: scale(1); }\r\n      50% { opacity: .55; transform: scale(1.3); }\r\n    }\r\n    @keyframes gv-shimmer {\r\n      0% { background-position: 0% center; }\r\n      100% { background-position: 200% center; }\r\n    }\r\n    @keyframes gv-sweep {\r\n      0%, 55% { transform: translateX(-100%); }\r\n      100% { transform: translateX(100%); }\r\n    }\r\n\r\n    @media (max-width: 480px) {\r\n      .card { padding: 22px 18px; }\r\n      code { font-size: 17px; }\r\n    }\r\n    @media (prefers-reduced-motion: reduce) {\r\n      *, *::before, *::after {\r\n        animation: none !important;\r\n        transition: none !important;\r\n      }\r\n    }\r\n  </style>\r\n</head>\r\n<body>\r\n  <div class=\"bg-aurora\" aria-hidden=\"true\"></div>\r\n  <div class=\"bg-grid\" aria-hidden=\"true\"></div>\r\n\r\n  <main>\r\n    <div class=\"topbar\">\r\n      <a class=\"brand\" href=\"/\">\r\n        <span class=\"brand-mark\">GV</span>\r\n        <span class=\"brand-name\">GAME<span>VAULT</span></span>\r\n      </a>\r\n      <a class=\"home-link\" href=\"/\">Trang chủ ↗</a>\r\n    </div>\r\n\r\n    <div class=\"card\">\r\n      <div class=\"pill\">\r\n        <span class=\"pill-dot\" aria-hidden=\"true\"></span>\r\n        <span>Lời mời bạn mới · Quà chào mừng</span>\r\n      </div>\r\n\r\n      <h1>Tham gia GameVault<br>để nhận <span class=\"reward-highlight\">+200 xu</span></h1>\r\n      <p class=\"lead\">Bạn được mời với mã <b>__CODE__</b>. Khi bạn hoàn thành các bước dưới đây, người mời cũng nhận được <b>+400 xu</b>.</p>\r\n\r\n      <ol class=\"steps\">\r\n        <li>\r\n          <span class=\"step-num\">1</span>\r\n          <span>Cài GameVault trên Windows và đăng nhập bằng Google.</span>\r\n        </li>\r\n        <li>\r\n          <span class=\"step-num\">2</span>\r\n          <span>Quay lại đây, chọn <b>Mở GameVault</b> và xác nhận mã trong vòng 3 ngày kể từ lần đăng nhập đầu tiên.</span>\r\n        </li>\r\n        <li>\r\n          <span class=\"step-num\">3</span>\r\n          <span>Trong 14 ngày từ khi xác nhận, thêm ít nhất 1 game vào thư viện và chơi tổng cộng ít nhất 60 phút trong ít nhất 2 ngày khác nhau.</span>\r\n        </li>\r\n      </ol>\r\n\r\n      <section class=\"invite-box\" aria-label=\"Nhận lời mời\">\r\n        <div class=\"key-row\">\r\n          <code>__CODE__</code>\r\n          <button class=\"copy-btn\" type=\"button\" aria-live=\"polite\">Sao chép mã</button>\r\n        </div>\r\n        <div class=\"cta-group\">\r\n          <a class=\"cta cta-primary\" href=\"/downloads/latest\">Tải GameVault cho Windows (.exe)</a>\r\n          <a class=\"cta cta-secondary\" href=\"gamevault://invite/__CODE__\">Mở GameVault để xác nhận mã</a>\r\n        </div>\r\n        <small>Nếu app không tự mở, vào Cửa hàng → Mời bạn bè và nhập mã ở trên. Mỗi tài khoản mới chỉ nhận được duy nhất một lời mời.</small>\r\n      </section>\r\n    </div>\r\n  </main>\r\n\r\n  <script>\r\n    const copyBtn = document.querySelector('.copy-btn');\r\n    const codeEl = document.querySelector('code');\r\n    let resetTimer;\r\n    copyBtn.addEventListener('click', async () => {\r\n      try {\r\n        await navigator.clipboard.writeText('__CODE__');\r\n        copyBtn.textContent = 'Đã sao chép ✓';\r\n        copyBtn.classList.add('copied');\r\n        clearTimeout(resetTimer);\r\n        resetTimer = setTimeout(() => {\r\n          copyBtn.textContent = 'Sao chép mã';\r\n          copyBtn.classList.remove('copied');\r\n        }, 2500);\r\n      } catch {\r\n        getSelection().selectAllChildren(codeEl);\r\n        copyBtn.textContent = 'Hãy sao chép mã đã chọn';\r\n      }\r\n    });\r\n  </script>\r\n</body>\r\n</html>\r\n";
const PRIVACY_HTML = "<!DOCTYPE html>\n<html lang=\"vi\" class=\"scroll-smooth\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>Chính sách bảo mật - GameVault</title>\n  <meta name=\"description\" content=\"Chính sách bảo mật minh bạch theo mã nguồn thực tế của ứng dụng GameVault và website gametracking.id.vn.\">\n  <script src=\"https://cdn.tailwindcss.com\"></script>\n  <link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n  <link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>\n  <link href=\"https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap\" rel=\"stylesheet\">\n  <style>\n    :root {\n      --gv-bg: #0c0e13;\n      --gv-surface: #13161f;\n      --gv-surface-2: #191d28;\n      --gv-accent: #ff2a44;\n      --gv-accent-hover: #e11d48;\n      --gv-border: rgba(255, 255, 255, 0.08);\n    }\n    html { color-scheme: dark; }\n    body {\n      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;\n      background-color: var(--gv-bg);\n      color: #f1f3f7;\n    }\n    .gv-glow {\n      background: radial-gradient(ellipse 75% 45% at 50% 0%, rgba(255, 42, 68, 0.16) 0%, rgba(14, 165, 233, 0.06) 45%, rgba(12, 14, 19, 0) 75%);\n    }\n    .gv-card {\n      background-color: var(--gv-surface);\n      border: 1px solid var(--gv-border);\n    }\n    code {\n      background: #090b10;\n      padding: 1px 6px;\n      border-radius: 5px;\n      font-size: 0.85em;\n      color: #e2e8f0;\n      border: 1px solid rgba(255, 255, 255, 0.08);\n    }\n  </style>\n</head>\n<body class=\"min-h-screen flex flex-col antialiased selection:bg-[#ff2a44]/40 selection:text-white\">\n\n  <!-- Header -->\n  <header class=\"border-b border-white/[0.08] bg-[#0c0e13]/85 backdrop-blur-md sticky top-0 z-50\">\n    <div class=\"max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4\">\n      <a href=\"/\" class=\"flex items-center gap-3 group shrink-0\">\n        <div class=\"w-9 h-9 rounded-xl bg-gradient-to-br from-[#ff2a44] to-[#be123c] flex items-center justify-center font-black text-sm text-white shadow-lg shadow-[#ff2a44]/30\">\n          GV\n        </div>\n        <div>\n          <div class=\"flex items-center gap-1.5\">\n            <span class=\"font-extrabold text-base tracking-wide text-white\">GAMEVAULT</span>\n            <span class=\"text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ff2a44]/15 text-[#ff5c70] border border-[#ff2a44]/35\">PRO</span>\n          </div>\n          <div class=\"text-[11px] text-slate-400 hidden sm:block\">Permanent Playtime &amp; Media</div>\n        </div>\n      </a>\n\n      <nav class=\"hidden md:flex items-center gap-1 text-sm font-semibold\" aria-label=\"Primary\">\n        <a href=\"/\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navHome\">Trang chủ</a>\n        <a href=\"/community/\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n        <a href=\"/privacy\" aria-current=\"page\" class=\"px-3 py-1.5 rounded-lg bg-white/[0.07] text-white transition-colors\" data-i18n=\"navPrivacy\">Bảo mật</a>\n        <a href=\"/terms\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navTerms\">Điều khoản</a>\n      </nav>\n\n      <div class=\"flex items-center gap-2\">\n        <div class=\"inline-flex bg-[#13161f] border border-white/[0.08] rounded-lg p-0.5\" role=\"group\" aria-label=\"Language\">\n          <button type=\"button\" id=\"btn-lang-vi\" onclick=\"setLang('vi')\" class=\"px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm\">\n            VI\n          </button>\n          <button type=\"button\" id=\"btn-lang-en\" onclick=\"setLang('en')\" class=\"px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white\">\n            EN\n          </button>\n        </div>\n\n        <span id=\"nav-auth-slot\" class=\"hidden sm:inline-flex items-center gap-1.5\">\n          <a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all\">\n            <span data-i18n=\"navLogin\">Đăng nhập / Hồ sơ</span>\n          </a>\n        </span>\n        <a href=\"/downloads/latest\" class=\"inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-[#ff2a44]/30\">\n          <svg class=\"w-4 h-4 shrink-0\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" viewBox=\"0 0 24 24\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"></path><polyline points=\"7 10 12 15 17 10\"></polyline><line x1=\"12\" y1=\"15\" x2=\"12\" y2=\"3\"></line></svg>\n          <span data-i18n=\"navDownload\">Tải về</span>\n        </a>\n      </div>\n    </div>\n    <nav class=\"md:hidden border-t border-white/[0.06] bg-[#0c0e13]/95 px-5 py-2 flex items-center gap-2 overflow-x-auto text-xs font-semibold\" aria-label=\"Mobile navigation\">\n      <a href=\"/\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navHome\">Trang chủ</a>\n      <a href=\"/community/\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n      <a id=\"nav-auth-mobile\" href=\"/dashboard?tab=profile\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navProfileShort\">Hồ sơ</a>\n      <a href=\"/privacy\" aria-current=\"page\" class=\"px-2.5 py-1 rounded-md bg-white/[0.07] text-white shrink-0\" data-i18n=\"navPrivacy\">Bảo mật</a>\n      <a href=\"/terms\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navTerms\">Điều khoản</a>\n    </nav>\n  </header>\n\n  <main class=\"flex-1 gv-glow\">\n    <div class=\"max-w-4xl mx-auto px-5 py-10 sm:py-12\">\n      <div class=\"mb-6\">\n        <a href=\"/\" onclick=\"if (window.history.length > 1 && document.referrer && document.referrer.startsWith(window.location.origin)) { window.history.back(); return false; }\" class=\"inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs sm:text-sm font-semibold border border-white/10 transition-all\">\n          <svg class=\"w-4 h-4 inline-block text-[#ff6b7d]\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M10 19l-7-7m0 0l7-7m-7 7h18\"/></svg>\n          <span data-i18n=\"backPrev\">Quay lại trang trước</span>\n        </a>\n      </div>\n\n      <div class=\"mb-8 pb-6 border-b border-white/[0.08]\">\n        <div class=\"inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#ff2a44]/10 border border-[#ff2a44]/30 text-[#ff6b7d] text-xs font-bold mb-3\" data-i18n=\"docBadge\">\n          Tài liệu pháp lý · Minh bạch dữ liệu\n        </div>\n        <h1 class=\"text-3xl sm:text-4xl font-extrabold text-white tracking-tight mb-2\" data-i18n=\"pageTitle\">Chính sách bảo mật</h1>\n        <p class=\"text-sm text-slate-400\" data-i18n=\"effectiveDate\">Ngày hiệu lực: 05/12/2026 | Cập nhật lần cuối: 05/12/2026</p>\n      </div>\n\n      <!-- Quick Transparency Summary -->\n      <section id=\"summary\" class=\"grid grid-cols-1 md:grid-cols-3 gap-4 mb-8 scroll-mt-24\">\n        <div class=\"p-5 rounded-2xl gv-card\">\n          <span class=\"inline-block text-[11px] font-bold px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 mb-2\" data-i18n=\"sum1Tag\">Bạn cung cấp</span>\n          <h2 class=\"text-sm font-bold text-white mb-1.5\" data-i18n=\"sum1Title\">Thông tin App nhận từ bạn</h2>\n          <p class=\"text-xs text-slate-400 leading-relaxed\" data-i18n=\"sum1Desc\">\n            Tài khoản Google (UID, email, tên, ảnh đại diện), bài đánh giá/bình luận/ảnh cộng đồng, báo lỗi tự gửi và cấu hình bạn chọn lưu.\n          </p>\n        </div>\n        <div class=\"p-5 rounded-2xl gv-card\">\n          <span class=\"inline-block text-[11px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 mb-2\" data-i18n=\"sum2Tag\">Đọc trên PC</span>\n          <h2 class=\"text-sm font-bold text-white mb-1.5\" data-i18n=\"sum2Title\">Thông tin App tự động đọc</h2>\n          <p class=\"text-xs text-slate-400 leading-relaxed\" data-i18n=\"sum2Desc\">\n            Tiến trình game đang chạy, thư viện launcher, cấu hình CPU/GPU/RAM và FPS (nếu bật). Đường dẫn ổ đĩa và file save chỉ lưu cục bộ / Drive riêng của bạn.\n          </p>\n        </div>\n        <div class=\"p-5 rounded-2xl gv-card border-[#ff2a44]/30\">\n          <span class=\"inline-block text-[11px] font-bold px-2 py-0.5 rounded bg-[#ff2a44]/15 text-[#ff6b7d] mb-2\" data-i18n=\"sum3Tag\">Quyền kiểm soát</span>\n          <h2 class=\"text-sm font-bold text-white mb-1.5\" data-i18n=\"sum3Title\">Tự xóa tài khoản ngay lập tức</h2>\n          <p class=\"text-xs text-slate-400 leading-relaxed mb-2.5\" data-i18n=\"sum3Desc\">\n            Bạn có thể xóa vĩnh viễn tài khoản và toàn bộ dữ liệu trên máy chủ chỉ với vài cú nhấp chuột, không cần chờ duyệt.\n          </p>\n          <a href=\"/dashboard?tab=profile#delete-account\" class=\"text-xs font-bold text-[#ff6b7d] hover:text-[#ff8594] underline\" data-i18n=\"sum3Link\">\n            Mở trang xóa tài khoản →\n          </a>\n        </div>\n      </section>\n\n      <!-- Table of Contents -->\n      <nav class=\"p-4 rounded-2xl bg-[#13161f]/80 border border-white/[0.08] mb-8 text-xs sm:text-sm\" aria-label=\"Table of contents\">\n        <div class=\"font-bold text-white mb-2\" data-i18n=\"tocTitle\">Mục lục nhanh</div>\n        <div class=\"flex flex-wrap gap-x-4 gap-y-1.5 text-slate-400\">\n          <a href=\"#intro\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc1\">1. Giới thiệu &amp; Kiểm soát dữ liệu</a>\n          <a href=\"#data-received\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc2\">2. App nhận &amp; đọc thông tin gì</a>\n          <a href=\"#google\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc3\">3. Tuân thủ Google API (Limited Use)</a>\n          <a href=\"#purpose\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc4\">4. Mục đích xử lý dữ liệu</a>\n          <a href=\"#third-parties\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc5\">5. Chia sẻ &amp; Bên thứ ba</a>\n          <a href=\"#rights-deletion\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc6\">6. Quyền &amp; Xóa tài khoản</a>\n          <a href=\"#security\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc7\">7. Bảo mật &amp; Thời hạn lưu trữ</a>\n          <a href=\"#children\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc8\">8. Trẻ em &amp; Liên hệ</a>\n        </div>\n      </nav>\n\n      <div class=\"space-y-6 text-slate-300 leading-relaxed text-sm sm:text-base\">\n\n        <!-- Section 1 -->\n        <section id=\"intro\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s1Title\">1. Giới thiệu &amp; Bên kiểm soát dữ liệu</h2>\n          <p data-i18n-html=\"s1P1\">\n            Chào mừng bạn đến với <strong>GameVault</strong> (\"chúng tôi\"), bao gồm ứng dụng Windows <strong>GameVault Desktop</strong>, trang web <a href=\"https://gametracking.id.vn\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">https://gametracking.id.vn</a> và cổng Cộng đồng trực tuyến. Bên kiểm soát và xử lý dữ liệu cá nhân là <strong>Đội ngũ phát triển GameVault</strong> (liên hệ: <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">son62320@gmail.com</a>).\n          </p>\n          <p class=\"mt-2.5\" data-i18n=\"s1P2\">\n            Chính sách này mô tả trung thực 100% theo mã nguồn hiện hành: những thông tin nào GameVault nhận từ bạn, những thông tin nào ứng dụng đọc trên thiết bị Windows của bạn, phần nào chỉ lưu cục bộ và phần nào được gửi lên máy chủ khi bạn đăng nhập hoặc bật tính năng đồng bộ. Bạn luôn có thể sử dụng GameVault hoàn toàn ngoại tuyến (offline) mà không cần đăng nhập Google.\n          </p>\n        </section>\n\n        <!-- Section 2 -->\n        <section id=\"data-received\" class=\"p-6 rounded-2xl gv-card scroll-mt-24 space-y-5\">\n          <div>\n            <h2 class=\"text-xl font-bold text-white mb-2\" data-i18n=\"s2Title\">2. Thông tin App nhận từ bạn &amp; thông tin App thu thập/đọc</h2>\n            <p class=\"text-slate-400 text-sm\" data-i18n=\"s2Intro\">\n              Chúng tôi phân tách rạch ròi giữa dữ liệu bạn chủ động cung cấp, dữ liệu ứng dụng tự động đọc trên Windows để vận hành tính năng, và phạm vi lưu trữ thực tế:\n            </p>\n          </div>\n\n          <div class=\"p-4 rounded-xl bg-[#191d28]/70 border border-white/[0.06]\">\n            <h3 class=\"text-base font-bold text-white mb-2\" data-i18n=\"s2aTitle\">2.1. Thông tin đăng nhập Google &amp; quyền Google Drive</h3>\n            <ul class=\"list-disc pl-5 space-y-1.5 text-sm text-slate-300\">\n              <li data-i18n-html=\"s2aL1\"><strong>Trên Web (<code>gametracking.id.vn</code> &amp; Cộng đồng):</strong> Chỉ sử dụng phạm vi cơ bản (<code>openid</code>, <code>email</code>, <code>profile</code>) để nhận mã định danh Google (<code>sub</code>), địa chỉ email đã xác minh, tên hiển thị và URL ảnh đại diện.</li>\n              <li data-i18n-html=\"s2aL2\"><strong>Trên Ứng dụng Windows Desktop (OAuth 2.0 PKCE):</strong> Ngoài <code>openid email profile</code>, ứng dụng yêu cầu thêm 2 quyền Google Drive giới hạn là <code>drive.file</code> và <code>drive.appdata</code>. Hai quyền này <strong>chỉ được dùng khi bạn dùng tính năng sao lưu/khôi phục Save Game (Save Vault) và ảnh chụp/video lên Google Drive của chính bạn</strong> (thư mục do GameVault tạo và <code>appDataFolder</code>).</li>\n              <li data-i18n-html=\"s2aL3\"><strong>Giới hạn nghiêm ngặt:</strong> GameVault <strong>không</strong> đọc các tệp khác trên Google Drive không phải do GameVault tạo, và <strong>không</strong> truy cập Gmail, Danh bạ, Lịch, YouTube hay mật khẩu Google của bạn.</li>\n            </ul>\n          </div>\n\n          <div class=\"p-4 rounded-xl bg-[#191d28]/70 border border-white/[0.06]\">\n            <h3 class=\"text-base font-bold text-white mb-2\" data-i18n=\"s2bTitle\">2.2. Dữ liệu thư viện game, giờ chơi &amp; trạng thái trực tuyến</h3>\n            <ul class=\"list-disc pl-5 space-y-1.5 text-sm text-slate-300\">\n              <li data-i18n-html=\"s2bL1\"><strong>Đọc cục bộ trên Windows:</strong> Để tự động nhận diện game đang chơi, ứng dụng đọc tiến trình đang chạy qua Win32 API (<code>user32.dll</code> / <code>kernel32.dll</code>) và quét danh sách game đã cài từ launcher (Steam, Epic Games, GOG, Riot, Xbox, Windows GameConfigStore). <strong>Đường dẫn file <code>.exe</code>, thư mục cài đặt trên ổ cứng và các phần mềm không phải game chỉ lưu cục bộ trong <code>gamevault.db</code> trên máy bạn, không tải lên máy chủ.</strong></li>\n              <li data-i18n-html=\"s2bL2\"><strong>Đồng bộ lên máy chủ (chỉ khi đăng nhập):</strong> Tên game, mã định danh game (<code>game_key</code>, Steam App ID nếu có), trạng thái (<code>playing</code>, <code>completed</code>, <code>paused</code>, <code>dropped</code>, <code>backlog</code>), tổng phút chơi &amp; phút chơi do app ghi nhận, thời điểm chơi gần nhất, ngày phá đảo, mốc thời gian từng phiên chơi (<code>start_time</code>, <code>end_time</code>, <code>duration_minutes</code>), điểm đánh giá (1–10), ghi chú cá nhân, ảnh bìa/banner và tín hiệu hiện diện (<code>is_online</code>, tên game đang chơi, tên máy tính <code>active_machine</code>).</li>\n            </ul>\n          </div>\n\n          <div class=\"p-4 rounded-xl bg-[#191d28]/70 border border-white/[0.06]\">\n            <h3 class=\"text-base font-bold text-white mb-2\" data-i18n=\"s2cTitle\">2.3. Thông số phần cứng &amp; Mã định danh thiết bị ẩn danh</h3>\n            <ul class=\"list-disc pl-5 space-y-1.5 text-sm text-slate-300\">\n              <li data-i18n-html=\"s2cL1\"><strong>Thông số máy tính:</strong> Ứng dụng đọc thông tin qua Windows CIM/WMI và Registry card đồ họa (kèm <code>nvidia-smi</code> nếu có): tên/phiên bản Windows, tên CPU, số nhân/luồng, tên GPU, phiên bản driver, VRAM, dung lượng RAM và độ phân giải màn hình.</li>\n              <li data-i18n-html=\"s2cL2\"><strong>Mã định danh thiết bị (<code>machine_key</code>):</strong> Để tách biệt cấu hình nhiều PC của cùng một tài khoản khi đồng bộ, app lấy <code>MachineGuid</code> của Windows và băm một chiều bằng <strong>SHA-256</strong> tạo thành chuỗi ẩn danh <code>device-...</code> kèm tên máy (<code>hostname</code>, tối đa 64 ký tự). <strong>Giá trị <code>MachineGuid</code> gốc không bao giờ được gửi khỏi máy bạn.</strong> Người dùng khác xem hồ sơ công khai của bạn chỉ thấy cấu hình CPU/GPU/RAM — không thấy email, tên máy hay <code>machine_key</code>.</li>\n            </ul>\n          </div>\n\n          <div class=\"p-4 rounded-xl bg-[#191d28]/70 border border-white/[0.06]\">\n            <h3 class=\"text-base font-bold text-white mb-2\" data-i18n=\"s2dTitle\">2.4. Đo FPS &amp; Thiết lập đồ họa game (Tùy chọn)</h3>\n            <ul class=\"list-disc pl-5 space-y-1.5 text-sm text-slate-300\">\n              <li data-i18n-html=\"s2dL1\"><strong>Kích hoạt có sự đồng ý (UAC):</strong> Tính năng đo FPS chỉ hoạt động khi bạn cho phép cài đặt công cụ mã nguồn mở <strong>Intel PresentMon</strong> và tác vụ Windows Scheduled Task <code>GameVaultFPS</code>.</li>\n              <li data-i18n-html=\"s2dL2\"><strong>Chia sẻ hiệu năng cộng đồng:</strong> Khi bật tùy chọn tự động chia sẻ hiệu năng (có thể tắt bất cứ lúc nào trong <em>Cài đặt</em> của app), app gửi số liệu FPS tổng hợp (FPS trung bình, 1% low, số mẫu), phiên bản game, cấu hình CPU/GPU/RAM, mức thiết lập đồ họa (độ phân giải, preset, upscaling, ray tracing) và tối đa 2 tệp cấu hình đồ họa game (≤ 64 KB/tệp) lên bảng hiệu năng cộng đồng.</li>\n            </ul>\n          </div>\n\n          <div class=\"p-4 rounded-xl bg-[#191d28]/70 border border-white/[0.06]\">\n            <h3 class=\"text-base font-bold text-white mb-2\" data-i18n=\"s2eTitle\">2.5. File Save Game, Ảnh chụp màn hình &amp; Video</h3>\n            <ul class=\"list-disc pl-5 space-y-1.5 text-sm text-slate-300\">\n              <li data-i18n-html=\"s2eL1\"><strong>Sao lưu cá nhân:</strong> Các bản nén file save game, ảnh chụp từ phím tắt (mặc định <code>F6</code>) hoặc ảnh/clip theo dõi từ NVIDIA/AMD/Xbox được lưu trên PC của bạn và chỉ sao lưu lên <strong>Google Drive cá nhân của bạn</strong> hoặc <strong>kho lưu trữ S3/R2 do chính bạn nhập cấu hình</strong> — <strong>không</strong> tải lên máy chủ GameVault.</li>\n              <li data-i18n-html=\"s2eL2\"><strong>Ảnh tải lên máy chủ GameVault:</strong> Chỉ những ảnh bạn chủ động chọn tải lên khi đăng bài cộng đồng, đổi ảnh bìa/banner tùy chỉnh hoặc đính kèm báo lỗi mới được lưu trên máy chủ của GameVault.</li>\n            </ul>\n          </div>\n\n          <div class=\"p-4 rounded-xl bg-[#191d28]/70 border border-white/[0.06]\">\n            <h3 class=\"text-base font-bold text-white mb-2\" data-i18n=\"s2fTitle\">2.6. Nội dung Cộng đồng, Nhật ký lỗi &amp; Khóa API cá nhân</h3>\n            <ul class=\"list-disc pl-5 space-y-1.5 text-sm text-slate-300\">\n              <li data-i18n-html=\"s2fL1\"><strong>Hoạt động cộng đồng:</strong> Biệt danh, tiểu sử, ảnh đại diện/ảnh bìa, bài đăng, bình luận, lượt thích, lưu bài, theo dõi/chặn người dùng, báo cáo vi phạm, đánh giá game, bình chọn game tháng và điểm thưởng/vật phẩm trang trí hồ sơ (chỉ có giá trị ảo trong app).</li>\n              <li data-i18n-html=\"s2fL2\"><strong>Nhật ký kỹ thuật (<code>gamevault.log</code>) &amp; Báo lỗi:</strong> Nhật ký hoạt động chỉ ghi cục bộ trên PC. Chỉ khi bạn chủ động bấm <em>Gửi báo lỗi</em> hoặc <em>Gửi log chẩn đoán</em>, app mới gửi phần log gần nhất (tối đa 120–150 KB), phiên bản app, hệ điều hành, tóm tắt GPU, nội dung mô tả lỗi và tối đa 3 ảnh chụp JPEG bạn chọn.</li>\n              <li data-i18n-html=\"s2fL3\"><strong>Khóa S3 / API cá nhân:</strong> Mọi khóa S3/R2 hoặc API key do bạn tự nhập trong app được mã hóa trên Windows bằng <strong>DPAPI (<code>Electron safeStorage</code>)</strong> trong cơ sở dữ liệu cục bộ và <strong>không bao giờ</strong> gửi về máy chủ GameVault.</li>\n              <li data-i18n-html=\"s2fL4\"><strong>Dữ liệu KHÔNG thu thập:</strong> GameVault không thu thập thông tin thẻ ngân hàng/thanh toán, dữ liệu sinh trắc học, vị trí GPS, tin nhắn/email riêng tư, lịch sử trình duyệt, và không gắn SDK quảng cáo.</li>\n            </ul>\n          </div>\n        </section>\n\n        <!-- Section 3: Google Limited Use -->\n        <section id=\"google\" class=\"p-6 rounded-2xl bg-gradient-to-b from-[#1a1520] to-[#13161f] border border-[#ff2a44]/30 scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-2\" data-i18n=\"s3Title\">3. Tuân thủ Chính sách dữ liệu người dùng Google API (Limited Use)</h2>\n          <p class=\"text-slate-200\" data-i18n-html=\"s3P1\">\n            Việc GameVault sử dụng và chuyển giao thông tin nhận được từ Google API (bao gồm thông tin hồ sơ từ <code>openid email profile</code> và quyền lưu trữ sao lưu từ <code>drive.file</code>, <code>drive.appdata</code>) tới bất kỳ ứng dụng nào khác đều tuân thủ nghiêm ngặt <a href=\"https://developers.google.com/terms/api-services-user-data-policy\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline font-medium\">Chính sách dữ liệu người dùng dịch vụ Google API</a>, bao gồm các yêu cầu về <strong>Giới hạn sử dụng (Limited Use)</strong>.\n          </p>\n          <p class=\"text-slate-300 mt-2.5 text-sm\" data-i18n=\"s3P2\">\n            Chúng tôi tuyệt đối không sử dụng dữ liệu nhận từ Google API để huấn luyện mô hình AI/ML tổng quát, không bán hoặc cho thuê dữ liệu cho bên thứ ba, và không sử dụng cho mục đích quảng cáo hoặc tiếp thị.\n          </p>\n        </section>\n\n        <!-- Section 4 -->\n        <section id=\"purpose\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s4Title\">4. Mục đích &amp; Cơ sở pháp lý xử lý dữ liệu</h2>\n          <p data-i18n=\"s4Intro\">Dữ liệu của bạn chỉ được xử lý trên cơ sở sự đồng ý của bạn và để thực hiện các tính năng bạn lựa chọn sử dụng:</p>\n          <ul class=\"list-disc pl-6 mt-2.5 space-y-1.5 text-sm sm:text-base\">\n            <li data-i18n=\"s4L1\">Xác thực danh tính qua Google OAuth và duy trì phiên đăng nhập (JWT có thời hạn 7 ngày).</li>\n            <li data-i18n=\"s4L2\">Đồng bộ thư viện game, lịch sử phiên chơi, đánh giá cá nhân và cấu hình nhiều máy tính của bạn.</li>\n            <li data-i18n=\"s4L3\">Hiển thị hồ sơ công khai, bảng xếp hạng giờ chơi, bảng hiệu năng FPS và tương tác cộng đồng theo cài đặt riêng tư của bạn.</li>\n            <li data-i18n=\"s4L4\">Sao lưu file save game &amp; ảnh chụp lên chính Google Drive của bạn khi bạn kích hoạt tính năng Save Vault / Media Backup.</li>\n            <li data-i18n=\"s4L5\">Bảo vệ hệ thống khỏi spam, gian lận và quá tải (Cloudflare Rate Limiting sử dụng địa chỉ IP tạm thời tại edge, không lưu IP vào hồ sơ người dùng trong cơ sở dữ liệu).</li>\n          </ul>\n        </section>\n\n        <!-- Section 5 -->\n        <section id=\"third-parties\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s5Title\">5. Chia sẻ dữ liệu &amp; Các dịch vụ bên thứ ba</h2>\n          <p data-i18n-html=\"s5Intro\">\n            Chúng tôi <strong>không bán, không cho thuê và không thương mại hóa</strong> dữ liệu cá nhân của bạn. Dịch vụ chỉ kết nối với các nhà cung cấp hạ tầng và nguồn dữ liệu công khai sau đây đúng với phạm vi kỹ thuật trong mã nguồn:\n          </p>\n          <ul class=\"list-disc pl-6 mt-2.5 space-y-2 text-sm sm:text-base\">\n            <li data-i18n-html=\"s5L1\"><strong>Cloudflare (Workers, D1, Durable Objects, R2):</strong> Hạ tầng lưu trữ cơ sở dữ liệu, tệp ảnh cộng đồng, cập nhật trực tiếp (WebSocket) và chống tấn công DDoS/spam.</li>\n            <li data-i18n-html=\"s5L2\"><strong>Google (Identity Services, OAuth 2.0, Drive API):</strong> Xác thực đăng nhập và lưu trữ sao lưu trên chính Google Drive của bạn.</li>\n            <li data-i18n-html=\"s5L3\"><strong>GitHub (Releases API):</strong> Kiểm tra và tải bản cập nhật phần mềm GameVault Desktop và công cụ Intel PresentMon chính thức.</li>\n            <li data-i18n-html=\"s5L4\"><strong>Nguồn metadata &amp; ảnh bìa game công khai (Steam, IGDB/Twitch, Discord Detectable, PCGamingWiki, CheapShark, Wikipedia):</strong> Chỉ gửi tên tựa game hoặc Steam App ID để tra cứu ảnh bìa, thể loại và đường dẫn thư mục file save mặc định — <strong>không</strong> gửi email, UID hay thông tin cá nhân của bạn.</li>\n            <li data-i18n-html=\"s5L5\"><strong>Kho S3/R2 tùy chỉnh của bạn (nếu tự cấu hình):</strong> Giao tiếp trực tiếp từ máy của bạn tới endpoint bạn nhập.</li>\n          </ul>\n        </section>\n\n        <!-- Section 6: Rights & Account Deletion -->\n        <section id=\"rights-deletion\" class=\"p-6 rounded-2xl gv-card border-[#ff2a44]/35 scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s6Title\">6. Quyền của bạn &amp; Hướng dẫn xóa tài khoản vĩnh viễn</h2>\n          <p class=\"mb-3\" data-i18n=\"s6Intro\">\n            Theo Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân (Việt Nam) và các chuẩn mực quốc tế tương đương (GDPR), bạn có toàn quyền: được biết, đồng ý hoặc rút lại sự đồng ý, truy cập, chỉnh sửa, yêu cầu cung cấp dữ liệu, phản đối xử lý và xóa bỏ dữ liệu cá nhân.\n          </p>\n\n          <div class=\"p-4 rounded-xl bg-[#ff2a44]/[0.08] border border-[#ff2a44]/30 mb-4\">\n            <h3 class=\"font-bold text-white text-base mb-1.5\" data-i18n=\"s6SelfTitle\">Cách 1 — Tự xóa tài khoản ngay lập tức (Khuyên dùng)</h3>\n            <ol class=\"list-decimal pl-5 space-y-1.5 text-sm text-slate-200\">\n              <li data-i18n-html=\"s6Self1\">Truy cập trang <a href=\"/dashboard?tab=profile#delete-account\" class=\"text-[#ff6b7d] hover:text-[#ff8594] font-bold underline\">Đăng nhập / Hồ sơ &amp; Xóa tài khoản</a> và đăng nhập bằng Google.</li>\n              <li data-i18n-html=\"s6Self2\">Kéo xuống mục <strong>Vùng nguy hiểm — Xóa tài khoản vĩnh viễn</strong>, nhấn nút xóa và nhập <code>DELETE</code> để xác nhận.</li>\n              <li data-i18n-html=\"s6Self3\">Hệ thống gọi trực tiếp API <code>DELETE /api/users/me</code> để xóa ngay lập tức toàn bộ bản ghi của bạn trên máy chủ: hồ sơ tài khoản (<code>users</code>), thư viện đồng bộ, phiên chơi, cấu hình thiết bị, đánh giá, bài đăng/bình luận/ảnh cộng đồng, lượt thích/theo dõi/chặn, vật phẩm shop, nhật ký lỗi và log kỹ thuật.</li>\n            </ol>\n          </div>\n\n          <div class=\"p-4 rounded-xl bg-[#191d28] border border-white/[0.08] mb-4\">\n            <h3 class=\"font-bold text-white text-base mb-1.5\" data-i18n=\"s6EmailTitle\">Cách 2 — Yêu cầu xóa dữ liệu qua Email</h3>\n            <p class=\"text-sm text-slate-300\" data-i18n-html=\"s6EmailBody\">\n              Gửi email từ chính địa chỉ Google đã đăng ký tới <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] font-semibold underline\">son62320@gmail.com</a> với tiêu đề <strong>\"Data Deletion Request\"</strong>. Chúng tôi sẽ xác minh và xóa vĩnh viễn toàn bộ dữ liệu trên máy chủ trong vòng <strong>72 giờ</strong> (tối đa không quá 30 ngày).\n            </p>\n          </div>\n\n          <p class=\"text-xs sm:text-sm text-slate-400\" data-i18n-html=\"s6LocalNote\">\n            <strong>Lưu ý về dữ liệu cục bộ &amp; Google Drive:</strong> Việc xóa tài khoản trên máy chủ không tự động xóa cơ sở dữ liệu cục bộ trên PC (<code>gamevault.db</code>, file save, ảnh chụp) hay các tệp đã sao lưu trong Google Drive / S3 cá nhân của bạn — bạn toàn quyền giữ lại hoặc tự xóa. Bạn cũng có thể thu hồi quyền OAuth của GameVault bất kỳ lúc nào tại <a href=\"https://myaccount.google.com/permissions\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">myaccount.google.com/permissions</a>.\n          </p>\n        </section>\n\n        <!-- Section 7 -->\n        <section id=\"security\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s7Title\">7. Bảo mật dữ liệu &amp; Thời hạn lưu trữ</h2>\n          <ul class=\"list-disc pl-6 space-y-1.5 text-sm sm:text-base\">\n            <li data-i18n=\"s7L1\">Mọi kết nối giữa ứng dụng Desktop/Web và máy chủ đều được mã hóa trên đường truyền bằng HTTPS/TLS.</li>\n            <li data-i18n-html=\"s7L2\">Trên Windows, phiên đăng nhập (<code>auth-session.json</code>) và khóa bí mật cá nhân được mã hóa bằng <strong>Windows DPAPI (<code>safeStorage</code>)</strong> và ghi theo cơ chế tệp riêng tư nguyên tử.</li>\n            <li data-i18n=\"s7L3\">Tệp ảnh tải lên máy chủ được kiểm tra chữ ký định dạng (magic bytes), giới hạn dung lượng, kiểm soát tần suất gửi và trả về cùng tiêu đề bảo mật chống thực thi nội dung.</li>\n            <li data-i18n=\"s7L4\"><strong>Thời hạn lưu trữ:</strong> Dữ liệu đám mây được lưu giữ trong thời gian bạn duy trì tài khoản để phục vụ đồng bộ đa thiết bị, và bị xóa vĩnh viễn ngay khi bạn thực hiện xóa tài khoản.</li>\n          </ul>\n        </section>\n\n        <!-- Section 8 -->\n        <section id=\"children\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s8Title\">8. Quyền riêng tư trẻ em &amp; Thay đổi chính sách</h2>\n          <p data-i18n=\"s8P1\">\n            GameVault không hướng tới người dùng dưới 13 tuổi (hoặc dưới 16 tuổi nếu chưa có sự đồng ý của cha mẹ/người giám hộ theo quy định pháp luật Việt Nam). Nếu phát hiện tài khoản trẻ em đăng ký khi chưa có sự đồng ý hợp lệ, vui lòng liên hệ để chúng tôi xóa dữ liệu ngay lập tức.\n          </p>\n          <p class=\"mt-2.5 text-slate-400 text-sm\" data-i18n=\"s8P2\">\n            Khi cập nhật Chính sách bảo mật, chúng tôi sẽ thay đổi ngày hiệu lực ở đầu trang và thông báo trên website nếu có thay đổi trọng yếu về phạm vi thu thập dữ liệu.\n          </p>\n          <div class=\"mt-4 p-4 rounded-xl bg-[#191d28] border border-white/[0.08] text-sm\">\n            <p class=\"text-white font-semibold\" data-i18n=\"s8Team\">Đội ngũ phát triển GameVault</p>\n            <p class=\"text-slate-400 mt-1\" data-i18n-html=\"s8Email\">Email hỗ trợ &amp; pháp lý: <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">son62320@gmail.com</a></p>\n            <p class=\"text-slate-400\">Website: <a href=\"https://gametracking.id.vn\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">https://gametracking.id.vn</a></p>\n          </div>\n        </section>\n\n      </div>\n\n      <div class=\"mt-10 pt-6 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4\">\n        <a href=\"/terms\" class=\"inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-200 text-sm font-semibold transition-all\" data-i18n=\"goTerms\">\n          Xem Điều khoản dịch vụ →\n        </a>\n        <a href=\"/dashboard?tab=profile#delete-account\" class=\"text-sm text-[#ff6b7d] hover:text-[#ff8594] font-semibold transition-colors\" data-i18n=\"goDelete\">\n          Hồ sơ &amp; Xóa tài khoản →\n        </a>\n      </div>\n    </div>\n  </main>\n\n  <!-- Footer -->\n  <footer class=\"border-t border-white/[0.06] bg-[#0c0e13] py-8 text-slate-500 text-xs sm:text-sm\">\n    <div class=\"max-w-6xl mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-4\">\n      <div data-i18n=\"footerCopy\">© 2026 GameVault. Lưu giữ kỷ niệm &amp; thời gian chơi game bền vững.</div>\n      <div class=\"flex flex-wrap items-center justify-center gap-x-5 gap-y-2\">\n        <a href=\"/\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navHome\">Trang chủ</a>\n        <a href=\"/downloads/latest\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navDownload\">Tải về</a>\n        <a href=\"/dashboard?tab=profile#delete-account\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"footerAccount\">Hồ sơ &amp; Xóa tài khoản</a>\n        <a href=\"/community/\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n        <a href=\"/privacy\" class=\"text-slate-300 transition-colors\" data-i18n=\"navPrivacy\">Bảo mật</a>\n        <a href=\"/terms\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navTerms\">Điều khoản</a>\n        <a href=\"mailto:son62320@gmail.com\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"footerContact\">Liên hệ</a>\n      </div>\n    </div>\n  </footer>\n\n  <script>\n    const enDict = {\n      docTitle: 'Privacy Policy - GameVault',\n      navHome: 'Home',\n      navCommunity: 'Community ↗',\n      navProfileShort: 'Profile',\n      navPrivacy: 'Privacy',\n      navTerms: 'Terms',\n      navLogin: 'Sign in / Profile',\n      navDownload: 'Download',\n      backPrev: 'Go back',\n      docBadge: 'Legal Document · Data Transparency',\n      pageTitle: 'Privacy Policy',\n      effectiveDate: 'Effective Date: December 5, 2026 | Last Updated: December 5, 2026',\n      sum1Tag: 'Provided by you',\n      sum1Title: 'Information the App Receives',\n      sum1Desc: 'Google account identity (UID, email, name, avatar), community posts/reviews/comments, user-submitted bug reports, and optional preferences.',\n      sum2Tag: 'Read on PC',\n      sum2Title: 'Information the App Reads Locally',\n      sum2Desc: 'Running game processes, launcher libraries, CPU/GPU/RAM specs, and optional FPS metrics. Local .exe paths and save files stay on your PC / your own Drive.',\n      sum3Tag: 'Your control',\n      sum3Title: 'Instant Self-Service Deletion',\n      sum3Desc: 'You can permanently delete your account and all server-side records anytime in a few clicks, with no manual approval delay.',\n      sum3Link: 'Open Account Deletion →',\n      tocTitle: 'Quick Contents',\n      toc1: '1. Intro & Data Controller',\n      toc2: '2. Data Received & Read',\n      toc3: '3. Google API Limited Use',\n      toc4: '4. Processing Purposes',\n      toc5: '5. Sharing & Third Parties',\n      toc6: '6. Rights & Account Deletion',\n      toc7: '7. Security & Retention',\n      toc8: '8. Children & Contact',\n      s1Title: '1. Introduction & Data Controller',\n      s1P1: 'Welcome to <strong>GameVault</strong> (\"we\", \"our\", or \"us\"), covering the <strong>GameVault Desktop</strong> Windows application, <a href=\"https://gametracking.id.vn\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">https://gametracking.id.vn</a>, and the GameVault Community portal. The data controller is the <strong>GameVault Development Team</strong> (contact: <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">son62320@gmail.com</a>).',\n      s1P2: 'This policy is written strictly to match our actual codebase: what information GameVault receives from you, what it reads locally on your Windows PC, what remains strictly local, and what is synced to our servers when you sign in or opt into cloud/community features. You can also use GameVault completely offline without signing in.',\n      s2Title: '2. Information the App Receives & Collects/Reads',\n      s2Intro: 'We clearly separate user-provided data, local Windows telemetry/library scanning, and what is actually transmitted to our servers:',\n      s2aTitle: '2.1. Google Sign-In & Google Drive Permissions',\n      s2aL1: '<strong>On the Web (<code>gametracking.id.vn</code> &amp; Community):</strong> Only requests basic identity scopes (<code>openid</code>, <code>email</code>, <code>profile</code>) to obtain your Google user ID (<code>sub</code>), verified email address, display name, and avatar URL.',\n      s2aL2: '<strong>On Windows Desktop (OAuth 2.0 PKCE):</strong> In addition to <code>openid email profile</code>, the desktop app requests two scoped Google Drive permissions: <code>drive.file</code> and <code>drive.appdata</code>. These are <strong>used strictly when you use Save Vault or Media Backup to back up/restore your own game saves and screenshots/videos to your own Google Drive</strong> (GameVault-created folders and <code>appDataFolder</code>).',\n      s2aL3: '<strong>Strict boundary:</strong> GameVault <strong>cannot and does not</strong> read unrelated files in your Google Drive, and <strong>never</strong> accesses your Gmail, Contacts, Calendar, YouTube, or Google password.',\n      s2bTitle: '2.2. Game Library, Playtime & Online Presence',\n      s2bL1: '<strong>Local Windows scanning:</strong> To auto-track games, the app inspects running foreground/background game processes via Win32 APIs (<code>user32.dll</code> / <code>kernel32.dll</code>) and scans installed game manifests from launchers (Steam, Epic Games, GOG, Riot, Xbox, Windows GameConfigStore). <strong>Local <code>.exe</code> file paths, install folders, and non-game programs remain strictly local in <code>gamevault.db</code> and are never uploaded.</strong>',\n      s2bL2: '<strong>Cloud sync (only when signed in):</strong> Game title, canonical <code>game_key</code> (and Steam App ID if any), status (<code>playing</code>, <code>completed</code>, <code>paused</code>, <code>dropped</code>, <code>backlog</code>), total &amp; app-recorded playtime minutes, last played &amp; completion dates, individual session timestamps (<code>start_time</code>, <code>end_time</code>, <code>duration_minutes</code>), personal score (1–10), notes, cover/banner URLs, and presence heartbeat (<code>is_online</code>, active game title, <code>active_machine</code> name).',\n      s2cTitle: '2.3. Hardware Specs & Pseudonymous Device Key',\n      s2cL1: '<strong>System specifications:</strong> Collected via Windows CIM/WMI and display-driver registry keys (plus <code>nvidia-smi</code> when available): Windows OS name/build, CPU model/cores/threads, GPU model/driver/VRAM, total RAM, and primary display resolution/refresh rate.',\n      s2cL2: '<strong>Pseudonymous <code>machine_key</code>:</strong> To keep multi-PC hardware profiles separate during sync, the app hashes the Windows <code>MachineGuid</code> locally with <strong>SHA-256</strong> into an irreversible <code>device-...</code> key alongside the computer hostname (max 64 chars). <strong>The raw <code>MachineGuid</code> never leaves your PC.</strong> Public profiles only display CPU/GPU/RAM — never your email, hostname, or <code>machine_key</code>.',\n      s2dTitle: '2.4. Optional FPS Capture & Game Graphics Settings',\n      s2dL1: '<strong>Opt-in via UAC:</strong> Automatic FPS tracking only runs if you explicitly authorize installing open-source <strong>Intel PresentMon</strong> and the <code>GameVaultFPS</code> Windows Scheduled Task.',\n      s2dL2: '<strong>Community performance sharing:</strong> When enabled (toggleable anytime in app <em>Settings</em>), the app uploads aggregate FPS metrics (average FPS, 1% low, sample count), game version, CPU/GPU/RAM specs, graphics settings (resolution, preset, upscaling, ray tracing), and up to 2 game graphics config files (≤ 64 KB each).',\n      s2eTitle: '2.5. Game Save Files, Screenshots & Videos',\n      s2eL1: '<strong>Personal backups:</strong> Compressed save-game archives, <code>F6</code> hotkey screenshots, and watched NVIDIA/AMD/Xbox captures stay on your PC and are backed up solely to <strong>your own Google Drive</strong> or <strong>a custom S3/R2 bucket you configure</strong> — <strong>never</strong> to GameVault servers.',\n      s2eL2: '<strong>Server-hosted images:</strong> Only images you explicitly upload in community posts, custom covers/banners, or bug reports are stored on GameVault infrastructure.',\n      s2fTitle: '2.6. Community Content, Diagnostic Logs & Personal API Keys',\n      s2fL1: '<strong>Community activity:</strong> Nickname, bio, avatar/banner, posts, comments, likes, saved posts, follows, blocks, abuse reports, game reviews, monthly picks votes, and non-monetary shop points/cosmetics.',\n      s2fL2: '<strong>Logs (<code>gamevault.log</code>) &amp; Bug Reports:</strong> Application logs stay local on your PC. Only when you explicitly submit a <em>Bug Report</em> or send diagnostic logs does the app transmit recent log lines (≤ 120–150 KB), app version, OS/arch, GPU summary, your description, and up to 3 JPEG screenshots you attach.',\n      s2fL3: '<strong>Personal S3 / API keys:</strong> Any S3/R2 credentials or third-party API keys you enter in Settings are encrypted on Windows using <strong>DPAPI (<code>Electron safeStorage</code>)</strong> in local storage and <strong>never</strong> sent to GameVault servers.',\n      s2fL4: '<strong>What we DO NOT collect:</strong> No payment/financial data, no biometrics, no GPS location, no private emails/messages, no browser history, and no ad-tracking SDKs.',\n      s3Title: '3. Google API Services User Data Policy (Limited Use)',\n      s3P1: 'GameVault\\'s use and transfer to any other app of information received from Google APIs (including profile identity from <code>openid email profile</code> and user-initiated backup storage via <code>drive.file</code> and <code>drive.appdata</code>) strictly adheres to the <a href=\"https://developers.google.com/terms/api-services-user-data-policy\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline font-medium\">Google API Services User Data Policy</a>, including the <strong>Limited Use</strong> requirements.',\n      s3P2: 'We strictly never use Google user data to train generalized AI/ML models, sell or rent data to third parties, or use your data for advertising or marketing.',\n      s4Title: '4. Purposes & Legal Basis for Processing',\n      s4Intro: 'Your information is processed based on your consent and solely to deliver the features you choose to use:',\n      s4L1: 'Authenticating your identity via Google OAuth and maintaining session tokens (7-day JWTs).',\n      s4L2: 'Synchronizing your game library, playtime sessions, ratings, and multi-PC hardware profiles.',\n      s4L3: 'Displaying public profiles, community leaderboards, FPS benchmarks, and community interactions.',\n      s4L4: 'Backing up saves and screenshots directly to your own Google Drive when you use Save Vault / Media Backup.',\n      s4L5: 'Protecting service integrity against spam and abuse (Cloudflare edge rate-limiting uses transient IP checks without storing IP addresses in user D1 records).',\n      s5Title: '5. Data Sharing & Third-Party Infrastructure',\n      s5Intro: 'We <strong>never sell, rent, or monetize</strong> your personal data. The service communicates only with these infrastructure providers and public metadata sources as implemented in our codebase:',\n      s5L1: '<strong>Cloudflare (Workers, D1, Durable Objects, R2):</strong> Serverless API hosting, database storage, uploaded community image storage, live WebSocket events, and edge rate-limiting.',\n      s5L2: '<strong>Google (Identity Services, OAuth 2.0, Drive API):</strong> Sign-in verification and user-authorized backups to your own Google Drive.',\n      s5L3: '<strong>GitHub (Releases API):</strong> Checking/downloading GameVault Desktop updates and official Intel PresentMon releases.',\n      s5L4: '<strong>Public game metadata &amp; cover sources (Steam, IGDB/Twitch, Discord Detectable, PCGamingWiki, CheapShark, Wikipedia):</strong> Only game titles or Steam App IDs are queried for cover art, genres, and save paths — <strong>no</strong> personal user data is sent.',\n      s5L5: '<strong>Your custom S3/R2 endpoint (if configured by you):</strong> Communicates directly between your PC and the storage endpoint you provide.',\n      s6Title: '6. Your Rights & Permanent Account Deletion',\n      s6Intro: 'In accordance with Vietnam Decree 13/2023/NĐ-CP on Personal Data Protection and equivalent international standards (GDPR), you have the right to be informed, give or withdraw consent, access, rectify, export, object to processing, and permanently delete your personal data.',\n      s6SelfTitle: 'Option 1 — Instant Self-Service Account Deletion (Recommended)',\n      s6Self1: 'Visit <a href=\"/dashboard?tab=profile#delete-account\" class=\"text-[#ff6b7d] hover:text-[#ff8594] font-bold underline\">Sign in / Profile &amp; Account Deletion</a> and sign in with Google.',\n      s6Self2: 'Scroll to the <strong>Danger Zone — Delete Account Permanently</strong> section, click Delete, and type <code>DELETE</code> to confirm.',\n      s6Self3: 'Our API (<code>DELETE /api/users/me</code>) immediately purges your server-side records across all tables: account profile (<code>users</code>), synced library, sessions, hardware profiles, ratings, community posts/comments/images, likes/follows/blocks, virtual shop records, bug reports, and diagnostic logs.',\n      s6EmailTitle: 'Option 2 — Email Deletion Request',\n      s6EmailBody: 'Email <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] font-semibold underline\">son62320@gmail.com</a> from your registered Google address with subject <strong>\"Data Deletion Request\"</strong>. We will verify and purge all server records within <strong>72 hours</strong> (and no later than 30 days).',\n      s6LocalNote: '<strong>Local PC &amp; Google Drive note:</strong> Deleting your GameVault server account does not automatically erase your local PC database (<code>gamevault.db</code>, local saves/screenshots) or files stored in your personal Google Drive / S3 — those remain under your direct control. You may also revoke Google OAuth permissions anytime at <a href=\"https://myaccount.google.com/permissions\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">myaccount.google.com/permissions</a>.',\n      s7Title: '7. Data Security & Retention',\n      s7L1: 'All client-to-server traffic is encrypted in transit via HTTPS/TLS.',\n      s7L2: 'On Windows, local session credentials (<code>auth-session.json</code>) and personal API/S3 secrets are encrypted with <strong>Windows DPAPI (<code>safeStorage</code>)</strong> and written atomically with private file permissions.',\n      s7L3: 'Server image uploads undergo strict MIME, file-size, magic-byte signature validation, rate limiting, and nosniff/sandboxed CSP headers.',\n      s7L4: 'Retention: Cloud records are retained while your account remains active for multi-device sync and are permanently purged immediately upon account deletion.',\n      s8Title: '8. Children\\'s Privacy & Policy Updates',\n      s8P1: 'GameVault is not directed at children under 13 (or under 16 without verifiable parental/guardian consent under Vietnamese law). Contact us if a minor\\'s account was created without consent so we can delete it promptly.',\n      s8P2: 'If we update this Privacy Policy, we will revise the Effective Date above and provide clear notice on our website for material changes.',\n      s8Team: 'GameVault Development Team',\n      s8Email: 'Support &amp; Legal Email: <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">son62320@gmail.com</a>',\n      goTerms: 'View Terms of Service →',\n      goDelete: 'Profile & Account Deletion →',\n      footerCopy: '© 2026 GameVault. Permanent Playtime & Gaming Memories.',\n      footerAccount: 'Profile & Delete Account',\n      footerContact: 'Contact'\n    };\n\n    const viTitle = document.title;\n    let currentLang = localStorage.getItem('gamevault.web.lang') === 'en' ? 'en' : 'vi';\n\n    const LS_DASH_TOKEN = 'gv_dash_session_token';\n    const LS_ADMIN_TOKEN = 'gv_admin_session_token';\n    const LS_USER_CACHE = 'gv_web_user_cache';\n\n    function escAuth(s) {\n      return String(s ?? '').replace(/[&<>\"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n    }\n\n    function decodeJwtPayload(token) {\n      if (!token || typeof token !== 'string') return null;\n      const parts = token.split('.');\n      if (parts.length !== 3) return null;\n      try {\n        let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');\n        while (b64.length % 4) b64 += '=';\n        const bin = atob(b64);\n        const bytes = new Uint8Array(bin.length);\n        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);\n        const p = JSON.parse(new TextDecoder().decode(bytes));\n        if (!p || typeof p.uid !== 'string' || !p.uid.trim()) return null;\n        if (!Number.isSafeInteger(p.exp) || p.exp <= Math.floor(Date.now() / 1000)) return null;\n        return p;\n      } catch {\n        return null;\n      }\n    }\n\n    function readWebSession() {\n      const d = localStorage.getItem(LS_DASH_TOKEN);\n      const a = localStorage.getItem(LS_ADMIN_TOKEN);\n      const raw = d || a;\n      if (!raw) return null;\n      const payload = decodeJwtPayload(raw);\n      if (!payload) {\n        localStorage.removeItem(LS_DASH_TOKEN);\n        localStorage.removeItem(LS_ADMIN_TOKEN);\n        localStorage.removeItem(LS_USER_CACHE);\n        return null;\n      }\n      if (!d) localStorage.setItem(LS_DASH_TOKEN, raw);\n      if (!a) localStorage.setItem(LS_ADMIN_TOKEN, raw);\n      let cache = null;\n      try {\n        const parsed = JSON.parse(localStorage.getItem(LS_USER_CACHE) || 'null');\n        if (parsed && (!parsed.uid || parsed.uid === payload.uid)) cache = parsed;\n      } catch {}\n      const displayName = cache?.displayName || payload.displayName || payload.email || 'GameVault User';\n      return {\n        uid: payload.uid,\n        email: cache?.email || payload.email || '',\n        displayName,\n        avatarUrl: cache?.avatarUrl || '',\n        isAdmin: Boolean(cache?.isAdmin),\n      };\n    }\n\n    function gvWebSignOut() {\n      localStorage.removeItem(LS_DASH_TOKEN);\n      localStorage.removeItem(LS_ADMIN_TOKEN);\n      localStorage.removeItem(LS_USER_CACHE);\n      syncHeaderAuth();\n    }\n\n    function syncHeaderAuth() {\n      const user = readWebSession();\n      const slot = document.getElementById('nav-auth-slot');\n      const mobileLink = document.getElementById('nav-auth-mobile');\n      const isEn = currentLang === 'en';\n      if (slot) {\n        if (user) {\n          const initial = escAuth((user.displayName || 'G').trim().charAt(0).toUpperCase() || 'G');\n          const safeAvatar = user.avatarUrl && (user.avatarUrl.startsWith('https://') || user.avatarUrl.startsWith('/'))\n            ? '<img src=\"' + escAuth(user.avatarUrl) + '\" alt=\"\" class=\"w-5 h-5 rounded-full object-cover border border-[#ff2a44]/60 shrink-0\">'\n            : '<span class=\"w-5 h-5 rounded-full bg-[#ff2a44]/25 text-[#ff8594] text-[10px] font-bold inline-flex items-center justify-center shrink-0\">' + initial + '</span>';\n          const adminHtml = user.isAdmin\n            ? '<a href=\"/admin/\" class=\"px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold transition-all\">Admin</a>'\n            : '';\n          slot.innerHTML =\n            '<a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-[#191d28] hover:bg-[#222736] text-white text-xs font-semibold transition-all max-w-[190px]\" title=\"' + escAuth(user.email || user.displayName) + '\">' +\n              safeAvatar +\n              '<span class=\"truncate\">' + escAuth(user.displayName) + '</span>' +\n            '</a>' +\n            adminHtml +\n            '<button type=\"button\" onclick=\"gvWebSignOut()\" class=\"px-2.5 py-1.5 rounded-lg border border-white/10 bg-[#13161f] hover:bg-[#222736] text-slate-300 text-xs font-semibold transition-all cursor-pointer\">' +\n              (isEn ? 'Sign out' : 'Đăng xuất') +\n            '</button>';\n        } else {\n          slot.innerHTML =\n            '<a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all\">' +\n              '<span>' + (isEn ? 'Sign in / Profile' : 'Đăng nhập / Hồ sơ') + '</span>' +\n            '</a>';\n        }\n      }\n      if (mobileLink) {\n        mobileLink.textContent = user ? user.displayName : (isEn ? 'Profile' : 'Hồ sơ');\n      }\n    }\n\n    function setLang(lang) {\n      currentLang = lang;\n      localStorage.setItem('gamevault.web.lang', lang);\n      document.documentElement.lang = lang;\n      document.title = lang === 'en' ? enDict.docTitle : viTitle;\n      document.querySelectorAll('[data-i18n]').forEach((el) => {\n        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.textContent;\n        const key = el.getAttribute('data-i18n');\n        el.textContent = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;\n      });\n      document.querySelectorAll('[data-i18n-html]').forEach((el) => {\n        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.innerHTML;\n        const key = el.getAttribute('data-i18n-html');\n        el.innerHTML = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;\n      });\n      const viBtn = document.getElementById('btn-lang-vi');\n      const enBtn = document.getElementById('btn-lang-en');\n      if (lang === 'vi') {\n        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';\n        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';\n      } else {\n        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';\n        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';\n      }\n      syncHeaderAuth();\n    }\n\n    window.addEventListener('pageshow', syncHeaderAuth);\n    window.addEventListener('storage', (e) => {\n      if (!e.key || e.key === LS_DASH_TOKEN || e.key === LS_ADMIN_TOKEN || e.key === LS_USER_CACHE) {\n        syncHeaderAuth();\n      }\n    });\n\n    setLang(currentLang);\n  </script>\n</body>\n</html>\n";
const TERMS_HTML = "<!DOCTYPE html>\n<html lang=\"vi\" class=\"scroll-smooth\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>Điều khoản dịch vụ - GameVault</title>\n  <meta name=\"description\" content=\"Điều khoản dịch vụ chính xác theo mã nguồn thực tế của ứng dụng GameVault và website gametracking.id.vn.\">\n  <script src=\"https://cdn.tailwindcss.com\"></script>\n  <link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n  <link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>\n  <link href=\"https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap\" rel=\"stylesheet\">\n  <style>\n    :root {\n      --gv-bg: #0c0e13;\n      --gv-surface: #13161f;\n      --gv-surface-2: #191d28;\n      --gv-accent: #ff2a44;\n      --gv-accent-hover: #e11d48;\n      --gv-border: rgba(255, 255, 255, 0.08);\n    }\n    html { color-scheme: dark; }\n    body {\n      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;\n      background-color: var(--gv-bg);\n      color: #f1f3f7;\n    }\n    .gv-glow {\n      background: radial-gradient(ellipse 75% 45% at 50% 0%, rgba(255, 42, 68, 0.16) 0%, rgba(14, 165, 233, 0.06) 45%, rgba(12, 14, 19, 0) 75%);\n    }\n    .gv-card {\n      background-color: var(--gv-surface);\n      border: 1px solid var(--gv-border);\n    }\n    code {\n      background: #090b10;\n      padding: 1px 6px;\n      border-radius: 5px;\n      font-size: 0.85em;\n      color: #e2e8f0;\n      border: 1px solid rgba(255, 255, 255, 0.08);\n    }\n  </style>\n</head>\n<body class=\"min-h-screen flex flex-col antialiased selection:bg-[#ff2a44]/40 selection:text-white\">\n\n  <!-- Header -->\n  <header class=\"border-b border-white/[0.08] bg-[#0c0e13]/85 backdrop-blur-md sticky top-0 z-50\">\n    <div class=\"max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4\">\n      <a href=\"/\" class=\"flex items-center gap-3 group shrink-0\">\n        <div class=\"w-9 h-9 rounded-xl bg-gradient-to-br from-[#ff2a44] to-[#be123c] flex items-center justify-center font-black text-sm text-white shadow-lg shadow-[#ff2a44]/30\">\n          GV\n        </div>\n        <div>\n          <div class=\"flex items-center gap-1.5\">\n            <span class=\"font-extrabold text-base tracking-wide text-white\">GAMEVAULT</span>\n            <span class=\"text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ff2a44]/15 text-[#ff5c70] border border-[#ff2a44]/35\">PRO</span>\n          </div>\n          <div class=\"text-[11px] text-slate-400 hidden sm:block\">Permanent Playtime &amp; Media</div>\n        </div>\n      </a>\n\n      <nav class=\"hidden md:flex items-center gap-1 text-sm font-semibold\" aria-label=\"Primary\">\n        <a href=\"/\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navHome\">Trang chủ</a>\n        <a href=\"/community/\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n        <a href=\"/privacy\" class=\"px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors\" data-i18n=\"navPrivacy\">Bảo mật</a>\n        <a href=\"/terms\" aria-current=\"page\" class=\"px-3 py-1.5 rounded-lg bg-white/[0.07] text-white transition-colors\" data-i18n=\"navTerms\">Điều khoản</a>\n      </nav>\n\n      <div class=\"flex items-center gap-2\">\n        <div class=\"inline-flex bg-[#13161f] border border-white/[0.08] rounded-lg p-0.5\" role=\"group\" aria-label=\"Language\">\n          <button type=\"button\" id=\"btn-lang-vi\" onclick=\"setLang('vi')\" class=\"px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm\">\n            VI\n          </button>\n          <button type=\"button\" id=\"btn-lang-en\" onclick=\"setLang('en')\" class=\"px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white\">\n            EN\n          </button>\n        </div>\n\n        <span id=\"nav-auth-slot\" class=\"hidden sm:inline-flex items-center gap-1.5\">\n          <a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all\">\n            <span data-i18n=\"navLogin\">Đăng nhập / Hồ sơ</span>\n          </a>\n        </span>\n        <a href=\"/downloads/latest\" class=\"inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-[#ff2a44]/30\">\n          <svg class=\"w-4 h-4 shrink-0\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" viewBox=\"0 0 24 24\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"></path><polyline points=\"7 10 12 15 17 10\"></polyline><line x1=\"12\" y1=\"15\" x2=\"12\" y2=\"3\"></line></svg>\n          <span data-i18n=\"navDownload\">Tải về</span>\n        </a>\n      </div>\n    </div>\n    <nav class=\"md:hidden border-t border-white/[0.06] bg-[#0c0e13]/95 px-5 py-2 flex items-center gap-2 overflow-x-auto text-xs font-semibold\" aria-label=\"Mobile navigation\">\n      <a href=\"/\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navHome\">Trang chủ</a>\n      <a href=\"/community/\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n      <a id=\"nav-auth-mobile\" href=\"/dashboard?tab=profile\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navProfileShort\">Hồ sơ</a>\n      <a href=\"/privacy\" class=\"px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0\" data-i18n=\"navPrivacy\">Bảo mật</a>\n      <a href=\"/terms\" aria-current=\"page\" class=\"px-2.5 py-1 rounded-md bg-white/[0.07] text-white shrink-0\" data-i18n=\"navTerms\">Điều khoản</a>\n    </nav>\n  </header>\n\n  <main class=\"flex-1 gv-glow\">\n    <div class=\"max-w-4xl mx-auto px-5 py-10 sm:py-12\">\n      <div class=\"mb-6\">\n        <a href=\"/\" onclick=\"if (window.history.length > 1 && document.referrer && document.referrer.startsWith(window.location.origin)) { window.history.back(); return false; }\" class=\"inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs sm:text-sm font-semibold border border-white/10 transition-all\">\n          <svg class=\"w-4 h-4 inline-block text-[#ff6b7d]\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M10 19l-7-7m0 0l7-7m-7 7h18\"/></svg>\n          <span data-i18n=\"backPrev\">Quay lại trang trước</span>\n        </a>\n      </div>\n\n      <div class=\"mb-8 pb-6 border-b border-white/[0.08]\">\n        <div class=\"inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#ff2a44]/10 border border-[#ff2a44]/30 text-[#ff6b7d] text-xs font-bold mb-3\" data-i18n=\"docBadge\">\n          Tài liệu pháp lý · Minh bạch tính năng\n        </div>\n        <h1 class=\"text-3xl sm:text-4xl font-extrabold text-white tracking-tight mb-2\" data-i18n=\"pageTitle\">Điều khoản dịch vụ</h1>\n        <p class=\"text-sm text-slate-400\" data-i18n=\"effectiveDate\">Ngày hiệu lực: 05/12/2026 | Cập nhật lần cuối: 05/12/2026</p>\n      </div>\n\n      <!-- Table of Contents -->\n      <nav class=\"p-4 rounded-2xl bg-[#13161f]/80 border border-white/[0.08] mb-8 text-xs sm:text-sm\" aria-label=\"Table of contents\">\n        <div class=\"font-bold text-white mb-2\" data-i18n=\"tocTitle\">Mục lục nhanh</div>\n        <div class=\"flex flex-wrap gap-x-4 gap-y-1.5 text-slate-400\">\n          <a href=\"#t1\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc1\">1. Phạm vi &amp; Chấp thuận</a>\n          <a href=\"#t2\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc2\">2. Tài khoản &amp; Tự xóa tài khoản</a>\n          <a href=\"#t3\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc3\">3. Cơ chế hoạt động trên Windows</a>\n          <a href=\"#t4\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc4\">4. Nội dung &amp; Cộng đồng</a>\n          <a href=\"#t5\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc5\">5. Điểm thưởng &amp; Vật phẩm ảo</a>\n          <a href=\"#t6\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc6\">6. Sở hữu trí tuệ</a>\n          <a href=\"#t7\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc7\">7. Chấm dứt &amp; Miễn trừ</a>\n          <a href=\"#t8\" class=\"hover:text-[#ff6b7d]\" data-i18n=\"toc8\">8. Luật áp dụng &amp; Liên hệ</a>\n        </div>\n      </nav>\n\n      <div class=\"space-y-6 text-slate-300 leading-relaxed text-sm sm:text-base\">\n\n        <!-- Section 1 -->\n        <section id=\"t1\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s1Title\">1. Chấp thuận điều khoản &amp; Phạm vi dịch vụ</h2>\n          <p data-i18n-html=\"s1P1\">\n            Các Điều khoản dịch vụ này điều chỉnh việc bạn sử dụng ứng dụng Windows miễn phí <strong>GameVault Desktop</strong>, trang web <a href=\"https://gametracking.id.vn\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">https://gametracking.id.vn</a> và các tính năng đồng bộ / Cộng đồng đi kèm (gọi chung là <strong>\"Dịch vụ\"</strong>), do <strong>Đội ngũ phát triển GameVault</strong> vận hành.\n          </p>\n          <p class=\"mt-2.5\" data-i18n=\"s1P2\">\n            GameVault là phần mềm miễn phí, không thu phí thuê bao, không chứa quảng cáo và không thực hiện giao dịch thanh toán tiền thật. Bằng việc cài đặt hoặc sử dụng Dịch vụ, bạn đồng ý tuân thủ các Điều khoản này và Chính sách bảo mật của chúng tôi.\n          </p>\n        </section>\n\n        <!-- Section 2 -->\n        <section id=\"t2\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s2Title\">2. Tài khoản Google, Chế độ Offline &amp; Quyền tự xóa tài khoản</h2>\n          <ul class=\"list-disc pl-6 space-y-2\">\n            <li data-i18n=\"s2L1\"><strong>Không bắt buộc đăng nhập:</strong> Bạn có thể dùng GameVault hoàn toàn ngoại tuyến để quản lý thư viện và đếm giờ chơi cục bộ trên PC mà không cần tài khoản Google.</li>\n            <li data-i18n-html=\"s2L2\"><strong>Khi đăng nhập Google:</strong> Bạn sử dụng tài khoản Google hợp lệ của mình để đồng bộ thư viện, đăng bài cộng đồng, đánh giá game và (trên app Desktop) tùy chọn sao lưu file save/ảnh chụp lên Google Drive cá nhân thông qua quyền giới hạn <code>drive.file</code> và <code>drive.appdata</code>. Bạn chịu trách nhiệm bảo mật thiết bị và tài khoản Google của mình.</li>\n            <li data-i18n-html=\"s2L3\"><strong>Quyền tự xóa tài khoản bất kỳ lúc nào:</strong> Bạn có quyền chấm dứt sử dụng và <strong>xóa vĩnh viễn tài khoản cùng toàn bộ dữ liệu trên máy chủ</strong> bất kỳ lúc nào trực tiếp tại <a href=\"/dashboard?tab=profile#delete-account\" class=\"text-[#ff6b7d] hover:text-[#ff8594] font-semibold underline\">Hồ sơ &amp; Xóa tài khoản</a> (hoặc gửi yêu cầu về <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">son62320@gmail.com</a>). Chi tiết dữ liệu được xóa xem tại <a href=\"/privacy#rights-deletion\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">Chính sách bảo mật</a>.</li>\n          </ul>\n        </section>\n\n        <!-- Section 3 -->\n        <section id=\"t3\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s3Title\">3. Cơ chế hoạt động thực tế trên Windows</h2>\n          <p class=\"mb-2.5 text-slate-400 text-sm\" data-i18n=\"s3Intro\">Để minh bạch kỹ thuật, bạn cần biết rõ các tác vụ GameVault thực hiện trên Windows khi bạn cho phép:</p>\n          <ul class=\"list-disc pl-6 space-y-2\">\n            <li data-i18n-html=\"s3L1\"><strong>Nhận diện game &amp; giờ chơi:</strong> Ứng dụng dùng Win32 API (<code>user32.dll</code>, <code>kernel32.dll</code>) để nhận diện cửa sổ game đang chạy và quét danh sách game cài sẵn từ launcher (Steam, Epic, GOG, Riot, Xbox). Đường dẫn ổ đĩa cục bộ không được gửi lên máy chủ.</li>\n            <li data-i18n=\"s3L2\"><strong>Khởi động cùng Windows:</strong> Mặc định sau khi cài đặt, app có thể đăng ký shortcut tự khởi động ở chế độ ẩn khay hệ thống (<code>--hidden</code>) để tự đếm giờ chơi; bạn có thể bật/tắt tùy chọn này bất cứ lúc nào trong <em>Cài đặt</em>.</li>\n            <li data-i18n-html=\"s3L3\"><strong>Đo FPS tùy chọn (PresentMon):</strong> Nếu bạn đồng ý qua hộp thoại UAC của Windows, app sẽ tải công cụ mã nguồn mở <strong>Intel PresentMon</strong> từ GitHub Releases và tạo tác vụ <code>GameVaultFPS</code>. Bạn có thể tắt đo FPS hoặc tắt chia sẻ FPS công khai bất cứ lúc nào trong <em>Cài đặt</em>.</li>\n            <li data-i18n=\"s3L4\"><strong>Sao lưu &amp; Cập nhật:</strong> Save game và ảnh chụp (phím nóng <code>F6</code> hoặc thư mục NVIDIA/AMD/Xbox) sao lưu lên Google Drive của bạn hoặc S3/R2 do bạn tự cấu hình. App tự động kiểm tra bản phát hành mới trên GitHub Releases của dự án.</li>\n          </ul>\n        </section>\n\n        <!-- Section 4 -->\n        <section id=\"t4\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s4Title\">4. Nội dung người dùng &amp; Quy tắc sử dụng hợp lệ</h2>\n          <p class=\"mb-2.5\" data-i18n=\"s4Intro\">\n            Bạn giữ toàn bộ quyền sở hữu đối với bài viết, đánh giá và ảnh chụp mà bạn đăng tải lên Cộng đồng GameVault, đồng thời cấp cho GameVault quyền lưu trữ và hiển thị nội dung đó trong Dịch vụ cho đến khi bạn xóa nội dung hoặc xóa tài khoản. Bạn cam kết <strong>không</strong> thực hiện:\n          </p>\n          <ul class=\"list-disc pl-6 space-y-1.5\">\n            <li data-i18n=\"s4L1\">Đăng tải nội dung vi phạm pháp luật Việt Nam, kích động thù hận, quấy rối, lăng mạ, khiêu dâm, vi phạm bản quyền hoặc chứa mã độc.</li>\n            <li data-i18n=\"s4L2\">Gian lận, thao túng giả mạo giờ chơi, đánh giá, lượt thích hoặc thứ hạng bảng xếp hạng cộng đồng.</li>\n            <li data-i18n=\"s4L3\">Tấn công từ chối dịch vụ, vượt giới hạn tần suất (rate limit), dò quét lỗ hổng hoặc dùng bot spam bình luận/bài viết/tải ảnh.</li>\n            <li data-i18n=\"s4L4\">Mạo danh người dùng khác hoặc đội ngũ phát triển GameVault.</li>\n          </ul>\n          <p class=\"mt-2.5 text-slate-400 text-sm\" data-i18n=\"s4Mod\">\n            Chúng tôi có quyền ẩn hoặc gỡ bỏ nội dung vi phạm theo báo cáo cộng đồng và tạm ngưng quyền tương tác cộng đồng của tài khoản vi phạm.\n          </p>\n        </section>\n\n        <!-- Section 5 -->\n        <section id=\"t5\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s5Title\">5. Điểm thưởng &amp; Vật phẩm ảo (GameVault Shop)</h2>\n          <p data-i18n=\"s5P1\">\n            Điểm thưởng và vật phẩm trang trí hồ sơ (khung, ảnh đại diện, banner, hiệu ứng tên) kiếm được thông qua thời gian chơi game và hoạt động cộng đồng chỉ là tính năng giải trí nội bộ trong GameVault. Chúng <strong>không có giá trị quy đổi ra tiền mặt</strong>, không thể mua bán, trao đổi hoặc chuyển nhượng cho tài khoản khác, và sẽ bị xóa vĩnh viễn khi tài khoản bị xóa.\n          </p>\n        </section>\n\n        <!-- Section 6 -->\n        <section id=\"t6\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s6Title\">6. Quyền sở hữu trí tuệ &amp; Nhãn hiệu bên thứ ba</h2>\n          <p data-i18n=\"s6P1\">\n            Mã nguồn, giao diện và thương hiệu GameVault thuộc quyền sở hữu của Đội ngũ phát triển GameVault.\n          </p>\n          <p class=\"mt-2 text-slate-400 text-sm\" data-i18n=\"s6P2\">\n            Tên game, ảnh bìa và nhãn hiệu bên thứ ba hiển thị trong ứng dụng thuộc về các nhà phát hành/chủ sở hữu tương ứng. GameVault là dự án độc lập và không liên kết chính thức với Valve/Steam, Epic Games, GOG, Riot Games, Microsoft/Xbox, Intel, NVIDIA, AMD, IGDB, Discord, Google hay Cloudflare.\n          </p>\n        </section>\n\n        <!-- Section 7 -->\n        <section id=\"t7\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s7Title\">7. Chấm dứt dịch vụ, Miễn trừ &amp; Giới hạn trách nhiệm</h2>\n          <ul class=\"list-disc pl-6 space-y-2\">\n            <li data-i18n=\"s7L1\"><strong>Chấm dứt:</strong> Bạn có thể tự xóa tài khoản và ngừng dùng Dịch vụ bất kỳ lúc nào. Chúng tôi có quyền tạm ngưng hoặc khóa quyền truy cập máy chủ đối với tài khoản vi phạm nghiêm trọng Điều khoản (không ảnh hưởng đến dữ liệu cục bộ đã lưu trên PC của bạn).</li>\n            <li data-i18n=\"s7L2\"><strong>Nguyên trạng (AS-IS):</strong> Dịch vụ miễn phí được cung cấp trên cơ sở \"NGUYÊN TRẠNG\" và \"THEO KHẢ NĂNG SẴN CÓ\" (vận hành trên hạ tầng đám mây có giới hạn tài nguyên). Chúng tôi không bảo đảm Dịch vụ không bao giờ gián đoạn.</li>\n            <li data-i18n=\"s7L3\"><strong>Trách nhiệm sao lưu:</strong> Người dùng nên giữ bản sao lưu độc lập cho các tệp save game quan trọng. Trong phạm vi tối đa pháp luật Việt Nam cho phép, Đội ngũ phát triển GameVault không chịu trách nhiệm đối với thiệt hại gián tiếp hoặc mất dữ liệu ngoài tầm kiểm soát phát sinh từ việc sử dụng phần mềm miễn phí này.</li>\n          </ul>\n        </section>\n\n        <!-- Section 8 -->\n        <section id=\"t8\" class=\"p-6 rounded-2xl gv-card scroll-mt-24\">\n          <h2 class=\"text-xl font-bold text-white mb-3\" data-i18n=\"s8Title\">8. Luật áp dụng, Thay đổi điều khoản &amp; Liên hệ</h2>\n          <p data-i18n=\"s8P1\">\n            Các Điều khoản này được giải thích và điều chỉnh theo pháp luật nước Cộng hòa Xã hội Chủ nghĩa Việt Nam, mà không làm mất đi các quyền lợi bắt buộc của người tiêu dùng theo luật nơi bạn cư trú. Mọi tranh chấp phát sinh sẽ được ưu tiên giải quyết thông qua thương lượng thiện chí trước khi đưa ra cơ quan có thẩm quyền.\n          </p>\n          <p class=\"mt-2.5 text-slate-400 text-sm\" data-i18n=\"s8P2\">\n            Chúng tôi có thể cập nhật Điều khoản này để phản ánh thay đổi thực tế của ứng dụng hoặc quy định pháp luật và sẽ cập nhật ngày hiệu lực ở đầu trang.\n          </p>\n          <div class=\"mt-4 p-4 rounded-xl bg-[#191d28] border border-white/[0.08] text-sm\">\n            <p class=\"text-white font-semibold\" data-i18n=\"s8Team\">Đội ngũ phát triển GameVault</p>\n            <p class=\"text-slate-400 mt-1\">Email: <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">son62320@gmail.com</a></p>\n            <p class=\"text-slate-400\">Website: <a href=\"https://gametracking.id.vn\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">https://gametracking.id.vn</a></p>\n          </div>\n        </section>\n\n      </div>\n\n      <div class=\"mt-10 pt-6 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4\">\n        <a href=\"/privacy\" class=\"inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-200 text-sm font-semibold transition-all\" data-i18n=\"goPrivacy\">\n          ← Xem Chính sách bảo mật\n        </a>\n        <a href=\"/dashboard?tab=profile#delete-account\" class=\"text-sm text-[#ff6b7d] hover:text-[#ff8594] font-semibold transition-colors\" data-i18n=\"goDelete\">\n          Hồ sơ &amp; Xóa tài khoản →\n        </a>\n      </div>\n    </div>\n  </main>\n\n  <!-- Footer -->\n  <footer class=\"border-t border-white/[0.06] bg-[#0c0e13] py-8 text-slate-500 text-xs sm:text-sm\">\n    <div class=\"max-w-6xl mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-4\">\n      <div data-i18n=\"footerCopy\">© 2026 GameVault. Lưu giữ kỷ niệm &amp; thời gian chơi game bền vững.</div>\n      <div class=\"flex flex-wrap items-center justify-center gap-x-5 gap-y-2\">\n        <a href=\"/\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navHome\">Trang chủ</a>\n        <a href=\"/downloads/latest\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navDownload\">Tải về</a>\n        <a href=\"/dashboard?tab=profile#delete-account\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"footerAccount\">Hồ sơ &amp; Xóa tài khoản</a>\n        <a href=\"/community/\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navCommunity\">Cộng đồng ↗</a>\n        <a href=\"/privacy\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"navPrivacy\">Bảo mật</a>\n        <a href=\"/terms\" class=\"text-slate-300 transition-colors\" data-i18n=\"navTerms\">Điều khoản</a>\n        <a href=\"mailto:son62320@gmail.com\" class=\"hover:text-slate-300 transition-colors\" data-i18n=\"footerContact\">Liên hệ</a>\n      </div>\n    </div>\n  </footer>\n\n  <script>\n    const enDict = {\n      docTitle: 'Terms of Service - GameVault',\n      navHome: 'Home',\n      navCommunity: 'Community ↗',\n      navProfileShort: 'Profile',\n      navPrivacy: 'Privacy',\n      navTerms: 'Terms',\n      navLogin: 'Sign in / Profile',\n      navDownload: 'Download',\n      backPrev: 'Go back',\n      docBadge: 'Legal Document · Feature Transparency',\n      pageTitle: 'Terms of Service',\n      effectiveDate: 'Effective Date: December 5, 2026 | Last Updated: December 5, 2026',\n      tocTitle: 'Quick Contents',\n      toc1: '1. Scope & Acceptance',\n      toc2: '2. Accounts & Self-Deletion',\n      toc3: '3. Windows Behavior',\n      toc4: '4. Content & Community Rules',\n      toc5: '5. Virtual Shop & Points',\n      toc6: '6. Intellectual Property',\n      toc7: '7. Termination & Disclaimers',\n      toc8: '8. Governing Law & Contact',\n      s1Title: '1. Agreement to Terms & Service Scope',\n      s1P1: 'These Terms of Service govern your use of the free <strong>GameVault Desktop</strong> Windows application, <a href=\"https://gametracking.id.vn\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">https://gametracking.id.vn</a>, and the associated sync and Community services (collectively, the <strong>\"Service\"</strong>), operated by the <strong>GameVault Development Team</strong>.',\n      s1P2: 'GameVault is free software with no subscriptions, no advertisements, and no real-money payments. By installing or using the Service, you agree to these Terms and our Privacy Policy.',\n      s2Title: '2. Google Accounts, Offline Mode & Right to Delete Account',\n      s2L1: 'No account required: You may use GameVault completely offline to manage your library and track playtime locally on your PC without signing in with Google.',\n      s2L2: '<strong>When signing in with Google:</strong> You use your own Google Account for cloud sync, community posting/reviews, and (on Desktop) optional backups of game saves and screenshots to your own Google Drive via scoped <code>drive.file</code> and <code>drive.appdata</code> permissions. You are responsible for securing your device and account.',\n      s2L3: '<strong>Right to permanently delete your account anytime:</strong> You may stop using the Service and <strong>permanently delete your account and all server-side data</strong> anytime directly from <a href=\"/dashboard?tab=profile#delete-account\" class=\"text-[#ff6b7d] hover:text-[#ff8594] font-semibold underline\">Profile &amp; Account Deletion</a> (or by emailing <a href=\"mailto:son62320@gmail.com\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">son62320@gmail.com</a>). See our <a href=\"/privacy#rights-deletion\" class=\"text-[#ff6b7d] hover:text-[#ff8594] underline\">Privacy Policy</a> for exact deletion details.',\n      s3Title: '3. Actual Windows Application Behavior',\n      s3Intro: 'For technical transparency, here is how GameVault operates on Windows when enabled by you:',\n      s3L1: '<strong>Game &amp; playtime detection:</strong> Uses Win32 APIs (<code>user32.dll</code>, <code>kernel32.dll</code>) to detect running games and scans installed game manifests from launchers (Steam, Epic, GOG, Riot, Xbox). Local disk paths are never uploaded.',\n      s3L2: 'Windows auto-start: By default after install, the app may register a startup shortcut (--hidden tray mode) for automatic playtime tracking; you can toggle this off anytime in Settings.',\n      s3L3: '<strong>Optional FPS capture (PresentMon):</strong> If authorized by you via Windows UAC, the app downloads open-source <strong>Intel PresentMon</strong> from GitHub Releases and creates the <code>GameVaultFPS</code> scheduled task. Both FPS capture and public FPS sharing can be disabled anytime in <em>Settings</em>.',\n      s3L4: 'Backups & Updates: Saves and screenshots (F6 hotkey or NVIDIA/AMD/Xbox folders) back up only to your Google Drive or a custom S3/R2 bucket you configure. The app checks GitHub Releases for software updates.',\n      s4Title: '4. User Content & Acceptable Use',\n      s4Intro: 'You retain full ownership of posts, reviews, and screenshots you publish to the GameVault Community, and grant us a limited license to host and display them within the Service until you delete them or delete your account. You agree NOT to:',\n      s4L1: 'Post content violating Vietnamese law, or any harassing, abusive, hateful, obscene, copyright-infringing, or malicious content.',\n      s4L2: 'Fraudulently manipulate playtime statistics, ratings, likes, or community leaderboard standings.',\n      s4L3: 'Launch denial-of-service attacks, bypass rate limits, probe vulnerabilities, or use bots to spam posts, comments, or uploads.',\n      s4L4: 'Impersonate other users or the GameVault developers.',\n      s4Mod: 'We may hide or remove reported violating content and suspend community privileges for accounts that breach these rules.',\n      s5Title: '5. Virtual Shop Points & Cosmetics',\n      s5P1: 'Reward points and profile cosmetics (frames, avatars, banners, name styles) earned from gameplay or community activity are purely non-monetary in-app features. They have zero cash value, cannot be traded or transferred between accounts, and are permanently removed upon account deletion.',\n      s6Title: '6. Intellectual Property & Third-Party Trademarks',\n      s6P1: 'The GameVault software, UI design, and branding are owned by the GameVault Development Team.',\n      s6P2: 'Third-party game titles, cover art, and trademarks displayed in GameVault belong to their respective publishers and owners. GameVault is an independent project and is not officially affiliated with Valve/Steam, Epic Games, GOG, Riot Games, Microsoft/Xbox, Intel, NVIDIA, AMD, IGDB, Discord, Google, or Cloudflare.',\n      s7Title: '7. Termination, Disclaimers & Limitation of Liability',\n      s7L1: 'Termination: You may delete your account and stop using the Service at any time. We may suspend or terminate server access for severe violations of these Terms (without affecting data stored locally on your PC).',\n      s7L2: 'AS-IS Warranty Disclaimer: This free Service is provided \"AS-IS\" and \"AS-AVAILABLE\" on resource-bounded cloud infrastructure. We do not warrant uninterrupted or error-free availability.',\n      s7L3: 'Backup Responsibility: You should maintain independent backups of critical game save files. To the maximum extent permitted by Vietnamese law, GameVault and its developers are not liable for indirect, incidental, or consequential damages arising from your use of the free software.',\n      s8Title: '8. Governing Law, Changes & Contact',\n      s8P1: 'These Terms are governed by the laws of the Socialist Republic of Vietnam, without depriving you of mandatory consumer protections in your jurisdiction. Any dispute shall first be addressed through good-faith negotiation.',\n      s8P2: 'We may revise these Terms to reflect software or legal updates and will update the Effective Date at the top of this page.',\n      s8Team: 'GameVault Development Team',\n      goPrivacy: '← View Privacy Policy',\n      goDelete: 'Profile & Account Deletion →',\n      footerCopy: '© 2026 GameVault. Permanent Playtime & Gaming Memories.',\n      footerAccount: 'Profile & Delete Account',\n      footerContact: 'Contact'\n    };\n\n    const viTitle = document.title;\n    let currentLang = localStorage.getItem('gamevault.web.lang') === 'en' ? 'en' : 'vi';\n\n    const LS_DASH_TOKEN = 'gv_dash_session_token';\n    const LS_ADMIN_TOKEN = 'gv_admin_session_token';\n    const LS_USER_CACHE = 'gv_web_user_cache';\n\n    function escAuth(s) {\n      return String(s ?? '').replace(/[&<>\"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n    }\n\n    function decodeJwtPayload(token) {\n      if (!token || typeof token !== 'string') return null;\n      const parts = token.split('.');\n      if (parts.length !== 3) return null;\n      try {\n        let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');\n        while (b64.length % 4) b64 += '=';\n        const bin = atob(b64);\n        const bytes = new Uint8Array(bin.length);\n        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);\n        const p = JSON.parse(new TextDecoder().decode(bytes));\n        if (!p || typeof p.uid !== 'string' || !p.uid.trim()) return null;\n        if (!Number.isSafeInteger(p.exp) || p.exp <= Math.floor(Date.now() / 1000)) return null;\n        return p;\n      } catch {\n        return null;\n      }\n    }\n\n    function readWebSession() {\n      const d = localStorage.getItem(LS_DASH_TOKEN);\n      const a = localStorage.getItem(LS_ADMIN_TOKEN);\n      const raw = d || a;\n      if (!raw) return null;\n      const payload = decodeJwtPayload(raw);\n      if (!payload) {\n        localStorage.removeItem(LS_DASH_TOKEN);\n        localStorage.removeItem(LS_ADMIN_TOKEN);\n        localStorage.removeItem(LS_USER_CACHE);\n        return null;\n      }\n      if (!d) localStorage.setItem(LS_DASH_TOKEN, raw);\n      if (!a) localStorage.setItem(LS_ADMIN_TOKEN, raw);\n      let cache = null;\n      try {\n        const parsed = JSON.parse(localStorage.getItem(LS_USER_CACHE) || 'null');\n        if (parsed && (!parsed.uid || parsed.uid === payload.uid)) cache = parsed;\n      } catch {}\n      const displayName = cache?.displayName || payload.displayName || payload.email || 'GameVault User';\n      return {\n        uid: payload.uid,\n        email: cache?.email || payload.email || '',\n        displayName,\n        avatarUrl: cache?.avatarUrl || '',\n        isAdmin: Boolean(cache?.isAdmin),\n      };\n    }\n\n    function gvWebSignOut() {\n      localStorage.removeItem(LS_DASH_TOKEN);\n      localStorage.removeItem(LS_ADMIN_TOKEN);\n      localStorage.removeItem(LS_USER_CACHE);\n      syncHeaderAuth();\n    }\n\n    function syncHeaderAuth() {\n      const user = readWebSession();\n      const slot = document.getElementById('nav-auth-slot');\n      const mobileLink = document.getElementById('nav-auth-mobile');\n      const isEn = currentLang === 'en';\n      if (slot) {\n        if (user) {\n          const initial = escAuth((user.displayName || 'G').trim().charAt(0).toUpperCase() || 'G');\n          const safeAvatar = user.avatarUrl && (user.avatarUrl.startsWith('https://') || user.avatarUrl.startsWith('/'))\n            ? '<img src=\"' + escAuth(user.avatarUrl) + '\" alt=\"\" class=\"w-5 h-5 rounded-full object-cover border border-[#ff2a44]/60 shrink-0\">'\n            : '<span class=\"w-5 h-5 rounded-full bg-[#ff2a44]/25 text-[#ff8594] text-[10px] font-bold inline-flex items-center justify-center shrink-0\">' + initial + '</span>';\n          const adminHtml = user.isAdmin\n            ? '<a href=\"/admin/\" class=\"px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold transition-all\">Admin</a>'\n            : '';\n          slot.innerHTML =\n            '<a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-[#191d28] hover:bg-[#222736] text-white text-xs font-semibold transition-all max-w-[190px]\" title=\"' + escAuth(user.email || user.displayName) + '\">' +\n              safeAvatar +\n              '<span class=\"truncate\">' + escAuth(user.displayName) + '</span>' +\n            '</a>' +\n            adminHtml +\n            '<button type=\"button\" onclick=\"gvWebSignOut()\" class=\"px-2.5 py-1.5 rounded-lg border border-white/10 bg-[#13161f] hover:bg-[#222736] text-slate-300 text-xs font-semibold transition-all cursor-pointer\">' +\n              (isEn ? 'Sign out' : 'Đăng xuất') +\n            '</button>';\n        } else {\n          slot.innerHTML =\n            '<a href=\"/dashboard?tab=profile\" class=\"inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all\">' +\n              '<span>' + (isEn ? 'Sign in / Profile' : 'Đăng nhập / Hồ sơ') + '</span>' +\n            '</a>';\n        }\n      }\n      if (mobileLink) {\n        mobileLink.textContent = user ? user.displayName : (isEn ? 'Profile' : 'Hồ sơ');\n      }\n    }\n\n    function setLang(lang) {\n      currentLang = lang;\n      localStorage.setItem('gamevault.web.lang', lang);\n      document.documentElement.lang = lang;\n      document.title = lang === 'en' ? enDict.docTitle : viTitle;\n      document.querySelectorAll('[data-i18n]').forEach((el) => {\n        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.textContent;\n        const key = el.getAttribute('data-i18n');\n        el.textContent = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;\n      });\n      document.querySelectorAll('[data-i18n-html]').forEach((el) => {\n        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.innerHTML;\n        const key = el.getAttribute('data-i18n-html');\n        el.innerHTML = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;\n      });\n      const viBtn = document.getElementById('btn-lang-vi');\n      const enBtn = document.getElementById('btn-lang-en');\n      if (lang === 'vi') {\n        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';\n        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';\n      } else {\n        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';\n        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';\n      }\n      syncHeaderAuth();\n    }\n\n    window.addEventListener('pageshow', syncHeaderAuth);\n    window.addEventListener('storage', (e) => {\n      if (!e.key || e.key === LS_DASH_TOKEN || e.key === LS_ADMIN_TOKEN || e.key === LS_USER_CACHE) {\n        syncHeaderAuth();\n      }\n    });\n\n    setLang(currentLang);\n  </script>\n</body>\n</html>\n";
const LANDING_REBUILD = "<template id=\"gv-rebuild-controls\">\n  <div class=\"gv-swarm-root\" role=\"region\" aria-label=\"Hiệu ứng dựng trang\">\n    <div class=\"gv-swarm-ruler-h\" aria-hidden=\"true\"></div>\n    <div class=\"gv-swarm-ruler-v\" aria-hidden=\"true\"></div>\n    <div class=\"gv-swarm-stage\" aria-hidden=\"true\"></div>\n    <div class=\"gv-swarm-hud-sensor\" aria-hidden=\"true\"></div>\n    <div class=\"gv-swarm-hud\" role=\"toolbar\" aria-label=\"Swarm controls\">\n      <div class=\"gv-swarm-avatars\" aria-hidden=\"true\">\n        <span style=\"background:#3b82f6\">H</span>\n        <span style=\"background:#f59e0b\">L</span>\n        <span style=\"background:#14b8a6\">T</span>\n        <span style=\"background:#ef4444\">C</span>\n        <span style=\"background:#a855f7\">M</span>\n      </div>\n      <span class=\"gv-swarm-agents\"><strong class=\"gv-swarm-agents-num\">10</strong> <span class=\"gv-swarm-agents-word\">agents</span></span>\n      <span class=\"gv-swarm-layers\"><strong class=\"gv-swarm-done\">0</strong> / <span class=\"gv-swarm-total\">0</span> <span class=\"gv-swarm-layers-word\">layers</span></span>\n      <div class=\"gv-swarm-progress\" aria-hidden=\"true\">\n        <div class=\"gv-swarm-progress-fill\"><i class=\"gv-swarm-progress-dot\"></i></div>\n      </div>\n      <button type=\"button\" class=\"gv-swarm-btn gv-swarm-tour is-active\" aria-pressed=\"true\">Tour</button>\n      <button type=\"button\" class=\"gv-swarm-btn gv-swarm-speed\">1×</button>\n      <button type=\"button\" class=\"gv-swarm-btn gv-swarm-sound\" aria-pressed=\"true\" title=\"Sound (M)\">🔊</button>\n      <button type=\"button\" class=\"gv-swarm-btn gv-swarm-hide\" title=\"Hide toolbar (H)\">Hide</button>\n      <button type=\"button\" class=\"gv-swarm-btn gv-swarm-close\" aria-label=\"Đóng\">×</button>\n    </div>\n  </div>\n</template>\n<style>\n  .gv-rebuild-pending {\n    opacity: 0 !important;\n    transition: none !important;\n  }\n  .gv-swarm-root {\n    position: fixed;\n    inset: 0;\n    z-index: 9999;\n    pointer-events: none;\n    overflow: hidden;\n  }\n  .gv-swarm-stage {\n    position: absolute;\n    inset: 0;\n    overflow: hidden;\n  }\n  .gv-swarm-ruler-h,\n  .gv-swarm-ruler-v {\n    position: fixed;\n    background: rgba(16, 18, 24, 0.88);\n    border-color: rgba(255, 255, 255, 0.1);\n    pointer-events: none;\n    z-index: 5;\n    transition: transform 280ms cubic-bezier(0.16, 1, 0.3, 1), opacity 240ms ease;\n    opacity: 0.9;\n  }\n  .gv-swarm-ruler-h {\n    top: 0;\n    left: 18px;\n    right: 0;\n    height: 18px;\n    border-bottom-width: 1px;\n    border-bottom-style: solid;\n    background-image:\n      repeating-linear-gradient(90deg, rgba(148, 163, 184, 0.35) 0 1px, transparent 1px 10px),\n      repeating-linear-gradient(90deg, rgba(148, 163, 184, 0.65) 0 1px, transparent 1px 50px);\n    background-size: 100% 5px, 100% 10px;\n    background-position: bottom left;\n    background-repeat: repeat-x;\n    transform: translateY(-100%);\n  }\n  .gv-swarm-ruler-v {\n    top: 18px;\n    left: 0;\n    bottom: 0;\n    width: 18px;\n    border-right-width: 1px;\n    border-right-style: solid;\n    background-image:\n      repeating-linear-gradient(180deg, rgba(148, 163, 184, 0.35) 0 1px, transparent 1px 10px),\n      repeating-linear-gradient(180deg, rgba(148, 163, 184, 0.65) 0 1px, transparent 1px 50px);\n    background-size: 5px 100%, 10px 100%;\n    background-position: top right;\n    background-repeat: repeat-y;\n    transform: translateX(-100%);\n  }\n  .gv-swarm-root.is-rulers-on .gv-swarm-ruler-h,\n  .gv-swarm-root.is-rulers-on .gv-swarm-ruler-v {\n    transform: translate(0, 0);\n  }\n  .gv-swarm-hud-sensor {\n    position: fixed;\n    left: 0;\n    right: 0;\n    bottom: 0;\n    height: 54px;\n    pointer-events: none;\n    z-index: 6;\n  }\n  .gv-swarm-root.is-hud-hidden .gv-swarm-hud-sensor {\n    pointer-events: auto;\n  }\n  .gv-swarm-hud {\n    position: fixed;\n    left: 50%;\n    bottom: max(1.15rem, env(safe-area-inset-bottom));\n    transform: translateX(-50%);\n    max-width: calc(100vw - 24px);\n    display: inline-flex;\n    align-items: center;\n    gap: 0.55rem;\n    padding: 0.4rem 0.6rem 0.4rem 0.55rem;\n    border-radius: 999px;\n    background: rgba(24, 26, 32, 0.94);\n    backdrop-filter: blur(14px);\n    border: 1px solid rgba(255, 255, 255, 0.12);\n    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.62);\n    pointer-events: auto;\n    font-family: Inter, system-ui, -apple-system, sans-serif;\n    font-size: 12px;\n    color: #e2e8f0;\n    white-space: nowrap;\n    z-index: 7;\n    transition: opacity 220ms ease, transform 220ms ease;\n  }\n  .gv-swarm-hud.is-hiding,\n  .gv-swarm-root.is-hud-hidden .gv-swarm-hud {\n    opacity: 0;\n    transform: translate(-50%, 14px);\n    pointer-events: none;\n  }\n  .gv-swarm-avatars {\n    display: inline-flex;\n    align-items: center;\n    flex-shrink: 0;\n  }\n  .gv-swarm-avatars span {\n    width: 20px;\n    height: 20px;\n    border-radius: 999px;\n    display: inline-grid;\n    place-items: center;\n    font-size: 10px;\n    font-weight: 800;\n    color: #ffffff;\n    border: 1.5px solid #181a20;\n    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);\n  }\n  .gv-swarm-avatars span + span {\n    margin-left: -6px;\n  }\n  .gv-swarm-agents,\n  .gv-swarm-layers {\n    font-size: 12px;\n    font-weight: 500;\n    color: #94a3b8;\n    font-variant-numeric: tabular-nums;\n  }\n  .gv-swarm-agents strong,\n  .gv-swarm-layers strong {\n    color: #f8fafc;\n    font-weight: 700;\n  }\n  .gv-swarm-progress {\n    position: relative;\n    width: 68px;\n    height: 4px;\n    border-radius: 999px;\n    background: rgba(255, 255, 255, 0.12);\n    overflow: visible;\n    flex-shrink: 0;\n  }\n  .gv-swarm-progress-fill {\n    position: relative;\n    width: 0%;\n    height: 100%;\n    border-radius: 999px;\n    background: linear-gradient(90deg, #38bdf8, #ff4d6d);\n    transition: width 90ms linear;\n  }\n  .gv-swarm-progress-dot {\n    position: absolute;\n    right: -3px;\n    top: 50%;\n    width: 7px;\n    height: 7px;\n    border-radius: 999px;\n    transform: translateY(-50%);\n    background: #38bdf8;\n    box-shadow: 0 0 8px #38bdf8;\n  }\n  .gv-swarm-btn {\n    border: 0;\n    background: transparent;\n    color: #94a3b8;\n    font: 700 12px/1 Inter, system-ui, sans-serif;\n    padding: 0.3rem 0.45rem;\n    border-radius: 999px;\n    cursor: pointer;\n    transition: color 140ms ease, background-color 140ms ease;\n    flex-shrink: 0;\n  }\n  .gv-swarm-btn:hover {\n    color: #ffffff;\n    background: rgba(255, 255, 255, 0.08);\n  }\n  .gv-swarm-btn.is-active {\n    color: #ffffff;\n    background: rgba(255, 255, 255, 0.12);\n  }\n  .gv-swarm-btn:focus-visible {\n    outline: 2px solid #ff6b7d;\n    outline-offset: 2px;\n  }\n  .gv-swarm-speed {\n    min-width: 28px;\n    color: #f1f5f9;\n    font-variant-numeric: tabular-nums;\n  }\n  .gv-swarm-sound {\n    font-size: 11px;\n    color: #cbd5e1;\n  }\n  .gv-swarm-close {\n    width: 24px;\n    height: 24px;\n    padding: 0;\n    display: inline-grid;\n    place-items: center;\n    font-size: 16px;\n    line-height: 1;\n    color: #cbd5e1;\n  }\n  .gv-swarm-cursor {\n    position: absolute;\n    top: 0;\n    left: 0;\n    will-change: transform, opacity;\n    transform-origin: 2px 2px;\n    filter: drop-shadow(0 3px 8px rgba(0, 0, 0, 0.55));\n    z-index: 4;\n  }\n  .gv-swarm-cursor-tag {\n    position: absolute;\n    left: 14px;\n    top: 15px;\n    padding: 2px 6px;\n    border-radius: 5px;\n    font: 700 10px/1.25 Inter, system-ui, sans-serif;\n    letter-spacing: 0.01em;\n    color: #0b0d12;\n    white-space: nowrap;\n    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);\n  }\n  .gv-swarm-box {\n    position: absolute;\n    border: 1.5px solid currentColor;\n    border-radius: 10px;\n    background: color-mix(in srgb, currentColor 7%, transparent);\n    box-sizing: border-box;\n    z-index: 2;\n  }\n  .gv-swarm-box.is-media {\n    background:\n      linear-gradient(120deg, rgba(255, 255, 255, 0.02) 30%, rgba(255, 255, 255, 0.08) 50%, rgba(255, 255, 255, 0.02) 70%),\n      color-mix(in srgb, currentColor 6%, rgba(19, 22, 31, 0.65));\n    background-size: 200% 100%;\n    animation: gvSwarmShimmer 1.1s linear infinite;\n  }\n  @keyframes gvSwarmShimmer {\n    0% { background-position: 100% 0; }\n    100% { background-position: -100% 0; }\n  }\n  .gv-swarm-handle {\n    position: absolute;\n    width: 6px;\n    height: 6px;\n    background: #ffffff;\n    border: 1.5px solid currentColor;\n    border-radius: 1px;\n  }\n  .gv-swarm-handle.tl { top: -4px; left: -4px; }\n  .gv-swarm-handle.tr { top: -4px; right: -4px; }\n  .gv-swarm-handle.bl { bottom: -4px; left: -4px; }\n  .gv-swarm-handle.br { bottom: -4px; right: -4px; }\n  .gv-swarm-dims {\n    position: absolute;\n    left: 6px;\n    bottom: -20px;\n    padding: 1px 5px;\n    border-radius: 4px;\n    font: 700 10px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace;\n    color: #0b0d12;\n    background: currentColor;\n    white-space: nowrap;\n  }\n  .gv-swarm-dims span {\n    color: #0b0d12;\n  }\n  .gv-swarm-caret {\n    position: absolute;\n    width: 2px;\n    border-radius: 2px;\n    background: currentColor;\n    box-shadow: 0 0 8px currentColor;\n    z-index: 3;\n  }\n  .gv-swarm-guide {\n    position: absolute;\n    pointer-events: none;\n    z-index: 1;\n  }\n  .gv-swarm-guide.v {\n    top: 0;\n    bottom: 0;\n    width: 1px;\n    border-left: 1px dashed rgba(255, 77, 109, 0.65);\n  }\n  .gv-swarm-guide.h {\n    left: 0;\n    right: 0;\n    height: 1px;\n    border-top: 1px dashed rgba(255, 77, 109, 0.65);\n  }\n  .gv-swarm-gap-pill {\n    position: absolute;\n    padding: 1px 5px;\n    border-radius: 4px;\n    background: #ff2a44;\n    color: #ffffff;\n    font: 700 10px/1.25 ui-monospace, SFMono-Regular, Menlo, monospace;\n    white-space: nowrap;\n    transform: translate(-50%, -50%);\n    z-index: 3;\n  }\n  @media (max-width: 640px) {\n    .gv-swarm-cursor-tag,\n    .gv-swarm-ruler-h,\n    .gv-swarm-ruler-v,\n    .gv-swarm-agents-word,\n    .gv-swarm-hide { display: none; }\n    .gv-swarm-hud { gap: 0.4rem; padding: 0.34rem 0.48rem; font-size: 11px; }\n    .gv-swarm-avatars span:nth-child(n+4) { display: none; }\n    .gv-swarm-progress { width: 38px; }\n  }\n</style>\n<script>\n  (() => {\n    if (window.__gvSwarmRebuildLoaded) return;\n    window.__gvSwarmRebuildLoaded = true;\n\n    const hero = document.querySelector('main > section');\n    const header = document.querySelector('body > header');\n    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');\n    const navType = performance.getEntriesByType?.('navigation')?.[0]?.type;\n    const isBackForward = navType === 'back_forward';\n    const isSameOriginNav = Boolean(document.referrer && document.referrer.startsWith(location.origin + '/'));\n    let alreadySeen = false;\n    try {\n      alreadySeen = sessionStorage.getItem('gv_landing_rebuild_seen') === '1';\n    } catch {}\n    if (!hero || !header || !Element.prototype.animate || motion.matches || location.hash || isBackForward || isSameOriginNav || alreadySeen) return;\n    try {\n      sessionStorage.setItem('gv_landing_rebuild_seen', '1');\n    } catch {}\n\n    const tpl = document.getElementById('gv-rebuild-controls');\n    if (!tpl) return;\n    const root = tpl.content.firstElementChild.cloneNode(true);\n    const stage = root.querySelector('.gv-swarm-stage');\n    const hud = root.querySelector('.gv-swarm-hud');\n    const hudSensor = root.querySelector('.gv-swarm-hud-sensor');\n    const agentsNumEl = root.querySelector('.gv-swarm-agents-num');\n    const doneEl = root.querySelector('.gv-swarm-done');\n    const totalEl = root.querySelector('.gv-swarm-total');\n    const fillEl = root.querySelector('.gv-swarm-progress-fill');\n    const tourBtn = root.querySelector('.gv-swarm-tour');\n    const speedBtn = root.querySelector('.gv-swarm-speed');\n    const soundBtn = root.querySelector('.gv-swarm-sound');\n    const hideBtn = root.querySelector('.gv-swarm-hide');\n    const closeBtn = root.querySelector('.gv-swarm-close');\n    document.body.append(root);\n\n    const isEn = document.documentElement.lang === 'en';\n    root.setAttribute('aria-label', isEn ? 'Page rebuild animation' : 'Hiệu ứng dựng trang');\n    closeBtn.setAttribute('aria-label', isEn ? 'Close' : 'Đóng');\n    hideBtn.textContent = isEn ? 'Hide' : 'Ẩn';\n\n    const PENDING = 'gv-rebuild-pending';\n    const BASE_PACE = 1.65;\n    const SPEEDS = [1, 2, 3];\n    const CURSOR_SPECS = [\n      { name: 'Hero',   color: '#ff4d6d' },\n      { name: 'Layout', color: '#38bdf8' },\n      { name: 'Type',   color: '#34d399' },\n      { name: 'Cards',  color: '#fbbf24' },\n      { name: 'Media',  color: '#c084fc' },\n      { name: 'Grid',   color: '#fb7185' },\n      { name: 'UI',     color: '#60a5fa' },\n      { name: 'Motion', color: '#2dd4bf' },\n      { name: 'Style',  color: '#f97316' },\n      { name: 'Spec',   color: '#a78bfa' },\n    ];\n\n    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));\n    const easeOutCubic = t => 1 - Math.pow(1 - t, 3);\n    const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);\n\n    // Clean-room Web Audio synthesizer (subtle clicks & E-major pentatonic notes)\n    const AudioCtx = window.AudioContext || window.webkitAudioContext;\n    const sound = {\n      ctx: null,\n      enabled: true,\n      locked: true,\n      lastNoteAt: 0,\n      pentatonic: [329.63, 369.99, 415.30, 493.88, 554.37, 659.25, 739.99, 830.61],\n      init() {\n        if (!AudioCtx || this.ctx) return;\n        try {\n          this.ctx = new AudioCtx();\n          this.locked = this.ctx.state !== 'running';\n          this.syncButton();\n        } catch {}\n      },\n      unlock() {\n        if (!this.ctx) this.init();\n        if (!this.ctx) return;\n        if (this.ctx.state === 'suspended') {\n          this.ctx.resume().then(() => {\n            this.locked = this.ctx.state !== 'running';\n            this.syncButton();\n          }).catch(() => {});\n        } else {\n          this.locked = false;\n          this.syncButton();\n        }\n      },\n      syncButton() {\n        if (!this.enabled) {\n          soundBtn.textContent = '🔇';\n          soundBtn.classList.remove('is-active');\n          soundBtn.setAttribute('aria-pressed', 'false');\n          return;\n        }\n        if (this.locked) {\n          soundBtn.textContent = isEn ? '🔊 Tap' : '🔊 Bật âm';\n          soundBtn.classList.remove('is-active');\n          soundBtn.setAttribute('aria-pressed', 'true');\n        } else {\n          soundBtn.textContent = '🔊';\n          soundBtn.classList.add('is-active');\n          soundBtn.setAttribute('aria-pressed', 'true');\n        }\n      },\n      playClick(xNorm = 0.5, pitch = 1100, gainVal = 0.022) {\n        if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;\n        const now = this.ctx.currentTime;\n        const osc = this.ctx.createOscillator();\n        const gain = this.ctx.createGain();\n        osc.type = 'triangle';\n        osc.frequency.setValueAtTime(pitch, now);\n        osc.frequency.exponentialRampToValueAtTime(Math.max(120, pitch * 0.38), now + 0.032);\n        gain.gain.setValueAtTime(gainVal, now);\n        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);\n        this.connectPanned(osc, gain, xNorm);\n        osc.start(now);\n        osc.stop(now + 0.04);\n      },\n      playNote(xNorm = 0.5, areaRatio = 0.5) {\n        if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;\n        const t = performance.now();\n        if (t - this.lastNoteAt < 85) return;\n        this.lastNoteAt = t;\n        const now = this.ctx.currentTime;\n        const idx = clamp(Math.floor((xNorm * 0.6 + (1 - areaRatio) * 0.4) * this.pentatonic.length), 0, this.pentatonic.length - 1);\n        const freq = this.pentatonic[idx];\n        const osc = this.ctx.createOscillator();\n        const gain = this.ctx.createGain();\n        osc.type = 'sine';\n        osc.frequency.setValueAtTime(freq, now);\n        gain.gain.setValueAtTime(0.0001, now);\n        gain.gain.linearRampToValueAtTime(0.026, now + 0.012);\n        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);\n        this.connectPanned(osc, gain, xNorm);\n        osc.start(now);\n        osc.stop(now + 0.26);\n      },\n      playChord() {\n        if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;\n        const now = this.ctx.currentTime;\n        [329.63, 415.30, 493.88, 659.25].forEach((freq, i) => {\n          const osc = this.ctx.createOscillator();\n          const gain = this.ctx.createGain();\n          osc.type = 'sine';\n          osc.frequency.setValueAtTime(freq, now + i * 0.04);\n          gain.gain.setValueAtTime(0.0001, now + i * 0.04);\n          gain.gain.linearRampToValueAtTime(0.02, now + i * 0.04 + 0.03);\n          gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.04 + 0.55);\n          osc.connect(gain);\n          gain.connect(this.ctx.destination);\n          osc.start(now + i * 0.04);\n          osc.stop(now + i * 0.04 + 0.6);\n        });\n      },\n      connectPanned(src, gain, xNorm) {\n        src.connect(gain);\n        if (this.ctx.createStereoPanner) {\n          const pan = this.ctx.createStereoPanner();\n          pan.pan.value = clamp(xNorm * 2 - 1, -0.8, 0.8);\n          gain.connect(pan);\n          pan.connect(this.ctx.destination);\n        } else {\n          gain.connect(this.ctx.destination);\n        }\n      },\n    };\n    sound.init();\n\n    function sleepScaled(run, ms) {\n      return new Promise(resolve => {\n        let elapsed = 0;\n        let last = performance.now();\n        function step(now) {\n          if (run.cancelled) return resolve();\n          elapsed += (now - last) * run.speed;\n          last = now;\n          if (elapsed >= ms) return resolve();\n          requestAnimationFrame(step);\n        }\n        requestAnimationFrame(step);\n      });\n    }\n\n    function createCursorEl(spec) {\n      const wrap = document.createElement('div');\n      wrap.className = 'gv-swarm-cursor';\n      wrap.style.color = spec.color;\n      wrap.innerHTML =\n        '<svg width=\"20\" height=\"22\" viewBox=\"0 0 20 22\" fill=\"none\">' +\n          '<path d=\"M2.2 1.6L17.4 10.6L10.3 12.1L6.9 18.8L2.2 1.6Z\" fill=\"currentColor\" stroke=\"#0b0d12\" stroke-width=\"1.6\" stroke-linejoin=\"round\"/>' +\n        '</svg>' +\n        '<span class=\"gv-swarm-cursor-tag\" style=\"background:' + spec.color + '\">' + spec.name + '</span>';\n      return wrap;\n    }\n\n    function makeAgent(spec, index, total, centerX, centerY) {\n      const el = createCursorEl(spec);\n      const angle = index * ((Math.PI * 2) / total);\n      const startX = centerX + Math.cos(angle) * 44;\n      const startY = centerY + Math.sin(angle) * 44;\n      const agent = {\n        spec,\n        el,\n        x: startX,\n        y: startY,\n        tx: startX,\n        ty: startY,\n        scale: 1,\n        tScale: 1,\n        opacity: 0,\n        tOpacity: 1,\n        busy: false,\n        orbitPhase: angle,\n      };\n      stage.append(el);\n      return agent;\n    }\n\n    function buildWaves() {\n      const waves = [];\n      const isVisible = el => el && el.offsetWidth > 4 && el.offsetHeight > 4;\n      const addVisible = arr => arr.filter(isVisible);\n\n      const headerBrand = header.querySelector('a[href=\"/\"]');\n      const headerNavLinks = addVisible(Array.from(header.querySelectorAll('nav a')));\n      const headerRightGroup = header.querySelector('.flex.items-center.gap-2\\\\.5') || header.firstElementChild?.lastElementChild;\n      const headerActions = headerRightGroup ? addVisible(Array.from(headerRightGroup.children)) : [];\n      const headerTasks = [];\n      if (isVisible(headerBrand)) headerTasks.push({ el: headerBrand, kind: 'box', duration: 480, delay: 0, guide: 'v' });\n      headerNavLinks.forEach((a, i) => headerTasks.push({ el: a, kind: 'text', duration: 380, delay: 40 + i * 50 }));\n      headerActions.forEach((btn, i) => headerTasks.push({ el: btn, kind: 'box', duration: 420, delay: 90 + i * 60 }));\n      if (headerTasks.length) waves.push({ scrollTarget: null, tasks: headerTasks });\n\n      const heroColLeft = hero.querySelector('.lg\\\\:col-span-6:first-child') || hero.querySelector('h1')?.parentElement;\n      const heroBadge = heroColLeft?.firstElementChild;\n      const heroH1 = hero.querySelector('h1');\n      const heroDesc = heroColLeft?.querySelector('p');\n      const heroBtns = addVisible(Array.from(heroColLeft?.querySelectorAll('.flex.flex-wrap.items-center.gap-3 > a') || []));\n      const heroStats = addVisible(Array.from(heroColLeft?.querySelectorAll('.flex.flex-wrap.items-center.gap-5 > div') || []));\n      const heroShot = hero.querySelector('button img')?.closest('button');\n\n      const heroTasks = [];\n      if (isVisible(heroBadge)) heroTasks.push({ el: heroBadge, kind: 'box', duration: 440, delay: 0 });\n      if (isVisible(heroH1)) heroTasks.push({ el: heroH1, kind: 'text', duration: 680, delay: 70, guide: 'v' });\n      if (isVisible(heroShot)) heroTasks.push({ el: heroShot, kind: 'media', duration: 840, delay: 50, guide: 'h' });\n      if (isVisible(heroDesc)) heroTasks.push({ el: heroDesc, kind: 'text', duration: 560, delay: 200 });\n      heroBtns.forEach((btn, i) => heroTasks.push({ el: btn, kind: 'box', duration: 420, delay: 280 + i * 70 }));\n      heroStats.forEach((st, i) => heroTasks.push({ el: st, kind: 'text', duration: 360, delay: 360 + i * 55 }));\n      if (heroTasks.length) waves.push({ scrollTarget: hero, tasks: heroTasks });\n\n      const sections = Array.from(hero.parentElement.children).filter(el => el.matches('section') && el !== hero);\n      for (const section of sections) {\n        const children = addVisible(Array.from(section.children));\n        if (!children.length) continue;\n\n        const gridEl = children.find(c => c.classList.contains('grid'));\n        const headingEl = children.find(c => c !== gridEl);\n\n        if (headingEl && gridEl) {\n          const cards = addVisible(Array.from(gridEl.children));\n          const isShots = section.id === 'screenshots';\n\n          const headingParts = addVisible(Array.from(headingEl.children));\n          const shellTasks = [\n            ...(headingParts.length\n              ? headingParts.map((p, i) => ({ el: p, kind: 'text', duration: 420, delay: i * 60, guide: i === 0 ? 'v' : null }))\n              : [{ el: headingEl, kind: 'text', duration: 440, delay: 0, guide: 'v' }]),\n            ...cards.map((card, i) => ({\n              el: card,\n              kind: i === 0 ? 'box' : 'dup',\n              prevEl: i > 0 ? cards[i - 1] : null,\n              duration: 500,\n              delay: 110 + i * 80,\n            })),\n          ];\n          waves.push({ scrollTarget: section, tasks: shellTasks });\n\n          const innerTasks = [];\n          cards.forEach((card, cIdx) => {\n            if (isShots) {\n              const imgBox = card.firstElementChild;\n              const textWrap = card.lastElementChild;\n              const textChildren = textWrap ? addVisible(Array.from(textWrap.children)) : [];\n              if (isVisible(imgBox)) innerTasks.push({ el: imgBox, kind: 'media', duration: 580, delay: cIdx * 70 });\n              textChildren.forEach((tc, tIdx) => {\n                innerTasks.push({ el: tc, kind: 'text', duration: 380, delay: 140 + cIdx * 65 + tIdx * 55 });\n              });\n            } else {\n              const parts = addVisible(Array.from(card.children));\n              parts.forEach((part, pIdx) => {\n                innerTasks.push({\n                  el: part,\n                  kind: part.matches('span') ? 'box' : 'text',\n                  duration: 380,\n                  delay: cIdx * 55 + pIdx * 65,\n                });\n              });\n            }\n          });\n          if (innerTasks.length) {\n            waves.push({ scrollTarget: null, tasks: innerTasks });\n          }\n        } else {\n          const cardRoot = children[0];\n          const innerParts = addVisible(Array.from(cardRoot.children));\n          if (innerParts.length >= 2) {\n            waves.push({\n              scrollTarget: section,\n              tasks: [{ el: cardRoot, kind: 'box', duration: 480, delay: 0, guide: 'h' }],\n            });\n            const subTasks = [];\n            innerParts.forEach((part, i) => {\n              const btns = part.matches('div') ? addVisible(Array.from(part.children)) : [];\n              if (btns.length >= 2) {\n                btns.forEach((b, bIdx) => subTasks.push({ el: b, kind: 'box', duration: 400, delay: i * 50 + bIdx * 65 }));\n              } else {\n                subTasks.push({ el: part, kind: part.matches('h2,h3,p') ? 'text' : 'box', duration: 420, delay: i * 60 });\n              }\n            });\n            if (subTasks.length) waves.push({ scrollTarget: null, tasks: subTasks });\n          } else {\n            waves.push({\n              scrollTarget: section,\n              tasks: children.map((el, i) => ({ el, kind: 'box', duration: 480, delay: i * 80, guide: 'v' })),\n            });\n          }\n        }\n      }\n\n      const footer = document.querySelector('body > footer');\n      if (isVisible(footer)) {\n        const footerInner = footer.firstElementChild;\n        const copyEl = footerInner?.firstElementChild;\n        const links = addVisible(Array.from(footerInner?.querySelectorAll('a') || []));\n        const footerTasks = [];\n        if (isVisible(copyEl)) footerTasks.push({ el: copyEl, kind: 'text', duration: 420, delay: 0 });\n        links.forEach((lnk, i) => footerTasks.push({ el: lnk, kind: 'text', duration: 320, delay: 60 + i * 45 }));\n        if (footerTasks.length) waves.push({ scrollTarget: footer, tasks: footerTasks });\n      }\n\n      return waves;\n    }\n\n    let activeRun = null;\n\n    function revealAll(targets) {\n      targets.forEach(el => {\n        el.classList.remove(PENDING);\n        el.style.clipPath = '';\n        el.style.opacity = '';\n      });\n    }\n\n    function updateProgressUI(run) {\n      const total = run.allEls.length || 1;\n      const done = Math.min(total, run.completedCount);\n      doneEl.textContent = String(done);\n      fillEl.style.width = ((done / total) * 100).toFixed(1) + '%';\n    }\n\n    function stopRun(aborted = false) {\n      const run = activeRun;\n      if (!run) return;\n      activeRun = null;\n      run.cancelled = true;\n      cancelAnimationFrame(run.rafId);\n      revealAll(run.allEls);\n      history.scrollRestoration = run.scrollRestoration;\n      root.classList.remove('is-rulers-on');\n      window.removeEventListener('wheel', onManualScroll);\n      window.removeEventListener('touchmove', onManualScroll);\n\n      if (aborted) {\n        root.remove();\n        return;\n      }\n      hud.classList.add('is-hiding');\n      run.agents.forEach(a => {\n        a.el.style.transition = 'opacity 320ms ease, transform 320ms ease';\n        a.el.style.opacity = '0';\n      });\n      setTimeout(() => root.remove(), 360);\n    }\n\n    function smoothScrollTo(run, targetY, durationMs, easing = easeInOutCubic, requireTour = true) {\n      if (requireTour && !run.tour) return Promise.resolve();\n      const from = window.scrollY;\n      const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);\n      const to = clamp(targetY, 0, max);\n      const diff = to - from;\n      if (Math.abs(diff) < 3) return Promise.resolve();\n\n      return new Promise(resolve => {\n        let elapsed = 0;\n        let last = performance.now();\n        function step(now) {\n          if (run.cancelled || (requireTour && !run.tour)) return resolve();\n          elapsed += (now - last) * run.speed;\n          last = now;\n          const p = clamp(elapsed / durationMs, 0, 1);\n          window.scrollTo({ top: from + diff * easing(p), behavior: 'instant' });\n          if (p >= 1) return resolve();\n          requestAnimationFrame(step);\n        }\n        requestAnimationFrame(step);\n      });\n    }\n\n    function scrollSectionIntoView(run, section) {\n      if (!section || !run.tour) return Promise.resolve();\n      const rect = section.getBoundingClientRect();\n      const headerBottom = header.getBoundingClientRect().bottom + 18;\n      const vh = window.innerHeight;\n      if (rect.top >= headerBottom - 8 && rect.top <= vh * 0.36) return Promise.resolve();\n      const targetY = window.scrollY + rect.top - headerBottom;\n      const dist = Math.abs(targetY - window.scrollY);\n      const duration = clamp((380 + dist * 0.45) * 1.25, 480, 960);\n      return smoothScrollTo(run, targetY, duration, easeInOutCubic, true);\n    }\n\n    function runTask(run, agent, task, waveElapsedOffset) {\n      return new Promise(resolve => {\n        if (run.cancelled) return resolve();\n        const el = task.el;\n        const color = agent.spec.color;\n\n        const box = document.createElement('div');\n        box.className = 'gv-swarm-box' + (task.kind === 'media' ? ' is-media' : '');\n        box.style.color = color;\n        box.innerHTML =\n          '<span class=\"gv-swarm-handle tl\"></span>' +\n          '<span class=\"gv-swarm-handle tr\"></span>' +\n          '<span class=\"gv-swarm-handle bl\"></span>' +\n          '<span class=\"gv-swarm-handle br\"></span>' +\n          '<span class=\"gv-swarm-dims\"><span>0 × 0</span></span>';\n        const dimsSpan = box.querySelector('.gv-swarm-dims span');\n        stage.append(box);\n\n        let guideEl = null;\n        if (task.guide) {\n          guideEl = document.createElement('div');\n          guideEl.className = 'gv-swarm-guide ' + task.guide;\n          stage.append(guideEl);\n        }\n\n        let gapPill = null;\n        if (task.kind === 'dup' && task.prevEl) {\n          gapPill = document.createElement('div');\n          gapPill.className = 'gv-swarm-gap-pill';\n          stage.append(gapPill);\n        }\n\n        let caretEl = null;\n        if (task.kind === 'text') {\n          caretEl = document.createElement('div');\n          caretEl.className = 'gv-swarm-caret';\n          caretEl.style.color = color;\n          stage.append(caretEl);\n        }\n\n        const delayMs = Math.max(0, ((task.delay || 0) * BASE_PACE) - waveElapsedOffset);\n        const dur = (task.duration || 480) * BASE_PACE;\n        let elapsed = 0;\n        let last = performance.now();\n        let revealed = false;\n        let startedSound = false;\n        let lastTickStep = 0;\n\n        agent.busy = true;\n\n        function tick(now) {\n          if (run.cancelled) {\n            box.remove();\n            guideEl?.remove();\n            gapPill?.remove();\n            caretEl?.remove();\n            return resolve();\n          }\n\n          const dtMs = Math.min(50, now - last);\n          last = now;\n          elapsed += dtMs * run.speed;\n\n          const rect = el.getBoundingClientRect();\n          const w = Math.max(12, rect.width);\n          const h = Math.max(12, rect.height);\n\n          if (elapsed < delayMs) {\n            agent.tx = clamp(rect.left + 4, 8, window.innerWidth - 16);\n            agent.ty = clamp(rect.top + 4, 8, window.innerHeight - 16);\n            box.style.opacity = '0';\n            requestAnimationFrame(tick);\n            return;\n          }\n\n          const rawP = clamp((elapsed - delayMs) / dur, 0, 1);\n          const xNorm = clamp((rect.left + w * 0.5) / Math.max(1, window.innerWidth), 0, 1);\n\n          if (!startedSound) {\n            startedSound = true;\n            sound.playClick(xNorm, task.kind === 'text' ? 980 : 1280, 0.018);\n          }\n\n          if (task.kind === 'text') {\n            const boxP = easeOutCubic(clamp(rawP / 0.28, 0, 1));\n            const typeP = easeOutCubic(clamp((rawP - 0.24) / 0.68, 0, 1));\n            const curW = Math.max(10, w * (0.25 + 0.75 * boxP));\n\n            box.style.left = rect.left + 'px';\n            box.style.top = rect.top + 'px';\n            box.style.width = curW + 'px';\n            box.style.height = h + 'px';\n            box.style.borderRadius = '6px';\n            box.style.opacity = rawP > 0.86 ? String((1 - rawP) / 0.14) : '0.9';\n            dimsSpan.textContent = Math.round(curW) + ' × ' + Math.round(h);\n\n            if (guideEl) {\n              if (task.guide === 'v') guideEl.style.left = rect.left + 'px';\n              else guideEl.style.top = rect.top + 'px';\n              guideEl.style.opacity = box.style.opacity;\n            }\n\n            if (rawP >= 0.24) {\n              if (!revealed) {\n                el.classList.remove(PENDING);\n                revealed = true;\n              }\n              const step = Math.floor(typeP * 4);\n              if (step > lastTickStep) {\n                lastTickStep = step;\n                sound.playClick(xNorm, 760 + (step % 3) * 140, 0.011);\n              }\n              el.style.clipPath = 'inset(-4px ' + ((1 - typeP) * 100).toFixed(1) + '% -4px -4px)';\n              const caretX = rect.left + w * typeP;\n              caretEl.style.left = caretX + 'px';\n              caretEl.style.top = (rect.top + 2) + 'px';\n              caretEl.style.height = Math.min(h - 4, 44) + 'px';\n              caretEl.style.opacity = rawP > 0.9 ? '0' : '1';\n              agent.tx = clamp(caretX + 2, 8, window.innerWidth - 16);\n              agent.ty = clamp(rect.top + Math.min(h * 0.5, 22), 8, window.innerHeight - 16);\n              agent.tScale = 0.94;\n            } else {\n              caretEl.style.opacity = '0';\n              agent.tx = clamp(rect.left + curW, 8, window.innerWidth - 16);\n              agent.ty = clamp(rect.top + h * 0.5, 8, window.innerHeight - 16);\n              agent.tScale = 0.86;\n            }\n          } else {\n            const dragP = easeOutCubic(clamp(rawP / 0.56, 0, 1));\n            const revealP = easeOutCubic(clamp((rawP - 0.5) / 0.44, 0, 1));\n            const curW = Math.max(12, w * dragP);\n            const curH = Math.max(12, h * dragP);\n\n            box.style.left = rect.left + 'px';\n            box.style.top = rect.top + 'px';\n            box.style.width = curW + 'px';\n            box.style.height = curH + 'px';\n            box.style.opacity = rawP > 0.85 ? String((1 - rawP) / 0.15) : '0.95';\n            dimsSpan.textContent = Math.round(curW) + ' × ' + Math.round(curH);\n\n            if (guideEl) {\n              if (task.guide === 'v') guideEl.style.left = rect.left + 'px';\n              else guideEl.style.top = rect.top + 'px';\n              guideEl.style.opacity = box.style.opacity;\n            }\n\n            if (gapPill && task.prevEl) {\n              const prevRect = task.prevEl.getBoundingClientRect();\n              const sameRow = Math.abs(prevRect.top - rect.top) < 40;\n              const gap = sameRow\n                ? Math.max(0, Math.round(rect.left - prevRect.right))\n                : Math.max(0, Math.round(rect.top - prevRect.bottom));\n              gapPill.textContent = (gap || 16) + 'px';\n              gapPill.style.left = (sameRow ? (prevRect.right + rect.left) * 0.5 : rect.left + rect.width * 0.5) + 'px';\n              gapPill.style.top = (sameRow ? rect.top + rect.height * 0.5 : (prevRect.bottom + rect.top) * 0.5) + 'px';\n              gapPill.style.opacity = rawP > 0.82 ? '0' : '1';\n            }\n\n            if (rawP >= 0.5) {\n              if (!revealed) {\n                el.classList.remove(PENDING);\n                revealed = true;\n                const areaRatio = clamp((w * h) / (window.innerWidth * window.innerHeight * 0.35), 0, 1);\n                sound.playNote(xNorm, areaRatio);\n              }\n              if (task.kind === 'media') {\n                el.style.clipPath = 'inset(0 0 ' + ((1 - revealP) * 100).toFixed(1) + '% 0)';\n              } else {\n                el.style.opacity = String(revealP);\n              }\n            }\n\n            agent.tx = clamp(rect.left + curW - 2, 8, window.innerWidth - 16);\n            agent.ty = clamp(rect.top + curH - 2, 8, window.innerHeight - 16);\n            agent.tScale = rawP < 0.56 ? 0.84 : 1;\n          }\n\n          if (rawP >= 1) {\n            el.classList.remove(PENDING);\n            el.style.clipPath = '';\n            el.style.opacity = '';\n            box.remove();\n            guideEl?.remove();\n            gapPill?.remove();\n            caretEl?.remove();\n            agent.busy = false;\n            agent.tScale = 1;\n            run.completedCount++;\n            updateProgressUI(run);\n            return resolve();\n          }\n\n          requestAnimationFrame(tick);\n        }\n\n        requestAnimationFrame(tick);\n      });\n    }\n\n    function runWaveTasks(run, tasks, waveOffset = 0) {\n      if (!tasks.length) return Promise.resolve();\n      const queue = tasks.slice();\n      const total = run.agents.length;\n      const orderedAgents = run.agents.map((_, i) => run.agents[(i + waveOffset) % total]);\n      let waveElapsed = 0;\n      let lastTs = performance.now();\n      const trackClock = () => {\n        if (run.cancelled || !queue.length) return;\n        const now = performance.now();\n        waveElapsed += (now - lastTs) * run.speed;\n        lastTs = now;\n        requestAnimationFrame(trackClock);\n      };\n      requestAnimationFrame(trackClock);\n\n      const workers = orderedAgents.map(async (agent, idx) => {\n        if (idx >= queue.length) return;\n        while (queue.length && !run.cancelled) {\n          const task = queue.shift();\n          if (!task) break;\n          await runTask(run, agent, task, waveElapsed);\n        }\n      });\n      return Promise.all(workers);\n    }\n\n    function onManualScroll() {\n      if (!activeRun || !activeRun.tour) return;\n      activeRun.tour = false;\n      tourBtn.classList.remove('is-active');\n      tourBtn.setAttribute('aria-pressed', 'false');\n    }\n\n    function toggleHideToolbar(force) {\n      const next = typeof force === 'boolean' ? force : !root.classList.contains('is-hud-hidden');\n      root.classList.toggle('is-hud-hidden', next);\n    }\n\n    async function play() {\n      if (activeRun || motion.matches || document.hidden) return;\n      const waves = buildWaves();\n      if (!waves.length) return;\n\n      const allEls = [];\n      const seen = new Set();\n      for (const w of waves) {\n        for (const t of w.tasks) {\n          if (!seen.has(t.el)) {\n            seen.add(t.el);\n            allEls.push(t.el);\n          }\n        }\n      }\n\n      const cursorCount = window.innerWidth < 640 ? 5 : CURSOR_SPECS.length;\n      const run = {\n        cancelled: false,\n        allEls,\n        completedCount: 0,\n        speed: 1,\n        tour: true,\n        introOrbit: true,\n        agents: [],\n        rafId: 0,\n        scrollRestoration: history.scrollRestoration,\n      };\n      activeRun = run;\n      agentsNumEl.textContent = String(cursorCount);\n      totalEl.textContent = String(allEls.length);\n      updateProgressUI(run);\n\n      try {\n        history.scrollRestoration = 'manual';\n        window.scrollTo({ top: 0, behavior: 'instant' });\n        allEls.forEach(el => el.classList.add(PENDING));\n\n        const orbitCenterX = window.innerWidth * 0.5;\n        const orbitCenterY = Math.min(window.innerHeight * 0.36, 260);\n        run.agents = CURSOR_SPECS.slice(0, cursorCount).map((spec, idx) =>\n          makeAgent(spec, idx, cursorCount, orbitCenterX, orbitCenterY)\n        );\n        root.classList.add('is-rulers-on');\n\n        let lastTs = performance.now();\n        function updateCursors(now) {\n          if (run.cancelled) return;\n          const dt = Math.min(0.05, (now - lastTs) / 1000);\n          lastTs = now;\n          const lerp = 1 - Math.exp(-11 * run.speed * dt);\n          const t = now * 0.0022;\n\n          run.agents.forEach((a, idx) => {\n            if (run.introOrbit) {\n              const ang = a.orbitPhase + t * 1.9;\n              a.tx = clamp(orbitCenterX + Math.cos(ang) * 58, 16, window.innerWidth - 40);\n              a.ty = clamp(orbitCenterY + Math.sin(ang) * 42, 20, window.innerHeight - 40);\n            } else if (!a.busy && !run.returningTop) {\n              const busyAgent = run.agents.find(other => other.busy);\n              if (busyAgent) {\n                const angle = a.orbitPhase + t * 0.85;\n                a.tx = clamp(busyAgent.x + Math.cos(angle) * (46 + idx * 8), 16, window.innerWidth - 40);\n                a.ty = clamp(busyAgent.y + Math.sin(angle) * (32 + idx * 6), 20, window.innerHeight - 40);\n              }\n            }\n            a.x += (a.tx - a.x) * lerp;\n            a.y += (a.ty - a.y) * lerp;\n            a.scale += (a.tScale - a.scale) * lerp;\n            a.opacity += (a.tOpacity - a.opacity) * lerp;\n            a.el.style.transform = 'translate3d(' + a.x.toFixed(1) + 'px,' + a.y.toFixed(1) + 'px,0) scale(' + a.scale.toFixed(3) + ')';\n            a.el.style.opacity = a.opacity.toFixed(3);\n          });\n\n          run.rafId = requestAnimationFrame(updateCursors);\n        }\n        run.rafId = requestAnimationFrame(updateCursors);\n\n        // Brief intro orbit before fanning out\n        await sleepScaled(run, 520);\n        if (run.cancelled) return;\n        run.introOrbit = false;\n\n        for (let wIdx = 0; wIdx < waves.length; wIdx++) {\n          if (run.cancelled) return;\n          const wave = waves[wIdx];\n          if (wave.scrollTarget && run.tour) {\n            run.agents.forEach((a, i) => {\n              a.tx = window.innerWidth * (0.14 + ((i + 0.5) / cursorCount) * 0.72);\n              a.ty = window.innerHeight * (0.44 + (i % 2) * 0.14);\n            });\n            await scrollSectionIntoView(run, wave.scrollTarget);\n            if (run.cancelled) return;\n          }\n\n          await runWaveTasks(run, wave.tasks, wIdx);\n          if (run.cancelled) return;\n          if (wIdx < waves.length - 1) await sleepScaled(run, 160);\n        }\n\n        // Finale: gather swarm & smooth-scroll back to top!\n        run.returningTop = true;\n        root.classList.remove('is-rulers-on');\n        sound.playChord();\n        const cx = window.innerWidth * 0.5;\n        run.agents.forEach((a, i) => {\n          const spread = (i - (cursorCount - 1) / 2) * 52;\n          a.tx = clamp(cx + spread, 24, window.innerWidth - 48);\n          a.ty = clamp(120 + (i % 2) * 32, 48, window.innerHeight * 0.45);\n          a.tScale = 1.04;\n        });\n\n        const distFromTop = window.scrollY;\n        const returnDuration = clamp(650 + distFromTop * 0.3, 780, 1200);\n        await smoothScrollTo(run, 0, returnDuration, easeInOutCubic, false);\n        if (run.cancelled) return;\n\n        const heroBtn = hero.querySelector('a[href=\"#download\"]');\n        const anchorRect = (heroBtn || hero).getBoundingClientRect();\n        run.agents.forEach((a, i) => {\n          const angle = (i / cursorCount) * Math.PI * 2;\n          a.tx = clamp(anchorRect.left + anchorRect.width * 0.5 + Math.cos(angle) * 84, 20, window.innerWidth - 44);\n          a.ty = clamp(anchorRect.top + anchorRect.height * 0.5 + Math.sin(angle) * 40, 24, window.innerHeight - 44);\n        });\n        await sleepScaled(run, 480);\n      } finally {\n        if (activeRun === run) stopRun(false);\n      }\n    }\n\n    const unlockGesture = () => {\n      sound.unlock();\n    };\n    window.addEventListener('pointerdown', unlockGesture, { once: true });\n\n    tourBtn.addEventListener('click', () => {\n      sound.unlock();\n      if (!activeRun) return;\n      activeRun.tour = !activeRun.tour;\n      tourBtn.classList.toggle('is-active', activeRun.tour);\n      tourBtn.setAttribute('aria-pressed', activeRun.tour ? 'true' : 'false');\n    });\n\n    speedBtn.addEventListener('click', () => {\n      sound.unlock();\n      if (!activeRun) return;\n      const nextIdx = (SPEEDS.indexOf(activeRun.speed) + 1) % SPEEDS.length;\n      activeRun.speed = SPEEDS[nextIdx];\n      speedBtn.textContent = activeRun.speed + '×';\n    });\n\n    soundBtn.addEventListener('click', () => {\n      if (sound.enabled && sound.locked) {\n        sound.unlock();\n        return;\n      }\n      sound.enabled = !sound.enabled;\n      if (sound.enabled) sound.unlock();\n      sound.syncButton();\n    });\n\n    hideBtn.addEventListener('click', () => {\n      toggleHideToolbar(true);\n    });\n    hudSensor.addEventListener('mouseenter', () => {\n      if (root.classList.contains('is-hud-hidden')) toggleHideToolbar(false);\n    });\n\n    closeBtn.addEventListener('click', () => stopRun(true));\n    window.addEventListener('keydown', e => {\n      if (!activeRun) return;\n      if (e.key === 'Escape') stopRun(true);\n      else if (e.key === 'm' || e.key === 'M') {\n        sound.enabled = !sound.enabled;\n        if (sound.enabled) sound.unlock();\n        sound.syncButton();\n      } else if (e.key === 'h' || e.key === 'H') {\n        toggleHideToolbar();\n      }\n    });\n    window.addEventListener('wheel', onManualScroll, { passive: true });\n    window.addEventListener('touchmove', onManualScroll, { passive: true });\n    window.addEventListener('pagehide', () => stopRun(true));\n    motion.addEventListener('change', () => stopRun(true));\n\n    function startWhenVisible() {\n      if (document.hidden) return;\n      document.removeEventListener('visibilitychange', startWhenVisible);\n      requestAnimationFrame(() => {\n        void play().catch(() => stopRun(true));\n      });\n    }\n    if (document.hidden) {\n      document.addEventListener('visibilitychange', startWhenVisible);\n    } else {\n      startWhenVisible();\n    }\n  })();\n</script>\n";

const DEFAULT_API_URL = 'https://game-vault-worker.gamevault-son.workers.dev';
const DEFAULT_CF_ACCOUNT_ID = '56aee61715618184fb5702ec502aa333';
const DEFAULT_CF_D1_ID = '2f252069-15b0-4957-a6d2-c31be05f7344';
const DEFAULT_CF_WORKER_NAME = 'game-vault-worker';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function htmlResponse(html, extraHeaders = {}) {
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      ...extraHeaders,
    },
  });
}

function buildTrustedProxyHeaders(request, env, origin, baseHeaders = {}) {
  const headers = new Headers(baseHeaders);
  headers.delete('host');
  headers.delete('x-gamevault-client-ip');
  headers.delete('x-gamevault-proxy-auth');
  headers.delete('x-gamevault-forwarded-origin');
  headers.delete('x-internal-client-ip');
  if (env?.PROXY_AUTH_SECRET) {
    headers.set('X-GameVault-Proxy-Auth', env.PROXY_AUTH_SECRET);
    const clientIp = request.headers.get('CF-Connecting-IP');
    if (clientIp) {
      headers.set('X-GameVault-Client-IP', clientIp);
    }
    if (origin) {
      headers.set('X-GameVault-Forwarded-Origin', origin);
    }
  }
  return headers;
}

async function proxyToGameVault(request, env, apiUrl, url) {
  const upstreamUrl = new URL(url.pathname + url.search, apiUrl);
  const headers = buildTrustedProxyHeaders(request, env, url.origin, request.headers);

  if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
    return fetch(upstreamUrl.toString(), {
      method: request.method,
      headers,
    });
  }

  const upstreamRes = await fetch(upstreamUrl.toString(), {
    method: request.method,
    headers,
    body: (request.method === 'GET' || request.method === 'HEAD') ? undefined : request.body,
    redirect: 'manual',
  });

  const outHeaders = new Headers(upstreamRes.headers);
  const location = outHeaders.get('Location');
  if (location && location.startsWith(apiUrl)) {
    outHeaders.set('Location', url.origin + location.slice(apiUrl.length));
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: outHeaders,
  });
}

async function fetchJsonWithTiming(url, init = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, init);
    const latencyMs = Date.now() - started;
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, latencyMs, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      error: err?.message || 'Network error',
      data: null,
    };
  }
}

async function verifyAdminSession(apiUrl, authHeader, request, env, origin) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Chưa đăng nhập' };
  }
  const res = await fetchJsonWithTiming(`${apiUrl}/api/admin/me`, {
    headers: buildTrustedProxyHeaders(request, env, origin, { Authorization: authHeader }),
  });
  if (!res.ok || !res.data?.isAdmin) {
    return {
      ok: false,
      status: res.status === 401 ? 401 : 403,
      error: 'Chỉ tài khoản Admin mới được xem trang quản trị server',
    };
  }
  return { ok: true, admin: res.data };
}

async function fetchCloudflareMetrics(cfToken, accountId, d1Id, workerName) {
  if (!cfToken) return { configured: false };

  const headers = {
    Authorization: `Bearer ${cfToken}`,
    'Content-Type': 'application/json',
  };

  const d1Promise = fetchJsonWithTiming(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${d1Id}`,
    { headers }
  );

  const now = new Date();
  const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const until = now.toISOString();
  const gqlQuery = {
    query: `query($accountTag: string!, $since: Time!, $until: Time!, $scriptName: string!) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          workersInvocationsAdaptive(
            limit: 100,
            filter: { datetime_geq: $since, datetime_leq: $until, scriptName: $scriptName }
          ) {
            sum { requests errors subrequests }
            quantiles { cpuTimeP50 }
          }
        }
      }
    }`,
    variables: {
      accountTag: accountId,
      since,
      until,
      scriptName: workerName,
    },
  };

  const gqlPromise = fetchJsonWithTiming('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers,
    body: JSON.stringify(gqlQuery),
  });

  const [d1Res, gqlRes] = await Promise.all([d1Promise, gqlPromise]);

  const d1 = d1Res.ok && d1Res.data?.success ? d1Res.data.result : null;
  const d1Error = !d1 ? (d1Res.data?.errors?.[0]?.message || d1Res.error || `HTTP ${d1Res.status}`) : null;

  let workerMetrics = null;
  let workerError = null;
  if (gqlRes.ok && gqlRes.data?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive) {
    const rows = gqlRes.data.data.viewer.accounts[0].workersInvocationsAdaptive;
    let requests = 0;
    let errors = 0;
    let subrequests = 0;
    let cpuSum = 0;
    let cpuCount = 0;
    for (const r of rows) {
      requests += Number(r?.sum?.requests || 0);
      errors += Number(r?.sum?.errors || 0);
      subrequests += Number(r?.sum?.subrequests || 0);
      if (r?.quantiles?.cpuTimeP50 != null) {
        cpuSum += Number(r.quantiles.cpuTimeP50);
        cpuCount++;
      }
    }
    workerMetrics = {
      requests24h: requests,
      errors24h: errors,
      subrequests24h: subrequests,
      cpuTimeP50Ms: cpuCount > 0 ? Math.round((cpuSum / cpuCount / 1000) * 100) / 100 : 0,
    };
  } else {
    workerError = gqlRes.data?.errors?.[0]?.message || gqlRes.error || `HTTP ${gqlRes.status}`;
  }

  return {
    configured: true,
    d1: d1
      ? {
          name: d1.name,
          uuid: d1.uuid,
          numTables: d1.num_tables,
          region: d1.running_in_region,
          databaseSizeBytes: Number(d1.file_size || 0),
          readQueries24h: Number(d1.read_queries_24h || 0),
          writeQueries24h: Number(d1.write_queries_24h || 0),
          rowsRead24h: Number(d1.rows_read_24h || 0),
          rowsWritten24h: Number(d1.rows_written_24h || 0),
        }
      : null,
    d1Error,
    worker: workerMetrics,
    workerError,
  };
}

function renderHtml(apiUrl) {
  return `<!DOCTYPE html>
<html lang="vi" class="scroll-smooth">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Đăng nhập &amp; Hồ sơ - GameVault</title>
  <meta name="description" content="Đăng nhập bằng Google để xem thư viện game, thống kê giờ chơi, cấu hình PC và quản lý hoặc xóa tài khoản GameVault." />
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet" />
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <style>
    :root {
      --gv-bg: #0c0e13;
      --gv-surface: #13161f;
      --gv-surface-2: #191d28;
      --gv-accent: #ff2a44;
      --gv-accent-hover: #e11d48;
      --gv-border: rgba(255, 255, 255, 0.08);
    }
    html { color-scheme: dark; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background-color: var(--gv-bg);
      color: #f1f3f7;
    }
    .gv-glow {
      background: radial-gradient(ellipse 75% 45% at 50% 0%, rgba(255, 42, 68, 0.16) 0%, rgba(14, 165, 233, 0.06) 45%, rgba(12, 14, 19, 0) 75%);
    }
    .gv-card {
      background-color: var(--gv-surface);
      border: 1px solid var(--gv-border);
    }
    .gv-tab {
      padding: 9px 16px;
      border-radius: 10px;
      border: 1px solid var(--gv-border);
      background: var(--gv-surface);
      color: #94a3b8;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
      transition: 0.15s all;
    }
    .gv-tab:hover { color: #fff; border-color: rgba(255, 255, 255, 0.16); }
    .gv-tab.active {
      background: var(--gv-accent);
      border-color: var(--gv-accent);
      color: #fff;
      box-shadow: 0 4px 14px rgba(255, 42, 68, 0.28);
    }
    .gv-bar { height: 7px; border-radius: 999px; background: #090b10; overflow: hidden; margin-top: 10px; border: 1px solid var(--gv-border); }
    .gv-bar > i { display: block; height: 100%; background: #10b981; transition: width 0.3s ease; }
    .gv-bar.warn > i { background: #f59e0b; }
    .gv-bar.danger > i { background: #ef4444; }
    .gv-bar.ok > i { background: #10b981; }
    code {
      background: #090b10;
      padding: 1px 6px;
      border-radius: 5px;
      font-size: 0.85em;
      color: #e2e8f0;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
  </style>
</head>
<body class="min-h-screen flex flex-col antialiased selection:bg-[#ff2a44]/40 selection:text-white">

  <!-- Unified Header -->
  <header class="border-b border-white/[0.08] bg-[#0c0e13]/85 backdrop-blur-md sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
      <a href="/" class="flex items-center gap-3 group shrink-0">
        <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-[#ff2a44] to-[#be123c] flex items-center justify-center font-black text-sm text-white shadow-lg shadow-[#ff2a44]/30">
          GV
        </div>
        <div>
          <div class="flex items-center gap-1.5">
            <span class="font-extrabold text-base tracking-wide text-white">GAMEVAULT</span>
            <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ff2a44]/15 text-[#ff5c70] border border-[#ff2a44]/35">PRO</span>
          </div>
          <div class="text-[11px] text-slate-400 hidden sm:block">Permanent Playtime &amp; Media</div>
        </div>
      </a>

      <nav class="hidden md:flex items-center gap-1 text-sm font-semibold" aria-label="Primary">
        <a href="/" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navHome">Trang chủ</a>
        <a href="${apiUrl}/community/" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navCommunity">Cộng đồng ↗</a>
        <a href="/privacy" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navPrivacy">Bảo mật</a>
        <a href="/terms" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navTerms">Điều khoản</a>
      </nav>

      <div class="flex items-center gap-2">
        <div class="inline-flex bg-[#13161f] border border-white/[0.08] rounded-lg p-0.5" role="group" aria-label="Language">
          <button type="button" id="btn-lang-vi" onclick="setLang('vi')" class="px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm">
            VI
          </button>
          <button type="button" id="btn-lang-en" onclick="setLang('en')" class="px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white">
            EN
          </button>
        </div>

        <a id="nav-auth-pill" href="/dashboard?tab=profile" aria-current="page" class="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#ff2a44]/40 bg-[#ff2a44]/15 text-white text-xs font-semibold transition-all max-w-[190px]">
          <span id="nav-auth-pill-label" class="truncate" data-i18n="navLogin">Đăng nhập / Hồ sơ</span>
        </a>

        <button id="logout-btn" type="button" class="hidden px-3 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all cursor-pointer" data-i18n="btnSignOut">
          Đăng xuất
        </button>

        <a id="admin-portal-link" class="hidden px-3 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all" href="${apiUrl}/admin/">
          Admin Covers ↗
        </a>

        <a href="/downloads/latest" class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-[#ff2a44]/30">
          <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
          <span data-i18n="navDownload">Tải về</span>
        </a>
      </div>
    </div>
    <nav class="md:hidden border-t border-white/[0.06] bg-[#0c0e13]/95 px-5 py-2 flex items-center gap-2 overflow-x-auto text-xs font-semibold" aria-label="Mobile navigation">
      <a href="/" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navHome">Trang chủ</a>
      <a href="${apiUrl}/community/" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navCommunity">Cộng đồng ↗</a>
      <a id="nav-auth-mobile" href="/dashboard?tab=profile" aria-current="page" class="px-2.5 py-1 rounded-md bg-white/[0.07] text-white shrink-0" data-i18n="navProfileShort">Hồ sơ</a>
      <a href="/privacy" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navPrivacy">Bảo mật</a>
      <a href="/terms" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navTerms">Điều khoản</a>
    </nav>
  </header>

  <main class="flex-1 gv-glow">
    <div class="max-w-6xl mx-auto px-5 py-8 sm:py-10">
      <div class="flex flex-wrap items-center gap-2 mb-6" role="tablist">
        <button type="button" class="gv-tab active" id="tab-btn-profile" data-tab="profile" data-i18n="tabProfile">Đăng nhập / Hồ sơ</button>
        <button type="button" class="gv-tab" id="tab-btn-intro" data-tab="intro" data-i18n="tabIntro">Giới thiệu &amp; BXH</button>
        <button type="button" class="gv-tab hidden" id="admin-tab-btn" data-tab="admin" data-i18n="tabAdmin">Quản trị Server</button>
      </div>

      <div id="delete-success-banner" class="hidden mb-6 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 text-emerald-200 text-sm">
        <div class="font-bold text-white mb-1" data-i18n="delDoneTitle">Tài khoản GameVault đã được xóa vĩnh viễn khỏi máy chủ.</div>
        <p class="text-xs sm:text-sm text-emerald-200/90" data-i18n-html="delDoneDesc">
          Toàn bộ dữ liệu thư viện đồng bộ, phiên chơi, đánh giá, bài đăng cộng đồng và hồ sơ thiết bị trên máy chủ đã bị xóa. Nếu bạn đang mở ứng dụng Desktop, hãy bấm <strong>Đăng xuất</strong> trong app, và có thể thu hồi quyền Google bất kỳ lúc nào tại <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" class="underline font-semibold text-white">myaccount.google.com/permissions</a>.
        </p>
      </div>

      <!-- TAB 1: PROFILE / LOGIN -->
      <section id="tab-profile">
        <div class="p-6 sm:p-8 rounded-2xl gv-card">
          <div id="auth-guest">
            <div class="max-w-lg mx-auto my-4 p-6 sm:p-8 rounded-2xl bg-gradient-to-b from-[#ff2a44]/[0.09] to-[#13161f]/60 border border-[#ff2a44]/30 text-center">
              <div class="w-12 h-12 rounded-2xl bg-[#ff2a44]/15 border border-[#ff2a44]/35 text-[#ff6b7d] inline-grid place-items-center mb-4">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
              </div>
              <h1 class="text-xl sm:text-2xl font-extrabold text-white mb-2" data-i18n="loginTitle">Đăng nhập tài khoản GameVault</h1>
              <p class="text-slate-400 text-xs sm:text-sm leading-relaxed mb-5" data-i18n="loginDesc">
                Đăng nhập bằng tài khoản Google đã liên kết với ứng dụng GameVault để xem thư viện game, tổng giờ chơi, cấu hình PC hoặc xóa vĩnh viễn tài khoản của bạn.
              </p>

              <div id="google-btn-wrap" class="flex justify-center my-4 min-h-[44px]">
                <button type="button" id="google-custom-btn" onclick="triggerGoogleLogin()" class="inline-flex items-center justify-center gap-2.5 bg-white text-[#1f1f1f] border border-[#747775] rounded-full px-6 py-2.5 text-sm font-semibold cursor-pointer shadow hover:bg-slate-100 transition-all">
                  <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/></svg>
                  <span data-i18n="googleBtnLabel">Đăng nhập bằng Google</span>
                </button>
              </div>
              <p id="google-note" class="text-xs text-slate-400" data-i18n-html="loginLegalNote">
                Xem <a href="/privacy" class="text-[#ff6b7d] underline">Chính sách bảo mật</a> &amp; <a href="/terms" class="text-[#ff6b7d] underline">Điều khoản dịch vụ</a> trước khi đăng nhập.
              </p>
              <p id="auth-error" class="text-xs sm:text-sm text-red-400 font-semibold mt-3"></p>
            </div>
          </div>

          <div id="auth-profile" class="hidden space-y-6">
            <div id="profile-warning" class="hidden p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2">
              <span id="profile-warning-text"></span>
              <button type="button" onclick="loadUserProfile()" class="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 text-xs font-bold cursor-pointer" data-i18n="retryBtn">Thử lại</button>
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <img id="p-avatar" class="w-14 h-14 rounded-full object-cover border-2 border-[#ff2a44] bg-[#090b10]" alt="Avatar" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <strong id="p-name" class="text-lg sm:text-xl text-white">—</strong>
                  <span id="p-admin-badge" class="hidden text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">Admin</span>
                </div>
                <div class="text-xs sm:text-sm text-slate-400 truncate mt-0.5" id="p-email">—</div>
                <div class="text-xs text-sky-400 mt-1" id="p-hw"></div>
              </div>
            </div>

            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statTotalGames">Tổng game</div>
                <strong id="p-total-games" class="text-xl font-extrabold text-white">0</strong>
              </div>
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statCompleted">Phá đảo</div>
                <strong id="p-completed" class="text-xl font-extrabold text-emerald-400">0</strong>
              </div>
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statPlaying">Đang chơi</div>
                <strong id="p-playing" class="text-xl font-extrabold text-sky-400">0</strong>
              </div>
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statTotalHours">Tổng giờ chơi</div>
                <strong id="p-hours" class="text-xl font-extrabold text-white">0h</strong>
              </div>
            </div>

            <div>
              <h2 class="text-sm font-bold text-white mb-3" data-i18n="topGamesHeading">Game chơi nhiều nhất</h2>
              <div class="flex flex-col gap-2.5" id="p-games"></div>
            </div>

            <!-- Self-Service Permanent Account Deletion -->
            <div id="delete-account" class="pt-6 border-t border-white/[0.08] scroll-mt-24">
              <div class="p-5 sm:p-6 rounded-2xl bg-red-950/20 border border-red-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div class="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30 mb-2" data-i18n="dangerBadge">
                    Vùng nguy hiểm · Quyền xóa dữ liệu
                  </div>
                  <h2 class="text-base sm:text-lg font-bold text-white mb-1" data-i18n="dangerTitle">Xóa vĩnh viễn tài khoản GameVault</h2>
                  <p class="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl" data-i18n="dangerDesc">
                    Hành động này sẽ xóa ngay lập tức và không thể khôi phục toàn bộ dữ liệu trên máy chủ GameVault: hồ sơ tài khoản, thư viện game đồng bộ, phiên chơi, cấu hình thiết bị, đánh giá, bài đăng/bình luận/ảnh cộng đồng, lượt theo dõi, vật phẩm shop và báo lỗi. Dữ liệu cục bộ trên PC và tệp sao lưu trên Google Drive cá nhân của bạn không bị tự động xóa.
                  </p>
                </div>
                <button type="button" id="open-delete-modal-btn" onclick="openDeleteModal()" class="shrink-0 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-red-600/25 cursor-pointer" data-i18n="openDeleteBtn">
                  Xóa tài khoản vĩnh viễn
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- TAB 2: INTRO / LANDING -->
      <section id="tab-intro" class="hidden space-y-5">
        <div class="p-6 sm:p-8 rounded-2xl bg-gradient-to-br from-[#ff2a44]/15 via-[#13161f] to-sky-500/[0.08] border border-[#ff2a44]/25">
          <h2 class="text-xl sm:text-2xl font-extrabold text-white mb-2" data-i18n="introHeroTitle">GameVault — Thư viện game &amp; Theo dõi thời gian chơi</h2>
          <p class="text-slate-300 text-sm leading-relaxed max-w-3xl" data-i18n="introHeroDesc">
            Tự động nhận diện game đang chơi trên Windows, ghi nhận chính xác từng phiên chơi, đồng bộ thư viện nhiều máy qua Cloud, chấm điểm, đánh giá và kết nối cộng đồng game thủ.
          </p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-1.5" data-i18n="introCard1Title">Theo dõi tự động</h3>
            <p class="text-slate-400 text-xs sm:text-sm leading-relaxed" data-i18n="introCard1Desc">Tự phát hiện game đang chạy, thống kê giờ chơi theo ngày/tháng, FPS và cấu hình phần cứng.</p>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-1.5" data-i18n="introCard2Title">Đồng bộ nhiều máy</h3>
            <p class="text-slate-400 text-xs sm:text-sm leading-relaxed" data-i18n="introCard2Desc">Lưu trạng thái phá đảo, ghi chú, ảnh bìa và lịch sử phiên chơi an toàn trên Cloudflare.</p>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-1.5" data-i18n="introCard3Title">Cộng đồng &amp; BXH</h3>
            <p class="text-slate-400 text-xs sm:text-sm leading-relaxed" data-i18n="introCard3Desc">Bảng xếp hạng Top Game, Top Người chơi, đánh giá &amp; chia sẻ khoảnh khắc trong game.</p>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-3" data-i18n="topCommunityGames">Top Game Cộng đồng</h3>
            <div class="flex flex-col gap-2.5" id="c-games"></div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-3" data-i18n="topCommunityPlayers">Top Người chơi (Giờ chơi)</h3>
            <div class="flex flex-col gap-2.5" id="c-players"></div>
          </div>
        </div>
      </section>

      <!-- TAB 3: ADMIN SERVER MONITOR (Strict Admin Only) -->
      <section id="tab-admin" class="hidden space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#191d28] border border-white/[0.08] text-xs font-semibold text-slate-200">
            <span class="w-2 h-2 rounded-full bg-slate-400" id="health-dot"></span>
            <span id="health-text">Đang kiểm tra server...</span>
          </span>
          <button type="button" id="admin-refresh-btn" class="px-4 py-2 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-xs sm:text-sm font-semibold text-slate-200 transition-all" data-i18n="adminRefresh">Làm mới số liệu Server</button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">D1 Rows Written (24h / Free 100k)</div>
            <div class="text-2xl font-extrabold text-white" id="m-written">—</div>
            <div class="gv-bar" id="b-written"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-written">Đang tải...</div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">D1 Rows Read (24h / Free 5M)</div>
            <div class="text-2xl font-extrabold text-white" id="m-read">—</div>
            <div class="gv-bar ok" id="b-read"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-read">Đang tải...</div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">D1 Storage (Free 5 GB)</div>
            <div class="text-2xl font-extrabold text-white" id="m-size">—</div>
            <div class="gv-bar ok" id="b-size"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-size">Đang tải...</div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">Worker Invocations (24h / Free 100k)</div>
            <div class="text-2xl font-extrabold text-white" id="m-req">—</div>
            <div class="gv-bar ok" id="b-req"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-req">Đang tải...</div>
          </div>
        </div>

        <div id="admin-db-box" class="p-5 rounded-2xl gv-card">
          <h3 class="text-base font-bold text-white mb-2">Thống kê nội bộ GameVault D1</h3>
          <div class="text-sm text-slate-400" id="admin-db-text">—</div>
        </div>

        <div id="cf-setup-box" class="hidden p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-100">
          <strong>Chưa gắn Cloudflare API Token (Read-only):</strong> Để xem trực tiếp số liệu D1 &amp; Worker, dán API Token quyền đọc (<em>D1:Read + Account Analytics:Read</em>) vào đây hoặc đặt secret <code>CF_API_TOKEN</code> trên Worker.
          <div class="flex flex-wrap items-center gap-2 mt-3 max-w-xl">
            <input id="cf-token-input" class="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-white/10 bg-[#090b10] text-slate-100 text-xs sm:text-sm" type="password" placeholder="Dán Cloudflare API Token (Read-only)..." />
            <button type="button" id="cf-token-save" class="px-4 py-2 rounded-lg bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-xs sm:text-sm">Lưu Token</button>
            <button type="button" id="cf-token-clear" class="hidden px-3 py-2 rounded-lg bg-[#191d28] border border-white/10 text-slate-200 text-xs sm:text-sm">Xóa</button>
          </div>
        </div>
      </section>
    </div>
  </main>

  <!-- Delete Confirmation Modal -->
  <div id="delete-modal" class="fixed inset-0 z-[100] hidden bg-black/80 backdrop-blur-sm items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="delete-modal-title" onclick="closeDeleteModal()">
    <div class="max-w-md w-full rounded-2xl bg-[#13161f] border border-red-500/40 p-6 shadow-2xl" onclick="event.stopPropagation()">
      <h3 id="delete-modal-title" class="text-lg font-extrabold text-white mb-2" data-i18n="modalTitle">Xác nhận xóa tài khoản vĩnh viễn</h3>
      <p class="text-xs sm:text-sm text-slate-300 leading-relaxed mb-4" data-i18n-html="modalDesc">
        Mọi dữ liệu trên máy chủ GameVault của bạn sẽ bị xóa vĩnh viễn ngay lập tức và <strong>không thể khôi phục</strong>. Nhập chính xác chữ <code>DELETE</code> bên dưới để tiếp tục:
      </p>
      <input id="delete-confirm-input" type="text" autocomplete="off" spellcheck="false" placeholder="DELETE" class="w-full px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#090b10] text-white text-sm font-mono tracking-wider focus:outline-none focus:border-red-500 mb-3" />
      <p id="delete-modal-error" class="text-xs text-red-400 font-semibold mb-3 hidden"></p>
      <div class="flex items-center justify-end gap-2.5">
        <button type="button" onclick="closeDeleteModal()" class="px-4 py-2 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-200 text-xs sm:text-sm font-semibold" data-i18n="modalCancel">Hủy</button>
        <button type="button" id="confirm-delete-btn" onclick="submitAccountDeletion()" disabled class="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold transition-all" data-i18n="modalConfirm">Xác nhận xóa vĩnh viễn</button>
      </div>
    </div>
  </div>

  <!-- Unified Footer -->
  <footer class="border-t border-white/[0.06] bg-[#0c0e13] py-8 text-slate-500 text-xs sm:text-sm">
    <div class="max-w-6xl mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-4">
      <div data-i18n="footerCopy">© 2026 GameVault. Lưu giữ kỷ niệm &amp; thời gian chơi game bền vững.</div>
      <div class="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        <a href="/" class="hover:text-slate-300 transition-colors" data-i18n="navHome">Trang chủ</a>
        <a href="/downloads/latest" class="hover:text-slate-300 transition-colors" data-i18n="navDownload">Tải về</a>
        <a href="/dashboard?tab=profile#delete-account" class="text-slate-300 transition-colors" data-i18n="footerAccount">Hồ sơ &amp; Xóa tài khoản</a>
        <a href="${apiUrl}/community/" class="hover:text-slate-300 transition-colors" data-i18n="navCommunity">Cộng đồng ↗</a>
        <a href="/privacy" class="hover:text-slate-300 transition-colors" data-i18n="navPrivacy">Bảo mật</a>
        <a href="/terms" class="hover:text-slate-300 transition-colors" data-i18n="navTerms">Điều khoản</a>
        <a href="mailto:son62320@gmail.com" class="hover:text-slate-300 transition-colors" data-i18n="footerContact">Liên hệ</a>
      </div>
    </div>
  </footer>

  <script>
    const API_URL = ${JSON.stringify(apiUrl)};
    const LS_SESSION = 'gv_dash_session_token';
    const LS_ADMIN_SESSION = 'gv_admin_session_token';
    const LS_USER_CACHE = 'gv_web_user_cache';
    const LS_CF_TOKEN = 'gv_dash_cf_token';
    const REFRESH_THRESHOLD_SEC = 15 * 86400;
    let isAdminUser = false;
    let activeUserName = '';
    let activeUserAvatar = '';
    let activeUserEmail = '';
    let refreshInFlight = null;
    let gsiReady = false;
    let currentLang = localStorage.getItem('gamevault.web.lang') === 'en' ? 'en' : 'vi';

    const enDict = {
      docTitle: 'Sign in & Profile - GameVault',
      navHome: 'Home',
      navCommunity: 'Community ↗',
      navProfileShort: 'Profile',
      navPrivacy: 'Privacy',
      navTerms: 'Terms',
      navLogin: 'Sign in / Profile',
      navDownload: 'Download',
      btnSignOut: 'Sign out',
      retryBtn: 'Retry',
      tabProfile: 'Sign in / Profile',
      tabIntro: 'Overview & Rankings',
      tabAdmin: 'Server Admin',
      loginTitle: 'Sign in to your GameVault Account',
      loginDesc: 'Sign in with the Google account linked to GameVault to inspect your game library, playtime stats, PC hardware profiles, or permanently delete your account.',
      googleBtnLabel: 'Sign in with Google',
      loginLegalNote: 'Review our <a href="/privacy" class="text-[#ff6b7d] underline">Privacy Policy</a> &amp; <a href="/terms" class="text-[#ff6b7d] underline">Terms of Service</a> before signing in.',
      statTotalGames: 'Total Games',
      statCompleted: 'Completed',
      statPlaying: 'Playing',
      statTotalHours: 'Total Hours',
      topGamesHeading: 'Most Played Games',
      dangerBadge: 'Danger Zone · Data Erasure',
      dangerTitle: 'Permanently Delete GameVault Account',
      dangerDesc: 'This permanently and irreversibly erases all of your server-side GameVault data: account profile, synced library, playtime sessions, hardware profiles, ratings, community posts/comments/images, follows, shop records, and bug reports. Local PC data and files in your personal Google Drive are not automatically erased.',
      openDeleteBtn: 'Delete Account Permanently',
      modalTitle: 'Confirm Permanent Account Deletion',
      modalDesc: 'All of your GameVault server records will be permanently deleted right away and <strong>cannot be undone</strong>. Type <code>DELETE</code> below to proceed:',
      modalCancel: 'Cancel',
      modalConfirm: 'Delete Permanently',
      modalDeleting: 'Deleting account...',
      delDoneTitle: 'Your GameVault account has been permanently deleted.',
      delDoneDesc: 'All server-side library sync records, sessions, ratings, community content, and hardware profiles have been erased. Remember to click <strong>Sign out</strong> in the Desktop app if it is open, and you can revoke Google permissions anytime at <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" class="underline font-semibold text-white">myaccount.google.com/permissions</a>.',
      introHeroTitle: 'GameVault — Game Library & Playtime Tracker',
      introHeroDesc: 'Automatically detect running Windows games, record accurate sessions, sync across multiple PCs, rate games, and connect with the community.',
      introCard1Title: 'Auto Tracking',
      introCard1Desc: 'Detects active games, tracks daily/monthly hours, FPS metrics, and PC hardware specs.',
      introCard2Title: 'Multi-PC Sync',
      introCard2Desc: 'Safely syncs completion status, notes, covers, and session history on Cloudflare.',
      introCard3Title: 'Community & Leaderboards',
      introCard3Desc: 'Top Games, Top Players leaderboards, game reviews, and screenshot sharing.',
      topCommunityGames: 'Top Community Games',
      topCommunityPlayers: 'Top Players (Playtime)',
      adminRefresh: 'Refresh Server Metrics',
      footerCopy: '© 2026 GameVault. Permanent Playtime & Gaming Memories.',
      footerAccount: 'Profile & Delete Account',
      footerContact: 'Contact'
    };

    const viTitle = document.title;
    const $ = (id) => document.getElementById(id);
    const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');
    const fmtMb = (bytes) => (Number(bytes || 0) / (1024 * 1024)).toFixed(2) + ' MB';
    const fmtHours = (mins) => (Number(mins || 0) / 60).toFixed(1) + 'h';
    function msg(key, viText, enText) {
      return currentLang === 'en' ? (enText || enDict[key] || viText) : viText;
    }

    function setLang(lang) {
      currentLang = lang;
      localStorage.setItem('gamevault.web.lang', lang);
      document.documentElement.lang = lang;
      document.title = lang === 'en' ? enDict.docTitle : viTitle;
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.textContent;
        const key = el.getAttribute('data-i18n');
        el.textContent = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;
      });
      document.querySelectorAll('[data-i18n-html]').forEach((el) => {
        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.innerHTML;
        const key = el.getAttribute('data-i18n-html');
        el.innerHTML = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;
      });
      const viBtn = $('btn-lang-vi');
      const enBtn = $('btn-lang-en');
      if (lang === 'vi') {
        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';
        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';
      } else {
        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';
        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';
      }
      syncSignedInChrome();
    }

    function decodeJwtPayload(token) {
      if (!token || typeof token !== 'string') return null;
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      try {
        let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const p = JSON.parse(new TextDecoder().decode(bytes));
        if (!p || typeof p.uid !== 'string' || !p.uid.trim()) return null;
        if (!Number.isSafeInteger(p.exp) || p.exp <= Math.floor(Date.now() / 1000)) return null;
        return p;
      } catch {
        return null;
      }
    }

    function getSessionToken() {
      const d = localStorage.getItem(LS_SESSION);
      const a = localStorage.getItem(LS_ADMIN_SESSION);
      const raw = d || a;
      if (!raw) return null;
      const payload = decodeJwtPayload(raw);
      if (!payload) {
        clearWebSession(false);
        return null;
      }
      if (!d) localStorage.setItem(LS_SESSION, raw);
      if (!a) localStorage.setItem(LS_ADMIN_SESSION, raw);
      return raw;
    }

    function saveSessionToken(token) {
      if (!token || typeof token !== 'string') return;
      const clean = token.trim();
      localStorage.setItem(LS_SESSION, clean);
      localStorage.setItem(LS_ADMIN_SESSION, clean);
    }

    function readUserCache(expectedUid) {
      try {
        const parsed = JSON.parse(localStorage.getItem(LS_USER_CACHE) || 'null');
        if (!parsed || typeof parsed !== 'object') return null;
        if (expectedUid && parsed.uid && parsed.uid !== expectedUid) return null;
        return parsed;
      } catch {
        return null;
      }
    }

    function saveUserCache(info) {
      try {
        localStorage.setItem(LS_USER_CACHE, JSON.stringify({
          uid: info.uid || '',
          email: info.email || '',
          displayName: info.displayName || 'GameVault User',
          avatarUrl: info.avatarUrl || '',
          isAdmin: Boolean(info.isAdmin),
          updatedAt: Date.now(),
        }));
      } catch {}
    }

    function clearWebSession(disableGisAutoSelect = true) {
      localStorage.removeItem(LS_SESSION);
      localStorage.removeItem(LS_ADMIN_SESSION);
      localStorage.removeItem(LS_USER_CACHE);
      isAdminUser = false;
      activeUserName = '';
      activeUserAvatar = '';
      activeUserEmail = '';
      if (disableGisAutoSelect) {
        try { window.google?.accounts?.id?.disableAutoSelect?.(); } catch {}
      }
    }

    function syncSignedInChrome() {
      const token = getSessionToken();
      const pill = $('nav-auth-pill');
      const mobileLink = $('nav-auth-mobile');
      if (token && activeUserName) {
        $('tab-btn-profile').textContent = (currentLang === 'vi' ? 'Hồ sơ: ' : 'Profile: ') + activeUserName;
        if (pill) {
          pill.className = 'hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-[#191d28] hover:bg-[#222736] text-white text-xs font-semibold transition-all max-w-[190px]';
          pill.title = activeUserEmail || activeUserName;
          const initial = escapeHtml((activeUserName || 'G').trim().charAt(0).toUpperCase() || 'G');
          const avatarHtml = activeUserAvatar && (activeUserAvatar.startsWith('https://') || activeUserAvatar.startsWith('/'))
            ? '<img src="' + escapeHtml(activeUserAvatar) + '" alt="" class="w-5 h-5 rounded-full object-cover border border-[#ff2a44]/60 shrink-0" />'
            : '<span class="w-5 h-5 rounded-full bg-[#ff2a44]/25 text-[#ff8594] text-[10px] font-bold inline-flex items-center justify-center shrink-0">' + initial + '</span>';
          pill.innerHTML = avatarHtml + '<span class="truncate">' + escapeHtml(activeUserName) + '</span>';
        }
        if (mobileLink) mobileLink.textContent = activeUserName;
      } else {
        $('tab-btn-profile').textContent = msg('tabProfile', 'Đăng nhập / Hồ sơ', 'Sign in / Profile');
        if (pill) {
          pill.className = 'hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#ff2a44]/40 bg-[#ff2a44]/15 text-white text-xs font-semibold transition-all max-w-[190px]';
          pill.removeAttribute('title');
          pill.innerHTML = '<span class="truncate">' + escapeHtml(msg('navLogin', 'Đăng nhập / Hồ sơ', 'Sign in / Profile')) + '</span>';
        }
        if (mobileLink) mobileLink.textContent = msg('navProfileShort', 'Hồ sơ', 'Profile');
      }
    }

    async function maybeRefreshSessionInBackground(token) {
      const payload = decodeJwtPayload(token);
      if (!payload || refreshInFlight) return;
      const remaining = payload.exp - Math.floor(Date.now() / 1000);
      if (remaining > REFRESH_THRESHOLD_SEC) return;
      refreshInFlight = (async () => {
        try {
          const res = await fetch(API_URL + '/api/auth/refresh', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
          });
          if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.token && decodeJwtPayload(data.token)) {
              saveSessionToken(data.token);
            }
          }
        } catch {}
        finally {
          refreshInFlight = null;
        }
      })();
    }

    function escapeHtml(s) {
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }

    function setBar(barId, pct) {
      const el = $(barId);
      if (!el) return;
      const clamped = Math.max(0, Math.min(100, pct));
      el.firstElementChild.style.width = clamped + '%';
      el.classList.remove('ok', 'warn', 'danger');
      el.classList.add(clamped >= 80 ? 'danger' : clamped >= 50 ? 'warn' : 'ok');
    }

    function switchTab(name) {
      if (name === 'admin' && !isAdminUser) name = 'profile';
      for (const t of ['intro', 'profile', 'admin']) {
        const tabEl = $('tab-' + t);
        if (tabEl) tabEl.classList.toggle('hidden', t !== name);
      }
      document.querySelectorAll('.gv-tab').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === name);
      });
      if (name === 'admin' && isAdminUser) {
        loadAdminServerStatus();
      }
    }

    document.querySelectorAll('.gv-tab').forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    function openDeleteModal() {
      $('delete-confirm-input').value = '';
      $('confirm-delete-btn').disabled = true;
      $('confirm-delete-btn').textContent = msg('modalConfirm', 'Xác nhận xóa vĩnh viễn', 'Delete Permanently');
      $('delete-modal-error').classList.add('hidden');
      $('delete-modal-error').textContent = '';
      const modal = $('delete-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      setTimeout(() => $('delete-confirm-input').focus(), 20);
    }

    function closeDeleteModal() {
      const modal = $('delete-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    $('delete-confirm-input').addEventListener('input', (e) => {
      const val = String(e.target.value || '').trim().toUpperCase();
      $('confirm-delete-btn').disabled = val !== 'DELETE';
    });

    async function submitAccountDeletion() {
      const token = getSessionToken();
      if (!token) return;
      const btn = $('confirm-delete-btn');
      const errEl = $('delete-modal-error');
      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = msg('modalDeleting', 'Đang xóa tài khoản...', 'Deleting account...');

      try {
        const res = await fetch(API_URL + '/api/users/me', {
          method: 'DELETE',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ confirm: 'DELETE' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          errEl.textContent = data?.error || ('HTTP ' + res.status);
          errEl.classList.remove('hidden');
          btn.disabled = false;
          btn.textContent = msg('modalConfirm', 'Xác nhận xóa vĩnh viễn', 'Delete Permanently');
          return;
        }
        clearWebSession(true);
        closeDeleteModal();
        $('delete-success-banner').classList.remove('hidden');
        await loadUserProfile();
      } catch (err) {
        errEl.textContent = err?.message || 'Network error';
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = msg('modalConfirm', 'Xác nhận xóa vĩnh viễn', 'Delete Permanently');
      }
    }

    async function loadPublicCommunity() {
      try {
        const res = await fetch('/api/public-summary');
        const data = await res.json();
        const games = data.topGames || [];
        $('c-games').innerHTML = games.length
          ? games.map((g, i) =>
            '<div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#191d28] border border-white/[0.08]">' +
              '<div class="flex items-center gap-2.5 min-w-0">' +
                '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#ff2a44]/15 text-[#ff6b7d] border border-[#ff2a44]/35 shrink-0">#' + (i + 1) + '</span>' +
                (g.coverUrl ? '<img class="w-9 h-12 rounded object-cover bg-[#090b10] shrink-0" src="' + escapeHtml(g.coverUrl.startsWith('/') ? API_URL + g.coverUrl : g.coverUrl) + '" alt="" />' : '') +
                '<div class="min-w-0">' +
                  '<div class="truncate font-semibold text-xs sm:text-sm text-white">' + escapeHtml(g.title) + '</div>' +
                  '<div class="text-[11px] text-slate-400">' + fmtHours(g.totalMinutes) + ' · ' + g.players + ' players</div>' +
                '</div>' +
              '</div>' +
              (g.averageScore ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 shrink-0">' + Number(g.averageScore).toFixed(1) + '★</span>' : '') +
            '</div>'
          ).join('')
          : '<div class="text-xs text-slate-400">—</div>';

        const players = data.topPlayers || [];
        $('c-players').innerHTML = players.length
          ? players.map((p, i) =>
            '<div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#191d28] border border-white/[0.08]">' +
              '<div class="flex items-center gap-2.5 min-w-0">' +
                '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#ff2a44]/15 text-[#ff6b7d] border border-[#ff2a44]/35 shrink-0">#' + (i + 1) + '</span>' +
                '<div class="min-w-0">' +
                  '<div class="truncate font-semibold text-xs sm:text-sm text-white">' + escapeHtml(p.nickname) + '</div>' +
                  '<div class="text-[11px] text-slate-400">' + p.completedGames + '/' + p.totalGames + ' completed</div>' +
                '</div>' +
              '</div>' +
              '<strong class="text-xs sm:text-sm text-sky-400 shrink-0">' + fmtHours(p.totalMinutes) + '</strong>' +
            '</div>'
          ).join('')
          : '<div class="text-xs text-slate-400">—</div>';
      } catch {}
    }

    async function loadAdminServerStatus() {
      const token = getSessionToken();
      if (!token || !isAdminUser) return;
      const cfToken = localStorage.getItem(LS_CF_TOKEN) || '';
      if (cfToken) {
        $('cf-token-input').value = cfToken;
        $('cf-token-clear').classList.remove('hidden');
      } else {
        $('cf-token-clear').classList.add('hidden');
      }

      const headers = { Authorization: 'Bearer ' + token };
      if (cfToken) headers['X-CF-Token'] = cfToken;

      const res = await fetch('/api/status', { headers });
      if (!res.ok) return;
      const data = await res.json();

      if (data.health?.ok) {
        $('health-dot').className = 'w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#10b981]';
        $('health-text').textContent = 'Worker Online · ' + data.health.latencyMs + 'ms';
      } else {
        $('health-dot').className = 'w-2 h-2 rounded-full bg-red-500';
        $('health-text').textContent = 'Worker Error (' + (data.health?.status || 'offline') + ')';
      }

      const cf = data.cloudflare;
      if (!cf?.configured || (!cf.d1 && !cf.worker)) {
        $('cf-setup-box').classList.remove('hidden');
        $('s-written').textContent = cf?.d1Error ? 'CF Token Error: ' + cf.d1Error : 'Missing CF Token';
        $('s-read').textContent = 'Missing CF Token';
        $('s-size').textContent = 'Missing CF Token';
        $('s-req').textContent = 'Missing CF Token';
      } else {
        $('cf-setup-box').classList.add('hidden');
      }

      if (cf?.d1) {
        const d1 = cf.d1;
        $('m-written').textContent = fmtNum(d1.rowsWritten24h);
        setBar('b-written', (d1.rowsWritten24h / 100000) * 100);
        $('s-written').textContent = fmtNum(d1.writeQueries24h) + ' writes · ' + ((d1.rowsWritten24h / 100000) * 100).toFixed(1) + '%';

        $('m-read').textContent = fmtNum(d1.rowsRead24h);
        setBar('b-read', (d1.rowsRead24h / 5000000) * 100);
        $('s-read').textContent = fmtNum(d1.readQueries24h) + ' reads · ' + ((d1.rowsRead24h / 5000000) * 100).toFixed(2) + '%';

        $('m-size').textContent = fmtMb(d1.databaseSizeBytes);
        setBar('b-size', (d1.databaseSizeBytes / (5 * 1024 * 1024 * 1024)) * 100);
        $('s-size').textContent = d1.numTables + ' tables · ' + (d1.region || 'APAC');
      }

      if (cf?.worker) {
        const w = cf.worker;
        $('m-req').textContent = fmtNum(w.requests24h);
        setBar('b-req', (w.requests24h / 100000) * 100);
        $('s-req').textContent = w.errors24h + ' errors · CPU p50 ' + w.cpuTimeP50Ms + 'ms';
      } else if (cf?.configured && cf?.workerError) {
        $('s-req').textContent = 'Analytics: ' + cf.workerError;
      }

      if (data.admin?.stats) {
        const a = data.admin.stats;
        $('admin-db-text').textContent =
          'Covers: ' + a.totalCovers + ' (Cloud: ' + a.cloudCovers + ', Missing: ' + a.missingCovers + ') · Library rows: ' + a.libraryGamesCount + ' · Reviews: ' + a.reviewsCount + ' · Images in D1: ' + a.storedImagesCount;
      }
    }

    async function loadUserProfile() {
      const token = getSessionToken();
      if (!token) {
        clearWebSession(false);
        $('admin-tab-btn').classList.add('hidden');
        $('admin-portal-link').classList.add('hidden');
        $('auth-guest').classList.remove('hidden');
        $('auth-profile').classList.add('hidden');
        $('logout-btn').classList.add('hidden');
        $('profile-warning').classList.add('hidden');
        syncSignedInChrome();
        return;
      }

      const jwtPayload = decodeJwtPayload(token);
      const cached = readUserCache(jwtPayload?.uid);
      activeUserName = cached?.displayName || jwtPayload?.displayName || jwtPayload?.email || 'GameVault User';
      activeUserEmail = cached?.email || jwtPayload?.email || '';
      activeUserAvatar = cached?.avatarUrl || '';
      isAdminUser = Boolean(cached?.isAdmin);

      $('auth-guest').classList.add('hidden');
      $('auth-profile').classList.remove('hidden');
      $('logout-btn').classList.remove('hidden');
      $('profile-warning').classList.add('hidden');
      $('p-name').textContent = activeUserName;
      $('p-email').textContent = activeUserEmail || ('UID: ' + (jwtPayload?.uid || '—'));
      if (activeUserAvatar) {
        $('p-avatar').src = activeUserAvatar.startsWith('/') ? API_URL + activeUserAvatar : activeUserAvatar;
      } else {
        $('p-avatar').removeAttribute('src');
      }
      $('admin-tab-btn').classList.toggle('hidden', !isAdminUser);
      $('admin-portal-link').classList.toggle('hidden', !isAdminUser);
      $('p-admin-badge').classList.toggle('hidden', !isAdminUser);
      syncSignedInChrome();

      const headers = { Authorization: 'Bearer ' + token };
      try {
        const [libRes, meRes] = await Promise.all([
          fetch(API_URL + '/api/library', { headers }),
          fetch(API_URL + '/api/community/me', { headers }),
        ]);

        if (libRes.status === 401 || meRes.status === 401) {
          clearWebSession(true);
          $('auth-error').textContent = currentLang === 'vi'
            ? 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.'
            : 'Your session expired. Please sign in again.';
          return loadUserProfile();
        }

        if (!libRes.ok && !meRes.ok) {
          $('profile-warning-text').textContent = currentLang === 'vi'
            ? 'Tạm thời không tải được đầy đủ dữ liệu từ máy chủ (HTTP ' + libRes.status + '). Phiên đăng nhập của bạn vẫn được giữ nguyên.'
            : 'Temporarily unable to load full server data (HTTP ' + libRes.status + '). Your session is still active.';
          $('profile-warning').classList.remove('hidden');
          return;
        }

        const lib = libRes.ok ? await libRes.json() : null;
        const me = meRes.ok ? await meRes.json() : null;
        isAdminUser = Boolean(me?.isAdmin);

        if (!libRes.ok || !meRes.ok) {
          const failedCode = !libRes.ok ? libRes.status : meRes.status;
          $('profile-warning-text').textContent = currentLang === 'vi'
            ? 'Một số dữ liệu tạm thời chưa tải được (HTTP ' + failedCode + ').'
            : 'Some profile data could not be loaded right now (HTTP ' + failedCode + ').';
          $('profile-warning').classList.remove('hidden');
        }

        $('admin-tab-btn').classList.toggle('hidden', !isAdminUser);
        $('admin-portal-link').classList.toggle('hidden', !isAdminUser);
        $('p-admin-badge').classList.toggle('hidden', !isAdminUser);

        activeUserName = me?.nickname || jwtPayload?.displayName || jwtPayload?.email || 'GameVault User';
        activeUserEmail = jwtPayload?.email || activeUserEmail || ('UID: ' + (me?.uid || '—'));
        activeUserAvatar = me?.avatarUrl ? (me.avatarUrl.startsWith('/') ? API_URL + me.avatarUrl : me.avatarUrl) : '';

        saveUserCache({
          uid: me?.uid || jwtPayload?.uid,
          email: activeUserEmail,
          displayName: activeUserName,
          avatarUrl: activeUserAvatar,
          isAdmin: isAdminUser,
        });
        syncSignedInChrome();

        $('p-name').textContent = activeUserName;
        $('p-email').textContent = activeUserEmail || ('UID: ' + (me?.uid || '—'));
        if (activeUserAvatar) {
          $('p-avatar').src = activeUserAvatar;
        } else {
          $('p-avatar').removeAttribute('src');
        }

        if (me?.uid) {
          fetch(API_URL + '/api/users/' + encodeURIComponent(me.uid)).then(r => r.ok ? r.json() : null).then(u => {
            if (u && (u.gpu || u.cpu || u.ramGb)) {
              $('p-hw').textContent = [u.cpu, u.gpu, u.ramGb ? u.ramGb + 'GB RAM' : ''].filter(Boolean).join(' · ');
            }
          }).catch(() => {});
        }

        if (lib) {
          const st = lib?.stats || {};
          $('p-total-games').textContent = fmtNum(st.total || 0);
          $('p-completed').textContent = fmtNum(st.completed || 0);
          $('p-playing').textContent = fmtNum(st.playing || 0);
          $('p-hours').textContent = fmtHours(st.totalPlaytimeMinutes || 0);

          const topGames = (lib?.games || [])
            .slice()
            .sort((a, b) => (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0))
            .slice(0, 6);

          $('p-games').innerHTML = topGames.length
            ? topGames.map(g =>
              '<div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#191d28] border border-white/[0.08]">' +
                '<div class="flex items-center gap-2.5 min-w-0">' +
                  (g.coverUrl ? '<img class="w-9 h-12 rounded object-cover bg-[#090b10] shrink-0" src="' + escapeHtml(g.coverUrl.startsWith('/') ? API_URL + g.coverUrl : g.coverUrl) + '" alt="" />' : '') +
                  '<div class="min-w-0">' +
                    '<div class="truncate font-semibold text-xs sm:text-sm text-white">' + escapeHtml(g.title) + '</div>' +
                    '<div class="text-[11px] text-slate-400">' + escapeHtml(g.status || 'backlog') + '</div>' +
                  '</div>' +
                '</div>' +
                '<strong class="text-xs sm:text-sm text-white shrink-0">' + fmtHours(g.playtimeMinutes) + '</strong>' +
              '</div>'
            ).join('')
            : '<div class="text-xs text-slate-400">—</div>';
        }

        void maybeRefreshSessionInBackground(token);
      } catch (err) {
        $('profile-warning-text').textContent = (currentLang === 'vi'
          ? 'Lỗi kết nối máy chủ: '
          : 'Network error while refreshing profile: ') + (err?.message || 'Network error');
        $('profile-warning').classList.remove('hidden');
      }
    }

    async function initGoogleSignIn() {
      try {
        let clientId = '772752742447-4qhtfeqmelvqd4poeb73kb0teukj7puv.apps.googleusercontent.com';
        try {
          const res = await fetch(API_URL + '/api/admin/config');
          const cfg = await res.json();
          if (cfg?.webGoogleClientId) clientId = cfg.webGoogleClientId;
        } catch {}

        const render = () => {
          if (!window.google?.accounts?.id) return false;
          try {
            window.google.accounts.id.initialize({
              client_id: clientId,
              callback: async (resp) => {
                if (!resp?.credential) return;
                $('delete-success-banner').classList.add('hidden');
                $('auth-error').textContent = currentLang === 'vi' ? 'Đang xác thực tài khoản Google...' : 'Signing in with Google...';
                try {
                  const authRes = await fetch(API_URL + '/api/auth/google', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ idToken: resp.credential }),
                  });
                  const data = await authRes.json();
                  if (!authRes.ok || !data?.token) {
                    $('auth-error').textContent = data?.error || 'Google sign-in failed';
                    return;
                  }
                  saveSessionToken(data.token);
                  if (data.user) {
                    saveUserCache({
                      uid: data.user.uid,
                      email: data.user.email,
                      displayName: data.user.displayName,
                      avatarUrl: data.user.photoUrl || '',
                      isAdmin: false,
                    });
                  }
                  $('auth-error').textContent = '';
                  await loadUserProfile();
                } catch (err) {
                  $('auth-error').textContent = (err?.message || err);
                }
              },
            });
            $('google-btn-wrap').innerHTML = '';
            window.google.accounts.id.renderButton($('google-btn-wrap'), {
              theme: 'filled_black',
              size: 'large',
              width: 300,
              text: 'signin_with',
              shape: 'pill',
              logo_alignment: 'left',
            });
            gsiReady = true;
            return true;
          } catch (e) {
            return false;
          }
        };

        if (!render()) {
          const t = setInterval(() => { if (render()) clearInterval(t); }, 200);
          setTimeout(() => clearInterval(t), 8000);
        }
      } catch {}
    }

    function triggerGoogleLogin() {
      if (window.google?.accounts?.id && gsiReady) {
        try { window.google.accounts.id.prompt(); } catch {}
      } else {
        $('auth-error').textContent = currentLang === 'vi'
          ? 'Đang tải nút đăng nhập Google, vui lòng đợi giây lát hoặc tải lại trang.'
          : 'Google Sign-In is still loading. Please wait a moment or reload the page.';
      }
    }

    $('admin-refresh-btn').onclick = () => loadAdminServerStatus();
    $('cf-token-save').onclick = () => {
      const v = $('cf-token-input').value.trim();
      if (v) localStorage.setItem(LS_CF_TOKEN, v);
      loadAdminServerStatus();
    };
    $('cf-token-clear').onclick = () => {
      localStorage.removeItem(LS_CF_TOKEN);
      $('cf-token-input').value = '';
      loadAdminServerStatus();
    };
    $('logout-btn').onclick = () => {
      clearWebSession(true);
      loadUserProfile();
      switchTab('profile');
    };

    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    const urlToken = searchParams.get('token') || searchParams.get('session') || hashParams.get('token');
    if (urlToken && decodeJwtPayload(urlToken.trim())) {
      saveSessionToken(urlToken.trim());
      const cleanHash = hashParams.has('token') ? '' : (window.location.hash || '');
      window.history.replaceState({}, document.title, window.location.pathname + cleanHash);
    }

    const hash = window.location.hash.toLowerCase();
    let initialTab = 'profile';
    if (searchParams.get('tab') === 'intro' || hash === '#intro') {
      initialTab = 'intro';
    } else if (searchParams.get('tab') === 'admin' || hash === '#admin') {
      initialTab = 'admin';
    }

    setLang(currentLang);
    switchTab(initialTab);
    loadPublicCommunity();
    loadUserProfile();
    initGoogleSignIn();

    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        loadUserProfile();
      } else {
        syncSignedInChrome();
      }
    });
    window.addEventListener('storage', (e) => {
      if (!e.key || e.key === LS_SESSION || e.key === LS_ADMIN_SESSION || e.key === LS_USER_CACHE) {
        loadUserProfile();
      }
    });
  </script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const apiUrl = (env.GAMEVAULT_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
    const accountId = env.CF_ACCOUNT_ID || DEFAULT_CF_ACCOUNT_ID;
    const d1Id = env.CF_D1_ID || DEFAULT_CF_D1_ID;
    const workerName = env.CF_WORKER_NAME || DEFAULT_CF_WORKER_NAME;
    const hostname = url.hostname.toLowerCase();

    if (hostname === 'api.gametracking.id.vn') {
      return proxyToGameVault(request, env, apiUrl, url);
    }

    if (url.pathname === '/api/public-summary') {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (env.PUBLIC_SUMMARY_RATE_LIMITER && !(await env.PUBLIC_SUMMARY_RATE_LIMITER.limit({ key: ip })).success) {
        const response = json({ error: 'Too many requests. Please wait and retry.' }, 429);
        response.headers.set('Retry-After', '60');
        return response;
      }
      const proxyHeaders = buildTrustedProxyHeaders(request, env, url.origin);
      const [gamesRes, playersRes] = await Promise.all([
        fetchJsonWithTiming(`${apiUrl}/api/community/rankings?limit=6`, { headers: proxyHeaders }),
        fetchJsonWithTiming(`${apiUrl}/api/community/players?limit=5&sort=hours`, { headers: proxyHeaders }),
      ]);
      return json({
        topGames: gamesRes.data?.items || [],
        topPlayers: playersRes.data?.items || [],
      });
    }

    if (url.pathname === '/api/status') {
      const authCheck = await verifyAdminSession(apiUrl, request.headers.get('Authorization') || '', request, env, url.origin);
      if (!authCheck.ok) {
        return json({ error: authCheck.error }, authCheck.status);
      }

      const cfToken = env.CF_API_TOKEN || request.headers.get('X-CF-Token') || '';
      const proxyHeaders = buildTrustedProxyHeaders(request, env, url.origin);
      const [health, cf] = await Promise.all([
        fetchJsonWithTiming(`${apiUrl}/api/health`, { headers: proxyHeaders }),
        fetchCloudflareMetrics(cfToken, accountId, d1Id, workerName),
      ]);

      return json({
        checkedAt: new Date().toISOString(),
        apiUrl,
        health,
        cloudflare: cf,
        admin: authCheck.admin,
      });
    }

    if (
      url.pathname === '/admin' ||
      url.pathname.startsWith('/admin/') ||
      url.pathname === '/community' ||
      url.pathname.startsWith('/community/') ||
      url.pathname === '/status' ||
      url.pathname === '/status/' ||
      url.pathname === '/health' ||
      url.pathname.startsWith('/api/')
    ) {
      return proxyToGameVault(request, env, apiUrl, url);
    }

    if (url.pathname.startsWith('/invite/')) {
      const invite = /^[/]invite[/](GV-[A-Z0-9]{8})[/]?$/i.exec(url.pathname);
      if (!invite) return new Response('Mã giới thiệu không hợp lệ.', { status: 404 });
      return htmlResponse(INVITE_HTML.replaceAll('__CODE__', invite[1].toUpperCase()), {
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      });
    }

    if (url.pathname.startsWith('/downloads/')) {
      try {
        const relRes = await fetch('https://api.github.com/repos/SonhocCodee/GameVault/releases/latest', {
          headers: { 'User-Agent': 'GameVault-Landing/1.0', Accept: 'application/vnd.github+json' },
          cf: { cacheTtl: 300, cacheEverything: true },
        });
        if (relRes.ok) {
          const rel = await relRes.json();
          const assets = Array.isArray(rel?.assets) ? rel.assets : [];
          const setupAsset =
            assets.find((a) => /^GameVault-Setup-.*\.exe$/i.test(String(a?.name || ''))) ||
            assets.find((a) => /^GameVault-Web-Setup-.*\.exe$/i.test(String(a?.name || '')));
          if (setupAsset?.browser_download_url) {
            return Response.redirect(setupAsset.browser_download_url, 302);
          }
        }
      } catch {}
      return Response.redirect('https://github.com/SonhocCodee/GameVault/releases/latest', 302);
    }

    if (url.pathname === '/privacy' || url.pathname === '/privacy/') {
      return htmlResponse(PRIVACY_HTML);
    }
    if (url.pathname === '/terms' || url.pathname === '/terms/') {
      return htmlResponse(TERMS_HTML);
    }
    if (url.pathname === '/dashboard' || url.pathname === '/dashboard/' || url.pathname === '/profile' || url.pathname === '/profile/') {
      return htmlResponse(renderHtml(''), { 'Cache-Control': 'no-store' });
    }
    const home = url.pathname === '/'
      ? HOME_HTML.replace('</body>', () => LANDING_REBUILD + '</body>')
      : HOME_HTML;
    return htmlResponse(home);
  },
};
