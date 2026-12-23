import type { Env } from './types.ts';

export type BotEnv = Env & { TELEGRAM_BOT_TOKEN: string; TELEGRAM_CHAT_ID: string; TELEGRAM_ORIGIN?: string };
const commands = {
  start:'Mở menu', status:'Kiểm tra API và bot', bugs:'Bug đang mở', bug:'Xem chi tiết, ví dụ /bug 12',
  images:'Ảnh thiếu hoặc lỗi', scan:'Quét ảnh hoặc xem tiến độ', users:'Người dùng',
  stats:'Thống kê hôm nay', report:'Báo cáo tổng hợp', settings:'Cấu hình hiện tại', help:'Hướng dẫn'
};
const keyboard = [['📊 Tổng quan','🐛 Báo lỗi'],['🖼 Ảnh game','👥 Người dùng'],['🖥 Server','🔄 Quét ảnh'],['📋 Báo cáo','⚙️ Cài đặt']];
const actions = ['stats','bugs','images','users','status','scan','report','settings'];
const admin = 'https://gametracking.id.vn/admin/?tab=';
const time = (ms:number) => ms ? new Date(ms+7*3600000).toISOString().slice(0,16).replace('T',' ') : 'chưa có';
const clean = (s:string) => String(s || '').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,180);

async function secret(env:BotEnv) {
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode('gamevault-webhook-v1:'+env.TELEGRAM_BOT_TOKEN));
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

async function telegram(env:BotEnv, method:string, body:unknown) {
  const res=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/'+method,{
    method:'POST',redirect:'manual',signal:AbortSignal.timeout(6000),
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  if (!res.ok || !(await res.json() as {ok:boolean}).ok) throw new Error('Telegram HTTP '+res.status);
}

export async function register(env:BotEnv) {
  if (!env.TELEGRAM_ORIGIN || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await telegram(env,'setMyCommands',{commands:Object.entries(commands).map(([command,description])=>({command,description})),
    scope:{type:'chat',chat_id:env.TELEGRAM_CHAT_ID}});
  await telegram(env,'setWebhook',{url:env.TELEGRAM_ORIGIN+'/telegram',secret_token:await secret(env),
    allowed_updates:['message'],max_connections:1,drop_pending_updates:false});
  await env.DB.prepare("UPDATE telegram_monitor SET state=json_set(state,'$.webhook',1) WHERE id=1").run();
}

async function reply(env:BotEnv, text:string) {
  const db=env.DB;
  const [raw,arg]=text.trim().split(/\s+/);
  const cmd=actions[keyboard.flat().indexOf(text)] || raw.toLowerCase().split('@')[0].replace(/^\//,'');
  if(cmd==='start'||cmd==='help') return '🎮 GameVault Admin\n'+Object.entries(commands).map(([k,v])=>'/'+k+' — '+v).join('\n');
  if(cmd==='bug'){
    if(!/^\d{1,10}$/.test(arg||'')) return 'Nhập mã bug, ví dụ /bug 12';
    const b=await db.prepare('SELECT id,title,description,status,severity,app_version FROM bug_reports WHERE id=?').bind(+arg).first();
    return b ? '#'+b.id+' '+clean(b.title)+'\n'+b.status+' · '+b.severity+' · '+clean(b.app_version)+'\n'+clean(b.description)+'\n'+admin+'bugs' : 'Không tìm thấy bug.';
  }
  if(cmd==='bugs'){
    const list=(await db.prepare("SELECT id,title,severity FROM bug_reports WHERE status IN ('open','in_progress') ORDER BY id DESC LIMIT 10").all()).results||[];
    return list.length ? '🐛 Bug đang mở · tối đa 10 mục mới nhất\n'+list.map(b=>'#'+b.id+' ['+b.severity+'] '+clean(b.title)).join('\n')+'\nChi tiết: /bug '+list[0].id+'\n'+admin+'bugs' : 'Không có bug đang mở.';
  }
  const row=await db.prepare('SELECT * FROM telegram_monitor WHERE id=1').first();
  const s=JSON.parse(row.state);
  const progress=s.started ? 'Đang quét từ '+time(s.started)+' · qua khóa '+clean(s.cursor||'đầu danh mục') : 'Lần quét xong: '+time(s.completed);
  if(cmd==='images'){
    const list=(await db.prepare('SELECT title,issue FROM telegram_images JOIN game_covers USING(game_key) ORDER BY title LIMIT 10').all()).results||[];
    return ['🖼 '+progress,'Cover / Banner · tối đa 10 mục',...list.map(i=>clean(i.title)+' · '+i.issue.replaceAll('missing','thiếu').replaceAll('broken','lỗi')),
      list.length ? admin+'covers' : 'Chưa ghi nhận ảnh lỗi.'].join('\n');
  }
  if(cmd==='scan'){
    if(!row.images) return 'Theo dõi ảnh đang tắt. '+admin+'telegram';
    if(s.started) return progress;
    const result=await db.prepare(`UPDATE telegram_monitor SET state=json_set(state,'$.next',0,'$.batch',0)
      WHERE id=1 AND images=1 AND lease<=? AND state=?`).bind(Date.now(),row.state).run();
    return result.meta?.changes ? 'Đã xếp lịch quét từ phút tới. Xem tiến độ bằng /images.' : 'Bot đang bận, thử lại sau một phút.';
  }
  if(cmd==='settings') return ['⚙️ Cài đặt',...['bugs','images','api','daily'].map((k,i)=>['Bug','Ảnh','API','Báo cáo'][i]+(row[k]?' · bật':' · tắt')),
    'Giờ báo cáo: '+row.hour+':00 (VN)',admin+'telegram'].join('\n');
  if(cmd==='status'){
    let ok=false;
    try {
      const res=await fetch('https://gametracking.id.vn/api/health',{redirect:'manual',signal:AbortSignal.timeout(5000)});
      ok=res.ok && (await res.json() as {status:string}).status==='ok';
    } catch {}
    return ['🖥 API · '+(ok?'hoạt động':'không phản hồi bình thường'),'Bot · đang chạy','Cập nhật nền: '+time(row.heartbeat),progress,row.last_error].filter(Boolean).join('\n');
  }
  if(!['users','stats','report'].includes(cmd)) return 'Dùng /help để xem các lệnh.';
  const u=await db.prepare(`SELECT COUNT(*) AS total,
    COUNT(*) FILTER(WHERE is_online=1 AND last_active_at>=datetime('now','-12 hours')) AS online,
    COUNT(*) FILTER(WHERE datetime(created_at)>=datetime('now','+7 hours','start of day','-7 hours')) AS recent FROM users`).first();
  const users='👥 '+u.total+' người dùng · '+u.online+' online · '+u.recent+' mới hôm nay';
  if(cmd==='users') return users;
  const b=await db.prepare(`SELECT COUNT(*) FILTER(WHERE status IN ('open','in_progress')) AS pending,
    COUNT(*) FILTER(WHERE created_at>=datetime('now','+7 hours','start of day','-7 hours')) AS recent FROM bug_reports`).first();
  const images=await db.prepare('SELECT COUNT(*) AS n FROM telegram_images').first();
  return ['📊 '+time(Date.now())+' (VN)',users,'🐛 '+b.recent+' mới hôm nay · '+b.pending+' đang mở',
    '🖼 '+images.n+' game có ảnh cần xử lý',progress,cmd==='report' ? 'API lần kiểm tra gần nhất · '+(!s.probe?'chưa rõ':s.failures?'lỗi':'OK') : ''].filter(Boolean).join('\n');
}

export async function webhook(request:Request,env:BotEnv) {
  if(request.method!=='POST'||new URL(request.url).pathname!=='/telegram'||!env.TELEGRAM_BOT_TOKEN||
    request.headers.get('X-Telegram-Bot-Api-Secret-Token')!==await secret(env)) return new Response(null,{status:404});
  const {message:m}=await request.json() as any;
  if(m?.chat?.type!=='private'||String(m.chat.id)!==env.TELEGRAM_CHAT_ID||String(m.from?.id)!==env.TELEGRAM_CHAT_ID||
    typeof m.text!=='string'||Date.now()/1000-m.date>300) return new Response('ok');
  let text:string;
  try { text=await reply(env,m.text); }
  catch { text='Không thể đọc dữ liệu, thử lại sau.'; }
  await telegram(env,'sendMessage',{chat_id:env.TELEGRAM_CHAT_ID,text,link_preview_options:{is_disabled:true},
    reply_markup:{keyboard,resize_keyboard:true,is_persistent:true}});
  return new Response('ok');
}
