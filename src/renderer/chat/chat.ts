import { useEffect, useRef, useState } from 'react';

export type Person = { uid: string; nickname: string; avatarUrl?: string | null };
export type Message = { id: number; sender: string; body: string; sent: number };
export type Thread = Message & { peer: string; person: Person; unread: number; blocked: number };
export type HistoryPage = { messages: Message[]; more: boolean; blocked: boolean };

export function openChat(person: Person) {
  window.dispatchEvent(new CustomEvent('gv-chat-person', { detail: person }));
}

export async function request<T>(uid: string, route: string, body?: unknown) {
  const api = window.electronAPI?.communityRequest;
  if (!api) throw new Error('Không có kết nối GameVault');
  return api<T>('/api/community/chat/' + route + (route.includes('?') ? '&' : '?') +
    'as=' + encodeURIComponent(uid), body ? 'POST' : 'GET', body);
}

export function useInbox(uid: string, active?: string) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [offline, setOffline] = useState(false);
  const [revision, setRevision] = useState(0);
  const activeRef = useRef(active);
  activeRef.current = active;
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | undefined;
    let previous: Map<string, number> | undefined;
    let backoff = 1500;
    let retry: number | undefined;
    let syncRetry: number | undefined;
    let syncing = false;
    let dirty = false;
    let lastSync = 0;
    let pendingSync: number | undefined;
    const resume = () => {
      if (Date.now() - lastSync > 30000) void sync();
    };

    async function sync() {
      if (disposed) return;
      window.clearTimeout(pendingSync);
      pendingSync = undefined;
      if (syncing) { dirty = true; return; }
      syncing = true;
      window.clearTimeout(syncRetry);
      try {
        const inbox = await request<Thread[]>(uid, 'inbox');
        if (disposed) return;
        for (const row of inbox) {
          if (previous && row.unread && row.sender !== uid && row.id > (previous.get(row.peer) || 0)
            && !(activeRef.current === row.peer && document.hasFocus() && !document.hidden)) {
            void window.electronAPI?.notifyChat?.(uid, row.peer, row.person.nickname).catch(() => {});
          }
        }
        previous = new Map(inbox.map(row => [row.peer, row.id]));
        lastSync = Date.now();
        setThreads(inbox);
        setOffline(socket?.readyState !== WebSocket.OPEN);
        setRevision(n => n + 1);
      } catch {
        if (!disposed) {
          setOffline(true);
          if (socket?.readyState === WebSocket.OPEN) syncRetry = window.setTimeout(sync, 15000);
        }
      } finally {
        syncing = false;
        if (dirty) { dirty = false; void sync(); }
      }
    }
    // The sender receives a socket event too. Coalesce it with the HTTP
    // acknowledgment instead of fetching the inbox twice per write.
    function scheduleSync() {
      if (disposed || pendingSync !== undefined) return;
      pendingSync = window.setTimeout(sync, 120);
    }
    refresh.current = scheduleSync;

    function reconnect() {
      if (disposed) return;
      setOffline(true);
      retry = window.setTimeout(connect, backoff + Math.random() * 500);
      backoff = Math.min(backoff * 2, 60000);
    }
    async function connect() {
      if (disposed) return;
      try {
        const base = await window.electronAPI!.getCommunityBaseUrl!();
        if (disposed) return;
        const { ticket } = await request<{ticket: string}>(uid, 'ticket', {});
        if (disposed) return;
        const url = new URL('/api/community/chat/live', base);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        socket = new WebSocket(url, ['gv-chat', ticket]);
        socket.onopen = () => { backoff = 1500; void sync(); };
        socket.onmessage = scheduleSync;
        socket.onclose = () => {
          if (!previous) void sync();
          reconnect();
        };
      } catch {
        if (!previous) void sync();
        reconnect();
      }
    }
    void connect();
    window.addEventListener('focus', resume);
    window.addEventListener('online', sync);
    return () => {
      disposed = true;
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', sync);
      window.clearTimeout(retry);
      window.clearTimeout(pendingSync);
      window.clearTimeout(syncRetry);
      socket?.close();
    };
  }, [uid]);
  return { threads, offline, revision, refresh };
}
