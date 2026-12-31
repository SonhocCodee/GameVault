import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Megaphone } from 'lucide-react';
import type { AdminNotice, NoticeResponse } from '../../shared/admin-notice.ts';
import type { CommunityRequest } from '../../shared/community.ts';
import './AdminNotice.css';

export const NoticeContext = createContext<AdminNotice | null>(null);

export function useAdminNotice(request: CommunityRequest,
  subscribe?: (cb: (notice: AdminNotice | null) => void) => () => void,
) {
  const [notice, setNotice] = useState<AdminNotice | null>(null);
  useEffect(() => {
    let stopped = false;
    let pending = false;
    let revision = 0;
    const unsubscribe = subscribe?.(next => {
      revision++;
      setNotice(next);
    });
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      const started = revision;
      try {
        const result = await request<NoticeResponse>('/notice');
        if (!stopped && started === revision) setNotice(result.notice ?? null);
      } catch {
        // Offline or connected to an older Worker. Retry when visible.
      } finally { pending = false; }
    }
    void refresh();
    const timer = subscribe ? undefined : window.setInterval(refresh, 300000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      unsubscribe?.();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [request, subscribe]);

  useEffect(() => {
    if (!notice?.expiresAt) return;
    // Browser timers overflow for delays longer than about 24 days.
    const expiresAt = notice.expiresAt;
    let timer: number;
    function checkExpiry() {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) setNotice(null);
      else timer = window.setTimeout(checkExpiry, Math.min(remaining, 2147483647));
    }
    checkExpiry();
    return () => window.clearTimeout(timer);
  }, [notice]);
  return notice;
}

function NoticeText({notice, english = false}: {notice: AdminNotice; english?: boolean}) {
  return <>
    <div className="gv-notice-label"><Megaphone size={18}/>{english ? 'Admin announcement' : 'Thông báo từ admin'}</div>
    <h2>{notice.title}</h2>
    <p>{notice.body}</p>
  </>;
}

export function NoticeCard() {
  const notice = useContext(NoticeContext);
  return notice && <article className="gv-notice"><NoticeText notice={notice}/></article>;
}

export function NoticeDialog({notice, account, english}: {
  notice: AdminNotice | null; account: string; english?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const key = 'gv.adminNotice.read.' + account;
  const [read, setRead] = useState(() => {
    try { return localStorage.getItem(key); } catch { return null; }
  });
  const visible = notice && notice.id !== read;
  useEffect(() => {
    const element = dialog.current;
    if (!element || !visible) return;
    element.showModal();
    // Start long messages at the heading instead of the confirmation button.
    element.focus({ preventScroll: true });
    element.scrollTop = 0;
    return () => element.close();
  }, [visible, notice?.id]);

  if (!notice || !visible) return null;
  return <dialog key={notice.id} ref={dialog} className="gv-notice" aria-label={notice.title}
    onCancel={event => event.preventDefault()}>
    <NoticeText notice={notice} english={english}/>
    <button type="button" onClick={() => {
      setRead(notice.id);
      try { localStorage.setItem(key, notice.id); } catch { /* Session only */ }
    }}>{english ? 'Mark as read' : 'Đã đọc'}</button>
  </dialog>;
}
