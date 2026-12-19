import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeDiscordId,
  isAllowedDiscordInviteUrl,
  isAllowedDiscordWebhookUrl,
  escapeDiscordText,
  buildDiscordInviteWebhookPayload,
  buildDiscordStreamRequestWebhookPayload,
} from '../src/shared/discord.ts';
import worker from '../worker/src/index.ts';
import { CommunityLive } from '../worker/src/community-live.ts';
import {
  createTestWorkerEnv as createBaseWorkerEnv,
  createTestSessionToken,
  authHeader,
} from './test-helpers-cloudflare.js';
import {
  configureCommunityNotifications,
  stopCommunityNotifications,
  pollOnce,
  setCommunityNotificationsPaused,
} from '../src/main/community-notifications.ts';

const origin = 'https://example.com';
const VALID_DISCORD_ID_1 = '123456789012345678';
const VALID_DISCORD_ID_2 = '987654321098765432';
const VALID_DISCORD_ID_3 = '1122334455667788990';
const VALID_WEBHOOK_URL =
  'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz-0123456789';
const VALID_INVITE_URL = 'https://discord.gg/gamevault-test';

function createLiveDoHarness() {
  const storageMap = new Map();
  const sockets = [];
  const state = {
    storage: {
      async get(key) {
        return storageMap.get(key);
      },
      async put(key, value) {
        storageMap.set(key, value);
      },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    acceptWebSocket(socket) {
      sockets.push(socket);
    },
    getWebSockets() {
      return sockets;
    },
    async blockConcurrencyWhile(callback) {
      return callback();
    },
  };
  const live = new CommunityLive(state);
  return { live, sockets };
}

function attachCommunityLiveBinding(env, live) {
  return {
    ...env,
    COMMUNITY_LIVE: {
      idFromName(name) {
        return { toString: () => name };
      },
      get() {
        return {
          fetch(request) {
            return live.fetch(request);
          },
        };
      },
    },
  };
}

async function seedUsers(d1, users) {
  for (const u of users) {
    await d1
      .prepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
      .bind(u.uid, `${u.uid}@example.com`, u.nickname || u.uid)
      .run();
    await d1
      .prepare(
        'INSERT INTO community_profiles(uid,nickname,share_library,suspended,discord_id,discord_linked_at) VALUES (?,?,1,?,?,?)',
      )
      .bind(
        u.uid,
        u.nickname || u.uid,
        u.suspended ? 1 : 0,
        u.discordId ?? null,
        u.discordId ? '2026-12-09T00:00:00.000Z' : null,
      )
      .run();
  }
}

describe('Gate 2 Challenger Regression Tests', () => {
  it('15 unlinked recipients with max-length markdown/mention nicknames and mixed linked+unlinked overflow fit Discord API limits and preserve linked @mentions', () => {
    // 15 unlinked recipients with 60-char adversarial nicknames (each expands up to ~120 chars when escaped)
    const unlinked15 = Array.from({ length: 15 }, (_, i) => ({
      uid: `u-${i}`,
      nickname: `*_${String(i).padStart(2, '0')}@${'x*'.repeat(27)}`,
      discordId: null,
    }));

    const invitePayload = buildDiscordInviteWebhookPayload({
      gameTitle: 'League of Legends',
      gameKey: 't_leagueoflegends',
      sender: {
        uid: 'sender',
        nickname: '@everyone @here **Sender** `code`',
        discordId: VALID_DISCORD_ID_1,
      },
      recipients: unlinked15,
      note: `${'@everyone '.repeat(20)}`.slice(0, 200),
    });

    assert.ok(invitePayload.content.length <= 2000, `content too long: ${invitePayload.content.length}`);
    assert.ok(invitePayload.embeds[0].title.length <= 256);
    assert.ok(invitePayload.embeds[0].fields[0].value.length <= 1024);
    assert.ok(
      invitePayload.embeds[0].fields[1].value.length <= 1024,
      `embeds[0].fields[1].value exceeded 1024 chars (${invitePayload.embeds[0].fields[1].value.length})`,
    );
    assert.ok(invitePayload.embeds[0].fields[1].value.includes('người khác'));
    assert.deepEqual(invitePayload.allowed_mentions, { parse: [], users: [] });
    assert.equal(invitePayload.content.includes('@everyone'), false);
    assert.equal(invitePayload.content.includes('@here'), false);

    // Mixed linked + unlinked overflow: linked <@discordId> must be prioritized and preserved in content & allowed_mentions.users
    const mixedOverflow = [
      ...unlinked15.slice(0, 12),
      { uid: 'linked-1', nickname: 'LinkedOne', discordId: VALID_DISCORD_ID_2 },
      { uid: 'linked-2', nickname: 'LinkedTwo', discordId: VALID_DISCORD_ID_3 },
    ];
    const streamPayload = buildDiscordStreamRequestWebhookPayload({
      gameTitle: 'Cyberpunk 2077 '.repeat(8),
      gameKey: '1091500',
      steamId: 1091500,
      sender: {
        uid: 'sender',
        nickname: 'S'.repeat(60),
        discordId: VALID_DISCORD_ID_1,
      },
      recipients: mixedOverflow,
      note: 'N'.repeat(200),
    });

    assert.ok(streamPayload.content.length <= 2000, `content too long: ${streamPayload.content.length}`);
    assert.ok(streamPayload.embeds[0].fields[1].value.length <= 1024);
    assert.ok(streamPayload.content.includes(`<@${VALID_DISCORD_ID_2}>`));
    assert.ok(streamPayload.content.includes(`<@${VALID_DISCORD_ID_3}>`));
    assert.deepEqual(streamPayload.allowed_mentions, {
      parse: [],
      users: [VALID_DISCORD_ID_2, VALID_DISCORD_ID_3],
    });
  });

  it('Discord ID and URL adversarial edge cases reject Unicode digits, negative/zero, http://, userinfo, and lookalike hosts', () => {
    assert.equal(normalizeDiscordId('1234567890123456'), null); // 16 digits
    assert.equal(normalizeDiscordId('12345678901234567'), '12345678901234567'); // 17 digits
    assert.equal(normalizeDiscordId('12345678901234567890'), '12345678901234567890'); // 20 digits
    assert.equal(normalizeDiscordId('123456789012345678901'), null); // 21 digits
    assert.equal(normalizeDiscordId('١٢٣٤٥٦٧٨٩٠١٢٣٤٥٦٧٨'), null); // Unicode Arabic-Indic digits
    assert.equal(normalizeDiscordId('１２３４５６７８９０１２３４５６７８'), null); // Fullwidth digits
    assert.equal(normalizeDiscordId('-12345678901234567'), null);
    assert.equal(normalizeDiscordId('0'), null);
    assert.equal(escapeDiscordText('a\u200b@\u200deveryone', 120).includes('@everyone'), false);

    assert.equal(isAllowedDiscordInviteUrl('http://discord.gg/abc'), null);
    assert.equal(isAllowedDiscordInviteUrl('https://user:pass@discord.gg/abc'), null);
    assert.equal(isAllowedDiscordInviteUrl('https://evil-discord.com/invite/abc'), null);
    assert.equal(isAllowedDiscordInviteUrl('https://discord.com/invite/abc'), 'https://discord.com/invite/abc');
    assert.equal(isAllowedDiscordInviteUrl('https://discord.gg/abc'), 'https://discord.gg/abc');

    assert.equal(isAllowedDiscordWebhookUrl('http://discord.com/api/webhooks/123456789012345678/tok'), null);
    assert.equal(isAllowedDiscordWebhookUrl('https://user:pass@discord.com/api/webhooks/123456789012345678/tok'), null);
    assert.equal(isAllowedDiscordWebhookUrl('https://evil-discord.com/api/webhooks/123456789012345678/tok'), null);
  });

  test('Title/mode spoofing probe: { gameKey: "t_hollowknight", title: "VALORANT" } rejects invite (400) and stream-request uses authoritative "Hollow Knight"', async (t) => {
    const origFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = origFetch;
    });
    const webhookPayloads = [];
    globalThis.fetch = async (_url, init) => {
      webhookPayloads.push(JSON.parse(String(init?.body || '{}')));
      return new Response(null, { status: 204 });
    };

    const { env: baseEnv, d1 } = await createTestWorkerEnv({
      env: {
        DISCORD_INVITE_URL: VALID_INVITE_URL,
        DISCORD_WEBHOOK_URL: VALID_WEBHOOK_URL,
      },
    });
    t.after(() => d1.sqlite.close());
    const { live } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    await seedUsers(d1, [
      { uid: 'sender', nickname: 'Sender', discordId: VALID_DISCORD_ID_1 },
      { uid: 'target', nickname: 'Target', discordId: VALID_DISCORD_ID_2 },
    ]);
    const senderToken = await createTestSessionToken(
      { uid: 'sender', email: 'sender@example.com' },
      env.SESSION_SECRET,
    );
    const targetToken = await createTestSessionToken(
      { uid: 'target', email: 'target@example.com' },
      env.SESSION_SECRET,
    );

    // Target is actually playing offline Hollow Knight
    const putRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeader(targetToken) },
        body: JSON.stringify({
          playing: true,
          gameKey: 't_hollowknight',
          title: 'Hollow Knight',
        }),
      }),
      env,
    );
    assert.equal(putRes.status, 200);

    // Attacker tries spoofing title: 'VALORANT' against gameKey: 't_hollowknight' on /invite -> MUST reject 400
    const spoofInviteRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(senderToken) },
        body: JSON.stringify({
          gameKey: 't_hollowknight',
          title: 'VALORANT',
          targetUids: ['target'],
        }),
      }),
      env,
    );
    assert.equal(spoofInviteRes.status, 400);
    assert.equal(webhookPayloads.length, 0);

    // Even if spoofed title: 'VALORANT' is passed to /stream-request, authoritative live title 'Hollow Knight' is used
    const spoofStreamRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/stream-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(senderToken) },
        body: JSON.stringify({
          gameKey: 't_hollowknight',
          title: 'VALORANT',
          targetUids: ['target'],
        }),
      }),
      env,
    );
    assert.equal(spoofStreamRes.status, 200);
    assert.equal(webhookPayloads.length, 1);
    assert.ok(webhookPayloads[0].content.includes('Hollow Knight'));
    assert.equal(webhookPayloads[0].content.includes('VALORANT'), false);

    const notifRow = await d1
      .prepare('SELECT game_key, game_title FROM community_notifications WHERE uid=? ORDER BY created_at DESC LIMIT 1')
      .bind('target')
      .first();
    assert.equal(notifRow.game_key, 't_hollowknight');
    assert.equal(notifRow.game_title, 'Hollow Knight');
  });

  test('>100 live players (150 players) in GET /api/community/now-playing uses json_each cleanly with 0 D1 writes and no raw discord_id leak', async (t) => {
    const { env: baseEnv, d1 } = await createTestWorkerEnv();
    t.after(() => d1.sqlite.close());
    const { live } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    const players = Array.from({ length: 150 }, (_, i) => ({
      uid: `player-${String(i).padStart(3, '0')}`,
      nickname: `Gamer${i}`,
      discordId: i % 2 === 0 ? String(100000000000000000n + BigInt(i)) : null,
    }));
    await seedUsers(d1, players);

    const now = Date.now();
    for (let i = 0; i < players.length; i += 1) {
      const p = players[i];
      const putRes = await live.fetch(
        new Request('https://community-live.internal/now-playing', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: p.uid,
            nickname: p.nickname,
            avatarUrl: null,
            gameKey: i % 3 === 0 ? 't_valorant' : '1091500',
            title: i % 3 === 0 ? 'VALORANT' : 'Cyberpunk 2077',
            steamId: i % 3 === 0 ? null : 1091500,
            coverUrl: null,
            startedAt: new Date(now - i * 1000).toISOString(),
            updatedAt: now - i * 1000,
          }),
        }),
      );
      assert.equal(putRes.status, 204);
    }

    let d1Writes = 0;
    const origPrepare = env.DB.prepare.bind(env.DB);
    env.DB.prepare = (sql) => {
      const stmt = origPrepare(sql);
      const wrap = (inner) => ({
        ...inner,
        bind: (...args) => wrap(inner.bind(...args)),
        async run() {
          d1Writes += 1;
          return inner.run();
        },
      });
      return wrap(stmt);
    };

    const viewerToken = await createTestSessionToken({ uid: 'player-000', email: 'player-000@example.com' }, env.SESSION_SECRET);
    const res = await worker.fetch(new Request(`${origin}/api/community/now-playing`, { headers: authHeader(viewerToken) }), env);
    assert.equal(res.status, 200);
    const rawText = await res.text();
    assert.equal(d1Writes, 0, 'GET /now-playing must perform 0 D1 writes even with 150 players');
    assert.equal(rawText.includes('100000000000000000'), false, 'Must NEVER leak raw discord_id');
    assert.equal(rawText.includes('100000000000000148'), false, 'Must NEVER leak raw discord_id');

    const data = JSON.parse(rawText);
    assert.equal(data.totalPlayers, 150);
    assert.equal(data.players.length, 150);
    assert.equal(data.players.find((p) => p.uid === 'player-000')?.discordLinked, true);
    assert.equal(data.players.find((p) => p.uid === 'player-001')?.discordLinked, false);
    assert.equal(data.players.find((p) => p.uid === 'player-148')?.discordLinked, true);
    assert.equal(data.players.find((p) => p.uid === 'player-149')?.discordLinked, false);
  });

  test('Cold-start in-flight pollOnce() overlapped by pollOnce({ urgent: true }) shows exactly 1 Windows notification (not swallowed)', async (t) => {
    const shownBodies = [];
    let resolveSlowFetch;
    let fetchCount = 0;

    class MockNotif {
      constructor(opts) {
        this.opts = opts;
        this.handlers = {};
      }
      on(ev, fn) {
        this.handlers[ev] = fn;
      }
      show() {
        shownBodies.push(this.opts.body);
      }
      static isSupported() {
        return true;
      }
    }

    t.after(() => {
      stopCommunityNotifications();
      configureCommunityNotifications(null);
    });

    stopCommunityNotifications();
    setCommunityNotificationsPaused(false);
    configureCommunityNotifications({
      getSession: () => ({ user: { uid: 'u-coldstart-race' } }),
      getSettings: () => ({
        communityNotifyEnabled: true,
        communityNotifyIntervalMinutes: 10,
      }),
      notificationCtor: MockNotif,
      fetchNotifications: async () => {
        fetchCount += 1;
        if (fetchCount === 1) {
          return await new Promise((resolve) => {
            resolveSlowFetch = resolve;
          });
        }
        return {
          items: [
            {
              id: 'inv-cold-race-1',
              postId: '',
              kind: 'game_invite',
              nickname: 'Alice',
              gameKey: 't_valorant',
              gameTitle: 'VALORANT',
              read: false,
              createdAt: '2026-12-09 08:00:00',
            },
          ],
        };
      },
    });

    const slowColdPoll = pollOnce();
    const overlappingUrgentPoll = pollOnce({ urgent: true });

    resolveSlowFetch({
      items: [
        {
          id: 'inv-cold-race-1',
          postId: '',
          kind: 'game_invite',
          nickname: 'Alice',
          gameKey: 't_valorant',
          gameTitle: 'VALORANT',
          read: false,
          createdAt: '2026-12-09 08:00:00',
        },
      ],
    });

    await slowColdPoll;
    await overlappingUrgentPoll;
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(shownBodies.length, 1);
    assert.ok(shownBodies[0].includes('Alice'));
    assert.ok(shownBodies[0].includes('VALORANT'));
  });
});


// Exercise the optional Discord integration explicitly.
async function createTestWorkerEnv(...args) {
  const result = await createBaseWorkerEnv(...args);
  result.env.DISCORD_ENABLED = "true";
  return result;
}
