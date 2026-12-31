/**
 * Centralized error formatter for the renderer UI.
 *
 * Converts raw Electron IPC / Node / OS / SQLite / network errors into clear,
 * actionable Vietnamese messages so technical details never leak into the UI.
 * Full technical details should still be logged via console.error at call sites.
 */

const VIETNAMESE_DIACRITICS_RE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

/**
 * Strips Electron IPC wrapper prefixes, JS Error class prefixes, and stack-trace
 * tails from a raw error message string.
 */
export function stripIpcErrorPrefix(raw: string): string {
  let text = String(raw ?? '');
  // Strip stack trace lines starting from the first "\n    at "
  const stackIdx = text.search(/\r?\n\s+at\s+/);
  if (stackIdx !== -1) {
    text = text.slice(0, stackIdx);
  }
  // Repeatedly strip Electron IPC prefixes and leading JS error class prefixes
  let prev = '';
  while (text !== prev) {
    prev = text;
    text = text
      .replace(/^Error invoking remote method '[^']*':\s*/i, '')
      .replace(
        /^(?:Uncaught\s+)?(?:Error|TypeError|RangeError|ReferenceError|SyntaxError|DOMException|AbortError):\s*/i,
        ''
      );
  }
  return text.trim();
}

function extractRawMessage(err: unknown): string {
  if (err == null) return '';
  if (typeof err === 'string') return err;
  if (typeof err === 'object') {
    const obj = err as { message?: unknown; error?: unknown };
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message;
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error;
  }
  return String(err);
}

/**
 * Formats any error into a clear, user-friendly Vietnamese message.
 */
export function formatUserError(
  err: unknown,
  fallback = 'Đã xảy ra lỗi. Vui lòng thử lại.'
): string {
  const cleaned = stripIpcErrorPrefix(extractRawMessage(err));
  if (!cleaned) return fallback;

  // --- Internal Electron IPC / JS runtime errors (never expose to user) ---
  if (
    /no handler registered for/i.test(cleaned) ||
    /reply was never sent/i.test(cleaned) ||
    /an object could not be cloned/i.test(cleaned) ||
    /object has been destroyed/i.test(cleaned) ||
    /cannot read propert/i.test(cleaned) ||
    /is not a function/i.test(cleaned) ||
    /is not defined/i.test(cleaned) ||
    /unexpected token/i.test(cleaned) ||
    /unexpected end of json/i.test(cleaned) ||
    /is not valid json/i.test(cleaned) ||
    /maximum call stack/i.test(cleaned)
  ) {
    return fallback;
  }

  // --- File system / Windows OS errors ---
  if (
    /\bEPERM\b/i.test(cleaned) ||
    /\bEACCES\b/i.test(cleaned) ||
    /operation not permitted/i.test(cleaned) ||
    /permission denied/i.test(cleaned) ||
    /access is denied/i.test(cleaned)
  ) {
    if (/\bmkdir\b/i.test(cleaned) || /[A-Za-z]:\\/.test(cleaned)) {
      return 'Không có quyền tạo hoặc ghi vào thư mục đã chọn. Hãy chọn một thư mục khác có quyền ghi (tránh thư mục gốc ổ C:\\ hoặc thư mục hệ thống).';
    }
    return 'Không có quyền truy cập tệp hoặc thư mục này. Hãy kiểm tra quyền ghi hoặc chọn thư mục khác.';
  }
  if (/\bENOENT\b/i.test(cleaned) || /no such file or directory/i.test(cleaned)) {
    return 'Không tìm thấy tệp hoặc thư mục đã chọn. Vui lòng kiểm tra lại đường dẫn.';
  }
  if (/\bENOSPC\b/i.test(cleaned) || /no space left on device/i.test(cleaned)) {
    return 'Ổ đĩa đã đầy. Hãy giải phóng thêm dung lượng rồi thử lại.';
  }
  if (/\bEBUSY\b/i.test(cleaned) || /resource busy or locked/i.test(cleaned)) {
    return 'Tệp hoặc thư mục đang được chương trình khác sử dụng. Hãy đóng game hoặc ứng dụng liên quan rồi thử lại.';
  }
  if (/\bEROFS\b/i.test(cleaned) || /read-only file system/i.test(cleaned)) {
    return 'Ổ đĩa hoặc thư mục đang ở chế độ chỉ đọc. Hãy chọn một thư mục khác.';
  }
  if (/\bENOTDIR\b/i.test(cleaned) || /\bEISDIR\b/i.test(cleaned)) {
    return 'Đường dẫn đã chọn không hợp lệ. Vui lòng chọn lại đúng tệp hoặc thư mục.';
  }
  if (/\bENAMETOOLONG\b/i.test(cleaned)) {
    return 'Đường dẫn hoặc tên tệp quá dài. Hãy chọn thư mục có đường dẫn ngắn hơn.';
  }
  if (/\bEMFILE\b/i.test(cleaned) || /\bENFILE\b/i.test(cleaned)) {
    return 'Hệ thống đang mở quá nhiều tệp cùng lúc. Hãy thử lại sau giây lát.';
  }

  // --- Network / Fetch / DNS / Timeout ---
  if (
    /ERR_INTERNET_DISCONNECTED/i.test(cleaned) ||
    /network offline/i.test(cleaned) ||
    /ERR_NETWORK_CHANGED/i.test(cleaned) ||
    /\bENETUNREACH\b/i.test(cleaned) ||
    /\bEHOSTUNREACH\b/i.test(cleaned)
  ) {
    return 'Không có kết nối mạng. Vui lòng kiểm tra Internet rồi thử lại.';
  }
  if (
    /\bETIMEDOUT\b/i.test(cleaned) ||
    /ERR_TIMED_OUT/i.test(cleaned) ||
    /ERR_CONNECTION_TIMED_OUT/i.test(cleaned) ||
    /timed out/i.test(cleaned) ||
    /\btimeout\b/i.test(cleaned) ||
    /AbortError/i.test(cleaned) ||
    /operation was aborted/i.test(cleaned)
  ) {
    return 'Kết nối quá thời gian chờ. Vui lòng kiểm tra mạng và thử lại.';
  }
  if (
    /\bENOTFOUND\b/i.test(cleaned) ||
    /\bEAI_AGAIN\b/i.test(cleaned) ||
    /ERR_NAME_NOT_RESOLVED/i.test(cleaned) ||
    /\bECONNREFUSED\b/i.test(cleaned) ||
    /\bECONNRESET\b/i.test(cleaned) ||
    /\bECONNABORTED\b/i.test(cleaned) ||
    /ERR_CONNECTION_REFUSED/i.test(cleaned) ||
    /ERR_CONNECTION_RESET/i.test(cleaned) ||
    /ERR_CONNECTION_CLOSED/i.test(cleaned) ||
    /ERR_ADDRESS_UNREACHABLE/i.test(cleaned) ||
    /fetch failed/i.test(cleaned) ||
    /Failed to fetch/i.test(cleaned) ||
    /NetworkError/i.test(cleaned) ||
    /Load failed/i.test(cleaned) ||
    /net::ERR_/i.test(cleaned) ||
    /socket hang up/i.test(cleaned)
  ) {
    return 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra kết nối mạng và thử lại.';
  }

  // --- SQLite / DB ---
  if (/UNIQUE constraint/i.test(cleaned)) {
    return 'Dữ liệu này đã tồn tại.';
  }
  if (
    /SQLITE_BUSY/i.test(cleaned) ||
    /SQLITE_LOCKED/i.test(cleaned) ||
    /database is locked/i.test(cleaned)
  ) {
    return 'Cơ sở dữ liệu đang bận. Vui lòng thử lại sau vài giây.';
  }
  if (/SQLITE_FULL/i.test(cleaned)) {
    return 'Ổ đĩa đã đầy, không thể lưu dữ liệu. Hãy giải phóng dung lượng rồi thử lại.';
  }
  if (/SQLITE_READONLY/i.test(cleaned)) {
    return 'Không thể ghi dữ liệu vì cơ sở dữ liệu đang ở chế độ chỉ đọc.';
  }
  if (/SQLITE_CORRUPT/i.test(cleaned) || /database disk image is malformed/i.test(cleaned)) {
    return 'Tệp dữ liệu cục bộ bị lỗi. Hãy khởi động lại ứng dụng hoặc liên hệ hỗ trợ.';
  }

  // --- OAuth / Auth ---
  if (/access_denied/i.test(cleaned)) {
    return 'Tài khoản chưa được cấp quyền truy cập hoặc bạn đã từ chối đăng nhập. Vui lòng thử lại.';
  }
  if (/invalid_grant/i.test(cleaned)) {
    return 'Phiên đăng nhập Google đã hết hạn. Vui lòng đăng nhập lại.';
  }

  // --- Raw HTTP status errors (only when message has no Vietnamese diacritics) ---
  if (!VIETNAMESE_DIACRITICS_RE.test(cleaned)) {
    if (/\b401\b|Unauthorized/i.test(cleaned)) {
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }
    if (/\b403\b|Forbidden/i.test(cleaned)) {
      return 'Bạn không có quyền thực hiện thao tác này.';
    }
    if (/\b404\b|Not Found/i.test(cleaned)) {
      return 'Không tìm thấy dữ liệu yêu cầu trên máy chủ.';
    }
    if (/\b413\b|Payload Too Large/i.test(cleaned)) {
      return 'Dữ liệu hoặc tệp tải lên vượt quá dung lượng cho phép.';
    }
    if (/\b429\b|Too Many Requests/i.test(cleaned)) {
      return 'Bạn thao tác quá nhanh. Vui lòng đợi một lát rồi thử lại.';
    }
    if (
      /\b50[0234]\b|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout/i.test(
        cleaned
      )
    ) {
      return 'Máy chủ đang gặp sự cố tạm thời. Vui lòng thử lại sau.';
    }
  }

  // --- Safety net for remaining raw technical / English system errors ---
  if (
    /\bE[A-Z]{3,10}:/i.test(cleaned) ||
    /\bSQLITE_/i.test(cleaned) ||
    /\bspawn\b.*\bENOENT\b/i.test(cleaned) ||
    /getaddrinfo/i.test(cleaned)
  ) {
    return fallback;
  }
  if (!VIETNAMESE_DIACRITICS_RE.test(cleaned)) {
    if (
      /\bError:/i.test(cleaned) ||
      /\bfailed:/i.test(cleaned) ||
      /[A-Za-z]:\\/.test(cleaned) ||
      /\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+/.test(cleaned)
    ) {
      return fallback;
    }
  }

  // --- Preserve clean message ---
  return cleaned.length > 280 ? `${cleaned.slice(0, 277)}...` : cleaned;
}
