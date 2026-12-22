import { authenticate, isAdminUser } from './auth.ts';
import { clearCommunityNowPlaying } from './community-live.ts';
import { checkRateLimit } from './request-limits.ts';
import type { Env, RouteHandler } from './types.ts';
import { errorResponse, jsonResponse, PayloadTooLargeError, readJsonBody, readOptionalJsonBody } from './utils.ts';

export interface AccountUnbanAppealInfo {
  id: number;
  status: 'pending' | 'approved' | 'rejected';
  message: string;
  adminNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface AccountBanStatusResponse {
  banned: boolean;
  reason: string | null;
  detectedExe: string | null;
  bannedAt: string | null;
  offenseCount: number;
  permanent: boolean;
  appeal: AccountUnbanAppealInfo | null;
}

export async function isAccountBanned(env: Env, uid: string): Promise<boolean> {
  if (!uid) return false;
  try {
    const row = await env.DB.prepare(
      'SELECT 1 AS banned FROM account_bans WHERE uid = ? AND active = 1 LIMIT 1',
    )
      .bind(uid)
      .first<{ banned: number }>();
    return Boolean(row?.banned);
  } catch (err) {
    // Allow graceful operation if migration 0047 has not yet been applied in rolling deploys.
    if (String(err).includes('no such table: account_bans')) return false;
    throw err;
  }
}

export async function getAccountBanStatus(
  env: Env,
  uid: string,
): Promise<AccountBanStatusResponse> {
  try {
    const [banRow, appealRow] = await Promise.all([
      env.DB.prepare(
        `SELECT reason, detected_exe, banned_at, offense_count, permanent
         FROM account_bans
         WHERE uid = ? AND active = 1
         LIMIT 1`,
      )
        .bind(uid)
        .first<{
          reason: string;
          detected_exe: string | null;
          banned_at: string;
          offense_count: number;
          permanent: number;
        }>(),
      env.DB.prepare(
        `SELECT id, status, message, admin_note, created_at, reviewed_at
         FROM account_unban_appeals
         WHERE uid = ?
         ORDER BY id DESC
         LIMIT 1`,
      )
        .bind(uid)
        .first<{
          id: number;
          status: 'pending' | 'approved' | 'rejected';
          message: string;
          admin_note: string | null;
          created_at: string;
          reviewed_at: string | null;
        }>(),
    ]);

    return {
      banned: Boolean(banRow),
      reason: banRow?.reason || null,
      detectedExe: banRow?.detected_exe || null,
      bannedAt: banRow?.banned_at || null,
      offenseCount: Number(banRow?.offense_count || 0),
      permanent: Boolean(banRow?.permanent),
      appeal: appealRow
        ? {
            id: Number(appealRow.id),
            status: appealRow.status,
            message: appealRow.message,
            adminNote: appealRow.admin_note || null,
            createdAt: appealRow.created_at,
            reviewedAt: appealRow.reviewed_at || null,
          }
        : null,
    };
  } catch (err) {
    if (String(err).includes('no such table: account_bans')) {
      return {
        banned: false,
        reason: null,
        detectedExe: null,
        bannedAt: null,
        offenseCount: 0,
        permanent: false,
        appeal: null,
      };
    }
    throw err;
  }
}

export const handleGetBanStatus: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse('Unauthorized', 401);
  const status = await getAccountBanStatus(env, user.uid);
  return jsonResponse(status, 200, { 'Cache-Control': 'private, no-store' });
};

export const handleReportPubgViolation: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse('Unauthorized', 401);

  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, `ban-pubg:${user.uid}`);
  if (limited) return limited;

  let body: any = {};
  try {
    body = (await readOptionalJsonBody(request, 4 * 1024)) || {};
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    body = {};
  }

  const detectedExe =
    typeof body?.exeName === 'string' ? body.exeName.trim().slice(0, 120) : 'TslGame.exe';
  const detectedTitle =
    typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : 'PUBG: BATTLEGROUNDS';

  // Keep idempotent to save D1 rows written when already banned.
  const alreadyBanned = await isAccountBanned(env, user.uid);
  if (!alreadyBanned) {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO account_bans (uid, reason, detected_exe, detected_title, banned_at, unbanned_at, unbanned_by, active, offense_count, permanent)
         VALUES (?, 'pubg_detected', ?, ?, datetime('now'), NULL, NULL, 1, 1, 0)
         ON CONFLICT(uid) DO UPDATE SET
           reason = 'pubg_detected',
           detected_exe = excluded.detected_exe,
           detected_title = excluded.detected_title,
           banned_at = datetime('now'),
           unbanned_at = NULL,
           unbanned_by = NULL,
           active = 1,
           offense_count = account_bans.offense_count + 1,
           permanent = CASE WHEN account_bans.offense_count + 1 >= 2 THEN 1 ELSE 0 END`,
      ).bind(user.uid, detectedExe || null, detectedTitle || null),
      env.DB.prepare(
        `INSERT INTO community_profiles (uid, nickname, suspended)
         VALUES (?, 'Player', 1)
         ON CONFLICT(uid) DO UPDATE SET suspended = 1`,
      ).bind(user.uid),
      env.DB.prepare('DELETE FROM community_library WHERE uid = ?').bind(user.uid),
    ]);
    await clearCommunityNowPlaying(env, user.uid).catch(() => {});
  }

  const status = await getAccountBanStatus(env, user.uid);
  return jsonResponse(status, 200, { 'Cache-Control': 'private, no-store' });
};

export const handleSubmitUnbanAppeal: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse('Unauthorized', 401);

  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, `unban-appeal:${user.uid}`);
  if (limited) return limited;

  let body: any;
  try {
    body = await readJsonBody(request, 8 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (message.length < 10 || message.length > 1000) {
    return errorResponse('Nội dung yêu cầu mở khóa phải từ 10 đến 1000 ký tự.', 400);
  }

  const currentStatus = await getAccountBanStatus(env, user.uid);
  if (!currentStatus.banned) {
    return errorResponse('Tài khoản của bạn hiện không bị cấm.', 400);
  }
  if (currentStatus.permanent) {
    return errorResponse('Tài khoản đã bị cấm vĩnh viễn do tái phạm chơi PUBG. Không thể gửi yêu cầu mở khóa.', 403);
  }

  const existingPending = await env.DB.prepare(
    `SELECT id FROM account_unban_appeals WHERE uid = ? AND status = 'pending' LIMIT 1`,
  )
    .bind(user.uid)
    .first<{ id: number }>();

  if (existingPending) {
    return errorResponse('Bạn đã có một yêu cầu mở khóa đang chờ admin duyệt.', 409);
  }

  await env.DB.prepare(
    `INSERT INTO account_unban_appeals (uid, message, status, created_at)
     VALUES (?, ?, 'pending', datetime('now'))`,
  )
    .bind(user.uid, message)
    .run();

  const status = await getAccountBanStatus(env, user.uid);
  return jsonResponse(status, 201, { 'Cache-Control': 'private, no-store' });
};

export const handleAdminListBans: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!isAdminUser(user, env)) {
    return errorResponse('Forbidden', 403);
  }

  try {
    const rows = (
      await env.DB.prepare(
        `SELECT
           b.uid,
           b.reason,
           b.detected_exe AS detectedExe,
           b.detected_title AS detectedTitle,
           b.banned_at AS bannedAt,
           b.active,
           b.offense_count AS offenseCount,
           b.permanent,
           b.unbanned_at AS unbannedAt,
           b.unbanned_by AS unbannedBy,
           u.email,
           u.display_name AS displayName,
           u.photo_url AS photoUrl,
           a.id AS appealId,
           a.status AS appealStatus,
           a.message AS appealMessage,
           a.admin_note AS appealAdminNote,
           a.created_at AS appealCreatedAt,
           a.reviewed_at AS appealReviewedAt
         FROM account_bans b
         LEFT JOIN users u ON u.uid = b.uid
         LEFT JOIN account_unban_appeals a ON a.id = (
           SELECT a2.id FROM account_unban_appeals a2
           WHERE a2.uid = b.uid
           ORDER BY a2.id DESC
           LIMIT 1
         )
         ORDER BY b.active DESC,
                  CASE WHEN a.status = 'pending' THEN 0 ELSE 1 END ASC,
                  b.banned_at DESC
         LIMIT 100`,
      ).all<any>()
    ).results || [];

    return jsonResponse({ bans: rows }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (err) {
    if (String(err).includes('no such table: account_bans')) {
      return jsonResponse({ bans: [] }, 200, { 'Cache-Control': 'private, no-store' });
    }
    throw err;
  }
};

export const handleAdminUnbanUser: RouteHandler = async (request, env, ctx) => {
  const admin = await authenticate(request, env);
  if (!isAdminUser(admin, env) || !admin) {
    return errorResponse('Forbidden', 403);
  }

  const uid = String(ctx.params?.uid || '').trim();
  if (!uid) return errorResponse('Missing uid', 400);

  const existingBan = await env.DB.prepare(
    'SELECT permanent FROM account_bans WHERE uid = ? LIMIT 1',
  )
    .bind(uid)
    .first<{ permanent: number }>();
  if (existingBan?.permanent) {
    return errorResponse('Tài khoản đã bị cấm vĩnh viễn do tái phạm.', 403);
  }

  let body: any = {};
  try {
    body = (await readOptionalJsonBody(request, 4 * 1024)) || {};
  } catch {
    body = {};
  }
  const adminNote = typeof body?.adminNote === 'string' ? body.adminNote.trim().slice(0, 500) : null;

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE account_bans
       SET active = 0, unbanned_at = datetime('now'), unbanned_by = ?
       WHERE uid = ?`,
    ).bind(admin.email, uid),
    env.DB.prepare(
      `UPDATE account_unban_appeals
       SET status = 'approved', admin_note = COALESCE(?, admin_note), reviewed_by = ?, reviewed_at = datetime('now')
       WHERE uid = ? AND status = 'pending'`,
    ).bind(adminNote, admin.email, uid),
    env.DB.prepare(
      `UPDATE community_profiles SET suspended = 0 WHERE uid = ?`,
    ).bind(uid),
  ]);

  return jsonResponse({ success: true, uid });
};

export const handleAdminRejectAppeal: RouteHandler = async (request, env, ctx) => {
  const admin = await authenticate(request, env);
  if (!isAdminUser(admin, env) || !admin) {
    return errorResponse('Forbidden', 403);
  }

  const uid = String(ctx.params?.uid || '').trim();
  if (!uid) return errorResponse('Missing uid', 400);

  const existingBan = await env.DB.prepare(
    'SELECT permanent FROM account_bans WHERE uid = ? LIMIT 1',
  )
    .bind(uid)
    .first<{ permanent: number }>();
  if (existingBan?.permanent) {
    return errorResponse('Tài khoản đã bị cấm vĩnh viễn do tái phạm.', 403);
  }

  let body: any = {};
  try {
    body = (await readOptionalJsonBody(request, 4 * 1024)) || {};
  } catch {
    body = {};
  }
  const adminNote = typeof body?.adminNote === 'string' ? body.adminNote.trim().slice(0, 500) : null;

  await env.DB.prepare(
    `UPDATE account_unban_appeals
     SET status = 'rejected', admin_note = COALESCE(?, admin_note), reviewed_by = ?, reviewed_at = datetime('now')
     WHERE uid = ? AND status = 'pending'`,
  )
    .bind(adminNote, admin.email, uid)
    .run();

  return jsonResponse({ success: true, uid });
};
