import type { Env, RouteHandler } from '../types.ts';
import { communityAvatar, CommunityError, jsonBody, rateLimit, requireUser, visibleTo } from '../community-common.ts';
import { jsonResponse } from '../utils.ts';
import { invalidate, issueTicket, upgradeChat } from '../chat-live.ts';

const reply = (data: unknown) => jsonResponse(data, 200, { 'Cache-Control': 'private, no-store' });
const unblocked = `NOT EXISTS(SELECT 1 FROM chat_blocks WHERE
  (owner=? AND peer=?) OR (owner=? AND peer=?))`;
const IMAGE_TTL = 86400000;

const imageCapacity = (error: unknown) => String(error).includes('chat image capacity');
const imageUnavailable = () => new CommunityError('Kho ảnh tạm đã đầy', 503);

async function account(request: Request, env: Env) {
  const { uid } = await requireUser(request, env);
  if (!env.CHAT_DB) throw new CommunityError('Chat chưa sẵn sàng', 503);
  if (new URL(request.url).searchParams.get('as') !== uid) throw new CommunityError('Tài khoản đã thay đổi', 403);
  return { uid, db: env.CHAT_DB };
}

function pair(uid: string, peer: string | null) {
  if (typeof peer !== 'string' || !peer || peer.length > 128 || peer === uid) throw new CommunityError('Người nhận không hợp lệ', 400);
  const [a, b] = [uid, peer].sort();
  return { peer, a, b };
}

async function profiles(request: Request, env: Env, ids: string[]) {
  const people = new Map<string, { uid: string; nickname: string; avatarUrl: string | null }>();
  for (let start = 0; start < ids.length; start += 90) {
    const batch = ids.slice(start, start + 90);
    const rows = await env.DB.prepare(`SELECT u.uid,p.nickname,
      COALESCE('/community/profile-presets/avatars/'||p.avatar_preset||'.svg',u.photo_url) AS avatar
      FROM users u LEFT JOIN community_profiles p ON p.uid=u.uid
      WHERE u.uid IN (${batch.map(() => '?').join(',')}) AND COALESCE(p.suspended,0)=0`)
      .bind(...batch).all<{ uid: string; nickname: string; avatar: string }>();
    for (const row of rows.results || []) people.set(row.uid, {
      uid: row.uid, nickname: row.nickname || 'Người chơi', avatarUrl: communityAvatar(request, row.avatar, env),
    });
  }
  return people;
}

// Always check both block directions inside the write transaction.
function messageWrites(db: NonNullable<Env['CHAT_DB']>, uid: string, peer: string, nonce: string, body: string) {
    const { a, b } = pair(uid, peer);
    const guard = [uid,peer,peer,uid];
    return [
      db.prepare(`INSERT OR IGNORE INTO conversations(a,b) SELECT ?,? WHERE ${unblocked}`).bind(a,b,...guard),
      db.prepare(`INSERT OR IGNORE INTO messages(thread,sender,nonce,body,sent)
        SELECT id,?,?,?,? FROM conversations WHERE a=? AND b=? AND ${unblocked}`)
        .bind(uid,nonce,body,Date.now(),a,b,...guard),
      db.prepare(`UPDATE conversations SET last_id=(SELECT MAX(id) FROM messages WHERE thread=conversations.id)
        WHERE a=? AND b=? AND EXISTS(SELECT 1 FROM messages WHERE thread=conversations.id AND sender=? AND nonce=? AND id>COALESCE(last_id,0))`).bind(a,b,uid,nonce),
    ];
}

export async function sendActivityMessages(env: Env, uid: string, targets: {uid: string}[],
  kind: 'game_invite' | 'stream_request', title: string, note?: string | null) {
  const db = env.CHAT_DB;
  if (!db) throw new CommunityError('Chat chưa sẵn sàng', 503);
  const invite = kind === 'game_invite';
  const body = (invite ? '🎮 Mời bạn chơi ' : '📺 Bạn có thể stream ') + title +
    (invite ? ' cùng mình nhé!' : ' cho mình xem không?') + (note ? '\n' + note : '');
  // Callers already checked community blocks, suspension, eligibility and cooldown.
  const results = await db.batch(targets.flatMap(({uid: peer}) =>
    messageWrites(db, uid, peer, crypto.randomUUID(), body)));
  const targetUids = targets.filter((_, i) => results[i * 3 + 1].meta?.changes).map(t => t.uid);
  if (!targetUids.length) throw new CommunityError('Không thể gửi tin tới người nhận', 403);
  await invalidate(env, uid, ...targetUids);
  return reply({ ok: true, targetUids, broadcastAll: false, discordSent: false, webhookStatus: 'not_configured',
    ...(invite ? { invitedCount: targetUids.length } : { requestedCount: targetUids.length }) });
}

// Only accept a single lossy WebP frame, as produced by the opaque canvas.
function decodeImage(value: unknown) {
  const invalid = new CommunityError('Ảnh không hợp lệ', 400);
  if (typeof value !== 'string' || value.length > 87384) throw invalid;
  let raw: string;
  try { raw = atob(value); } catch { throw invalid; }
  if (raw.length < 30 || raw.length > 65536 || raw.slice(0,4) !== 'RIFF' ||
      raw.slice(8,16) !== 'WEBPVP8 ' || raw.slice(23,26) !== '\x9d\x01\x2a') throw invalid;
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const size = view.getUint32(16, true);
  const dimensions = [26, 28].map(offset => view.getUint16(offset, true) & 0x3fff);
  if (view.getUint32(4, true) !== bytes.length - 8 || size + (size % 2) !== bytes.length - 20 ||
      dimensions.some(n => !n || n > 1280)) throw invalid;
  return bytes.buffer;
}

export function registerChatRoutes(add: (method: string, path: string, handler: RouteHandler) => void) {
  add('GET', '/chat/live', upgradeChat);
  add('POST', '/chat/ticket', async (request, env) => {
    const { uid } = await account(request, env);
    return reply({ ticket: await issueTicket(env, uid) });
  });

  add('GET', '/chat/inbox', async (request, env) => {
    const { uid, db } = await account(request, env);
    const { results = [] } = await db.prepare(`SELECT CASE WHEN c.a=? THEN c.b ELSE c.a END AS peer,
      m.id,m.sender,substr(m.body,1,100) AS body,m.sent,
      EXISTS(SELECT 1 FROM chat_blocks WHERE owner=? AND peer=CASE WHEN c.a=? THEN c.b ELSE c.a END) AS blocked,
      (SELECT count(*) FROM messages x WHERE x.thread=c.id AND x.id>COALESCE(r.last_read,0) AND x.sender<>?) AS unread
      FROM conversations c JOIN messages m ON m.id=c.last_id
      LEFT JOIN conversation_reads r ON r.thread=c.id AND r.uid=?
      WHERE c.a=? OR c.b=? ORDER BY m.id DESC`).bind(uid,uid,uid,uid,uid,uid,uid).all<{peer:string}>();
    const people = await profiles(request, env, results.map(row => row.peer));
    return reply(results.map(row => ({ ...row, person: people.get(row.peer) || { uid: row.peer, nickname: 'Người chơi' } })));
  });

  add('GET', '/chat/image', async (request, env, { url }) => {
    const { uid, db } = await account(request, env);
    const id = Number(url.searchParams.get('id'));
    if (!Number.isSafeInteger(id) || id < 1) throw new CommunityError('Ảnh không hợp lệ', 400);
    const now = Date.now();
    // Membership is authorized in CHAT_DB before any dedicated blob lookup.
    const row = await db.prepare(`SELECT m.sender,m.nonce,
        CASE WHEN m.sender=c.a THEN c.b ELSE c.a END AS peer,
        i.data,i.expires
      FROM messages m JOIN conversations c ON c.id=m.thread
      LEFT JOIN chat_images i ON i.message_id=m.id
      WHERE m.id=? AND m.nonce GLOB 'img:*' AND (c.a=? OR c.b=?)`)
      .bind(id, uid, uid)
      .first<{ sender: string; nonce: string; peer: string; data: ArrayBuffer | null; expires: number | null }>();
    if (!row) throw new CommunityError('Ảnh đã hết hạn hoặc không tồn tại', 404);
    if (row.data != null && (row.expires ?? 0) > now) return reply({ image: Buffer.from(row.data).toString('base64') });
    const blobs = env.CHAT_IMAGE_DB;
    if (blobs) {
      const blob = await blobs.prepare(`SELECT data FROM chat_image_blobs
        WHERE sender=? AND nonce=? AND peer=? AND expires>?`)
        .bind(row.sender, row.nonce, row.peer, now).first<{ data: ArrayBuffer | null }>();
      if (blob?.data != null) return reply({ image: Buffer.from(blob.data).toString('base64') });
    }
    throw new CommunityError('Ảnh đã hết hạn hoặc không tồn tại', 404);
  });

  add('GET', '/chat/messages', async (request, env, { url }) => {
    const { uid, db } = await account(request, env);
    const { peer,a,b } = pair(uid, url.searchParams.get('peer'));
    const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before) || before < 1) throw new CommunityError('Mốc tin nhắn không hợp lệ', 400);
    const { results = [] } = await db.prepare(`SELECT id,sender,body,sent,nonce GLOB 'img:*' AS image FROM messages
      WHERE thread=(SELECT id FROM conversations WHERE a=? AND b=?) AND id<? ORDER BY id DESC LIMIT 31`)
      .bind(a,b,before).all();
    const blocked = await db.prepare('SELECT 1 FROM chat_blocks WHERE owner=? AND peer=?').bind(uid,peer).first();
    return reply({ messages: results.slice(0,30).reverse(), more: results.length > 30, blocked: !!blocked });
  });

  add('POST', '/chat/messages', async (request, env) => {
    const { uid, db } = await account(request, env);
    const data = await jsonBody(request, 90000);
    const { peer,a,b } = pair(uid, data?.peer);
    const image = data.image === undefined ? null : decodeImage(data.image);
    const body = image ? '📷 Ảnh (24 giờ)' : typeof data.body === 'string' ? data.body.trim() : '';
    if (!body || [...body].length > 2000 || typeof data.nonce !== 'string' || !/^[\w-]{8,64}$/.test(data.nonce))
      throw new CommunityError('Tin nhắn không hợp lệ', 400);

    const nonce = image ? 'img:' + data.nonce : data.nonce;
    const blobs = image ? env.CHAT_IMAGE_DB : undefined;
    const lookup = () => db.prepare(`SELECT m.id,m.sender,m.body,m.sent,nonce GLOB 'img:*' AS image,c.a,c.b FROM messages m
      JOIN conversations c ON c.id=m.thread WHERE m.sender=? AND m.nonce=?`).bind(uid,nonce).first();
    const validate = (row: {a:string;b:string;body:string}) => {
      if (row.a !== a || row.b !== b || row.body !== body) throw new CommunityError('Mã tin nhắn đã được dùng', 409);
      return reply(row);
    };
    const previous = await lookup();
    if (previous) {
      if (image) {
        const bytes = new Uint8Array(image);
        const legacy = await db.prepare('SELECT 1 FROM chat_images WHERE message_id=? AND data=?').bind(previous.id,bytes).first();
        const dedicated = legacy || !blobs ? null : await blobs.prepare(`SELECT 1 FROM chat_image_blobs
          WHERE sender=? AND nonce=? AND peer=? AND data=?`).bind(uid,nonce,peer,bytes).first();
        if (!legacy && !dedicated) throw new CommunityError('Mã tin nhắn đã được dùng', 409);
      }
      return validate(previous);
    }
    if (image) await rateLimit(env, uid, 'chat-image', 10, 3600);
    await rateLimit(env, uid, 'chat-send', 20);
    const recipient = await env.DB.prepare(`SELECT u.uid FROM users u
      LEFT JOIN community_profiles p ON p.uid=u.uid
      WHERE u.uid=? AND COALESCE(p.suspended,0)=0 AND ${visibleTo('u')}`)
      .bind(peer,uid,uid).first();
    if (!recipient) throw new CommunityError('Không thể gửi tin tới người này', 403);

    if (image && blobs) {
      // Never stage blobs for a blocked pair; the batch keeps the atomic block guard.
      const blocked = await db.prepare(`SELECT 1 FROM chat_blocks WHERE
        (owner=? AND peer=?) OR (owner=? AND peer=?)`).bind(uid,peer,peer,uid).first();
      if (blocked) throw new CommunityError('Không thể gửi tin tới người này', 403);
      let staged;
      try {
        staged = await blobs.prepare(`INSERT INTO chat_image_blobs(sender,nonce,peer,expires,data)
          VALUES (?,?,?,?,?) ON CONFLICT(sender,nonce) DO NOTHING`)
          .bind(uid,nonce,peer,Date.now()+IMAGE_TTL,new Uint8Array(image)).run();
      } catch (error) {
        if (imageCapacity(error)) throw imageUnavailable();
        throw error;
      }
      if (!staged.meta?.changes) {
        // Existing rows are never overwritten and their expiry is never extended.
        const existing = await blobs.prepare(`SELECT 1 FROM chat_image_blobs WHERE sender=? AND nonce=? AND peer=? AND data=? AND expires>?`).bind(uid,nonce,peer,new Uint8Array(image),Date.now()).first();
        if (!existing)
          throw new CommunityError('Mã tin nhắn đã được dùng', 409);
      }
    }

    const writes = messageWrites(db, uid, peer, nonce, body);
    if (image && !blobs) writes.push(db.prepare(`INSERT INTO chat_images(message_id,expires,data)
      SELECT m.id,?,? FROM messages m JOIN conversations c ON c.id=m.thread
      WHERE m.sender=? AND m.nonce=? AND c.a=? AND c.b=?
      AND NOT EXISTS(SELECT 1 FROM chat_images WHERE message_id=m.id)`)
      .bind(Date.now() + IMAGE_TTL, new Uint8Array(image), uid, nonce, a, b));
    const [,insert] = await db.batch(writes).catch(error => {
      if (imageCapacity(error)) throw imageUnavailable();
      throw error;
    });
    if (insert.meta?.size_after >= 400_000_000) {
      console.warn('Chat database above 80% of Free capacity', insert.meta.size_after);
    }
    const saved = await lookup();
    if (!saved) throw new CommunityError('Không thể gửi tin tới người này', 403);
    const response = validate(saved);
    if (insert.meta?.changes) await invalidate(env, uid, peer);
    return response;
  });

  add('POST', '/chat/read', async (request, env) => {
    const { uid, db } = await account(request, env);
    const data = await jsonBody(request);
    const { a,b } = pair(uid,data?.peer);
    if (!Number.isSafeInteger(data.id)) throw new CommunityError('Tin nhắn không hợp lệ', 400);
    const result = await db.prepare(`INSERT INTO conversation_reads(thread,uid,last_read)
      SELECT c.id,?,m.id FROM conversations c JOIN messages m ON m.thread=c.id WHERE c.a=? AND c.b=? AND m.id=?
      ON CONFLICT(thread,uid) DO UPDATE SET last_read=excluded.last_read WHERE last_read<excluded.last_read`)
      .bind(uid,a,b,data.id).run();
    if (result.meta?.changes) await invalidate(env,uid);
    return reply({ ok: true });
  });

  add('POST', '/chat/block', async (request, env) => {
    const { uid, db } = await account(request, env);
    const data = await jsonBody(request);
    const { peer } = pair(uid,data?.peer);
    if (typeof data.blocked !== 'boolean') throw new CommunityError('Trạng thái không hợp lệ', 400);
    await rateLimit(env, uid, 'chat-block', 20);
    if (data.blocked && !(await profiles(request,env,[peer])).has(peer)) throw new CommunityError('Không tìm thấy người nhận', 404);
    await db.prepare(data.blocked ? 'INSERT OR IGNORE INTO chat_blocks(owner,peer) VALUES (?,?)'
      : 'DELETE FROM chat_blocks WHERE owner=? AND peer=?').bind(uid,peer).run();
    await invalidate(env,uid);
    return reply({ ok: true });
  });
}
