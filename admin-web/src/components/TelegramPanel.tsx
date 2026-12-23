import React, { useEffect, useState } from 'react';
import { telegramRequest, type TelegramOptions } from '../api';

const options = [
  ['bugs', 'Báo lỗi mới', 'Gửi tên hiển thị, tiêu đề, mức độ và phiên bản. Log và ảnh đính kèm chỉ xem trên Admin.'],
  ['images', 'Cover và banner', 'Mỗi 6 giờ quét một vòng, 8 game mỗi 5 phút. Thử lại ảnh lỗi 3 lần và gom cảnh báo trong 30 phút.'],
  ['api', 'Tình trạng API', 'Kiểm tra mỗi 5 phút, thử lại sau 1 phút nếu lỗi. Báo khi lỗi 2 lần liên tiếp, khi API phục hồi hoặc khi lỗi 5xx lặp lại.'],
  ['daily', 'Tổng hợp mỗi ngày', 'Thống kê bug và các mục đang theo dõi theo giờ Việt Nam.'],
] as const;

export function TelegramPanel() {
  const [data,setData] = useState<Awaited<ReturnType<typeof telegramRequest>>>();
  const [form,setForm] = useState<TelegramOptions>();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  async function load(body?: Parameters<typeof telegramRequest>[0]) {
    setBusy(true);
    try {
      const row = await telegramRequest(body);
      setData(row);
      setForm(old => old ?? {bugs:!!row.bugs,images:!!row.images,api:!!row.api,daily:!!row.daily,hour:row.hour});
      setMessage(body && 'hour' in body ? 'Đã lưu cài đặt.' : '');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Không thể kết nối.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!data?.test || busy) return;
    const timer = setTimeout(() => void load(), 10000);
    return () => clearTimeout(timer);
  },[data,busy]);
  const time = (n: number | null) => n ? new Date(n).toLocaleString('vi-VN') : 'Chưa có dữ liệu';
  return <section className="mx-auto max-w-3xl rounded-2xl border border-white/10 bg-[#111723] p-5 text-sm text-white">
    <h2 className="text-xl font-bold">Thông báo Telegram</h2>
    <p className="my-3 text-slate-300">Bot và nơi nhận được cấu hình trên Worker giám sát. Gửi thử trước khi bật cảnh báo.</p>
    {data && form && <>
      <div className="rounded-xl bg-black/25 p-4 text-slate-300">
        Lần chạy gần nhất · {time(data.heartbeat)}<br/>Quét xong danh mục · {time(data.completed)}
        {data.last_error && <p className="text-amber-300">Lần chạy vừa rồi gặp lỗi ở mục {data.last_error}</p>}
        <p role="status" className="mt-2 text-sky-300">{data.test ? 'Đang chờ Worker gửi thử (khoảng 1 phút)…' : data.result}</p>
      </div>
      <fieldset disabled={busy}>
        {options.map(([key,title,hint]) => <label key={key} className="flex cursor-pointer items-start gap-3 border-b border-white/10 py-4">
          <input className="mt-1 size-4 accent-sky-400" type="checkbox" checked={form[key]} onChange={e=>setForm({...form,[key]:e.target.checked})}/>
          <span><strong>{title}</strong><span className="block text-slate-400">{hint}</span></span>
        </label>)}
        {form.daily && <label className="mt-3 block">Giờ gửi
          <select className="ml-3 rounded bg-slate-800 p-2" value={form.hour} onChange={e=>setForm({...form,hour:Number(e.target.value)})}>
            {Array.from({length:24},(_,h)=><option key={h} value={h}>{h}:00</option>)}
          </select>
        </label>}
        <div className="mt-5 flex flex-wrap gap-3">
          <button className="rounded-lg bg-sky-400 px-4 py-2 font-bold text-black" onClick={()=>load(form)}>Lưu cài đặt</button>
          <button disabled={!!data.test} className="rounded-lg border border-white/20 px-4 py-2 disabled:opacity-50" onClick={()=>load({test:true})}>Gửi thử</button>
        </div>
      </fieldset>
    </>}
    <p role="status" className="mt-3">{message}</p>
    {!data && !busy && <button onClick={()=>load()}>Thử lại</button>}
  </section>;
}
