import React, { useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { fetchNotice, publishNotice, withdrawNotice } from '../api.ts';
import { bodyLimit, noticeDays, titleLimit, type AdminNotice } from '../../../src/shared/admin-notice.ts';

export function NoticePanel() {
  const [current, setCurrent] = useState<AdminNotice | null>();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không thể kết nối.'); }
    finally { setBusy(false); }
  }
  const refresh = () => run(async () => setCurrent((await fetchNotice()).notice));
  useEffect(() => { void refresh(); }, []);

  const field = 'mt-1 block w-full rounded-lg border border-white/15 bg-[#090e18] p-3 text-white focus:border-amber-400';
  return <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-white/10 bg-[#111723] p-6 text-sm text-white">
    <h2 className="flex items-center gap-2 text-xl font-bold"><Megaphone className="text-amber-400"/>Thông báo từ admin</h2>
    <p className="text-slate-300">Tin hiện công khai trên ứng dụng và web cộng đồng cho đến khi người dùng bấm “Đã đọc”. Mỗi lần đăng sẽ thay thế tin cũ và hiện lại với mọi người.</p>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    <div className="space-y-2 rounded-xl border border-amber-400/20 bg-amber-400/5 p-4">
      <div className="flex justify-between text-amber-300">
        <span>{current === undefined ? 'Chưa tải được trạng thái' : current ? 'Đang phát' : 'Không có tin đang phát'}</span>
        <button disabled={busy} onClick={refresh}>{busy ? 'Đang xử lý…' : 'Làm mới'}</button>
      </div>
      {current && <>
        <h3 className="break-words text-lg font-semibold">{current.title}</h3>
        <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words">{current.body}</p>
        <p className="text-xs text-slate-400">{current.expiresAt ? 'Hết hạn lúc ' + new Date(current.expiresAt).toLocaleString('vi-VN') : 'Đến khi gỡ'}</p>
        <button disabled={busy} className="text-rose-300" onClick={() => {
          if (confirm('Gỡ thông báo đang phát?')) void run(async () => {
            await withdrawNotice(current.id);
            setCurrent((await fetchNotice()).notice);
          });
        }}>Gỡ thông báo</button>
      </>}
    </div>
    <form onSubmit={e => {
      e.preventDefault();
      if (!confirm(current ? 'Thay thế tin hiện tại và thông báo lại cho mọi người?' : 'Đăng công khai thông báo này?')) return;
      void run(async () => {
        setCurrent((await publishNotice({title, body, days})).notice);
        setTitle('');
        setBody('');
      });
    }}>
      <fieldset disabled={busy || current === undefined} className="space-y-4">
        <label className="block">Tiêu đề<input required className={field} maxLength={titleLimit} value={title} onChange={e => setTitle(e.target.value)}/></label>
        <label className="block">Nội dung <span className="float-right text-slate-400">{body.length}/{bodyLimit}</span>
          <textarea required className={field} rows={6} maxLength={bodyLimit} value={body} onChange={e => setBody(e.target.value)}/>
        </label>
        <label className="block">Thời gian hiển thị
          <select className={field} value={days} onChange={e => setDays(Number(e.target.value))}>
            {noticeDays.map(n => <option key={n} value={n}>{n ? n + ' ngày' : 'Đến khi gỡ'}</option>)}
          </select>
        </label>
        <button disabled={!title.trim() || !body.trim()} className="rounded-lg bg-amber-400 px-4 py-2 font-bold text-black disabled:opacity-50">Đăng thông báo</button>
      </fieldset>
    </form>
  </section>;
}
