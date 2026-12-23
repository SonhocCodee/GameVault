import type { Env, RouteHandler } from '../types.ts';
import { authenticate, isAdminUser } from '../auth.ts';
import { jsonResponse, errorResponse, readJsonBody } from '../utils.ts';

export const telegramSettings: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user || !isAdminUser(user, env)) return errorResponse('Forbidden', 403);
  if (request.method === 'POST') {
    const body: any = await readJsonBody(request, 2048);
    if (body?.test === true) {
      const now = Date.now();
      const queued = await env.DB.prepare(
        "UPDATE telegram_monitor SET test=1,test_at=?,result='' WHERE id=1 AND test_at<=?"
      ).bind(now, now - 60000).run();
      if (!queued.meta?.changes) return errorResponse('Vui lòng chờ 1 phút trước khi thử lại.', 429);
    } else {
      if (!Number.isInteger(body?.hour) || body.hour < 0 || body.hour > 23 ||
          ['bugs','images','api','daily'].some(k => typeof body[k] !== 'boolean')) {
        return errorResponse('Cấu hình không hợp lệ', 400);
      }
      await env.DB.prepare(`UPDATE telegram_monitor SET
        state=CASE WHEN bugs=0 AND ?=1 THEN json_set(state,'$.bug',COALESCE((SELECT MAX(id) FROM bug_reports),0)) ELSE state END,
        bugs=?,images=?,api=?,daily=?,hour=? WHERE id=1`)
        .bind(+body.bugs,+body.bugs,+body.images,+body.api,+body.daily,body.hour).run();
    }
  }
  const row = await env.DB.prepare(`SELECT bugs,images,api,daily,hour,test,result,heartbeat,last_error,
    json_extract(state,'$.completed') AS completed FROM telegram_monitor WHERE id=1`).first();
  return jsonResponse(row);
};

// Bound error recording to one attempt per isolate per minute, even during an outage.
let recorded = -1;
export function recordServerError(env: Env, ctx: any) {
  const minute = Math.floor(Date.now()/60000);
  if (!ctx?.waitUntil || recorded === minute) return;
  recorded = minute;
  ctx.waitUntil(env.DB.prepare(`INSERT OR IGNORE INTO telegram_errors(minute)
    SELECT ? FROM telegram_monitor WHERE id=1 AND api=1`).bind(minute).run().catch(() => undefined));
}
