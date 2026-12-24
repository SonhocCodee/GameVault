import fs from 'node:fs';
import path from 'node:path';
import electronModule from 'electron';
import type { BrowserWindow, Notification as ElectronNotification } from 'electron';
import { COMMUNITY_LIVE_PATH } from '../shared/community-live.ts';
import { communityRequest } from './cloud-db.ts';
import { getCloudConfig, getCurrentSession, getWorkerBaseUrl } from './auth.ts';
import { loadAppSettings } from './settings.ts';
import type {
  AppSettings,
  CommunityLiveNotifyEvent,
  PendingCommunityNotifyContext,
} from '../shared/types.js';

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

export interface CommunityNotificationItem {
  id: string;
  postId: string;
  kind: string;
  nickname: string;
  gameKey?: string | null;
  gameTitle?: string | null;
  steamId?: number | null;
  note?: string | null;
  read: boolean;
  createdAt: string;
}

export interface LiveWebSocketLike {
  readyState?: number;
  onopen: ((event?: any) => void) | null;
  onmessage: ((event: { data?: unknown }) => void) | null;
  onclose: ((event?: any) => void) | null;
  onerror: ((event?: any) => void) | null;
  close(): void;
}

export interface CommunityNotificationOptions {
  webSocketCtor?: new (url: string) => LiveWebSocketLike;
  workerBaseUrl?: string | (() => string);
  getSession?: () => { user: { uid: string } } | null;
  getSettings?: () => Pick<
    AppSettings,
    'communityNotifyEnabled' | 'communityNotifyIntervalMinutes'
  >;
  fetchNotifications?: () => Promise<{ items: CommunityNotificationItem[] }>;
  onLiveNotify?: (event: CommunityLiveNotifyEvent) => void;
  alwaysConnectForAppUpdates?: boolean;
  onAdminNoticeChange?: () => void;
  onAppUpdate?: (payload: { version: string; publishedAt?: string }) => void;
  notificationCtor?: typeof ElectronNotification;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
}

interface SeenState {
  uid: string;
  seenIds: string[];
}

const MAX_SEEN_IDS = 200;
const FIRST_POLL_DELAY_MS = 20_000;
const POST_CREATED_POLL_DEBOUNCE_MS = 1_500;
const DEFAULT_WS_RETRY_BASE_MS = 1_000;
const DEFAULT_WS_RETRY_MAX_MS = 30_000;

let timer: NodeJS.Timeout | null = null;
let firstPollTimer: NodeJS.Timeout | null = null;
let wsReconnectTimer: NodeJS.Timeout | null = null;
let postCreatedPollTimer: NodeJS.Timeout | null = null;
let liveSocket: LiveWebSocketLike | null = null;
let liveSocketUrl: string | null = null;
let wsRetryDelayMs = DEFAULT_WS_RETRY_BASE_MS;
let lastSessionUid: string | null = null;

let getWindow: () => BrowserWindow | null = () => null;
let revealMainWindow: () => void = () => {};
let polling = false;
let paused = false;
let pendingDeferredPoll = false;
let pendingUrgentPoll = false;
let pendingNotifyOpen = false;
let pendingNotifyContext: PendingCommunityNotifyContext | null = null;
let seen: SeenState | null = null;
let overrides: CommunityNotificationOptions = {};
const activeNotifications = new Set<ElectronNotification>();
const didFinishLoadListeners = new WeakSet<object>();

function statePath(): string {
  return path.join(app.getPath('userData'), 'community-notifications.json');
}

function loadSeenState(): SeenState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    if (
      raw &&
      typeof raw.uid === 'string' &&
      Array.isArray(raw.seenIds) &&
      raw.seenIds.every((id: unknown) => typeof id === 'string')
    ) {
      return { uid: raw.uid, seenIds: raw.seenIds.slice(-MAX_SEEN_IDS) };
    }
  } catch {}
  return null;
}

function persistSeenState(): void {
  if (!seen) return;
  try {
    fs.writeFileSync(statePath(), JSON.stringify(seen), 'utf8');
  } catch {}
}

function resolveSession(): { user: { uid: string } } | null {
  return overrides.getSession ? overrides.getSession() : getCurrentSession();
}

function resolveSettings(): Pick<
  AppSettings,
  'communityNotifyEnabled' | 'communityNotifyIntervalMinutes'
> {
  return overrides.getSettings ? overrides.getSettings() : loadAppSettings();
}

function getWsRetryBaseMs(): number {
  const base = overrides.reconnectBaseDelayMs;
  return typeof base === 'number' && Number.isFinite(base) && base > 0
    ? base
    : DEFAULT_WS_RETRY_BASE_MS;
}

function getWsRetryMaxMs(): number {
  const max = overrides.reconnectMaxDelayMs;
  return typeof max === 'number' && Number.isFinite(max) && max >= getWsRetryBaseMs()
    ? max
    : DEFAULT_WS_RETRY_MAX_MS;
}

function resolveLiveWsUrl(): string | null {
  const base =
    typeof overrides.workerBaseUrl === 'function'
      ? overrides.workerBaseUrl()
      : overrides.workerBaseUrl || getWorkerBaseUrl(getCloudConfig());
  if (!base) return null;
  let url: URL;
  try {
    url = new URL(COMMUNITY_LIVE_PATH, base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

function shouldMaintainConnection(): boolean {
  if (overrides.alwaysConnectForAppUpdates === true) {
    return true;
  }
  const uid = resolveSession()?.user?.uid;
  if (!uid) return false;
  return Boolean(resolveSettings().communityNotifyEnabled);
}

function clearWsReconnectTimer(): void {
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
}

function clearPostCreatedPollTimer(): void {
  if (postCreatedPollTimer) {
    clearTimeout(postCreatedPollTimer);
    postCreatedPollTimer = null;
  }
}

function schedulePostCreatedPoll(): void {
  if (postCreatedPollTimer) return;
  postCreatedPollTimer = setTimeout(() => {
    postCreatedPollTimer = null;
    void pollOnce();
  }, POST_CREATED_POLL_DEBOUNCE_MS);
  postCreatedPollTimer.unref?.();
}

function disconnectLiveSocket(): void {
  clearWsReconnectTimer();
  clearPostCreatedPollTimer();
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

function scheduleWsReconnect(): void {
  if (wsReconnectTimer || !shouldMaintainConnection()) return;
  const delay = wsRetryDelayMs;
  wsRetryDelayMs = Math.min(getWsRetryMaxMs(), wsRetryDelayMs * 2);
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    syncCommunityNotificationConnection();
  }, delay);
  wsReconnectTimer.unref?.();
}

function emitLiveNotifyToRenderer(event: CommunityLiveNotifyEvent): void {
  try {
    overrides.onLiveNotify?.(event);
  } catch {}
  const win = getWindow();
  if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
    try {
      win.webContents.send('community:live-notify', event);
    } catch {}
  }
}

export function syncCommunityNotificationConnection(options?: {
  forceReconnect?: boolean;
}): void {
  const activeUid = resolveSession()?.user?.uid || null;
  if (activeUid !== lastSessionUid) {
    lastSessionUid = activeUid;
    pendingNotifyContext = null;
    pendingDeferredPoll = false;
    pendingUrgentPoll = false;
  }

  if (!shouldMaintainConnection()) {
    wsRetryDelayMs = getWsRetryBaseMs();
    disconnectLiveSocket();
    return;
  }

  const wsUrl = resolveLiveWsUrl();
  if (!wsUrl) {
    disconnectLiveSocket();
    return;
  }

  const readyState = liveSocket?.readyState;
  const socketAlive =
    Boolean(liveSocket) &&
    liveSocketUrl === wsUrl &&
    readyState !== 2 &&
    readyState !== 3;
  if (socketAlive && !options?.forceReconnect) {
    return;
  }

  disconnectLiveSocket();
  if (options?.forceReconnect) {
    wsRetryDelayMs = getWsRetryBaseMs();
  }

  const WsCtor =
    overrides.webSocketCtor ??
    (globalThis.WebSocket as unknown as
      | (new (url: string) => LiveWebSocketLike)
      | undefined);
  if (typeof WsCtor !== 'function') return;

  let socket: LiveWebSocketLike;
  try {
    socket = new WsCtor(wsUrl);
  } catch {
    scheduleWsReconnect();
    return;
  }

  liveSocket = socket;
  liveSocketUrl = wsUrl;

  socket.onopen = () => {
    if (liveSocket !== socket) return;
    overrides.onAdminNoticeChange?.();
    wsRetryDelayMs = getWsRetryBaseMs();
  };

  socket.onmessage = (evt: { data?: unknown }) => {
    if (liveSocket !== socket || typeof evt?.data !== 'string') return;
    let payload: any;
    try {
      payload = JSON.parse(evt.data);
    } catch {
      return;
    }
    if (payload?.type === 'admin-notice-changed') {
      overrides.onAdminNoticeChange?.();
      return;
    }
    if (payload?.type === 'app-update' && typeof payload.version === 'string') {
      wsRetryDelayMs = getWsRetryBaseMs();
      try {
        overrides.onAppUpdate?.({
          version: payload.version,
          publishedAt: typeof payload.publishedAt === 'string' ? payload.publishedAt : undefined,
        });
      } catch {}
      return;
    }
    if (payload?.type === 'post-created') {
      if (!resolveSession()?.user?.uid) return;
      if (!resolveSettings().communityNotifyEnabled) return;
      wsRetryDelayMs = getWsRetryBaseMs();
      schedulePostCreatedPoll();
      return;
    }
    if (payload?.type !== 'notify' || typeof payload.uid !== 'string') return;
    const currentUid = resolveSession()?.user?.uid;
    if (!currentUid || payload.uid.trim() !== currentUid) return;
    if (!resolveSettings().communityNotifyEnabled) return;

    wsRetryDelayMs = getWsRetryBaseMs();
    const kind = typeof payload.kind === 'string' ? payload.kind.trim() : undefined;
    const gameKey = typeof payload.gameKey === 'string' ? payload.gameKey : undefined;
    const gameTitle = typeof payload.gameTitle === 'string' ? payload.gameTitle : undefined;

    if (kind === 'game_invite' || kind === 'stream_request') {
      void pollOnce({ urgent: true });
      emitLiveNotifyToRenderer({
        kind,
        ...(gameKey !== undefined ? { gameKey } : {}),
        ...(gameTitle !== undefined ? { gameTitle } : {}),
      });
      return;
    }

    void pollOnce();
  };

  socket.onerror = () => {
    // Wait for onclose to trigger reconnect; if a mock only invokes onerror,
    // close cleanly so onclose runs or reconnects on next state check.
  };

  socket.onclose = () => {
    if (liveSocket !== socket) return;
    liveSocket = null;
    liveSocketUrl = null;
    scheduleWsReconnect();
  };
}

function describe(item: CommunityNotificationItem): string {
  const who = item.nickname || 'Một người dùng';
  if (item.kind === 'like') return `${who} đã thả tim bài viết của bạn`;
  if (item.kind === 'comment') return `${who} đã bình luận bài viết của bạn`;
  if (item.kind === 'new_post') return `${who} vừa đăng bài mới`;
  if (item.kind === 'game_release') return `${item.gameTitle || 'Game bạn quan tâm'} đã phát hành`;
  if (item.kind === 'game_invite') {
    return `${who} mời bạn chơi ${item.gameTitle || 'game online'}`;
  }
  if (item.kind === 'stream_request') {
    return `${who} yêu cầu bạn stream ${item.gameTitle || 'game'}`;
  }
  return `${who} có hoạt động mới`;
}

export function revealWindow(window: BrowserWindow | null): void {
  pendingNotifyOpen = true;
  revealMainWindow();
  const target = window && !window.isDestroyed() ? window : getWindow();
  if (!target || target.isDestroyed()) return;
  if (target.isMinimized()) target.restore();
  target.show();
  if (process.platform === 'win32') {
    target.setAlwaysOnTop(true);
    target.focus();
    target.setAlwaysOnTop(false);
  } else {
    target.focus();
  }
  try {
    app.focus?.({ steal: true });
  } catch {}
  if (target.webContents && !target.webContents.isDestroyed()) {
    const wc = target.webContents;
    if (wc.isLoading()) {
      if (!didFinishLoadListeners.has(wc)) {
        didFinishLoadListeners.add(wc);
        wc.once('did-finish-load', () => {
          didFinishLoadListeners.delete(wc);
          if (
            pendingNotifyOpen &&
            !target.isDestroyed() &&
            target.webContents &&
            !target.webContents.isDestroyed()
          ) {
            target.webContents.send('community:notify-open');
          }
        });
      }
    } else {
      pendingNotifyOpen = false;
      wc.send('community:notify-open');
    }
  }
}

export function consumePendingCommunityNotifyOpen(): boolean {
  const wasPending = pendingNotifyOpen;
  pendingNotifyOpen = false;
  return wasPending;
}

export function consumePendingCommunityNotifyContext(): PendingCommunityNotifyContext | null {
  const ctx = pendingNotifyContext;
  pendingNotifyContext = null;
  return ctx;
}

function showSummary(fresh: CommunityNotificationItem[]): void {
  const Ctor = overrides.notificationCtor ?? NotificationCtor;
  const supported =
    typeof Ctor?.isSupported === 'function'
      ? Ctor.isSupported()
      : Boolean(overrides.notificationCtor);
  if (!Ctor || !supported || fresh.length === 0) return;

  const actionable =
    fresh.find((item) => item.kind === 'game_invite') ??
    fresh.find((item) => item.kind === 'stream_request') ??
    null;
  const leadItem = actionable ?? fresh[0];
  const capturedContext: PendingCommunityNotifyContext | null = actionable
    ? {
        id: actionable.id,
        kind: actionable.kind as 'game_invite' | 'stream_request',
        gameKey: actionable.gameKey ?? null,
        gameTitle: actionable.gameTitle ?? null,
        actorNickname: actionable.nickname ?? null,
        createdAt: actionable.createdAt ?? null,
      }
    : null;

  const body =
    fresh.length === 1
      ? describe(leadItem)
      : `${describe(leadItem)} và ${fresh.length - 1} thông báo khác`;
  const iconPath =
    typeof __dirname !== 'undefined'
      ? path.join(__dirname, '../assets/icon.png')
      : undefined;
  const notification = new Ctor({
    title: 'GameVault',
    body,
    ...(iconPath ? { icon: iconPath } : {}),
  });
  activeNotifications.add(notification);
  const cleanup = () => {
    activeNotifications.delete(notification);
  };
  notification.on('click', () => {
    cleanup();
    pendingNotifyContext = capturedContext;
    revealWindow(getWindow());
  });
  notification.on('close', cleanup);
  notification.on('failed', cleanup);
  notification.show();
}

export async function pollOnce(options?: { urgent?: boolean }): Promise<void> {
  const urgent = Boolean(options?.urgent);
  if (!urgent && paused) {
    pendingDeferredPoll = true;
    return;
  }
  if (polling) {
    if (urgent) pendingUrgentPoll = true;
    return;
  }
  if (!resolveSettings().communityNotifyEnabled) return;
  const session = resolveSession();
  if (!session?.user.uid) return;
  polling = true;
  try {
    const page = overrides.fetchNotifications
      ? await overrides.fetchNotifications()
      : await communityRequest<{
          items: CommunityNotificationItem[];
        }>('/api/community/notifications?limit=20&view=desktop');
    const items = Array.isArray(page?.items) ? page.items : [];
    const uid = session.user.uid;
    if (resolveSession()?.user?.uid !== uid) return;
    let fresh: CommunityNotificationItem[];
    if (!seen || seen.uid !== uid) {
      seen = { uid, seenIds: items.map((n) => n.id).slice(-MAX_SEEN_IDS) };
      persistSeenState();
      fresh = items.filter(
        (n) => !n.read && (n.kind === 'game_release' || ((urgent || pendingUrgentPoll) && (n.kind === 'game_invite' || n.kind === 'stream_request'))),
      );
      if (fresh.length === 0) return;
    } else {
      const known = new Set(seen.seenIds);
      fresh = items.filter((n) => !known.has(n.id) && !n.read);
      if (fresh.length === 0) return;
      seen.seenIds = [...seen.seenIds, ...fresh.map((n) => n.id)].slice(
        -MAX_SEEN_IDS,
      );
      persistSeenState();
    }
    const window = getWindow();
    if (
      window &&
      !window.isDestroyed() &&
      window.isVisible() &&
      window.isFocused() &&
      !window.isMinimized()
    ) {
      return;
    }
    showSummary(fresh);
  } catch (err) {
    console.warn('[community-notifications] poll failed:', err);
  } finally {
    polling = false;
    if (pendingUrgentPoll) {
      pendingUrgentPoll = false;
      void pollOnce({ urgent: true });
    }
  }
}

function armTimer(minutes: number): void {
  if (timer) clearInterval(timer);
  const ms = Math.min(60, Math.max(5, minutes)) * 60_000;
  timer = setInterval(() => void pollOnce(), ms);
  timer.unref?.();
}

export function configureCommunityNotifications(
  options: CommunityNotificationOptions | null,
): void {
  overrides = options === null ? {} : { ...overrides, ...options };
}

export function startCommunityNotifications(
  getWindowCallback: () => BrowserWindow | null,
  revealWindowCallback?: () => void,
  options?: CommunityNotificationOptions,
): void {
  if (options) {
    overrides = { ...overrides, ...options };
  }
  getWindow = getWindowCallback;
  revealMainWindow = revealWindowCallback || (() => {});
  seen = loadSeenState();
  const settings = resolveSettings();
  armTimer(settings.communityNotifyIntervalMinutes);
  if (firstPollTimer) clearTimeout(firstPollTimer);
  firstPollTimer = setTimeout(() => {
    firstPollTimer = null;
    void pollOnce();
  }, FIRST_POLL_DELAY_MS);
  firstPollTimer.unref?.();
  syncCommunityNotificationConnection();
}

export function stopCommunityNotifications(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (firstPollTimer) {
    clearTimeout(firstPollTimer);
    firstPollTimer = null;
  }
  disconnectLiveSocket();
  polling = false;
  pendingDeferredPoll = false;
  pendingUrgentPoll = false;
  pendingNotifyOpen = false;
  pendingNotifyContext = null;
  seen = null;
  lastSessionUid = null;
  wsRetryDelayMs = getWsRetryBaseMs();
}

export function setCommunityNotificationsPaused(nextPaused: boolean): void {
  const next = Boolean(nextPaused);
  if (paused === next) return;
  paused = next;
  if (!paused && pendingDeferredPoll) {
    pendingDeferredPoll = false;
    void pollOnce();
  }
}

export function isCommunityNotificationsPaused(): boolean {
  return paused;
}

export function updateCommunityNotificationsConfig(
  settings: AppSettings,
): void {
  armTimer(settings.communityNotifyIntervalMinutes);
  syncCommunityNotificationConnection();
}
