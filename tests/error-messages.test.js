import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatUserError,
  stripIpcErrorPrefix,
} from '../src/renderer/utils/error-messages.ts';

describe('Renderer Error Formatter Suite', () => {
  test('strips Electron IPC wrapper, JS Error prefix, and stack traces', () => {
    const raw = "Error invoking remote method 'settings:save': Error: EPERM: operation not permitted, mkdir 'C:\\'\n    at Object.foo (C:\\app\\main.js:10:5)";
    const stripped = stripIpcErrorPrefix(raw);
    assert.equal(stripped, "EPERM: operation not permitted, mkdir 'C:\\'");
  });

  test('formats the exact screenshot EPERM mkdir C:\\ error into clear Vietnamese', () => {
    const raw = "Error invoking remote method 'settings:save': Error: EPERM: operation not permitted, mkdir 'C:\\'";
    const msg = formatUserError(raw);
    assert.match(msg, /quyền|thư mục/i);
    assert.doesNotMatch(msg, /Error invoking/i);
    assert.doesNotMatch(msg, /\bEPERM\b/);
    assert.doesNotMatch(msg, /\bmkdir\b/);
  });

  test('formats filesystem errors (EPERM, EACCES, ENOENT, ENOSPC, EBUSY, EROFS, ENOTDIR, ENAMETOOLONG)', () => {
    const cases = [
      ['EPERM: operation not permitted, open D:\\foo', /quyền/i],
      ['EACCES: permission denied, open D:\\foo', /quyền/i],
      ['ENOENT: no such file or directory, open D:\\missing\\file.txt', /Không tìm thấy/i],
      ['ENOSPC: no space left on device, write', /Ổ đĩa đã đầy/i],
      ['EBUSY: resource busy or locked, unlink D:\\save.dat', /đang được chương trình khác sử dụng/i],
      ['EROFS: read-only file system, mkdir /mnt/ro', /chỉ đọc/i],
      ['ENOTDIR: not a directory, scandir D:\\file.txt', /không hợp lệ/i],
      ['ENAMETOOLONG: name too long, mkdir', /quá dài/i],
    ];
    for (const [raw, expected] of cases) {
      const msg = formatUserError(raw);
      assert.match(msg, expected, `Expected ${raw} to match ${expected}, got: ${msg}`);
      assert.doesNotMatch(msg, /\bE[A-Z]{3,10}\b/, `POSIX code leaked for ${raw}: ${msg}`);
    }
  });

  test('formats network / fetch / DNS / timeout errors', () => {
    const cases = [
      ['fetch failed', /kết nối mạng|kết nối tới máy chủ/i],
      ['Failed to fetch', /kết nối mạng|kết nối tới máy chủ/i],
      ['net::ERR_INTERNET_DISCONNECTED', /Không có kết nối mạng/i],
      ['getaddrinfo ENOTFOUND api.example.com', /Không thể kết nối tới máy chủ/i],
      ['ETIMEDOUT', /quá thời gian chờ/i],
      ['connect ECONNREFUSED 127.0.0.1:443', /Không thể kết nối tới máy chủ/i],
      ['net::ERR_CONNECTION_RESET', /Không thể kết nối tới máy chủ/i],
      ['AbortError: The operation was aborted', /quá thời gian chờ/i],
    ];
    for (const [raw, expected] of cases) {
      const msg = formatUserError(raw);
      assert.match(msg, expected, `Expected ${raw} to match ${expected}, got: ${msg}`);
    }
  });

  test('formats SQLite / database errors', () => {
    assert.match(formatUserError('SQLITE_BUSY: database is locked'), /Cơ sở dữ liệu đang bận/i);
    assert.match(formatUserError('SQLITE_FULL: database or disk is full'), /Ổ đĩa đã đầy/i);
    assert.match(formatUserError('SQLITE_CORRUPT: database disk image is malformed'), /bị lỗi/i);
    assert.match(formatUserError('UNIQUE constraint failed: games.title'), /đã tồn tại/i);
  });

  test('formats OAuth and raw HTTP status errors', () => {
    assert.match(formatUserError('Google trả về lỗi: access_denied'), /chưa được cấp quyền|từ chối/i);
    assert.match(formatUserError('invalid_grant: Token has been expired or revoked'), /hết hạn/i);
    assert.match(
      formatUserError('Google Drive connection test failed: HTTP 401'),
      /Phiên đăng nhập đã hết hạn/i
    );
    assert.match(
      formatUserError('Request failed: HTTP 429'),
      /thao tác quá nhanh/i
    );
    assert.match(
      formatUserError('Internal Server Error: HTTP 500'),
      /Máy chủ đang gặp sự cố/i
    );
    assert.match(
      formatUserError('Service Unavailable: HTTP 503'),
      /Máy chủ đang gặp sự cố/i
    );
  });

  test('hides internal Electron IPC and JS runtime errors behind fallback', () => {
    const fallback = 'Thao tác thất bại. Vui lòng thử lại.';
    const cases = [
      "Error invoking remote method 'foo:bar': Error: No handler registered for 'foo:bar'",
      'Error: reply was never sent',
      'TypeError: Cannot read properties of undefined (reading "title")',
      'SyntaxError: Unexpected token < in JSON at position 0',
      'An object could not be cloned.',
      'Object has been destroyed',
      'Maximum call stack size exceeded',
    ];
    for (const raw of cases) {
      const msg = formatUserError(raw, fallback);
      assert.equal(msg, fallback, `Expected fallback for ${raw}, got: ${msg}`);
    }
  });

  test('preserves already-clear Vietnamese messages including paths and HTTP codes', () => {
    const cases = [
      'Bucket "my-bucket" không tồn tại (HTTP 404)',
      'Không thể dùng trực tiếp thư mục gốc ổ hệ thống (C:\\). Hãy chọn thư mục con.',
      'Tài khoản chưa được cấp quyền truy cập.',
      'Đã có lỗi khi đồng bộ thư viện lên Cloudflare.',
    ];
    for (const raw of cases) {
      assert.equal(formatUserError(raw), raw);
    }
  });

  test('accepts objects with .error or .message and falls back on empty input', () => {
    assert.match(formatUserError({ error: 'ENOENT: no such file' }), /Không tìm thấy/i);
    assert.match(formatUserError(new Error('fetch failed')), /kết nối/i);
    assert.equal(formatUserError('', 'Dự phòng'), 'Dự phòng');
    assert.equal(formatUserError(null, 'Dự phòng'), 'Dự phòng');
  });
});
