import type { RouteHandler, HardwareProfile, HardwareMachineProfile } from '../types.ts';
import { authenticate, isAdminUser } from '../auth.ts';
import { checkRateLimit } from '../request-limits.ts';
import { jsonResponse, errorResponse, readJsonBody, readOptionalJsonBody, PayloadTooLargeError } from '../utils.ts';
import { safeName } from '../community-common.ts';
import { reconcileHardwareProfiles } from '../hardware-profiles.ts';
import { deleteCommunityImagesFromCloud } from './images.ts';
import { clearCommunityNowPlaying } from '../community-live.ts';

function sanitizeMachineKey(raw: unknown, cpu: string, gpu: string, ramGb: number): string {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (cleaned) return cleaned;
  }
  const sig = `${cpu}|${gpu}|${ramGb}`.toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < sig.length; i++) {
    hash ^= sig.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `hw-${(hash >>> 0).toString(16)}`;
}

export const handleGetUser: RouteHandler = async (request, env, ctx) => {
  const requestingUser = await authenticate(request, env);
  const uid = ctx.params?.uid;
  if (!uid) {
    return errorResponse('Missing uid in path', 400);
  }

  const [row, hwRows] = await Promise.all([
    env.DB.prepare(
      `SELECT uid, email, display_name AS displayName, photo_url AS photoUrl,
              gpu, cpu, ram_gb AS ramGb, created_at AS createdAt, updated_at AS updatedAt
       FROM users
       WHERE uid = ?`
    )
      .bind(uid)
      .first<any>(),
    env.DB.prepare(
      `SELECT machine_key AS machineKey, machine_name AS machineName,
              gpu, cpu, ram_gb AS ramGb, first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt
       FROM user_hardware_profiles
       WHERE uid = ?
       ORDER BY last_seen_at DESC`
    )
      .bind(uid)
      .all<any>()
      .catch(() => ({ results: [] })),
  ]);

  if (!row) {
    return errorResponse('User not found', 404);
  }

  const hardwareProfiles: HardwareMachineProfile[] = (hwRows.results || []).map((h: any) => ({
    machineKey: String(h.machineKey || ''),
    machineName: String(h.machineName || ''),
    gpu: String(h.gpu || ''),
    cpu: String(h.cpu || ''),
    ramGb: Number(h.ramGb || 0),
    firstSeenAt: h.firstSeenAt || '',
    lastSeenAt: h.lastSeenAt || '',
  }));

  const canViewDeviceDetails = requestingUser?.uid === uid || isAdminUser(requestingUser, env);
  const devices = reconcileHardwareProfiles(hardwareProfiles).map(group => group.profile);
  const visibleDevices = canViewDeviceDetails ? devices : devices
    .map(({ gpu, cpu, ramGb }) => ({ gpu, cpu, ramGb }))
    .sort((a, b) => a.gpu.localeCompare(b.gpu) || a.cpu.localeCompare(b.cpu) || a.ramGb - b.ramGb);

  return jsonResponse({
    uid: row.uid,
    email: canViewDeviceDetails ? row.email || '' : '',
    displayName: safeName(row.displayName),
    photoUrl: row.photoUrl || '',
    gpu: row.gpu || '',
    cpu: row.cpu || '',
    ramGb: row.ramGb != null ? Number(row.ramGb) : 0,
    hardwareProfiles: visibleDevices.slice(0, 20),
    ...(canViewDeviceDetails ? { createdAt: row.createdAt, updatedAt: row.updatedAt } : {}),
  }, 200, { 'Cache-Control': 'private, no-store', Vary: 'Authorization' });
};

export const handleUpdateHardware: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Unauthorized', 401);
  }

  let body: any;
  try {
    body = await readJsonBody(request, 16 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  const gpu = typeof body?.gpu === 'string' ? body.gpu.trim().slice(0, 80) : '';
  const cpu = typeof body?.cpu === 'string' ? body.cpu.trim().slice(0, 80) : '';
  const ramGb = Math.max(0, Math.min(512, Math.round(Number(body?.ramGb) || 0)));
  const machineName = typeof body?.machineName === 'string' ? body.machineName.trim().slice(0, 64) : '';
  const machineKey = sanitizeMachineKey(body?.machineKey, cpu, gpu, ramGb);

  const existingRows = await env.DB.prepare(
    `SELECT machine_key AS machineKey, machine_name AS machineName,
            gpu, cpu, ram_gb AS ramGb, first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt
     FROM user_hardware_profiles WHERE uid = ?`
  ).bind(user.uid).all<HardwareMachineProfile>();
  const existing = existingRows.results || [];
  const previous = existing.find(profile => profile.machineKey === machineKey);
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const groups = reconcileHardwareProfiles([
    ...existing.filter(profile => profile.machineKey !== machineKey),
    {
      machineKey,
      machineName: machineName || previous?.machineName || '',
      gpu,
      cpu,
      ramGb,
      firstSeenAt: previous?.firstSeenAt || now,
      lastSeenAt: now,
    },
  ]);
  const saved = groups.find(group => group.sourceKeys.includes(machineKey))!.profile;
  const hardwareStatements = groups.filter(group => group.sourceKeys.length > 1 || group.sourceKeys.includes(machineKey))
    .flatMap(group => {
      const profile = group.profile;
      return [
        env.DB.prepare(
          `INSERT INTO user_hardware_profiles (
             uid, machine_key, machine_name, gpu, cpu, ram_gb, first_seen_at, last_seen_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(uid, machine_key) DO UPDATE SET
             machine_name = excluded.machine_name,
             gpu = excluded.gpu,
             cpu = excluded.cpu,
             ram_gb = excluded.ram_gb,
             first_seen_at = MIN(user_hardware_profiles.first_seen_at, excluded.first_seen_at),
             last_seen_at = MAX(user_hardware_profiles.last_seen_at, excluded.last_seen_at)`
        ).bind(user.uid, profile.machineKey, profile.machineName, profile.gpu, profile.cpu,
          profile.ramGb, profile.firstSeenAt, profile.lastSeenAt),
        ...group.sourceKeys.filter(key => key !== profile.machineKey).map(key => env.DB.prepare(
          'DELETE FROM user_hardware_profiles WHERE uid = ? AND machine_key = ?'
        ).bind(user.uid, key)),
      ];
    });

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (uid, email, display_name, gpu, cpu, ram_gb, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(uid) DO UPDATE SET
         gpu = excluded.gpu,
         cpu = excluded.cpu,
         ram_gb = excluded.ram_gb,
         updated_at = datetime('now')
       WHERE users.gpu IS NOT excluded.gpu
          OR users.cpu IS NOT excluded.cpu
          OR users.ram_gb IS NOT excluded.ram_gb`
    ).bind(user.uid, user.email, user.displayName || user.email, gpu, cpu, ramGb),
    ...hardwareStatements,
  ]);

  const hardware: HardwareProfile = {
    gpu,
    cpu,
    ramGb,
    machineKey: saved.machineKey,
    machineName: saved.machineName,
  };

  return jsonResponse(hardware);
};

export const handleUserHeartbeat: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Unauthorized', 401);
  }

  let body: any = {};
  try {
    body = await readOptionalJsonBody(request, 16 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    body = {};
  }

  const offline = body?.offline === true;
  const isOnline = offline ? 0 : 1;
  const activeGame = offline
    ? ''
    : typeof body?.activeGame === 'string'
      ? body.activeGame.trim().slice(0, 120)
      : '';
  const activeMachine = offline
    ? ''
    : typeof body?.machineName === 'string'
      ? body.machineName.trim().slice(0, 64)
      : '';

  await env.DB.prepare(
    `INSERT INTO users (uid, email, display_name, is_online, last_active_at, active_game, active_machine, created_at, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'), ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(uid) DO UPDATE SET
       is_online = excluded.is_online,
       last_active_at = datetime('now'),
       active_game = excluded.active_game,
       active_machine = CASE WHEN excluded.is_online = 1 AND excluded.active_machine != '' THEN excluded.active_machine ELSE CASE WHEN excluded.is_online = 0 THEN '' ELSE users.active_machine END END
     WHERE users.is_online IS NOT excluded.is_online
        OR users.active_game IS NOT excluded.active_game
        OR (excluded.active_machine != '' AND users.active_machine IS NOT excluded.active_machine)
        OR users.last_active_at IS NULL
        OR users.last_active_at < datetime('now','-1 minute')
        OR date(users.last_active_at,'+7 hours') != date('now','+7 hours')`
  )
    .bind(user.uid, user.email, user.displayName || user.email, isOnline, activeGame, activeMachine)
    .run();

  return jsonResponse({ ok: true, isOnline: Boolean(isOnline) });
};

export async function adminUserCount(env: import('../types.ts').Env) {
  try {
    const count = await env.DB.prepare('SELECT total FROM admin_user_count WHERE id=1').first<{total:number}>();
    if (count) return count;
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }
  return env.DB.prepare('SELECT COUNT(*) AS total FROM users').first<{total:number}>();
}

export const handleAdminGetUsers: RouteHandler = async (request, env, ctx) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse('Unauthorized', 401);
  if (!isAdminUser(user, env)) return errorResponse('Forbidden', 403);

  const detail = ctx.url.searchParams.get('detail');
  if (detail === '') return errorResponse('Missing user ID', 400);
  const summary = !detail && ctx.url.searchParams.get('summary') === '1';
  const q = (ctx.url.searchParams.get('query') || '').trim();
  const onlineOnly = ctx.url.searchParams.get('onlineOnly') === '1' || ctx.url.searchParams.get('onlineOnly') === 'true';
  const limit = detail ? 1 : Math.min(summary ? 20 : 200, Math.max(1, Math.floor(Number(ctx.url.searchParams.get('limit')) || 100)));
  const offset = detail ? 0 : Math.max(0, Math.floor(Number(ctx.url.searchParams.get('offset')) || 0));
  const sort = ctx.url.searchParams.get('sort') === 'inactive' ? 'inactive' : 'recent';
  const rawInactiveDays = Number(ctx.url.searchParams.get('inactiveDays') || 0);
  const inactiveDays = Number.isFinite(rawInactiveDays) && rawInactiveDays > 0 ? Math.min(3650, Math.floor(rawInactiveDays)) : 0;

  const conditions: string[] = [];
  const filterParams: any[] = [];
  if (detail) {
    conditions.push('u.uid = ?');
    filterParams.push(detail);
  }
  if (summary && ctx.url.searchParams.get('playing') === '1') {
    conditions.push("(COALESCE(u.active_game,'') <> '' OR u.uid IN (SELECT value FROM json_each(?)))");
    filterParams.push(JSON.stringify(ctx.url.searchParams.getAll('live')));
  }
  if (q) {
    conditions.push('(u.display_name LIKE ? OR u.email LIKE ? OR u.uid LIKE ?)');
    const likePattern = `%${q}%`;
    filterParams.push(likePattern, likePattern, likePattern);
  }
  if (onlineOnly) {
    conditions.push("u.is_online = 1 AND u.last_active_at >= datetime('now', '-12 hours')");
  }
  if (inactiveDays > 0) {
    conditions.push("((u.is_online = 1 AND u.last_active_at >= datetime('now', '-12 hours')) IS NOT TRUE) AND COALESCE(u.last_active_at, u.updated_at, u.created_at) < datetime('now', ?)");
    filterParams.push(`-${inactiveDays} days`);
  }
  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const listParams = [...filterParams, limit, offset];

  const fields = `SELECT u.uid, u.email, u.display_name AS displayName, u.photo_url AS photoUrl,
       u.last_active_at AS lastActiveAt, u.active_game AS activeGame, u.active_machine AS activeMachine,
       CASE WHEN u.is_online=1 AND u.last_active_at >= datetime('now','-12 hours') THEN 1 ELSE 0 END AS isOnlineNow,
       u.created_at AS createdAt, u.updated_at AS updatedAt
       ${summary ? '' : ', u.gpu, u.cpu, u.ram_gb AS ramGb'}
    FROM users u`;
  const online = "u.is_online=1 AND u.last_active_at >= datetime('now','-12 hours')";
  const ordinaryPage = summary && !whereSql && sort === 'recent';
  const direction = sort === 'inactive' ? 'ASC' : 'DESC';
  // A filtered page has a constant online flag, so order directly by the indexed timestamp.
  const priority = inactiveDays || onlineOnly ? '' : `isOnlineNow ${direction}, `;
  const activityTime = onlineOnly ? 'u.last_active_at' : 'COALESCE(u.last_active_at, u.updated_at, u.created_at)';
  // Each branch can stop at the page boundary using its own index.
  const base = ordinaryPage ? `
    SELECT * FROM (${fields} WHERE ${online} ORDER BY u.last_active_at DESC, u.uid)
    UNION ALL
    SELECT * FROM (${fields} WHERE (${online}) IS NOT TRUE
      ORDER BY COALESCE(u.last_active_at, u.updated_at, u.created_at) DESC, u.uid)
    LIMIT ? OFFSET ?` : `${fields} ${whereSql}
    ORDER BY ${priority}${activityTime} ${direction}, u.uid
    LIMIT ? OFFSET ?`;
  const onlineCount = detail ? null : env.DB.prepare(`SELECT COUNT(*) AS total FROM users u WHERE ${online}`).first<any>();
  const countUsers = () => {
    if (detail) return null;
    if (onlineOnly && conditions.length === 1) return onlineCount;
    if (ordinaryPage) return adminUserCount(env);
    return env.DB.prepare(`SELECT COUNT(*) AS total FROM users u ${whereSql}`).bind(...filterParams).first<any>();
  };
  const [countRow, onlineCountRow, listResult] = await Promise.all([
    countUsers(),
    onlineCount,
    env.DB.prepare(summary ? base : `WITH selected AS (${base})
     SELECT s.*,
            (SELECT json_array(COUNT(*), COALESCE(SUM(l.playtime_minutes), 0))
             FROM user_library l WHERE l.uid=s.uid AND l.is_deleted=0) AS libraryStats,
            (SELECT COUNT(*) FROM ratings r WHERE r.uid = s.uid) AS reviewsCount
     FROM selected s
     ORDER BY ${sort === 'inactive'
       ? 's.isOnlineNow ASC, COALESCE(s.lastActiveAt, s.updatedAt, s.createdAt) ASC, s.uid'
       : 's.isOnlineNow DESC, COALESCE(s.lastActiveAt, s.updatedAt, s.createdAt) DESC, s.uid'}`
    )
      .bind(...listParams)
      .all<any>(),
  ]);

  const rows = listResult.results || [];
  if (summary) {
    return jsonResponse({
      users: rows.map(({ isOnlineNow, ...row }) => ({
        ...row, displayName: safeName(row.displayName || row.email),
        photoUrl: row.photoUrl || '', isOnline: Boolean(isOnlineNow),
      })),
      total: Number(countRow?.total || 0), onlineCount: Number(onlineCountRow?.total || 0),
      limit, offset,
    });
  }
  const hwByUid = new Map<string, HardwareMachineProfile[]>();

  if (rows.length > 0) {
    const uids = rows.map((r: any) => String(r.uid));
    const hwRes = await env.DB.prepare(
      `SELECT uid, machine_key AS machineKey, machine_name AS machineName,
              gpu, cpu, ram_gb AS ramGb, first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt
       FROM user_hardware_profiles
       WHERE uid IN (SELECT value FROM json_each(?))
       ORDER BY last_seen_at DESC`
    )
      .bind(JSON.stringify(uids))
      .all<any>()
      .catch(() => ({ results: [] }));

    for (const h of hwRes.results || []) {
      const uid = String(h.uid);
      const list = hwByUid.get(uid) || [];
      list.push({
        machineKey: String(h.machineKey || ''),
        machineName: String(h.machineName || ''),
        gpu: String(h.gpu || ''),
        cpu: String(h.cpu || ''),
        ramGb: Number(h.ramGb || 0),
        firstSeenAt: h.firstSeenAt || '',
        lastSeenAt: h.lastSeenAt || '',
      });
      hwByUid.set(uid, list);
    }
  }

  const users = rows.map((row: any) => {
    const [libraryCount, totalPlaytimeMinutes] = JSON.parse(row.libraryStats);
    const uid = String(row.uid);
    const gpu = row.gpu || '';
    const cpu = row.cpu || '';
    const ramGb = row.ramGb != null ? Number(row.ramGb) : 0;
    let hardwareProfiles = reconcileHardwareProfiles(hwByUid.get(uid) || []).map(group => group.profile);
    if (hardwareProfiles.length === 0 && (gpu || cpu || ramGb > 0)) {
      hardwareProfiles = [
        {
          machineKey: 'legacy-default',
          machineName: 'PC',
          gpu,
          cpu,
          ramGb,
          firstSeenAt: row.createdAt || '',
          lastSeenAt: row.updatedAt || '',
        },
      ];
    }

    return {
      uid,
      email: row.email || '',
      displayName: safeName(row.displayName || row.email),
      photoUrl: row.photoUrl || '',
      gpu,
      cpu,
      ramGb,
      isOnline: Boolean(row.isOnlineNow),
      lastActiveAt: row.lastActiveAt || '',
      activeGame: row.activeGame || '',
      activeMachine: row.activeMachine || '',
      hardwareProfiles,
      libraryCount,
      reviewsCount: Number(row.reviewsCount || 0),
      totalPlaytimeMinutes,
      createdAt: row.createdAt || '',
      updatedAt: row.updatedAt || '',
    };
  });

  if (detail) return users.length ? jsonResponse(users[0]) : errorResponse('User not found', 404);
  return jsonResponse({
    users,
    total: Number(countRow?.total || 0),
    onlineCount: Number(onlineCountRow?.total || 0),
    limit,
    offset,
  });
};

function isMissingTableError(error: unknown): boolean {
  return /no such table/i.test(String((error as Error)?.message || error || ''));
}

async function runOptionalDelete(
  env: Parameters<RouteHandler>[1],
  sql: string,
  ...bindings: unknown[]
): Promise<void> {
  try {
    await env.DB.prepare(sql).bind(...bindings).run();
  } catch (error) {
    if (!isMissingTableError(error)) {
      throw error;
    }
  }
}

export const handleDeleteAccount: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Unauthorized', 401);
  }

  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, `delete-account:${user.uid}`);
  if (limited) return limited;

  let body: any;
  try {
    body = await readJsonBody(request, 4 * 1024);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  if (String(body?.confirm || '').trim().toUpperCase() !== 'DELETE') {
    return errorResponse('Vui lòng xác nhận bằng chuỗi "DELETE" để xóa tài khoản vĩnh viễn.', 400);
  }

  const postRows = (
    await env.DB.prepare('SELECT id FROM community_posts WHERE uid = ?')
      .bind(user.uid)
      .all<{ id: string }>()
  ).results || [];
  const postIds = postRows.map((row) => String(row.id)).filter(Boolean);

  const imageKeys = new Set<string>();
  const userImageRows = (
    await env.DB.prepare('SELECT key FROM community_images WHERE uid = ?')
      .bind(user.uid)
      .all<{ key: string }>()
  ).results || [];
  for (const row of userImageRows) {
    if (row?.key) imageKeys.add(String(row.key));
  }

  for (const postId of postIds) {
    const postImageRows = (
      await env.DB.prepare('SELECT key FROM community_images WHERE post_id = ?')
        .bind(postId)
        .all<{ key: string }>()
    ).results || [];
    for (const row of postImageRows) {
      if (row?.key) imageKeys.add(String(row.key));
    }
  }

  if (imageKeys.size > 0) {
    await deleteCommunityImagesFromCloud([...imageKeys], env);
  }

  for (const postId of postIds) {
    await runOptionalDelete(env, 'DELETE FROM shop_seen_likes WHERE post_id = ?', postId);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM community_likes WHERE post_id = ?').bind(postId),
      env.DB.prepare('DELETE FROM community_saved WHERE post_id = ?').bind(postId),
      env.DB.prepare('DELETE FROM community_comments WHERE post_id = ?').bind(postId),
      env.DB.prepare('DELETE FROM community_notifications WHERE post_id = ?').bind(postId),
      env.DB.prepare('DELETE FROM community_images WHERE post_id = ?').bind(postId),
      env.DB.prepare('DELETE FROM community_posts WHERE id = ?').bind(postId),
    ]);
  }

  // Delete ratings BEFORE community_rating_history because monthly_rating_delete trigger inserts into history.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM ratings WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_rating_history WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_votes WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_library WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_likes WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_saved WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_comments WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_review_meta WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_performance WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_images WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_notifications WHERE uid = ? OR actor_uid = ?').bind(user.uid, user.uid),
    env.DB.prepare('DELETE FROM release_calendar_interests WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_blocks WHERE uid = ? OR blocked_uid = ?').bind(user.uid, user.uid),
    env.DB.prepare('DELETE FROM community_follows WHERE uid = ? OR followed_uid = ?').bind(user.uid, user.uid),
    env.DB.prepare('DELETE FROM community_reports WHERE reporter_uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_rate_limits WHERE actor = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM community_profiles WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM user_library WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM user_sessions WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM user_sync_state WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM user_hardware_profiles WHERE uid = ?').bind(user.uid),
    env.DB.prepare('DELETE FROM users WHERE uid = ?').bind(user.uid),
  ]);

  await runOptionalDelete(env, 'DELETE FROM client_logs WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM bug_reports WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_ledger WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_owned WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_equipped WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_play_windows WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_activity WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_codes WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_referral_devices WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_referral_days WHERE uid = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_referrals WHERE invitee = ? OR inviter = ?', user.uid, user.uid);
  await runOptionalDelete(env, 'UPDATE shop_referrals SET reviewer = NULL WHERE reviewer = ?', user.uid);
  await runOptionalDelete(env, 'DELETE FROM shop_seen_likes WHERE actor_uid = ?', user.uid);
  await clearCommunityNowPlaying(env, user.uid, { purgeRecent: true }).catch(() => {});

  return jsonResponse(
    {
      success: true,
      deletedUid: user.uid,
      deletedAt: new Date().toISOString(),
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
};
