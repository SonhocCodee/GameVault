import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { buildChatNotificationWav } from '../src/main/chat-sound.ts';
import {
  clearActiveChatPeer,
  configureChatNotifications,
  consumePendingChatOpen,
  setActiveChatPeer,
  startChatNotifications,
  stopChatNotifications,
  syncInbox,
} from '../src/main/chat-notifications.ts';

function createTempStateFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-chat-notif-'));
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  });
  return path.join(dir, 'chat-notifications.json');
}

function createFakeNotificationCtor(shown) {
  return class FakeNotification extends EventEmitter {
    static isSupported() {
      return true;
    }
    constructor(opts) {
      super();
      this.opts = opts;
    }
    show() {
      shown.push(this);
    }
  };
}

function createMockWebSocketCtor(instances) {
  return class MockWebSocket {
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.readyState = 1;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      instances.push(this);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  };
}

const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));

test('buildChatNotificationWav produces valid 44.1kHz 16-bit mono PCM WAV without clipping', () => {
  const wav = buildChatNotificationWav();
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.toString('ascii', 12, 16), 'fmt ');
  assert.equal(wav.readUInt16LE(20), 1); // PCM
  assert.equal(wav.readUInt16LE(22), 1); // Mono
  assert.equal(wav.readUInt32LE(24), 44100);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString('ascii', 36, 40), 'data');

  const dataBytes = wav.readUInt32LE(40);
  assert.equal(wav.length, 44 + dataBytes);
  assert.ok(dataBytes > 30000);

  let maxAbs = 0;
  for (let offset = 44; offset < wav.length; offset += 2) {
    const sample = wav.readInt16LE(offset);
    assert.ok(Number.isFinite(sample));
    maxAbs = Math.max(maxAbs, Math.abs(sample));
  }
  assert.ok(maxAbs > 10000, `expected audible peak, got ${maxAbs}`);
  assert.ok(maxAbs <= 32767, `expected no clipping, got ${maxAbs}`);
});

test('chat-notifications fires notification + sound when window is closed to tray and receives WS sync', async (t) => {
  const stateFilePath = createTempStateFile(t);
  const shown = [];
  const sockets = [];
  let soundCount = 0;
  let inboxCalls = 0;
  let inboxRows = [];

  t.after(() => {
    stopChatNotifications();
    configureChatNotifications(null);
  });

  startChatNotifications(
    () => null,
    () => {},
    {
      workerBaseUrl: 'https://example.org',
      getSession: () => ({ user: { uid: 'u1' } }),
      fetchTicket: async () => ({ ticket: 't-123' }),
      fetchInbox: async () => {
        inboxCalls += 1;
        return inboxRows;
      },
      webSocketCtor: createMockWebSocketCtor(sockets),
      notificationCtor: createFakeNotificationCtor(shown),
      playSound: () => {
        soundCount += 1;
        return true;
      },
      stateFilePath,
      syncDebounceMs: 5,
      peerThrottleMs: 0,
    },
  );

  await flush();
  assert.equal(sockets.length, 1);
  assert.deepEqual(sockets[0].protocols, ['gv-chat', 't-123']);

  sockets[0].onopen();
  await flush();
  assert.equal(inboxCalls, 1);
  assert.equal(shown.length, 0);
  assert.equal(soundCount, 0);

  inboxRows = [
    {
      peer: 'u2',
      id: 10,
      sender: 'u2',
      body: 'Vào làm ván không?',
      sent: Date.now(),
      unread: 1,
      blocked: 0,
      person: { uid: 'u2', nickname: 'Khoa' },
    },
  ];
  sockets[0].onmessage({ data: 'sync' });
  await flush(30);

  assert.equal(inboxCalls, 2);
  assert.equal(soundCount, 1);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].opts.silent, true);
  assert.equal(shown[0].opts.title, 'GameVault · Khoa');
  assert.equal(shown[0].opts.body, 'Vào làm ván không?');
});

test('chat-notifications suppresses when actively viewing that peer, but notifies for other peers', async (t) => {
  const stateFilePath = createTempStateFile(t);
  const shown = [];
  let soundCount = 0;
  let inboxRows = [
    {
      peer: 'u2',
      id: 21,
      sender: 'u2',
      body: 'Đang nhìn thấy tin này',
      sent: Date.now(),
      unread: 1,
      blocked: 0,
      person: { uid: 'u2', nickname: 'Khoa' },
    },
    {
      peer: 'u3',
      id: 22,
      sender: 'u3',
      body: 'Nhắn từ người khác',
      sent: Date.now(),
      unread: 1,
      blocked: 0,
      person: { uid: 'u3', nickname: 'Minh' },
    },
  ];

  const fakeWin = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => true,
    isMinimized: () => false,
    isLoading: () => false,
    webContents: { isDestroyed: () => false, isLoading: () => false, send: () => {} },
  };

  t.after(() => {
    clearActiveChatPeer();
    stopChatNotifications();
    configureChatNotifications(null);
  });

  startChatNotifications(
    () => fakeWin,
    () => {},
    {
      workerBaseUrl: 'https://example.org',
      getSession: () => ({ user: { uid: 'u1' } }),
      fetchTicket: async () => ({ ticket: 't-123' }),
      fetchInbox: async () => inboxRows,
      webSocketCtor: createMockWebSocketCtor([]),
      notificationCtor: createFakeNotificationCtor(shown),
      playSound: () => {
        soundCount += 1;
        return true;
      },
      stateFilePath,
      peerThrottleMs: 0,
    },
  );

  await flush();
  setActiveChatPeer('u1', 'u2');
  await syncInbox();

  assert.equal(shown.length, 1);
  assert.equal(soundCount, 1);
  assert.equal(shown[0].opts.title, 'GameVault · Minh');
});

test('chat-notifications persists lastNotified across restarts and notifies offline unread messages once', async (t) => {
  const stateFilePath = createTempStateFile(t);
  const shown = [];
  let soundCount = 0;
  const unreadRow = {
    peer: 'u2',
    id: 50,
    sender: 'u2',
    body: 'Tin nhắn lúc offline',
    sent: Date.now(),
    unread: 1,
    blocked: 0,
    person: { uid: 'u2', nickname: 'Khoa' },
  };

  t.after(() => {
    stopChatNotifications();
    configureChatNotifications(null);
  });

  const opts = {
    workerBaseUrl: 'https://example.org',
    getSession: () => ({ user: { uid: 'u1' } }),
    fetchTicket: async () => ({ ticket: 't-123' }),
    fetchInbox: async () => [unreadRow],
    webSocketCtor: createMockWebSocketCtor([]),
    notificationCtor: createFakeNotificationCtor(shown),
    playSound: () => {
      soundCount += 1;
      return true;
    },
    stateFilePath,
    peerThrottleMs: 0,
  };

  startChatNotifications(() => null, () => {}, opts);
  await flush();
  await syncInbox();

  assert.equal(shown.length, 1);
  assert.equal(soundCount, 1);

  // Restart with the same persisted state file: should NOT re-notify id 50
  stopChatNotifications();
  startChatNotifications(() => null, () => {}, opts);
  await flush();
  await syncInbox();

  assert.equal(shown.length, 1);
  assert.equal(soundCount, 1);
});

test('clicking a chat notification reveals window and records pending chat open target', async (t) => {
  const stateFilePath = createTempStateFile(t);
  const shown = [];
  let revealed = false;

  t.after(() => {
    stopChatNotifications();
    configureChatNotifications(null);
  });

  startChatNotifications(
    () => null,
    () => {
      revealed = true;
    },
    {
      workerBaseUrl: 'https://example.org',
      getSession: () => ({ user: { uid: 'u1' } }),
      fetchTicket: async () => ({ ticket: 't-123' }),
      fetchInbox: async () => [
        {
          peer: 'u9',
          id: 99,
          sender: 'u9',
          body: 'Alo',
          sent: Date.now(),
          unread: 1,
          blocked: 0,
          person: { uid: 'u9', nickname: 'Lan' },
        },
      ],
      webSocketCtor: createMockWebSocketCtor([]),
      notificationCtor: createFakeNotificationCtor(shown),
      playSound: () => true,
      stateFilePath,
      peerThrottleMs: 0,
    },
  );

  await flush();
  await syncInbox();
  assert.equal(shown.length, 1);

  shown[0].emit('click');
  assert.equal(revealed, true);
  assert.equal(consumePendingChatOpen('u1'), 'u9');
  assert.equal(consumePendingChatOpen('u1'), null);
});
