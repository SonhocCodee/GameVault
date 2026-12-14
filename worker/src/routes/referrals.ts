import type { ReferralEntry, ReferralReview, ReferralState } from '../../../src/shared/referrals.ts';
import { CommunityError, communityFailure, jsonBody, rateLimit, requireAdmin, requireUser, text } from '../community-common.ts';
import type { Router } from '../router.ts';
import type { Env, RouteHandler } from '../types.ts';
import { jsonResponse } from '../utils.ts';

const hasGame = 'EXISTS(SELECT 1 FROM user_library WHERE uid=r.invitee AND is_deleted=0)';
const blocked = 'EXISTS(SELECT 1 FROM community_profiles WHERE uid IN (r.inviter,r.invitee) AND suspended=1)';

// Keep per-day totals after the tracker's short window retention period.
// Clip to acceptance time and merge overlaps before counting distinct local days.
export async function settleReferral(env: Env, uid: string) {
  const db = env.DB;
  const pending = await db.prepare(`SELECT created FROM shop_referrals
    WHERE invitee=? AND status='pending' AND expires>unixepoch()`).bind(uid).first<number>('created');
  if (pending == null) return;
  await db.batch([
    db.prepare(`WITH intervals AS (
      SELECT day,max(starts,? - unixepoch(day) + 25200) AS start,ends,
        max(ends) OVER (PARTITION BY day ORDER BY starts,ends ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prior
      FROM shop_play_windows WHERE uid=? AND ends>? - unixepoch(day) + 25200
    )
    INSERT INTO shop_referral_days(uid,day,seconds)
    SELECT ?,day,sum(max(0,ends-max(start,coalesce(prior,start)))) FROM intervals GROUP BY day
    ON CONFLICT(uid,day) DO UPDATE SET seconds=max(seconds,excluded.seconds)`).bind(pending,uid,pending,uid),
    db.prepare(`UPDATE shop_referrals AS r SET status='review', flag=CASE
        WHEN EXISTS(SELECT 1 FROM shop_referral_devices a JOIN shop_referral_devices b
          ON a.device=b.device AND a.uid<>b.uid WHERE a.uid=r.invitee)
          OR EXISTS(SELECT 1 FROM shop_referral_devices d JOIN user_hardware_profiles h
            ON h.machine_key=d.device WHERE d.uid=r.invitee AND h.uid=r.inviter)
          THEN 'Trùng thiết bị với tài khoản khác'
        WHEN (SELECT count(*) FROM shop_referrals p WHERE p.inviter=r.inviter AND p.paid>unixepoch()-604800)>=5
          THEN 'Vượt 5 lượt trong 7 ngày'
        ELSE NULL END
      WHERE invitee=? AND status='pending' AND expires>unixepoch() AND ${hasGame} AND NOT ${blocked}
      AND EXISTS(SELECT 1 FROM shop_referral_days WHERE uid=r.invitee AND seconds>0
        GROUP BY uid HAVING count(*)>=2 AND sum(seconds)>=3600)`).bind(uid),
    db.prepare(`UPDATE shop_referrals SET status='paid', paid=unixepoch()
      WHERE invitee=? AND status='review' AND flag IS NULL`).bind(uid),
  ]);
}

async function getCode(env: Env, uid: string) {
  const lookup = () => env.DB.prepare('SELECT code FROM shop_codes WHERE uid=?').bind(uid).first<string>('code');
  const existing = await lookup();
  if (existing) return existing;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let i=0; i<3; i++) {
    const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => alphabet[n % 32]).join('');
    await env.DB.prepare('INSERT OR IGNORE INTO shop_codes(uid,code) VALUES(?,?)').bind(uid,'GV-'+suffix).run();
    const code = await lookup();
    if (code) return code;
  }
  throw new CommunityError('Không thể tạo mã. Vui lòng thử lại.', 503);
}

async function referralState(env: Env, uid: string, eligibleUntil: string): Promise<ReferralState> {
  const rows = async (incoming: boolean) => {
    const result = await env.DB.prepare(`SELECT coalesce(nullif(c.nickname,''),'Người chơi') AS name,
      CASE WHEN status='pending' AND expires<=unixepoch() THEN 'expired' ELSE status END AS status,
      (SELECT coalesce(sum(seconds),0)/60 FROM shop_referral_days WHERE uid=r.invitee) AS minutes,
      (SELECT count(*) FROM shop_referral_days WHERE uid=r.invitee AND seconds>0) AS days,
      ${hasGame} AS hasGame, strftime('%Y-%m-%dT%H:%M:%SZ',expires,'unixepoch') AS expiresAt,
      strftime('%Y-%m-%dT%H:%M:%SZ',created,'unixepoch') AS createdAt
      FROM shop_referrals r LEFT JOIN community_profiles c ON c.uid=r.${incoming?'inviter':'invitee'}
      WHERE r.${incoming?'invitee':'inviter'}=? ORDER BY created DESC LIMIT 50`).bind(uid).all<ReferralEntry>();
    return (result.results ?? []).map(row => ({...row,hasGame:Boolean(row.hasGame)}));
  };
  const [code, incoming, outgoing, stats] = await Promise.all([
    getCode(env,uid), rows(true), rows(false),
    env.DB.prepare(`SELECT count(*) AS total,count(paid)*400 AS earned FROM shop_referrals WHERE inviter=?`)
      .bind(uid).first<{total:number;earned:number}>(),
  ]);
  return {code, eligibleUntil, incoming:incoming[0] ?? null, outgoing, total:stats?.total ?? 0, earned:stats?.earned ?? 0};
}

export function registerReferralRoutes(router: Router) {
  const add = (method:'GET'|'POST',path:string,handler:RouteHandler) =>
    router.add(method,'/api/community/shop/'+path,async (request,env,ctx) => {
      try { return await handler(request,env,ctx); }
      catch (error) { return communityFailure(error); }
    });
  const handle: RouteHandler = async (request,env) => {
    const {uid} = await requireUser(request,env);
    const eligibleUntil = await env.DB.prepare(`SELECT strftime('%Y-%m-%dT%H:%M:%SZ',created_at,'+7 days') AS deadline
      FROM users WHERE uid=? AND EXISTS(SELECT 1 FROM shop_config WHERE enabled=1 AND launched_at IS NOT NULL)`)
      .bind(uid).first<string>('deadline');
    if (!eligibleUntil) throw new CommunityError('Cửa hàng đang đóng.',403);
    const device = request.headers.get('X-GameVault-Device');
    if (device && /^device-[a-f0-9]{56}$/.test(device)) {
      await env.DB.prepare('INSERT OR IGNORE INTO shop_referral_devices(uid,device) VALUES(?,?)').bind(uid,device).run();
    } else if (request.method==='POST') throw new CommunityError('Hãy nhập mã trong ứng dụng GameVault trên máy tính.');
    if (request.method==='POST') {
      await rateLimit(env,uid,'shop_referral',8);
      const code = text((await jsonBody(request))?.code, 16,true).toUpperCase();
      if (!/^GV-[A-Z0-9]{8}$/.test(code)) throw new CommunityError('Mã giới thiệu không hợp lệ.');
      const accepted = await env.DB.prepare(`INSERT OR IGNORE INTO shop_referrals(invitee,inviter)
        SELECT ?,uid FROM shop_codes WHERE code=? AND uid<>? AND unixepoch(?)>unixepoch()
          AND NOT EXISTS(SELECT 1 FROM community_profiles WHERE uid=shop_codes.uid AND suspended=1)
          AND NOT EXISTS(SELECT 1 FROM shop_referrals WHERE inviter=? AND invitee=shop_codes.uid)
        RETURNING invitee`).bind(uid,code,uid,eligibleUntil,uid).first();
      if (!accepted) throw new CommunityError('Mã không hợp lệ, đã nhận lời mời hoặc đã quá 7 ngày.',409);
    }
    await settleReferral(env,uid);
    return jsonResponse(await referralState(env,uid,eligibleUntil));
  };
  add('GET','referrals',handle);
  add('POST','referrals',handle);
  add('GET','admin/referrals',async (request,env) => {
    await requireAdmin(request,env);
    const rows = await env.DB.prepare(`SELECT invitee,inviter,flag AS reason FROM shop_referrals
      WHERE status='review' ORDER BY created LIMIT 50`).all<ReferralReview>();
    return jsonResponse(rows.results ?? []);
  });
  add('POST','admin/referrals',async (request,env) => {
    const admin = await requireAdmin(request,env);
    const body = await jsonBody(request);
    const uid = text(body?.invitee,128,true);
    if (typeof body?.approve!=='boolean') throw new CommunityError('Quyết định không hợp lệ.');
    const row = await env.DB.prepare(`UPDATE shop_referrals AS r SET status=?, reviewer=?,
      paid=CASE WHEN ? THEN unixepoch() ELSE NULL END
      WHERE invitee=? AND status='review' AND (?=0 OR NOT ${blocked}) RETURNING invitee`)
      .bind(body.approve?'paid':'rejected',admin.uid,Number(body.approve),uid,Number(body.approve)).first();
    if (!row) throw new CommunityError('Lượt mời đã xử lý hoặc tài khoản đang bị khóa.',409);
    return jsonResponse({ok:true});
  });
}
