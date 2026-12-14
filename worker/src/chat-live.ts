import type { Env } from './types.ts';
import { base64UrlEncode, base64UrlDecode } from './auth.ts';
import { CommunityError } from './community-common.ts';

declare const WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };

interface SocketState {
  acceptWebSocket(socket: WebSocket): void;
  getWebSockets(): WebSocket[];
}

// One object per account. Only invalidations go over the socket. Reading
// private data always requires a fresh authenticated HTTP request.
export class ChatLive {
  private state: SocketState;
  constructor(state: SocketState) { this.state = state; }

  fetch(request: Request) {
    if (request.method === 'POST') {
      for (const socket of this.state.getWebSockets()) {
        try { socket.send('sync'); } catch { /* Disconnected during fanout. */ }
      }
      return new Response(null, { status: 204 });
    }
    if (this.state.getWebSockets().length >= 10) return new Response(null, { status: 429 });
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0],
      headers: { 'Sec-WebSocket-Protocol': 'gv-chat' } } as ResponseInit);
  }

  webSocketMessage(socket: WebSocket) { socket.close(1008, 'Read-only'); }
  webSocketClose(socket: WebSocket) { socket.close(1000); }
}

function hub(env: Env, uid: string) {
  const ns = env.CHAT_LIVE;
  if (!ns) throw new CommunityError('Chat chưa sẵn sàng', 503);
  return ns.get(ns.idFromName(uid));
}

export async function invalidate(env: Env, ...users: string[]) {
  await Promise.all(users.map(async uid => {
    try {
      const response = await hub(env, uid).fetch(new Request('https://chat.internal/sync', { method: 'POST' }));
      if (!response.ok) throw new Error();
    } catch { console.warn('Chat synchronization unavailable'); }
  }));
}

const enc = new TextEncoder();
function ticketKey(env: Env) {
  return crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function issueTicket(env: Env, uid: string) {
  const data = base64UrlEncode(enc.encode(JSON.stringify([uid, Date.now() + 30000])));
  const signature = await crypto.subtle.sign('HMAC', await ticketKey(env), enc.encode('chat:' + data));
  return data + '.' + base64UrlEncode(signature);
}

export async function upgradeChat(request: Request, env: Env) {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 });
  // Subprotocol keeps the short-lived ticket out of URLs and access logs.
  const [protocol, ticket] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(/,\s*/);
  let uid: string;
  try {
    const [data, signature] = ticket.split('.');
    if (protocol !== 'gv-chat' || !await crypto.subtle.verify('HMAC', await ticketKey(env),
      base64UrlDecode(signature), enc.encode('chat:' + data))) throw new Error();
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(data)));
    if (payload[1] <= Date.now()) throw new Error();
    uid = payload[0];
  } catch { return new Response(null, { status: 401 }); }
  return hub(env, uid).fetch(request);
}
