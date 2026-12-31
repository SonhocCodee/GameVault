import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Ban, Check, Copy, ImagePlus, ChevronDown, MessageCircle, MessagesSquare, Search, Send, X } from 'lucide-react';
import { request, useInbox, type HistoryPage, type Message, type Person } from './chat.ts';
import { formatUserError } from '../utils/error-messages.ts';

type Draft = { body: string; nonce: string };
const time = (ts: number) => new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const day = (ts: number) => new Date(ts).toLocaleDateString('vi-VN');
const stamp = (ts: number) => day(ts) === day(Date.now()) ? time(ts) : day(ts);

function Avatar({ person }: { person: Person }) {
  return <span className="relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-amd-red/15 text-base font-bold text-amd-text">
    {person.nickname.slice(0, 1).toUpperCase()}
    {person.avatarUrl && <img key={person.avatarUrl} src={person.avatarUrl} alt="" referrerPolicy="no-referrer"
      className="absolute inset-0 h-full w-full object-cover" onError={event => event.currentTarget.hidden = true} />}
  </span>;
}

function Body({ value }: { value: string }) {
  return <>{value.split(/(https?:\/\/[^\s<>]+)/gi).map((part, i) => i % 2
    ? <button key={i} style={{ userSelect: "text" }} className="text-left underline underline-offset-2" onClick={() => {
        void window.electronAPI?.openExternalUrl?.(part);
      }}>{part}</button> : part)}</>;
}

const iconButton = 'grid h-8 w-8 shrink-0 place-items-center rounded-full text-amd-muted hover:bg-white/10 hover:text-amd-text';

export function ChatDock({ uid }: { uid: string }) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<Person>();
  const [filter, setFilter] = useState('');
  const drafts = useRef(new Map<string, Draft>());
  const { threads, offline, revision, refresh } = useInbox(uid, open ? person?.uid : undefined);
  const unread = threads.filter(t => t.unread).length;
  const current = threads.find(t => t.peer === person?.uid);
  const badge = unread > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-amd-dark bg-amd-red px-1 text-[10px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>;

  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--chat-toast-right', open ? '408px' : '84px');
    return () => { root.removeProperty('--chat-toast-right'); };
  }, [open]);

  useEffect(() => {
    const show = (event: Event) => {
      const target = (event as CustomEvent<Person>).detail;
      if (target.uid !== uid) { setPerson(target); setOpen(true); }
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setOpen(false);
    };
    window.addEventListener('gv-chat-person', show);
    window.addEventListener('keydown', dismiss);
    return () => {
      window.removeEventListener('gv-chat-person', show);
      window.removeEventListener('keydown', dismiss);
    };
  }, [uid]);

  useEffect(() => window.electronAPI?.onChatOpen?.((account, peer) => {
    if (account !== uid) return;
    setPerson({ uid: peer, nickname: 'Người chơi' });
    setOpen(true);
    refresh.current();
  }), [uid, refresh]);

  useEffect(() => {
    let cancelled = false;
    void window.electronAPI?.consumePendingChatOpen?.(uid).then((peer) => {
      if (cancelled || !peer) return;
      setPerson({ uid: peer, nickname: 'Người chơi' });
      setOpen(true);
      refresh.current();
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [uid, refresh]);

  useEffect(() => {
    void window.electronAPI?.setActiveChatPeer?.(uid, open ? (person?.uid ?? null) : null)?.catch(() => {});
    return () => {
      void window.electronAPI?.setActiveChatPeer?.(uid, null)?.catch(() => {});
    };
  }, [uid, open, person?.uid]);

  useEffect(() => { if (open && offline) refresh.current(); }, [open, offline, refresh]);
  const query = filter.trim();
  const [people, setPeople] = useState<Person[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  useEffect(() => {
    setPeople([]);
    setSearchError(false);
    if (!query || !open || person) { setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await window.electronAPI.communityRequest!<{ items: Person[] }>(
          '/api/community/profiles?limit=20&q=' + encodeURIComponent(query));
        if (!cancelled) setPeople(result.items.filter(p => p.uid !== uid));
      } catch {
        if (!cancelled) setSearchError(true);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, open, person, uid]);
  const rows = threads.filter(t => t.person.nickname.toLowerCase().includes(query.toLowerCase()));
  const matches = people.filter(p => !rows.some(row => row.peer === p.uid));
  const selected = current?.person || person;

  return <>
    <button type="button" title="Tin nhắn" aria-label="Tin nhắn" aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="fixed bottom-6 right-6 z-40 grid h-12 w-12 place-items-center rounded-full border border-white/20 bg-amd-red text-white shadow-xl transition hover:brightness-110">
          {open ? <ChevronDown /> : <MessageCircle size={24} />}{badge}
        </button>
    {open && <aside aria-label="Trò chuyện GameVault" className={`fixed z-40 flex h-[510px] max-h-[calc(100vh-104px)] w-[368px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-2xl border border-amd-border bg-amd-card text-sm text-amd-text shadow-2xl shadow-black/50 bottom-[84px] right-6`}>
      <header className="flex min-h-16 items-center gap-2 border-b border-amd-border px-3 py-2">
        {selected ? <>
          <button className={iconButton} title="Hộp thư" onClick={() => setPerson(undefined)}><ArrowLeft size={18} /></button>
          <Avatar person={selected} />
          <strong className="min-w-0 flex-1 truncate">{selected.nickname}</strong>
        </> : <>
          <MessagesSquare size={20} className="ml-1 text-amd-red" />
          <h2 className="flex-1 text-lg font-bold">Tin nhắn</h2>
        </>}
        <button className={iconButton} title="Thu gọn" onClick={() => setOpen(false)}><X size={18} /></button>
      </header>
      {offline && <div role="status" className="bg-amber-400/10 p-2 text-center text-xs text-amber-400">Đang kết nối lại…</div>}
      {selected ? <Conversation key={selected.uid} uid={uid} peer={selected.uid} revision={`${current?.id ?? 0}/${current?.blocked ?? 0}`}
        drafts={drafts.current} unread={current?.unread ?? 0} refresh={() => refresh.current()} /> : <>
        <label className="mx-3 my-3 flex items-center gap-2 rounded-xl border border-amd-border bg-amd-dark px-3 py-2 text-amd-muted">
          <Search size={16} /><input className="w-full bg-transparent text-amd-text outline-none" value={filter}
            maxLength={80} onChange={e => setFilter(e.target.value)} placeholder="Tìm người chơi hoặc hội thoại" />
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {rows.map(row => <button key={row.peer} onClick={() => setPerson(row.person)}
            className="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-white/5">
            <Avatar person={row.person} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <strong className="flex-1 truncate">{row.person.nickname}</strong>
                <span className="text-[11px] text-amd-muted">{stamp(row.sent)}</span>
              </span>
              <span className="mt-1 flex items-center gap-2">
                <span className={`flex-1 truncate text-xs ${row.unread ? 'font-semibold' : 'text-amd-muted'}`}>{row.sender === uid && 'Bạn: '}{row.body}</span>
                {!!row.unread && <span className="rounded-full bg-amd-red px-1.5 text-[11px] font-bold text-white">{row.unread}</span>}
              </span>
            </span>
          </button>)}
          {searching && <p role="status" className="p-3 text-center text-amd-muted">Đang tìm người chơi…</p>}
          {searchError && <p role="alert" className="p-3 text-center text-amd-muted">Không tìm được người chơi lúc này.</p>}
          {!!matches.length && <p className="px-3 pt-3 text-xs font-semibold text-amd-muted">Người chơi</p>}
          {matches.map(p => <button key={p.uid} onClick={() => { setFilter(''); setPerson(p); }}
            className="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-white/5">
            <Avatar person={p} />
            <strong className="min-w-0 flex-1 truncate">{p.nickname}</strong>
            <MessageCircle size={17} className="text-amd-muted" />
          </button>)}
          {!rows.length && !matches.length && !searching && !searchError && <div className="mx-auto flex h-full max-w-60 flex-col items-center justify-center gap-3 text-center text-amd-muted">
            <MessageCircle size={36} strokeWidth={1.4} />
            <strong className="text-amd-text">{query ? 'Không tìm thấy người chơi' : revision ? 'Rủ bạn chơi game' : 'Đang tải hộp thư…'}</strong>
            {!query && !!revision && <p>Nhập biệt danh vào ô tìm kiếm để bắt đầu trò chuyện.</p>}
          </div>}
        </div>
      </>}
    </aside>}
  </>;
}

// Chromium may wrap the lossy frame in VP8X with an ICC profile. Send only VP8.
function webpFrame(encoded: string) {
  const raw = atob(encoded);
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + size % 2;
    if (raw.slice(offset, offset + 4) === 'VP8 ' && end <= bytes.length) {
      const length = 12 + end - offset;
      bytes.copyWithin(12, offset, end);
      view.setUint32(4, length - 8, true);
      return btoa(String.fromCharCode(...bytes.subarray(0, length)));
    }
    offset = end;
  }
  throw new Error('Không đọc được dữ liệu WebP.');
}

async function compressImage(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024)
    throw new Error('Chọn ảnh JPG, PNG hoặc WebP tối đa 16 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false })!;
    for (const edge of [1280, 960, 720, 512, 320]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.6, 0.42]) {
        const url = canvas.toDataURL('image/webp', quality);
        if (url.startsWith('data:image/webp;base64,') && url.length < 87400) return webpFrame(url.split(',')[1]);
      }
    }
    throw new Error('Không nén được ảnh này.');
  } finally { bitmap.close(); }
}

function ChatImage({ uid, message }: { uid: string; message: Message }) {
  const [image, setImage] = useState('');
  const [label, setLabel] = useState('Xem ảnh · lưu 24 giờ');
  const [zoom, setZoom] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  if (image) return <>
    <button onClick={() => dialog.current?.showModal()} title="Phóng to">
      <img className="max-h-48 rounded-lg" src={image} alt="Ảnh trong tin nhắn" />
    </button>
    <dialog ref={dialog} className="m-auto max-h-[90vh] max-w-[90vw] bg-amd-dark p-2 backdrop:bg-black/70">
      <button className="sticky left-0 top-0 rounded bg-amd-card p-2 text-amd-text" onClick={() => dialog.current?.close()}>Đóng</button>
      <img onClick={() => setZoom(!zoom)} className={zoom ? 'max-w-none cursor-zoom-out' : 'max-h-[80vh] cursor-zoom-in'} src={image} alt="Ảnh trong tin nhắn" />
    </dialog>
  </>;
  if (Date.now() >= message.sent + 86400000) return <span>Ảnh đã hết hạn</span>;
  return <button className="underline" disabled={label === 'Đang tải…'} onClick={async () => {
    setLabel('Đang tải…');
    try {
      const result = await request<{ image: string }>(uid, 'image?id=' + message.id);
      setImage('data:image/webp;base64,' + result.image);
    } catch { setLabel('Không tải được ảnh · Thử lại'); }
  }}>{label}</button>;
}

function Conversation({ uid, peer, revision, refresh, drafts, unread }: {
  uid: string; peer: string; revision: string; refresh: () => void;
  drafts: Map<string, Draft>; unread: number;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [more, setMore] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(() => drafts.get(peer)?.body || '');
  const [reload, setReload] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ image: string; nonce: string }>();
  const [copied, setCopied] = useState<number>();
  async function attach(file: File) {
    if (busy || blocked) return;
    setBusy(true);
    setError('');
    try { setPhoto({ image: await compressImage(file), nonce: crypto.randomUUID() }); }
    catch (err) { setError(err instanceof DOMException ? 'Không đọc được ảnh.' : formatUserError(err, 'Không đọc được ảnh.')); }
    finally { setBusy(false); }
  }
  const read = useRef(0);
  const scroll = useRef<number | null>(null);
  const route = 'messages?peer=' + encodeURIComponent(peer);

  useLayoutEffect(() => {
    const node = list.current;
    if (node && scroll.current !== null) {
      node.scrollTop = node.scrollHeight - scroll.current;
      scroll.current = null;
    }
  }, [messages]);

  useEffect(() => {
    let cancelled = false;
    request<HistoryPage>(uid, route).then(page => {
      if (cancelled) return;
      setBlocked(page.blocked);
      setMessages(old => {
        if (!old.length || !page.messages.length || old[old.length-1].id < page.messages[0].id) {
          return page.messages;
        }
        return [...old.filter(m => m.id < page.messages[0].id), ...page.messages];
      });
      if (!messages.length || (page.messages.length && messages[messages.length-1].id < page.messages[0].id)) setMore(page.more);
      const node = list.current;
      if (!node || node.scrollHeight - node.clientHeight - node.scrollTop < 80) scroll.current = 0;
      setLoading(false);
    }).catch(() => { if (!cancelled) { setError('Không tải được tin nhắn.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [uid, route, revision, reload]);

  const last = messages[messages.length - 1]?.id;
  useEffect(() => {
    function markRead() {
      const node = list.current;
      if (!unread || !last || !node || !document.hasFocus() || document.hidden ||
          node.scrollHeight - node.clientHeight - node.scrollTop > 40 || last <= read.current) return;
      read.current = last;
      void request(uid, 'read', { peer, id: last }).then(refresh).catch(() => { read.current = 0; });
    }
    markRead();
    const node = list.current;
    node?.addEventListener('scroll', markRead);
    window.addEventListener('focus', markRead);
    return () => {
      node?.removeEventListener('scroll', markRead);
      window.removeEventListener('focus', markRead);
    };
  }, [last, uid, peer, revision, unread]);

  async function older() {
    if (busy || !messages.length) return;
    setBusy(true);
    try {
      const page = await request<HistoryPage>(uid, route + '&before=' + messages[0].id);
      const node = list.current;
      if (node) scroll.current = node.scrollHeight - node.scrollTop;
      setMessages(old => [...page.messages, ...old]);
      setMore(page.more);
    } catch { setError('Không tải được tin cũ.'); }
    finally { setBusy(false); }
  }

  async function send(attachment?: typeof photo) {
    const body = draft.trim();
    if ((!body && !attachment) || busy || blocked) return;
    setError('');
    setBusy(true);
    const nonce = attachment?.nonce || drafts.get(peer)?.nonce || crypto.randomUUID();
    try {
      const saved = await request<Message>(uid, 'messages', { peer, body: attachment ? undefined : body, nonce, image: attachment?.image });
      if (attachment) setPhoto(undefined);
      else {
        if (drafts.get(peer)?.nonce === nonce) drafts.delete(peer);
        setDraft('');
      }
      scroll.current = 0;
      setMessages(old => old.some(m => m.id === saved.id) ? [...old] : [...old, saved]);
      refresh();
    } catch (err) {
      setError(attachment && /too many|429/i.test(String(err)) ? 'Tối đa 10 ảnh mỗi giờ.' : /rate limit|too many|quá nhanh|quá nhiều/i.test(String(err)) ? 'Bạn gửi quá nhanh. Hãy đợi một phút.' : 'Chưa gửi được. Bấm gửi để thử lại.');
    } finally { setBusy(false); input.current?.focus(); }
  }

  async function block() {
    setBusy(true);
    try {
      await request(uid, 'block', { peer, blocked: !blocked });
      setBlocked(!blocked);
      setError('');
      refresh();
    } catch { setError('Không thay đổi được trạng thái chặn.'); }
    finally { setBusy(false); }
  }

  return <>
    <div className="flex justify-end px-3 py-1">
      <button disabled={busy || loading} className="flex items-center gap-1 text-xs text-amd-muted hover:text-amd-text" onClick={block}>
        {blocked ? <Check size={13} /> : <Ban size={13} />}{blocked ? 'Bỏ chặn' : 'Chặn người này'}
      </button>
    </div>
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto bg-amd-dark/50 px-3 py-2">
      {more && <button disabled={busy} className="mb-3 w-full text-xs text-amd-muted" onClick={older}>Xem tin cũ hơn</button>}
      {!messages.length && <p className="py-10 text-center text-amd-muted">{loading ? 'Đang tải…' : 'Bắt đầu cuộc trò chuyện'}</p>}
      {messages.map((m,i) => <React.Fragment key={m.id}>
        {(!i || day(messages[i-1].sent) !== day(m.sent)) && <div className="my-3 text-center text-[11px] text-amd-muted">{day(m.sent)}</div>}
        <div className={`mb-2 flex flex-col ${m.sender === uid ? 'items-end' : 'items-start'}`}>
          <div style={{ userSelect: "text" }} className={`max-w-[85%] select-text whitespace-pre-wrap rounded-2xl px-3 py-2 leading-5 [overflow-wrap:anywhere] ${m.sender === uid ? 'rounded-br-sm bg-amd-red text-white' : 'rounded-bl-sm border border-amd-border bg-amd-card'}`}>
            {m.image ? <ChatImage uid={uid} message={m} /> : <Body value={m.body} />}
          </div>
          <span className="mt-0.5 px-1 text-[10px] text-amd-muted"> {time(m.sent)}
            {!m.image && <button title="Sao chép tin nhắn" className="ml-2 align-middle hover:text-amd-text" onClick={async () => {
              try { await navigator.clipboard.writeText(m.body); setCopied(m.id); }
              catch { setError('Không sao chép được. Hãy chọn chữ và nhấn Ctrl+C.'); }
            }}>{copied === m.id ? <Check size={13} /> : <Copy size={13} />}</button>}
          </span>
        </div>
      </React.Fragment>)}
    </div>
    {error && <button role="alert" className="px-3 py-1 text-xs text-amber-400" onClick={() => { setError(''); setReload(n => n + 1); }}>{error}</button>}
    {photo && !blocked && <div className="flex items-center gap-2 px-3 py-2 text-xs">
      <img className="h-14 w-14 rounded object-contain" src={'data:image/webp;base64,' + photo.image} alt="Xem trước" />
      <span className="flex-1 text-amd-muted">Lưu 24 giờ</span>
      <button disabled={busy} className="rounded-lg bg-amd-red px-3 py-2 text-white" onClick={() => void send(photo)}>Gửi ảnh</button>
      <button title="Bỏ ảnh" disabled={busy} onClick={() => setPhoto(undefined)}><X size={16}/></button>
    </div>}
    {blocked ? <p className="p-4 text-center text-amd-muted">Bạn đã chặn người này.</p> :
      <div className="flex items-center gap-2 border-t border-amd-border p-3">
        <input hidden type="file" ref={picker} accept="image/jpeg,image/png,image/webp" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void attach(file);
        }} />
        <button className={iconButton} title="Chọn ảnh hoặc dán bằng Ctrl+V · lưu 24 giờ" disabled={busy} onClick={() => picker.current?.click()}><ImagePlus size={18} /></button>
        <textarea style={{ userSelect: 'text' }} onPaste={e => {
          const file = e.clipboardData.files[0];
          if (file) { e.preventDefault(); void attach(file); }
        }} ref={input} autoFocus rows={2} maxLength={2000} value={draft} readOnly={busy} placeholder="Viết tin nhắn…"
          className="min-w-0 flex-1 resize-none rounded-xl border border-amd-border bg-amd-dark px-3 py-2 outline-none focus:border-amd-red"
          onChange={e => {
            const body = e.target.value;
            if (body) drafts.set(peer, { body, nonce: crypto.randomUUID() });
            else drafts.delete(peer);
            setDraft(body);
          }} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
          }} />
        <button title="Gửi" disabled={busy || !draft.trim()} onClick={() => void send()} className="grid h-10 w-10 place-items-center rounded-full bg-amd-red text-white disabled:opacity-40"><Send size={17} /></button>
      </div>}
  </>;
}
