import type { AdminNotice, NoticeResponse } from '../shared/admin-notice.ts';

interface NoticeHost {
  fetch: () => Promise<NoticeResponse>;
  paused: () => boolean;
  foreground: () => boolean;
  enabled: () => boolean;
  account: () => string;
  last: (key: string) => string | null;
  remember: (key: string, id: string) => void;
  deliver: (notice: AdminNotice | null) => void;
  toast: (notice: AdminNotice, click: () => void) => () => void;
  reveal: () => void;
}

export function createNoticeMonitor(host: NoticeHost) {
  let stopped = false;
  let pending = false;
  let queued = false;
  let current: string | undefined;
  let dismiss: (() => void) | undefined;

  async function refresh() {
    if (stopped || host.paused()) return;
    if (pending) { queued = true; return; }
    pending = true;
    try {
      const account = host.account();
      const { notice } = await host.fetch();
      if (stopped || queued || host.paused() || account !== host.account()) return;
      const active = notice && (!notice.expiresAt || notice.expiresAt > Date.now()) ? notice : null;
      const id = active?.id;
      if (id !== current) {
        dismiss?.();
        dismiss = undefined;
        current = id;
      }
      host.deliver(active);
      if (!active) return;
      const key = 'admin_notice_shown_' + account;
      if (host.last(key) === active.id) return;
      if (!host.foreground() && host.enabled()) {
        dismiss = host.toast(active, () => {
          if (stopped || current !== active.id || account !== host.account()) return;
          host.reveal();
          void refresh();
        });
      }
      host.remember(key, active.id);
    } catch {
      // Reconnect or the fallback timer retries transient network failures.
    } finally {
      pending = false;
      if (queued) { queued = false; void refresh(); }
    }
  }

  const timer = setInterval(refresh, 300_000);
  timer.unref?.();
  return {
    refresh,
    stop() {
      stopped = true;
      clearInterval(timer);
      dismiss?.();
    },
  };
}
