import { pathToFileURL } from 'node:url';
import type { IpcMain, WebContents } from 'electron';

export function getRendererEntryUrl(indexPath: string, packaged: boolean, devServer?: string): string {
  if (!packaged && devServer) {
    try {
      const url = new URL(devServer);
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (loopback && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
        return url.href;
      }
    } catch {}
  }
  return pathToFileURL(indexPath).href;
}

export function isRendererDocument(candidate: string, entryUrl: string): boolean {
  try {
    const url = new URL(candidate);
    const entry = new URL(entryUrl);
    url.hash = entry.hash = '';
    url.search = entry.search = '';
    if (process.platform === 'win32' && url.protocol === 'file:' && entry.protocol === 'file:') {
      return url.href.toLowerCase() === entry.href.toLowerCase();
    }
    return url.href === entry.href;
  } catch {
    return false;
  }
}

export const OVERLAY_ALLOWED_CHANNELS = new Set([
  'overlay:getBootstrap',
  'overlay:resize',
]);

export function trustedRendererIpc(
  ipc: Pick<IpcMain, 'handle'>,
  currentContents: () => WebContents | undefined,
  entryUrl: string
): Pick<IpcMain, 'handle'> {
  return {
    handle(channel, listener) {
      ipc.handle(channel, (event, ...args) => {
        const contents = currentContents();
        const frame = event.senderFrame;
        if (!contents || contents.isDestroyed() || event.sender !== contents || !frame ||
            frame !== contents.mainFrame || !isRendererDocument(frame.url, entryUrl)) {
          throw new Error('Untrusted renderer');
        }
        return listener(event, ...args);
      });
    },
  };
}

export function trustedOverlayIpc(
  ipc: Pick<IpcMain, 'handle'>,
  currentOverlayContents: () => WebContents | undefined,
  entryUrl: string
): Pick<IpcMain, 'handle'> {
  return {
    handle(channel, listener) {
      if (!OVERLAY_ALLOWED_CHANNELS.has(channel)) {
        throw new Error(`Disallowed overlay IPC channel: ${channel}`);
      }
      ipc.handle(channel, (event, ...args) => {
        const contents = currentOverlayContents();
        const frame = event.senderFrame;
        if (
          !contents ||
          contents.isDestroyed() ||
          event.sender !== contents ||
          !frame ||
          frame !== contents.mainFrame ||
          !isRendererDocument(frame.url, entryUrl)
        ) {
          throw new Error('Untrusted overlay renderer');
        }
        return listener(event, ...args);
      });
    },
  };
}
