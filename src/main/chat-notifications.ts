import fs from 'node:fs';
import path from 'node:path';
import electronModule from 'electron';
import type { BrowserWindow, Notification as ElectronNotification } from 'electron';
import { communityRequest } from './cloud-db.ts';
import { getCloudConfig, getCurrentSession, getWorkerBaseUrl } from './auth.ts';
import { playChatNotificationSound } from './chat-sound.ts';

const electron = (
  typeof electronModule === 'object' && electronModule !== null
    ? electronModule
    : {}
) as any;

const app = electron.app || {
  getPath: (_name: string) => '.',
  focus: (_opts?: { steal?: boolean }) => {},
};

const NotificationCtor = electron.Notification as
  | (typeof import('electron').Notification)
  | undefined;

export interface ChatInboxThread {
  peer: string;
  id: number;
  sender: string;
  body: string;
  sent: number;
  unread: number;
  blocked: number;
  person?: {
    uid: string;
    nickname: string;
    avatarUrl?: string | null;
  };
}

export interface ChatWebSocketLike {
  readyState?: number;
  onopen: ((event?: any) => void) | null;
  onmessage: ((event: { data?: unknown }) => void) | null;
  onclose: ((event?: any) => void) | null;
  onerror: ((event?: any) => void) | null;
  close(): void;
}

export interface ChatNotificationOptions {
  webSocketCtor?: new (
    url: string,
    protocols?: string | string[],
  ) => ChatWebSocketLike;
  workerBaseUrl?: string | (() => string);
  getSession?: () => { user: { uid: string } } | null;
  fetchTicket?: (uid: string) => Promise<{ ticket: string }>;
  fetchInbox?: (uid: string) => Promise<ChatInboxThread[]>;
  playSound?: () => boolean;
  notificationCtor?: typeof ElectronNotification;
  stateFilePath?: string;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  syncDebounceMs?: number;
  peerThrottleMs?: number;
}

interface PersistedChatState {
  uid: string;
  lastNotified: Record<string, number>;
}

const MAX_PEERS = 200;
const DEFAULT_RECONNECT_BASE_MS = 1_500;
const DEFAULT_RECONNECT_MAX_MS = 60_000;
const DEFAULT_SYNC_DEBOUNCE_MS = 150;
const DEFAULT_PEER_THROTTLE_MS = 3_000;

let liveSocket: ChatWebSocketLike | null = null;
let liveSocketUrl: string | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let syncDebounceTimer: NodeJS.Timeout | null = null;
let retryDelayMs = DEFAULT_RECONNECT_BASE_MS;
let connecting = false;
let syncing = false;
let dirtySync = false;
let started = false;
let connectionEpoch = 0;
let lastSessionUid: string | null = null;

let getWindow: () => BrowserWindow | null = () => null;
let revealMainWindow: () => void = () => {};
let activePeer: { uid: string | null; peer: string | null } = { uid: null, peer: null };
let pendingChatOpen: { uid: string; peer: string } | null = null;
let state: PersistedChatState | null = null;
let overrides: ChatNotificationOptions = {};

const peerThrottleTimestamps = new Map<string, number>();
const activeNotifications = new Set<ElectronNotification>();
const didFinishLoadListeners = new WeakSet<object>();

function resolveStatePath(): string {
  if (overrides.stateFilePath) return overrides.stateFilePath;
  return path.join(app.getPath('userData'), 'chat-notifications.json');
}

function loadState(uid: string): PersistedChatState {
  try {
    const raw = JSON.parse(fs.readFileSync(resolveStatePath(), 'utf8'));
    if (
      raw &&
      raw.uid === uid &&
      raw.lastNotified &&
      typeof raw.lastNotified === 'object'
    ) {
      const cleaned: Record<string, number> = {};
      const entries = Object.entries(raw.lastNotified).slice(-MAX_PEERS);
      for (const [peer, id] of entries) {
        if (typeof peer === 'string' && typeof id === 'number' && Number.isFinite(id) && id > 0) {
          cleaned[peer] = id;
        }
      }
      return { uid, lastNotified: cleaned };
    }
  } catch {}
  return { uid, lastNotified: {} };
}

function persistState(): void {
  if (!state) return;
  try {
    const entries = Object.entries(state.lastNotified);
    if (entries.length > MAX_PEERS) {
      state.lastNotified = Object.fromEntries(entries.slice(-MAX_PEERS));
    }
    const targetPath = resolveStatePath();
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, JSON.stringify(state), 'utf8');
  } catch {}
}

function ensureState(uid: string): PersistedChatState {
  if (!state || state.uid !== uid) {
    state = loadState(uid);
  }
  return state;
}

function resolveSession(): { user: { uid: string } } | null {
  return overrides.getSession ? overrides.getSession() : getCurrentSession();
}

function getReconnectBaseMs(): number {
  const base = overrides.reconnectBaseDelayMs;
  return typeof base === 'number' && Number.isFinite(base) && base > 0
    ? base
    : DEFAULT_RECONNECT_BASE_MS;
}

function getReconnectMaxMs(): number {
  const max = overrides.reconnectMaxDelayMs;
  return typeof max === 'number' && Number.isFinite(max) && max >= getReconnectBaseMs()
    ? max
    : DEFAULT_RECONNECT_MAX_MS;
}

function getSyncDebounceMs(): number {
  const ms = overrides.syncDebounceMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0
    ? ms
    : DEFAULT_SYNC_DEBOUNCE_MS;
}

function getPeerThrottleMs(): number {
  const ms = overrides.peerThrottleMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0
    ? ms
    : DEFAULT_PEER_THROTTLE_MS;
}

function resolveChatWsUrl(): string | null {
  const base =
    typeof overrides.workerBaseUrl === 'function'
      ? overrides.workerBaseUrl()
      : overrides.workerBaseUrl || getWorkerBaseUrl(getCloudConfig());
  if (!base) return null;
  let url: URL;
  try {
    url = new URL('/api/community/chat/live', base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function clearSyncDebounceTimer(): void {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
}

function disconnectSocket(): void {
  clearReconnectTimer();
  clearSyncDebounceTimer();
  const current = liveSocket;
  liveSocket = null;
  liveSocketUrl = null;
  if (current) {
    try {
      current.onopen = null;
      current.onmessage = null;
      current.onclose = null;
      current.onerror = null;
      current.close();
    } catch {}
  }
}

function scheduleReconnect(): void {
  if (!started || reconnectTimer) return;
  const uid = resolveSession()?.user?.uid;
  if (!uid) return;
  const delay = retryDelayMs;
  retryDelayMs = Math.min(getReconnectMaxMs(), retryDelayMs * 2);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    syncChatNotificationConnection();
  }, delay);
  reconnectTimer.unref?.();
}

function scheduleDebouncedSync(): void {
  if (!started) return;
  if (syncDebounceTimer) return;
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    void syncInbox();
  }, getSyncDebounceMs());
  syncDebounceTimer.unref?.();
}

function dispatchOpenToWindow(uid: string, peer: string): void {
  pendingChatOpen = { uid, peer };
  revealMainWindow();
  const win = getWindow();
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  if (process.platform === 'win32') {
    win.setAlwaysOnTop(true);
    win.focus();
    win.setAlwaysOnTop(false);
  } else {
    win.focus();
  }
  try {
    app.focus?.({ steal: true });
  } catch {}
  const wc = win.webContents;
  if (wc && !wc.isDestroyed()) {
    if (wc.isLoading()) {
      if (!didFinishLoadListeners.has(wc)) {
        didFinishLoadListeners.add(wc);
        wc.once('did-finish-load', () => {
          didFinishLoadListeners.delete(wc);
          if (
            !win.isDestroyed() &&
            win.webContents &&
            !win.webContents.isDestroyed() &&
            getCurrentSessionSafeUid() === uid
          ) {
            win.webContents.send('chat:open', uid, peer);
          }
        });
      }
    } else {
      wc.send('chat:open', uid, peer);
    }
  }
}

function getCurrentSessionSafeUid(): string | null {
  return resolveSession()?.user?.uid ?? null;
}

function isActivelyViewingPeer(uid: string, peer: string): boolean {
  if (activePeer.uid !== uid || activePeer.peer !== peer) return false;
  const win = getWindow();
  return Boolean(
    win &&
      !win.isDestroyed() &&
      win.isVisible() &&
      win.isFocused() &&
      !win.isMinimized(),
  );
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

export function notifyChatMessage(
  uid: string,
  peer: string,
  nickname: string,
  preview?: string,
): boolean {
  if (!uid || getCurrentSessionSafeUid() !== uid) return false;
  if (typeof peer !== 'string' || !peer) return false;
  if (isActivelyViewingPeer(uid, peer)) return false;

  const throttleMs = getPeerThrottleMs();
  const throttleKey = `${uid}:${peer}`;
  const now = Date.now();
  const lastAt = peerThrottleTimestamps.get(throttleKey) || 0;
  if (throttleMs > 0 && now - lastAt < throttleMs) {
    return false;
  }
  peerThrottleTimestamps.set(throttleKey, now);

  const playSound = overrides.playSound ?? playChatNotificationSound;
  try {
    playSound();
  } catch {}

  const Ctor = overrides.notificationCtor ?? NotificationCtor;
  const supported =
    typeof Ctor?.isSupported === 'function'
      ? Ctor.isSupported()
      : Boolean(overrides.notificationCtor);
  if (!Ctor || !supported) return false;

  const cleanName = sanitizeText(nickname, 64) || 'Người chơi';
  const cleanPreview = sanitizeText(preview, 100);
  const iconPath =
    typeof __dirname !== 'undefined'
      ? path.join(__dirname, '../assets/icon.png')
      : undefined;

  const toast = new Ctor({
    title: `GameVault · ${cleanName}`,
    body: cleanPreview || 'đã nhắn tin cho bạn.',
    silent: true,
    ...(iconPath ? { icon: iconPath } : {}),
  });

  activeNotifications.add(toast);
  const cleanup = () => {
    activeNotifications.delete(toast);
  };
  toast.on('click', () => {
    cleanup();
    if (getCurrentSessionSafeUid() !== uid) return;
    dispatchOpenToWindow(uid, peer);
  });
  toast.on('close', cleanup);
  toast.on('failed', cleanup);
  toast.show();
  return true;
}

export async function syncInbox(): Promise<void> {
  if (!started) return;
  if (syncing) {
    dirtySync = true;
    return;
  }
  const uid = getCurrentSessionSafeUid();
  if (!uid) return;

  syncing = true;
  try {
    const inbox = overrides.fetchInbox
      ? await overrides.fetchInbox(uid)
      : await communityRequest<ChatInboxThread[]>(
          `/api/community/chat/inbox?as=${encodeURIComponent(uid)}`,
          'GET',
        );
    if (!started || getCurrentSessionSafeUid() !== uid) return;
    const rows = Array.isArray(inbox) ? inbox : [];
    const currentState = ensureState(uid);
    let stateChanged = false;

    const toNotify: ChatInboxThread[] = [];
    for (const row of rows) {
      if (!row || typeof row.peer !== 'string' || typeof row.id !== 'number') continue;
      const prevId = currentState.lastNotified[row.peer] || 0;
      if (row.unread > 0 && row.sender !== uid && row.id > prevId) {
        toNotify.push(row);
      }
      if (row.id > prevId) {
        currentState.lastNotified[row.peer] = row.id;
        stateChanged = true;
      }
    }

    if (stateChanged) {
      persistState();
    }

    for (const row of toNotify) {
      notifyChatMessage(
        uid,
        row.peer,
        row.person?.nickname || 'Người chơi',
        row.body,
      );
    }
  } catch (err) {
    console.warn('[chat-notifications] inbox sync failed:', err);
  } finally {
    syncing = false;
    if (dirtySync) {
      dirtySync = false;
      void syncInbox();
    }
  }
}

async function connectSocket(epoch: number, uid: string, wsUrl: string): Promise<void> {
  connecting = true;
  try {
    const { ticket } = overrides.fetchTicket
      ? await overrides.fetchTicket(uid)
      : await communityRequest<{ ticket: string }>(
          `/api/community/chat/ticket?as=${encodeURIComponent(uid)}`,
          'POST',
          {},
        );

    if (!started || epoch !== connectionEpoch || getCurrentSessionSafeUid() !== uid) {
      return;
    }

    const WsCtor =
      overrides.webSocketCtor ??
      (globalThis.WebSocket as unknown as
        | (new (url: string, protocols?: string | string[]) => ChatWebSocketLike)
        | undefined);
    if (typeof WsCtor !== 'function') return;

    const socket = new WsCtor(wsUrl, ['gv-chat', ticket]);
    liveSocket = socket;
    liveSocketUrl = wsUrl;

    socket.onopen = () => {
      if (liveSocket !== socket || !started) return;
      retryDelayMs = getReconnectBaseMs();
      void syncInbox();
    };

    socket.onmessage = () => {
      if (liveSocket !== socket || !started) return;
      scheduleDebouncedSync();
    };

    socket.onerror = () => {
      // Wait for onclose to schedule reconnect.
    };

    socket.onclose = () => {
      if (liveSocket !== socket) return;
      liveSocket = null;
      liveSocketUrl = null;
      scheduleReconnect();
    };
  } catch {
    if (started && epoch === connectionEpoch && getCurrentSessionSafeUid() === uid) {
      scheduleReconnect();
    }
  } finally {
    connecting = false;
  }
}

export function syncChatNotificationConnection(options?: {
  forceReconnect?: boolean;
}): void {
  const uid = getCurrentSessionSafeUid();
  if (uid !== lastSessionUid) {
    lastSessionUid = uid;
    pendingChatOpen = null;
    activePeer = { uid: null, peer: null };
    state = uid ? loadState(uid) : null;
  }

  if (!started || !uid) {
    retryDelayMs = getReconnectBaseMs();
    disconnectSocket();
    return;
  }

  const wsUrl = resolveChatWsUrl();
  if (!wsUrl) {
    disconnectSocket();
    return;
  }

  const readyState = liveSocket?.readyState;
  const socketAlive =
    Boolean(liveSocket) &&
    liveSocketUrl === wsUrl &&
    readyState !== 2 &&
    readyState !== 3;
  if ((socketAlive || connecting) && !options?.forceReconnect) {
    return;
  }

  disconnectSocket();
  if (options?.forceReconnect) {
    retryDelayMs = getReconnectBaseMs();
  }
  connectionEpoch += 1;
  void connectSocket(connectionEpoch, uid, wsUrl);
}

export function setActiveChatPeer(uid: string | null, peer: string | null): void {
  activePeer = {
    uid: typeof uid === 'string' && uid ? uid : null,
    peer: typeof peer === 'string' && peer ? peer : null,
  };
}

export function clearActiveChatPeer(): void {
  activePeer = { uid: null, peer: null };
}

export function consumePendingChatOpen(uid: string): string | null {
  if (!pendingChatOpen || pendingChatOpen.uid !== uid) return null;
  const peer = pendingChatOpen.peer;
  pendingChatOpen = null;
  return peer;
}

export function configureChatNotifications(
  options: ChatNotificationOptions | null,
): void {
  overrides = options === null ? {} : { ...overrides, ...options };
}

export function startChatNotifications(
  getWindowCallback: () => BrowserWindow | null,
  revealWindowCallback?: () => void,
  options?: ChatNotificationOptions,
): void {
  if (options) {
    overrides = { ...overrides, ...options };
  }
  getWindow = getWindowCallback;
  revealMainWindow = revealWindowCallback || (() => {});
  started = true;
  retryDelayMs = getReconnectBaseMs();
  syncChatNotificationConnection();
}

export function stopChatNotifications(): void {
  started = false;
  connectionEpoch += 1;
  connecting = false;
  syncing = false;
  dirtySync = false;
  disconnectSocket();
  activePeer = { uid: null, peer: null };
  pendingChatOpen = null;
  state = null;
  lastSessionUid = null;
  peerThrottleTimestamps.clear();
  activeNotifications.clear();
  retryDelayMs = getReconnectBaseMs();
}
