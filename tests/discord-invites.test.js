import { describe, it, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DISCORD_ID_RE,
  normalizeDiscordId,
  isValidDiscordId,
  isAllowedDiscordInviteUrl,
  isAllowedDiscordWebhookUrl,
  escapeDiscordText,
  formatDiscordRecipient,
  buildDiscordInviteWebhookPayload,
  buildDiscordStreamRequestWebhookPayload,
  buildDiscordDirectMessagePayload,
} from '../src/shared/discord.ts';
import { resolveNowPlayingPlayMode } from '../src/shared/game-classification.ts';
import { groupNowPlayingByGame } from '../src/shared/community-live.ts';
import worker from '../worker/src/index.ts';
import { CommunityLive } from '../worker/src/community-live.ts';
import {
  createTestWorkerEnv,
  createTestSessionToken,
  createMockD1,
  authHeader,
} from './test-helpers-cloudflare.js';
import { initDb, closeDb } from '../src/main/db.ts';
import {
  pickPrimaryNowPlayingGame,
  buildNowPlayingPayload,
} from '../src/main/now-playing.ts';
import {
  capturePostUpdateDiscordPrompt,
  shouldPromptDiscordOnLogin,
  shouldPromptDiscordPostUpdate,
  shouldGateCommunityDiscordAction,
  createDiscordInvitePromptContextKey,
  shouldPromptDiscordForReceivedInvite,
  resolveDiscordModalReasonForAction,
  isDiscordLinkRequiredError,
  isActionableCommunityInviteKind,
} from '../src/renderer/community/discord-prompt.ts';
import { subscribeToFeed } from '../src/renderer/community/live-feed.ts';
import {
  buildInviteGameImageCandidates,
  resolveInviteDisplayUrl,
} from '../src/renderer/community/invite-media.ts';
import {
  configureCommunityNotifications,
  startCommunityNotifications,
  stopCommunityNotifications,
  syncCommunityNotificationConnection,
  updateCommunityNotificationsConfig,
  pollOnce,
  revealWindow,
  consumePendingCommunityNotifyOpen,
  consumePendingCommunityNotifyContext,
  setCommunityNotificationsPaused,
  isCommunityNotificationsPaused,
} from '../src/main/community-notifications.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const origin = 'https://example.com';

const VALID_DISCORD_ID_ALICE = '123456789012345678';
const VALID_DISCORD_ID_BOB = '987654321098765432';
const VALID_DISCORD_ID_CAROL = '1122334455667788990';
const VALID_WEBHOOK_URL =
  'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz-0123456789';
const VALID_INVITE_URL = 'https://discord.gg/gamevault-test';

function createLiveDoHarness() {
  const storageMap = new Map();
  const sockets = [];
  let alarmAt = null;
  const state = {
    storage: {
      async get(key) {
        return storageMap.get(key);
      },
      async put(key, value) {
        storageMap.set(key, value);
      },
      async setAlarm(time) {
        alarmAt = typeof time === 'number' ? time : time.getTime();
      },
      async deleteAlarm() {
        alarmAt = null;
      },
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
  return {
    live,
    storageMap,
    sockets,
    getAlarm: () => alarmAt,
  };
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

async function seedCommunityUsers(d1, users) {
  for (const u of users) {
    await d1
      .prepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
      .bind(u.uid, `${u.uid}@example.com`, u.displayName || u.nickname || u.uid)
      .run();
    if (u.createProfile !== false) {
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
}

async function putLivePlayer(workerFetch, env, token, payload) {
  return workerFetch(
    new Request(`${origin}/api/community/now-playing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(token) },
      body: JSON.stringify({ playing: true, ...payload }),
    }),
    env,
  );
}

// ============================================================================
// 1. Online vs. Offline Classification (R4)
// ============================================================================
describe('R4: Online vs. Offline Play Mode Classification', () => {
  it('resolveNowPlayingPlayMode distinguishes Steam online, offline, hybrid, non-Steam online, and unknown titles', () => {
    // Explicit classifications
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: '1091500', title: 'Cyberpunk 2077', classification: 'online' }),
      'online',
    );
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: '730', title: 'Counter-Strike 2', classification: 'offline' }),
      'offline',
    );
    // Hybrid aligns with offline (stream-request) unless explicitly reclassified to 'online'
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: '1245620', title: 'ELDEN RING', steamId: 1245620, classification: 'hybrid' }),
      'offline',
    );

    // Canonical non-Steam online keys
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: 't_leagueoflegends', title: 'League of Legends', classification: 'unknown' }),
      'online',
    );
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: 't_valorant', title: 'VALORANT', classification: null }),
      'online',
    );
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: 't_fconline', title: 'EA SPORTS FC Online' }),
      'online',
    );
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: 't_fortnite', title: 'Fortnite' }),
      'online',
    );
    assert.equal(
      resolveNowPlayingPlayMode({ gameKey: 't_roblox', title: 'Roblox' }),
      'online',
    );

    // Steam online IDs (with or without s_ prefix) vs offline Steam IDs
    assert.equal(resolveNowPlayingPlayMode({ gameKey: '730', steamId: 730, title: 'Counter-Strike 2' }), 'online');
    assert.equal(resolveNowPlayingPlayMode({ gameKey: 's_570', title: 'Dota 2' }), 'online');
    assert.equal(resolveNowPlayingPlayMode({ gameKey: '1091500', steamId: 1091500, title: 'Cyberpunk 2077' }), 'offline');
    assert.equal(resolveNowPlayingPlayMode({ gameKey: '1245620', steamId: 1245620, title: 'ELDEN RING' }), 'offline');

    // Unknown titles fallback by title heuristics
    assert.equal(resolveNowPlayingPlayMode({ gameKey: 't_lienminh', title: 'Liên Minh Huyền Thoại' }), 'online');
    assert.equal(resolveNowPlayingPlayMode({ gameKey: 't_hollowknight', title: 'Hollow Knight' }), 'offline');
    assert.equal(resolveNowPlayingPlayMode({ gameKey: 't_unknownxyz', title: 'Some Indie Adventure' }), 'offline');
  });

  it('groupNowPlayingByGame propagates classification, playMode, and discordLinked onto groups', () => {
    const groups = groupNowPlayingByGame([
      {
        uid: 'u1',
        nickname: 'Alice',
        avatarUrl: null,
        gameKey: 't_valorant',
        title: 'VALORANT',
        coverUrl: null,
        classification: 'online',
        playMode: 'online',
        discordLinked: true,
        startedAt: '2026-12-09T01:00:00.000Z',
        updatedAt: 1000,
      },
      {
        uid: 'u2',
        nickname: 'Bob',
        avatarUrl: null,
        gameKey: 't_valorant',
        title: 'VALORANT',
        coverUrl: null,
        classification: 'unknown',
        discordLinked: false,
        startedAt: '2026-12-09T02:00:00.000Z',
        updatedAt: 2000,
      },
      {
        uid: 'u3',
        nickname: 'Carol',
        avatarUrl: null,
        gameKey: '1091500',
        title: 'Cyberpunk 2077',
        steamId: 1091500,
        coverUrl: null,
        classification: 'hybrid',
        discordLinked: true,
        startedAt: '2026-12-09T01:30:00.000Z',
        updatedAt: 1500,
      },
    ]);

    assert.equal(groups.length, 2);
    const valGroup = groups.find((g) => g.gameKey === 't_valorant');
    assert.ok(valGroup);
    assert.equal(valGroup.playMode, 'online');
    assert.equal(valGroup.classification, 'online');
    assert.equal(valGroup.players.length, 2);
    assert.equal(valGroup.players.find((p) => p.uid === 'u1')?.discordLinked, true);
    assert.equal(valGroup.players.find((p) => p.uid === 'u2')?.discordLinked, false);

    const cpGroup = groups.find((g) => g.gameKey === '1091500');
    assert.ok(cpGroup);
    assert.equal(cpGroup.playMode, 'offline');
    assert.equal(cpGroup.classification, 'hybrid');
  });
});

// ============================================================================
// 2. Discord Formatting & Security (R3)
// ============================================================================
describe('R3: Discord ID/URL Validation, Escaping & Webhook Formatting', () => {
  it('validates Discord User IDs strictly (17-20 digits)', () => {
    assert.equal(DISCORD_ID_RE.test('12345678901234567'), true);
    assert.equal(DISCORD_ID_RE.test('12345678901234567890'), true);
    assert.equal(normalizeDiscordId(`  ${VALID_DISCORD_ID_ALICE}  `), VALID_DISCORD_ID_ALICE);
    assert.equal(isValidDiscordId(VALID_DISCORD_ID_ALICE), true);

    for (const bad of [
      '',
      '   ',
      '@alice',
      'alice#1234',
      '1234567890123456', // 16 digits
      '123456789012345678901', // 21 digits
      '1234567890123456a',
      '12345 678901234567',
      '<@123456789012345678>',
      null,
      undefined,
      123456789012345678,
    ]) {
      assert.equal(normalizeDiscordId(bad), null, `Expected rejection for ${String(bad)}`);
      assert.equal(isValidDiscordId(bad), false);
    }
  });

  it('validates Discord invite URLs and webhook URLs with strict allowlists', () => {
    assert.equal(isAllowedDiscordInviteUrl('https://discord.gg/gamevault'), 'https://discord.gg/gamevault');
    assert.equal(isAllowedDiscordInviteUrl('https://www.discord.gg/abc-123'), 'https://www.discord.gg/abc-123');
    assert.equal(isAllowedDiscordInviteUrl('https://discord.com/invite/abc123'), 'https://discord.com/invite/abc123');
    assert.equal(isAllowedDiscordInviteUrl('https://ptb.discord.com/invite/abc123'), 'https://ptb.discord.com/invite/abc123');
    assert.equal(isAllowedDiscordInviteUrl('https://canary.discord.com/invite/abc123'), 'https://canary.discord.com/invite/abc123');

    for (const badInvite of [
      null,
      '',
      'http://discord.gg/gamevault',
      'https://evil.com/gamevault',
      'https://user:pass@discord.gg/gamevault',
      'https://discord.gg:8443/gamevault',
      'https://discord.com/channels/123/456',
      'javascript:alert(1)',
      `https://discord.gg/${'a'.repeat(200)}`,
    ]) {
      assert.equal(isAllowedDiscordInviteUrl(badInvite), null, `Expected invite URL rejection for ${String(badInvite)}`);
    }

    assert.equal(isAllowedDiscordWebhookUrl(VALID_WEBHOOK_URL), VALID_WEBHOOK_URL);
    assert.equal(
      isAllowedDiscordWebhookUrl('https://canary.discord.com/api/v10/webhooks/123456789012345678/token_1.2-3'),
      'https://canary.discord.com/api/v10/webhooks/123456789012345678/token_1.2-3',
    );

    for (const badWebhook of [
      null,
      '',
      'http://discord.com/api/webhooks/123456789012345678/token',
      'https://evil.com/api/webhooks/123456789012345678/token',
      'https://user:pass@discord.com/api/webhooks/123456789012345678/token',
      'https://discord.com:8443/api/webhooks/123456789012345678/token',
      'https://discord.com/api/webhooks/123/token', // < 17 digits
      'https://discord.com/api/webhooks/123456789012345678/token#frag',
      'https://discord.com/api/users/@me',
    ]) {
      assert.equal(isAllowedDiscordWebhookUrl(badWebhook), null, `Expected webhook URL rejection for ${String(badWebhook)}`);
    }
  });

  it('escapes @everyone, @here, markdown, zero-width chars and formats linked vs unlinked recipients safely', () => {
    const escaped = escapeDiscordText('Hello @everyone & @here *bold* <@123>\n`code`~|_', 120);
    assert.equal(escaped.includes('@everyone'), false);
    assert.equal(escaped.includes('@here'), false);
    assert.ok(escaped.includes('@\u200beveryone'));
    assert.ok(escaped.includes('@\u200bhere'));
    assert.ok(escaped.includes('\\*bold\\*'));
    assert.ok(escaped.includes('\\<@\u200b123\\>'));
    assert.ok(escaped.includes('\\`code\\`\\~\\|\\_'));

    const linked = formatDiscordRecipient({ discordId: VALID_DISCORD_ID_BOB, nickname: 'Bob' });
    assert.deepEqual(linked, { text: `<@${VALID_DISCORD_ID_BOB}>`, discordId: VALID_DISCORD_ID_BOB });

    const unlinked = formatDiscordRecipient({ discordId: null, nickname: 'Carol @everyone' });
    assert.equal(unlinked.discordId, null);
    assert.equal(unlinked.text, '**Carol @\u200beveryone**');

    const invitePayload = buildDiscordInviteWebhookPayload({
      gameTitle: 'VALORANT @here',
      gameKey: 't_valorant',
      brandIconUrl: 'https://api.gametracking.id.vn/community/brand-icon.png',
      bannerUrl: 'https://cdn.example.com/valorant-banner.jpg',
      coverUrl: 'https://cdn.example.com/valorant-cover.jpg',
      communityUrl: 'https://api.gametracking.id.vn/community/',
      sender: {
        uid: 'alice',
        nickname: 'Alice @everyone',
        discordId: VALID_DISCORD_ID_ALICE,
        avatarUrl: 'https://lh3.googleusercontent.com/a/alice',
      },
      recipients: [
        { uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
        { uid: 'bob-dup', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
        { uid: 'carol', nickname: 'Carol *Unlinked*', discordId: null },
      ],
      note: 'Vào room @everyone!',
    });

    assert.equal(invitePayload.username, 'GameVault');
    assert.equal(invitePayload.avatar_url, 'https://api.gametracking.id.vn/community/brand-icon.png');
    assert.ok(invitePayload.content.includes(`<@${VALID_DISCORD_ID_BOB}>`));
    assert.ok(invitePayload.content.includes('**Carol \\*Unlinked\\***'));
    assert.equal(invitePayload.content.includes('@everyone'), false);
    assert.equal(invitePayload.content.includes('@here'), false);
    assert.deepEqual(invitePayload.allowed_mentions, {
      parse: [],
      users: [VALID_DISCORD_ID_BOB],
    });
    assert.equal(invitePayload.embeds?.[0]?.title?.startsWith('🎮 VALORANT'), true);
    assert.equal(invitePayload.embeds?.[0]?.author?.name?.includes('Mời chơi cùng'), true);
    assert.equal(invitePayload.embeds?.[0]?.image?.url, 'https://cdn.example.com/valorant-banner.jpg');
    assert.equal(invitePayload.embeds?.[0]?.thumbnail?.url, 'https://cdn.example.com/valorant-cover.jpg');
    assert.equal(invitePayload.embeds?.[0]?.footer?.text, 'GameVault • Cộng đồng Đang chơi');
    assert.equal(invitePayload.embeds?.[0]?.footer?.text?.includes('t_'), false);

    const streamPayload = buildDiscordStreamRequestWebhookPayload({
      gameTitle: 'Cyberpunk 2077',
      gameKey: '1091500',
      steamId: 1091500,
      sender: { uid: 'alice', nickname: 'Alice', discordId: VALID_DISCORD_ID_ALICE },
      recipients: [
        { uid: 'carol', nickname: 'Carol', discordId: VALID_DISCORD_ID_CAROL },
        { uid: 'dave', nickname: 'Dave', discordId: null },
      ],
      note: 'Stream boss fight nhé',
    });

    assert.ok(streamPayload.content.includes(`<@${VALID_DISCORD_ID_CAROL}>`));
    assert.ok(streamPayload.content.includes('**Dave**'));
    assert.deepEqual(streamPayload.allowed_mentions, {
      parse: [],
      users: [VALID_DISCORD_ID_CAROL],
    });
    assert.equal(streamPayload.embeds?.[0]?.title, '📺 Cyberpunk 2077');
    assert.equal(streamPayload.embeds?.[0]?.author?.name?.includes('Yêu cầu mở stream'), true);
    assert.equal(streamPayload.embeds?.[0]?.footer?.text, 'GameVault • Cộng đồng Đang chơi • Steam');

    const broadcastPayload = buildDiscordInviteWebhookPayload({
      gameTitle: 'League of Legends',
      gameKey: 't_leagueoflegends',
      broadcastAll: true,
      sender: { uid: 'alice', nickname: 'Alice @here', discordId: VALID_DISCORD_ID_ALICE },
      recipients: [],
      note: 'Vào flex @everyone @here!',
    });
    assert.ok(broadcastPayload.content.startsWith('📢 @everyone —'));
    assert.deepEqual(broadcastPayload.allowed_mentions, { parse: ['everyone'], users: [] });
    assert.equal(broadcastPayload.embeds?.[0]?.color, 0xf59e0b);
    assert.equal(broadcastPayload.embeds?.[0]?.author?.name?.includes('Mời tổng cả nhóm'), true);
    assert.equal(broadcastPayload.embeds?.[0]?.description?.includes('@\u200beveryone'), true);

    const dmInvite = buildDiscordDirectMessagePayload('invite', {
      gameTitle: 'League of Legends',
      gameKey: 't_leagueoflegends',
      broadcastAll: true,
      sender: { uid: 'alice', nickname: 'Alice', discordId: VALID_DISCORD_ID_ALICE },
      recipients: [
        { uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
        { uid: 'carol', nickname: 'Carol', discordId: null },
      ],
      note: 'Vào flex nhé @everyone!',
    });
    assert.equal('username' in dmInvite, false);
    assert.equal('avatar_url' in dmInvite, false);
    assert.ok(dmInvite.content.includes('mời bạn vào trận **League of Legends**'));
    assert.deepEqual(dmInvite.allowed_mentions, { parse: [], users: [] });
    assert.equal(dmInvite.embeds?.[0]?.fields?.[0]?.name, 'Người mời');
    assert.equal(dmInvite.embeds?.[0]?.fields?.[0]?.value, `<@${VALID_DISCORD_ID_ALICE}>`);
    assert.equal(dmInvite.embeds?.[0]?.fields?.[2]?.name, 'Cùng được mời');

    const dmStream = buildDiscordDirectMessagePayload('stream_request', {
      gameTitle: 'Sekiro',
      sender: { uid: 'carol', nickname: 'Carol', discordId: null },
      recipients: [{ uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB }],
    });
    assert.ok(dmStream.content.includes('muốn xem bạn stream **Sekiro**'));
    assert.equal(dmStream.embeds?.[0]?.fields?.[0]?.value, '**Carol**');
    assert.equal(dmStream.embeds?.[0]?.fields?.length, 2);
  });
});

// ============================================================================
// 3. Worker Endpoints & D1 Migration (R1, R2, R3, R4)
// ============================================================================
describe('R1/R2/R3/R4: Worker Endpoints & D1 Migration 0030', () => {
  test('0030_discord_and_invites.sql migrates pre-0030 schema cleanly alongside worker/schema.sql', async (t) => {
    const pre0030 = createMockD1(':memory:');
    t.after(() => pre0030.sqlite.close());

    await pre0030.exec(`
      CREATE TABLE community_profiles (
        uid TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        bio TEXT NOT NULL DEFAULT '',
        share_library INTEGER NOT NULL DEFAULT 1,
        suspended INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE community_notifications (
        id TEXT PRIMARY KEY,
        uid TEXT NOT NULL,
        actor_uid TEXT NOT NULL,
        post_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(uid, actor_uid, post_id, kind)
      );
    `);

    const migrationSql = fs.readFileSync(
      path.join(projectRoot, 'worker/migrations/0030_discord_and_invites.sql'),
      'utf8',
    );
    await pre0030.exec(migrationSql);

    await pre0030
      .prepare('INSERT INTO community_profiles(uid, nickname, discord_id, discord_linked_at) VALUES (?,?,?,?)')
      .bind('u1', 'Alice', VALID_DISCORD_ID_ALICE, '2026-12-09T00:00:00.000Z')
      .run();
    await pre0030
      .prepare(
        'INSERT INTO community_notifications(id, uid, actor_uid, post_id, kind, game_key, game_title, payload_json) VALUES (?,?,?,?,?,?,?,?)',
      )
      .bind('n1', 'u1', 'u2', 'invite:n1', 'game_invite', 't_valorant', 'VALORANT', '{"note":"hi"}')
      .run();

    const prof = await pre0030.prepare('SELECT discord_id FROM community_profiles WHERE uid=?').bind('u1').first();
    assert.equal(prof.discord_id, VALID_DISCORD_ID_ALICE);

    const notif = await pre0030
      .prepare('SELECT kind, game_key, game_title, payload_json FROM community_notifications WHERE id=?')
      .bind('n1')
      .first();
    assert.equal(notif.kind, 'game_invite');
    assert.equal(notif.game_key, 't_valorant');
  });

  test('GET /config, GET /me, PUT/DELETE /me/discord, rate limits, redundant-write avoidance, and account deletion cleanup', async (t) => {
    const { env: baseEnv, d1 } = await createTestWorkerEnv({
      env: {
        DISCORD_INVITE_URL: VALID_INVITE_URL,
        DISCORD_WEBHOOK_URL: VALID_WEBHOOK_URL,
      },
    });
    t.after(() => d1.sqlite.close());
    const { live } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    await seedCommunityUsers(d1, [
      { uid: 'alice', nickname: 'Alice', discordId: null },
      { uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
      { uid: 'blockedUser', nickname: 'Blocked', discordId: VALID_DISCORD_ID_CAROL },
    ]);

    const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);

    // GET /config returns validated discordInviteUrl and discordWebhookConfigured
    const cfgRes = await worker.fetch(new Request(`${origin}/api/community/config`), env);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.discordInviteUrl, VALID_INVITE_URL);
    assert.equal(cfg.discordWebhookConfigured, true);

    // Invalid DISCORD_INVITE_URL / DISCORD_WEBHOOK_URL are sanitized to null / false
    const badCfgEnv = {
      ...env,
      DISCORD_INVITE_URL: 'http://evil.example/invite',
      DISCORD_WEBHOOK_URL: 'https://evil.example/api/webhooks/123456789012345678/tok',
    };
    const badCfgRes = await worker.fetch(new Request(`${origin}/api/community/config`), badCfgEnv);
    assert.deepEqual(await badCfgRes.json(), {
      googleClientId: null,
      discordInviteUrl: null,
      discordWebhookConfigured: false,
      discordOAuthEnabled: false,
    });

    // Seed notifications for alice: blockedUser (newer, must be ignored) + bob (unread invite, must be surfaced)
    await d1
      .prepare(
        `INSERT INTO community_notifications(id, uid, actor_uid, post_id, kind, game_key, game_title, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('inv-bob', 'alice', 'bob', 'invite:inv-bob', 'game_invite', 't_valorant', 'VALORANT', '2026-12-09 01:00:00')
      .run();
    await d1
      .prepare('INSERT INTO community_blocks(uid, blocked_uid) VALUES (?,?)')
      .bind('alice', 'blockedUser')
      .run();
    await d1
      .prepare(
        `INSERT INTO community_notifications(id, uid, actor_uid, post_id, kind, game_key, game_title, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        'inv-blocked',
        'alice',
        'blockedUser',
        'invite:inv-blocked',
        'game_invite',
        't_leagueoflegends',
        'League of Legends',
        '2026-12-09 02:00:00',
      )
      .run();

    // GET /me while unlinked returns pendingInviteNotification from non-blocked bob
    const meUnlinked = await (
      await worker.fetch(new Request(`${origin}/api/community/me`, { headers: authHeader(aliceToken) }), env)
    ).json();
    assert.equal(meUnlinked.discordLinked, false);
    assert.equal(meUnlinked.discordId, null);
    assert.equal(meUnlinked.discordInviteUrl, VALID_INVITE_URL);
    assert.equal(meUnlinked.pendingInviteNotification?.id, 'inv-bob');
    assert.equal(meUnlinked.pendingInviteNotification?.kind, 'game_invite');
    assert.equal(meUnlinked.pendingInviteNotification?.nickname, 'Bob');

    // PUT /me/discord requires auth & valid 17-20 digit ID
    const unauthPut = await worker.fetch(
      new Request(`${origin}/api/community/me/discord`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discordId: VALID_DISCORD_ID_ALICE }),
      }),
      env,
    );
    assert.equal(unauthPut.status, 401);

    const invalidPut = await worker.fetch(
      new Request(`${origin}/api/community/me/discord`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ discordId: '@alice' }),
      }),
      env,
    );
    assert.equal(invalidPut.status, 400);

    // Rate limit enforcement
    const limitedEnv = {
      ...env,
      ACCOUNT_WRITE_RATE_LIMITER: {
        limit: async ({ key }) => ({ success: key !== 'discord-link:alice' }),
      },
    };
    const rateLimitedPut = await worker.fetch(
      new Request(`${origin}/api/community/me/discord`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ discordId: VALID_DISCORD_ID_ALICE }),
      }),
      limitedEnv,
    );
    assert.equal(rateLimitedPut.status, 429);

    // Valid link succeeds
    const linkRes = await worker.fetch(
      new Request(`${origin}/api/community/me/discord`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ discordId: ` ${VALID_DISCORD_ID_ALICE} ` }),
      }),
      env,
    );
    assert.equal(linkRes.status, 200);
    const linkBody = await linkRes.json();
    assert.equal(linkBody.success, true);
    assert.equal(linkBody.discordId, VALID_DISCORD_ID_ALICE);
    assert.equal(linkBody.discordLinked, true);
    assert.ok(linkBody.discordLinkedAt);

    // Redundant PUT with same discordId performs 0 row mutations on community_profiles
    let profileUpdateChanges = 0;
    const origPrepare = env.DB.prepare.bind(env.DB);
    env.DB.prepare = (sql) => {
      const stmt = origPrepare(sql);
      const wrap = (inner) => ({
        ...inner,
        bind: (...args) => wrap(inner.bind(...args)),
        async run() {
          const res = await inner.run();
          if (/UPDATE\s+community_profiles/i.test(sql)) {
            profileUpdateChanges += res.meta?.changes || 0;
          }
          return res;
        },
      });
      return wrap(stmt);
    };
    const samePutRes = await worker.fetch(
      new Request(`${origin}/api/community/me/discord`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ discordId: VALID_DISCORD_ID_ALICE }),
      }),
      env,
    );
    assert.equal(samePutRes.status, 200);
    assert.equal(profileUpdateChanges, 0);
    env.DB.prepare = origPrepare;

    // GET /me once linked omits pendingInviteNotification (returns null)
    const meLinked = await (
      await worker.fetch(new Request(`${origin}/api/community/me`, { headers: authHeader(aliceToken) }), env)
    ).json();
    assert.equal(meLinked.discordLinked, true);
    assert.equal(meLinked.discordId, VALID_DISCORD_ID_ALICE);
    assert.equal(meLinked.pendingInviteNotification, null);

    // DELETE /me/discord clears discord_id and discord_linked_at
    const unlinkRes = await worker.fetch(
      new Request(`${origin}/api/community/me/discord`, {
        method: 'DELETE',
        headers: authHeader(aliceToken),
      }),
      env,
    );
    assert.equal(unlinkRes.status, 200);
    assert.deepEqual(await unlinkRes.json(), {
      success: true,
      discordId: null,
      discordLinked: false,
    });
    const profAfterUnlink = await d1
      .prepare('SELECT discord_id, discord_linked_at FROM community_profiles WHERE uid=?')
      .bind('alice')
      .first();
    assert.equal(profAfterUnlink.discord_id, null);
    assert.equal(profAfterUnlink.discord_linked_at, null);

    // Re-link bob and test DELETE /api/community/me when suspended=1 clears discord_id
    await d1.prepare('UPDATE community_profiles SET suspended=1 WHERE uid=?').bind('bob').run();
    const bobToken = await createTestSessionToken({ uid: 'bob', email: 'bob@example.com' }, env.SESSION_SECRET);
    const delCommunityRes = await worker.fetch(
      new Request(`${origin}/api/community/me`, {
        method: 'DELETE',
        headers: authHeader(bobToken),
      }),
      env,
    );
    assert.equal(delCommunityRes.status, 200);
    const bobAfterDel = await d1
      .prepare('SELECT discord_id, discord_linked_at FROM community_profiles WHERE uid=?')
      .bind('bob')
      .first();
    assert.equal(bobAfterDel.discord_id, null);
    assert.equal(bobAfterDel.discord_linked_at, null);

    // DELETE /api/users/me deletes profile and notifications cleanly
    await worker.fetch(
      new Request(`${origin}/api/community/me/discord`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ discordId: VALID_DISCORD_ID_ALICE }),
      }),
      env,
    );
    const delUserRes = await worker.fetch(
      new Request(`${origin}/api/users/me`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
      env,
    );
    assert.equal(delUserRes.status, 200);
    const aliceProfCnt = (await d1.prepare('SELECT COUNT(*) AS n FROM community_profiles WHERE uid=?').bind('alice').first()).n;
    const aliceNotifCnt = (await d1.prepare('SELECT COUNT(*) AS n FROM community_notifications WHERE uid=?').bind('alice').first()).n;
    assert.equal(aliceProfCnt, 0);
    assert.equal(aliceNotifCnt, 0);
  });

  test('PUT/GET /api/community/now-playing enriches playMode/classification/discordLinked with 0 D1 writes and never leaks raw discord_id', async (t) => {
    const { env: baseEnv, d1 } = await createTestWorkerEnv();
    t.after(() => d1.sqlite.close());
    const { live } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    await seedCommunityUsers(d1, [
      { uid: 'alice', nickname: 'Alice', discordId: VALID_DISCORD_ID_ALICE },
      { uid: 'bob', nickname: 'Bob', discordId: null },
    ]);
    await d1
      .prepare(
        `INSERT INTO game_metadata(game_key, title, steam_id, classification, source, confidence)
         VALUES (?,?,?,?,?,?)`,
      )
      .bind('1245620', 'ELDEN RING', 1245620, 'hybrid', 'steam', 0.9)
      .run();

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

    const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);
    const bobToken = await createTestSessionToken({ uid: 'bob', email: 'bob@example.com' }, env.SESSION_SECRET);

    assert.equal(
      (
        await putLivePlayer(worker.fetch, env, aliceToken, {
          gameKey: 't_valorant',
          title: 'VALORANT',
          classification: 'online',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await putLivePlayer(worker.fetch, env, bobToken, {
          gameKey: '1245620',
          title: 'ELDEN RING',
          steamId: 1245620,
          classification: 'online', // overridden by game_metadata = 'hybrid' -> playMode 'offline'
        })
      ).status,
      200,
    );

    const getRes = await worker.fetch(new Request(`${origin}/api/community/now-playing`), env);
    assert.equal(getRes.status, 200);
    const rawBody = await getRes.text();
    assert.equal(rawBody.includes(VALID_DISCORD_ID_ALICE), false, 'Must NEVER leak raw discord_id');
    const data = JSON.parse(rawBody);

    const alicePlayer = data.players.find((p) => p.uid === 'alice');
    const bobPlayer = data.players.find((p) => p.uid === 'bob');
    assert.equal(alicePlayer.playMode, 'online');
    assert.equal(alicePlayer.classification, 'online');
    assert.equal(alicePlayer.discordLinked, true);
    assert.equal(Object.hasOwn(alicePlayer, 'discordId'), false);
    assert.equal(Object.hasOwn(alicePlayer, 'discord_id'), false);

    assert.equal(bobPlayer.playMode, 'offline');
    assert.equal(bobPlayer.classification, 'hybrid');
    assert.equal(bobPlayer.discordLinked, false);
    assert.equal(d1Writes, 0);
  });

  test('POST /now-playing/invite handles validation, auth, blocks, mode checks, cooldowns, in-app notifications, WS pings & Discord webhook', async (t) => {
    const origFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = origFetch;
    });

    const webhookCalls = [];
    globalThis.fetch = async (url, init) => {
      webhookCalls.push({
        url: String(url),
        method: init?.method,
        body: JSON.parse(String(init?.body || '{}')),
      });
      return new Response(null, { status: 204 });
    };

    const { env: baseEnv, d1 } = await createTestWorkerEnv({
      env: {
        DISCORD_INVITE_URL: VALID_INVITE_URL,
        DISCORD_WEBHOOK_URL: VALID_WEBHOOK_URL,
      },
    });
    t.after(() => d1.sqlite.close());
    const { live, sockets } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    const wsFrames = [];
    sockets.push({
      send(msg) {
        wsFrames.push(JSON.parse(msg));
      },
    });

    await seedCommunityUsers(d1, [
      { uid: 'senderUnlinked', nickname: 'UnlinkedSender', discordId: null },
      { uid: 'senderLinked', nickname: 'Alice @everyone', discordId: VALID_DISCORD_ID_ALICE },
      { uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
      { uid: 'carol', nickname: 'Carol', discordId: null },
      { uid: 'daveBlocked', nickname: 'Dave', discordId: VALID_DISCORD_ID_CAROL },
      { uid: 'eveSuspended', nickname: 'Eve', discordId: VALID_DISCORD_ID_CAROL, suspended: true },
    ]);
    await d1.prepare('INSERT INTO community_blocks(uid, blocked_uid) VALUES (?,?)').bind('bob', 'senderLinked').run();
    // wait — we want bob NOT blocked, daveBlocked IS blocked! Let's fix:
    await d1.prepare('DELETE FROM community_blocks WHERE uid=?').bind('bob').run();
    await d1.prepare('INSERT INTO community_blocks(uid, blocked_uid) VALUES (?,?)').bind('daveBlocked', 'senderLinked').run();

    const unlinkedToken = await createTestSessionToken({ uid: 'senderUnlinked', email: 'u@example.com' }, env.SESSION_SECRET);
    const senderToken = await createTestSessionToken({ uid: 'senderLinked', email: 's@example.com' }, env.SESSION_SECRET);
    const bobToken = await createTestSessionToken({ uid: 'bob', email: 'bob@example.com' }, env.SESSION_SECRET);
    const carolToken = await createTestSessionToken({ uid: 'carol', email: 'carol@example.com' }, env.SESSION_SECRET);
    const daveToken = await createTestSessionToken({ uid: 'daveBlocked', email: 'dave@example.com' }, env.SESSION_SECRET);
    const eveToken = await createTestSessionToken({ uid: 'eveSuspended', email: 'eve@example.com' }, env.SESSION_SECRET);

    // Put bob, carol, daveBlocked, eveSuspended live in VALORANT (online) and senderLinked live in Cyberpunk 2077 (offline)
    await putLivePlayer(worker.fetch, env, bobToken, { gameKey: 't_valorant', title: 'VALORANT' });
    await putLivePlayer(worker.fetch, env, carolToken, { gameKey: 't_valorant', title: 'VALORANT' });
    await putLivePlayer(worker.fetch, env, daveToken, { gameKey: 't_valorant', title: 'VALORANT' });
    await putLivePlayer(worker.fetch, env, eveToken, { gameKey: 't_valorant', title: 'VALORANT' });
    await putLivePlayer(worker.fetch, env, senderToken, { gameKey: '1091500', title: 'Cyberpunk 2077', steamId: 1091500 });

    const callInvite = (token, body, customEnv = env) =>
      worker.fetch(
        new Request(`${origin}/api/community/now-playing/invite`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? authHeader(token) : {}) },
          body: JSON.stringify(body),
        }),
        customEnv,
      );

    // 1. Unauthenticated -> 401
    assert.equal((await callInvite(null, { gameKey: 't_valorant', targetUids: ['bob'] })).status, 401);

    // 2. Unlinked sender is ALLOWED (no hard gate) -> 200 with app name in Discord webhook
    const unlinkedRes = await callInvite(unlinkedToken, { gameKey: 't_valorant', targetUids: ['bob'] });
    assert.equal(unlinkedRes.status, 200);
    const unlinkedJson = await unlinkedRes.json();
    assert.equal(unlinkedJson.ok, true);
    assert.equal(unlinkedJson.invitedCount, 1);
    assert.equal(unlinkedJson.discordSent, true);
    assert.equal(webhookCalls.length, 1);
    assert.ok(webhookCalls[0].body.content.includes('**UnlinkedSender**'));
    wsFrames.length = 0;
    webhookCalls.length = 0;

    // 3. Self-only targetUids stripped -> 400
    assert.equal(
      (await callInvite(senderToken, { gameKey: 't_valorant', targetUids: ['senderLinked', 'senderLinked'] })).status,
      400,
    );

    // 4. Note > 200 chars -> 400
    assert.equal(
      (await callInvite(senderToken, { gameKey: 't_valorant', targetUids: ['bob'], note: 'x'.repeat(201) })).status,
      400,
    );

    // 5. Non-live target -> 409
    assert.equal(
      (await callInvite(senderToken, { gameKey: 't_valorant', targetUids: ['nonexistent-user'] })).status,
      409,
    );

    // 6. Offline game rejected -> 400
    await putLivePlayer(worker.fetch, env, bobToken, {
      gameKey: '1091500',
      title: 'Cyberpunk 2077',
      steamId: 1091500,
    });
    const offlineInviteRes = await callInvite(senderToken, { gameKey: '1091500', targetUids: ['bob'] });
    assert.equal(offlineInviteRes.status, 400);

    // Restore bob to VALORANT
    await putLivePlayer(worker.fetch, env, bobToken, { gameKey: 't_valorant', title: 'VALORANT' });

    // 7. Blocked/suspended-only targets -> 403
    const blockedOnlyRes = await callInvite(senderToken, {
      gameKey: 't_valorant',
      targetUids: ['daveBlocked', 'eveSuspended'],
    });
    assert.equal(blockedOnlyRes.status, 403);

    // 8. Group invite (with duplicates + self + blocked + suspended mixed in):
    //    only bob (linked) and carol (unlinked) should receive notifications & webhook
    wsFrames.length = 0;
    webhookCalls.length = 0;
    const okRes = await callInvite(senderToken, {
      gameKey: 't_valorant',
      title: 'VALORANT',
      targetUids: ['senderLinked', 'bob', 'bob', 'carol', 'daveBlocked', 'eveSuspended'],
      note: '  Rank 5 stack @here!  ',
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);
    assert.equal(okJson.invitedCount, 2);
    assert.deepEqual(new Set(okJson.targetUids), new Set(['bob', 'carol']));
    assert.equal(okJson.discordSent, true);
    assert.equal(okJson.webhookStatus, 'sent');

    // Verify D1 notifications inserted for bob & carol ONLY from senderLinked
    const notifRows = (
      await d1
        .prepare("SELECT uid, actor_uid, post_id, kind, game_key, game_title, payload_json FROM community_notifications WHERE kind='game_invite' AND actor_uid='senderLinked'")
        .all()
    ).results;
    assert.equal(notifRows.length, 2);
    assert.deepEqual(new Set(notifRows.map((r) => r.uid)), new Set(['bob', 'carol']));
    assert.ok(notifRows.every((r) => r.post_id.startsWith('invite:') && r.game_key === 't_valorant'));

    // Verify WS notify pings broadcast for bob & carol
    const notifyFrames = wsFrames.filter((f) => f.type === 'notify');
    assert.equal(notifyFrames.length, 2);
    assert.deepEqual(new Set(notifyFrames.map((f) => f.uid)), new Set(['bob', 'carol']));
    assert.ok(notifyFrames.every((f) => f.kind === 'game_invite' && f.gameKey === 't_valorant' && f.gameTitle === 'VALORANT'));

    // Verify Discord webhook payload (@mention for linked bob, escaped app name for unlinked carol)
    assert.equal(webhookCalls.length, 1);
    assert.equal(webhookCalls[0].url, VALID_WEBHOOK_URL);
    const whBody = webhookCalls[0].body;
    assert.ok(whBody.content.includes(`<@${VALID_DISCORD_ID_BOB}>`));
    assert.ok(whBody.content.includes('**Carol**'));
    assert.equal(whBody.content.includes('@everyone'), false);
    assert.equal(whBody.content.includes('@here'), false);
    assert.deepEqual(whBody.allowed_mentions, { parse: [], users: [VALID_DISCORD_ID_BOB] });

    // 9. Per-game 30s cooldown enforces 429 on immediate repeat invite for same game
    const cooldownRes = await callInvite(senderToken, {
      gameKey: 't_valorant',
      targetUids: ['bob'],
    });
    assert.equal(cooldownRes.status, 429);

    // Different online game (t_leagueoflegends) is NOT blocked by VALORANT cooldown!
    await putLivePlayer(worker.fetch, env, bobToken, { gameKey: 't_leagueoflegends', title: 'League of Legends' });
    const lolRes = await callInvite(senderToken, {
      gameKey: 't_leagueoflegends',
      targetUids: ['bob'],
    });
    assert.equal(lolRes.status, 200);
  });

  test('POST /now-playing/stream-request rejects online, sends webhook + stream_request notification, and handles not_configured/failed gracefully', async (t) => {
    const origFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = origFetch;
    });

    const { env: baseEnv, d1 } = await createTestWorkerEnv({
      env: {
        DISCORD_INVITE_URL: VALID_INVITE_URL,
        DISCORD_WEBHOOK_URL: VALID_WEBHOOK_URL,
      },
    });
    t.after(() => d1.sqlite.close());
    const { live, sockets } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    const wsFrames = [];
    sockets.push({
      send(msg) {
        wsFrames.push(JSON.parse(msg));
      },
    });

    await seedCommunityUsers(d1, [
      { uid: 'alice', nickname: 'Alice', discordId: VALID_DISCORD_ID_ALICE },
      { uid: 'unlinked', nickname: 'Unlinked', discordId: null },
      { uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
      { uid: 'carol', nickname: 'Carol', discordId: null },
    ]);

    const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);
    const unlinkedToken = await createTestSessionToken({ uid: 'unlinked', email: 'u@example.com' }, env.SESSION_SECRET);
    const bobToken = await createTestSessionToken({ uid: 'bob', email: 'bob@example.com' }, env.SESSION_SECRET);
    const carolToken = await createTestSessionToken({ uid: 'carol', email: 'carol@example.com' }, env.SESSION_SECRET);

    await putLivePlayer(worker.fetch, env, bobToken, {
      gameKey: '1091500',
      title: 'Cyberpunk 2077',
      steamId: 1091500,
    });
    await putLivePlayer(worker.fetch, env, carolToken, {
      gameKey: 't_valorant',
      title: 'VALORANT',
    });

    // Unlinked sender is ALLOWED (no hard gate) -> 200 with app name in Discord webhook
    const unlinkedWebhookPayloads = [];
    globalThis.fetch = async (_url, init) => {
      unlinkedWebhookPayloads.push(JSON.parse(String(init?.body || '{}')));
      return new Response(null, { status: 204 });
    };
    const unlinkedRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/stream-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(unlinkedToken) },
        body: JSON.stringify({ gameKey: '1091500', targetUids: ['bob'] }),
      }),
      env,
    );
    assert.equal(unlinkedRes.status, 200);
    const unlinkedStreamData = await unlinkedRes.json();
    assert.equal(unlinkedStreamData.ok, true);
    assert.equal(unlinkedStreamData.requestedCount, 1);
    assert.equal(unlinkedStreamData.discordSent, true);
    assert.equal(unlinkedWebhookPayloads.length, 1);
    assert.ok(unlinkedWebhookPayloads[0].content.includes('**Unlinked**'));
    globalThis.fetch = origFetch;

    // Online game rejected with 400
    const onlineRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/stream-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ gameKey: 't_valorant', targetUids: ['carol'] }),
      }),
      env,
    );
    assert.equal(onlineRes.status, 400);

    // Successful stream-request for offline game
    const webhookPayloads = [];
    globalThis.fetch = async (_url, init) => {
      webhookPayloads.push(JSON.parse(String(init?.body || '{}')));
      return new Response(null, { status: 204 });
    };
    const okRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/stream-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ gameKey: '1091500', targetUids: ['bob'], note: 'Cho xem ké boss nhé' }),
      }),
      env,
    );
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.deepEqual(okData, {
      ok: true,
      requestedCount: 1,
      targetUids: ['bob'],
      discordSent: true,
      webhookStatus: 'sent',
    });
    assert.equal(webhookPayloads.length, 1);
    assert.ok(webhookPayloads[0].content.includes(`<@${VALID_DISCORD_ID_BOB}>`));
    assert.ok(wsFrames.some((f) => f.type === 'notify' && f.uid === 'bob' && f.kind === 'stream_request'));

    // Webhook not_configured handled gracefully on a different offline game (no cooldown collision)
    await putLivePlayer(worker.fetch, env, carolToken, {
      gameKey: '1245620',
      title: 'ELDEN RING',
      steamId: 1245620,
      classification: 'hybrid',
    });
    const noWebhookEnv = { ...env, DISCORD_WEBHOOK_URL: '' };
    const notCfgRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/stream-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ gameKey: '1245620', targetUids: ['carol'] }),
      }),
      noWebhookEnv,
    );
    assert.equal(notCfgRes.status, 200);
    assert.equal((await notCfgRes.json()).webhookStatus, 'not_configured');

    // Webhook HTTP 500 failure handled gracefully
    await putLivePlayer(worker.fetch, env, bobToken, {
      gameKey: '814380',
      title: 'Sekiro',
      steamId: 814380,
      classification: 'offline',
    });
    globalThis.fetch = async () => new Response('Discord error', { status: 500 });
    const failRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/stream-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ gameKey: '814380', targetUids: ['bob'] }),
      }),
      env,
    );
    assert.equal(failRes.status, 200);
    const failData = await failRes.json();
    assert.equal(failData.ok, true);
    assert.equal(failData.discordSent, false);
    assert.equal(failData.webhookStatus, 'failed');

    // GET /api/community/notifications returns game_invite & stream_request alongside post notifications via LEFT JOIN
    const postId = '11111111-1111-4111-8111-111111111111';
    await d1
      .prepare(
        `INSERT INTO community_posts(id, uid, game_key, game_title, kind, body) VALUES (?,?,?,?,?,?)`,
      )
      .bind(postId, 'bob', '814380', 'Sekiro', 'thought', 'Great game')
      .run();
    await d1
      .prepare(
        `INSERT INTO community_notifications(id, uid, actor_uid, post_id, kind) VALUES (?,?,?,?,?)`,
      )
      .bind('like-1', 'bob', 'alice', postId, 'like')
      .run();

    const notifsRes = await worker.fetch(
      new Request(`${origin}/api/community/notifications?limit=20`, { headers: authHeader(bobToken) }),
      env,
    );
    assert.equal(notifsRes.status, 200);
    const notifsPage = await notifsRes.json();
    const kinds = new Set(notifsPage.items.map((i) => i.kind));
    assert.equal(kinds.has('like'), true);
    assert.equal(kinds.has('stream_request'), true);

    const streamItem = notifsPage.items.find(
      (i) => i.kind === 'stream_request' && i.gameKey === '1091500' && i.nickname === 'Alice',
    );
    assert.ok(streamItem);
    assert.equal(streamItem.postId, '');
    assert.equal(streamItem.gameKey, '1091500');
    assert.equal(streamItem.gameTitle, 'Cyberpunk 2077');
    assert.equal(streamItem.steamId, 1091500);
    assert.equal(streamItem.note, 'Cho xem ké boss nhé');

    const likeItem = notifsPage.items.find((i) => i.kind === 'like');
    assert.equal(likeItem.postId, postId);
  });

  test('Discord OAuth2 1-click linking: /config, /me, POST /me/discord/oauth/start, and GET /discord/oauth/callback', async (t) => {
    const origFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = origFetch;
    });

    const { env: unconfiguredEnv, d1: d1Unconfigured } = await createTestWorkerEnv({
      env: { DISCORD_INVITE_URL: VALID_INVITE_URL },
    });
    t.after(() => d1Unconfigured.sqlite.close());
    await seedCommunityUsers(d1Unconfigured, [{ uid: 'alice', nickname: 'Alice', discordId: null }]);
    const uncfgToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, unconfiguredEnv.SESSION_SECRET);

    const cfgOffRes = await worker.fetch(new Request(`${origin}/api/community/config`), unconfiguredEnv);
    assert.equal(cfgOffRes.status, 200);
    assert.equal((await cfgOffRes.json()).discordOAuthEnabled, false);

    const startOffRes = await worker.fetch(
      new Request(`${origin}/api/community/me/discord/oauth/start`, {
        method: 'POST',
        headers: authHeader(uncfgToken),
      }),
      unconfiguredEnv,
    );
    assert.equal(startOffRes.status, 503);

    const { env, d1 } = await createTestWorkerEnv({
      env: {
        DISCORD_INVITE_URL: VALID_INVITE_URL,
        DISCORD_CLIENT_ID: '123456789012345678',
        DISCORD_CLIENT_SECRET: 'super-secret-discord-oauth-value',
      },
    });
    t.after(() => d1.sqlite.close());
    await seedCommunityUsers(d1, [{ uid: 'alice', nickname: 'Alice', discordId: null }]);
    const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);

    // Unauthenticated -> 401
    const unauthStart = await worker.fetch(
      new Request(`${origin}/api/community/me/discord/oauth/start`, { method: 'POST' }),
      env,
    );
    assert.equal(unauthStart.status, 401);

    // /config and /me expose discordOAuthEnabled: true
    const cfgOn = await (await worker.fetch(new Request(`${origin}/api/community/config`), env)).json();
    assert.equal(cfgOn.discordOAuthEnabled, true);
    const meBefore = await (
      await worker.fetch(new Request(`${origin}/api/community/me`, { headers: authHeader(aliceToken) }), env)
    ).json();
    assert.equal(meBefore.discordOAuthEnabled, true);
    assert.equal(meBefore.discordLinked, false);

    // POST /me/discord/oauth/start returns valid Discord authorizeUrl with state
    const startRes = await worker.fetch(
      new Request(`${origin}/api/community/me/discord/oauth/start`, {
        method: 'POST',
        headers: authHeader(aliceToken),
      }),
      env,
    );
    assert.equal(startRes.status, 200);
    const startJson = await startRes.json();
    assert.ok(startJson.expiresAt > Date.now());
    const authUrl = new URL(startJson.authorizeUrl);
    assert.equal(authUrl.origin, 'https://discord.com');
    assert.equal(authUrl.pathname, '/oauth2/authorize');
    assert.equal(authUrl.searchParams.get('client_id'), '123456789012345678');
    assert.equal(authUrl.searchParams.get('response_type'), 'code');
    assert.equal(authUrl.searchParams.get('scope'), 'identify');
    assert.equal(authUrl.searchParams.get('redirect_uri'), `${origin}/api/community/discord/oauth/callback`);
    const signedState = authUrl.searchParams.get('state');
    assert.ok(signedState);

    // Callback error=access_denied -> 400 HTML
    const deniedRes = await worker.fetch(
      new Request(`${origin}/api/community/discord/oauth/callback?error=access_denied`),
      env,
    );
    assert.equal(deniedRes.status, 400);
    assert.ok((await deniedRes.text()).includes('Đã hủy liên kết Discord'));

    // Callback forged state -> 400 HTML
    const forgedRes = await worker.fetch(
      new Request(`${origin}/api/community/discord/oauth/callback?code=abc&state=forged.state`),
      env,
    );
    assert.equal(forgedRes.status, 400);

    // Callback valid code + state exchanges token, fetches @me, updates D1 discord_id, returns HTML
    const discordFetchCalls = [];
    globalThis.fetch = async (url, init) => {
      discordFetchCalls.push({ url: String(url), method: init?.method || 'GET', body: init?.body });
      if (String(url) === 'https://discord.com/api/oauth2/token') {
        return new Response(JSON.stringify({ access_token: 'disc-tok-1', token_type: 'Bearer' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (String(url) === 'https://discord.com/api/v10/users/@me') {
        return new Response(JSON.stringify({ id: VALID_DISCORD_ID_ALICE, username: 'alice_disc', global_name: 'Alice Disc' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const okCb = await worker.fetch(
      new Request(
        `${origin}/api/community/discord/oauth/callback?code=oauth-code-123&state=${encodeURIComponent(signedState)}`,
      ),
      env,
    );
    assert.equal(okCb.status, 200);
    assert.ok(okCb.headers.get('Content-Type')?.includes('text/html'));
    const okHtml = await okCb.text();
    assert.ok(okHtml.includes('Liên kết Discord thành công!'));
    assert.ok(okHtml.includes('Alice Disc'));
    assert.ok(okHtml.includes(VALID_INVITE_URL));
    assert.equal(discordFetchCalls.length, 2);

    const meAfter = await (
      await worker.fetch(new Request(`${origin}/api/community/me`, { headers: authHeader(aliceToken) }), env)
    ).json();
    assert.equal(meAfter.discordLinked, true);
    assert.equal(meAfter.discordId, VALID_DISCORD_ID_ALICE);
  });

  test('GET /invite/suggestions and POST /invites/send work when nobody is playing, suggest matched game players, and support @everyone broadcast', async (t) => {
    const origFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = origFetch;
    });

    const { env: baseEnv, d1 } = await createTestWorkerEnv({
      env: {
        DISCORD_INVITE_URL: VALID_INVITE_URL,
        DISCORD_WEBHOOK_URL: VALID_WEBHOOK_URL,
      },
    });
    t.after(() => d1.sqlite.close());
    const { live, sockets } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    const wsFrames = [];
    sockets.push({
      send(msg) {
        wsFrames.push(JSON.parse(msg));
      },
    });

    await seedCommunityUsers(d1, [
      { uid: 'alice', nickname: 'Alice', discordId: VALID_DISCORD_ID_ALICE },
      { uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
      { uid: 'carol', nickname: 'Carol', discordId: null },
      { uid: 'dave', nickname: 'Dave', discordId: VALID_DISCORD_ID_CAROL },
      { uid: 'eveSuspended', nickname: 'Eve', discordId: '223344556677889900', suspended: true },
    ]);
    await d1.prepare('INSERT INTO community_blocks(uid, blocked_uid) VALUES (?,?)').bind('dave', 'alice').run();
    await d1
      .prepare(
        `INSERT INTO community_library(uid, game_key, title, status, playtime_minutes)
         VALUES ('bob', 't_valorant', 'VALORANT', 'playing', 1200),
                ('carol', 't_valorant', 'VALORANT', 'playing', 300),
                ('dave', 't_valorant', 'VALORANT', 'playing', 9999)`,
      )
      .run();

    const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);

    // Nobody is live in now-playing, yet /invite/suggestions returns matchedPlayers sorted by playtime and excludes blocked/suspended/self & raw discord_id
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

    const sugRes = await worker.fetch(
      new Request(`${origin}/api/community/invite/suggestions?gameKey=t_valorant`, {
        headers: authHeader(aliceToken),
      }),
      env,
    );
    assert.equal(sugRes.status, 200);
    const sugText = await sugRes.text();
    assert.equal(d1Writes, 0, 'GET /invite/suggestions must perform 0 D1 writes');
    assert.equal(sugText.includes(VALID_DISCORD_ID_BOB), false, 'Must NEVER leak raw discord_id');
    const sugJson = JSON.parse(sugText);
    assert.deepEqual(
      sugJson.matchedPlayers.map((p) => p.uid),
      ['bob', 'carol'],
    );
    assert.equal(sugJson.matchedPlayers[0].discordLinked, true);
    assert.equal(sugJson.matchedPlayers[1].discordLinked, false);
    assert.equal(sugJson.otherPlayers.length, 0);

    // Restore DB.prepare
    env.DB.prepare = origPrepare;

    // 1. Direct proactive invite when nobody is playing -> 200, creates in-app notification + WS ping + Discord webhook
    const webhookCalls = [];
    globalThis.fetch = async (url, init) => {
      webhookCalls.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) });
      return new Response(null, { status: 204 });
    };

    const directRes = await worker.fetch(
      new Request(`${origin}/api/community/invites/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({
          gameKey: 't_valorant',
          title: 'VALORANT',
          targetUids: ['bob', 'dave'],
          note: 'Vào làm vài ván!',
        }),
      }),
      env,
    );
    assert.equal(directRes.status, 200);
    const directJson = await directRes.json();
    assert.equal(directJson.ok, true);
    assert.equal(directJson.broadcastAll, false);
    assert.equal(directJson.invitedCount, 1);
    assert.deepEqual(directJson.targetUids, ['bob']);
    assert.equal(directJson.discordSent, true);
    assert.equal(webhookCalls.length, 1);
    assert.ok(webhookCalls[0].body.content.includes(`<@${VALID_DISCORD_ID_BOB}>`));
    assert.ok(wsFrames.some((f) => f.type === 'notify' && f.uid === 'bob' && f.kind === 'game_invite'));

    // 2. Broadcast @everyone invite -> 200, triggers @everyone Discord webhook ONLY (0 in-app notifications, 0 WS pings), and enforces 120s cooldown
    webhookCalls.length = 0;
    wsFrames.length = 0;
    const notifCountBeforeBroadcast = d1.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM community_notifications')
      .get().cnt;
    const broadcastRes = await worker.fetch(
      new Request(`${origin}/api/community/invites/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({
          gameKey: 't_leagueoflegends',
          title: 'League of Legends',
          broadcastAll: true,
          note: 'Thiếu 1 slot flex!',
        }),
      }),
      env,
    );
    assert.equal(broadcastRes.status, 200);
    const broadcastJson = await broadcastRes.json();
    assert.equal(broadcastJson.ok, true);
    assert.equal(broadcastJson.broadcastAll, true);
    assert.equal(broadcastJson.invitedCount, 0);
    assert.deepEqual(broadcastJson.targetUids, []);
    assert.equal(broadcastJson.discordSent, true);
    assert.equal(webhookCalls.length, 1);
    assert.ok(webhookCalls[0].body.content.startsWith('📢 @everyone —'));
    assert.deepEqual(webhookCalls[0].body.allowed_mentions, { parse: ['everyone'], users: [] });
    assert.equal(wsFrames.length, 0);
    const notifCountAfterBroadcast = d1.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM community_notifications')
      .get().cnt;
    assert.equal(notifCountAfterBroadcast, notifCountBeforeBroadcast);

    // Immediate repeat broadcast hits 429 cooldown
    const broadcastCooldown = await worker.fetch(
      new Request(`${origin}/api/community/invites/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({
          gameKey: 't_leagueoflegends',
          title: 'League of Legends',
          broadcastAll: true,
        }),
      }),
      env,
    );
    assert.equal(broadcastCooldown.status, 429);
  });

  test('DISCORD_BOT_TOKEN routes direct invites & stream-requests to private DMs without touching public channel, while @everyone still posts to webhook', async (t) => {
    const origFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = origFetch;
    });

    const botToken = 'bot-token-for-unit-test-at-least-20-chars';
    const { env: baseEnv, d1 } = await createTestWorkerEnv({
      env: {
        DISCORD_WEBHOOK_URL: VALID_WEBHOOK_URL,
        DISCORD_BOT_TOKEN: botToken,
      },
    });
    t.after(() => d1.sqlite.close());
    const { live } = createLiveDoHarness();
    const env = attachCommunityLiveBinding(baseEnv, live);

    await seedCommunityUsers(d1, [
      { uid: 'alice', nickname: 'Alice', discordId: VALID_DISCORD_ID_ALICE },
      { uid: 'bob', nickname: 'Bob', discordId: VALID_DISCORD_ID_BOB },
      { uid: 'carol', nickname: 'Carol', discordId: null },
    ]);

    const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);
    const bobToken = await createTestSessionToken({ uid: 'bob', email: 'bob@example.com' }, env.SESSION_SECRET);

    const webhookCalls = [];
    const botApiCalls = [];
    let dmSendStatus = 200;

    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr === VALID_WEBHOOK_URL) {
        webhookCalls.push(JSON.parse(String(init?.body || '{}')));
        return new Response(null, { status: 204 });
      }
      if (urlStr.startsWith('https://discord.com/api/v10/')) {
        const body = JSON.parse(String(init?.body || '{}'));
        botApiCalls.push({ url: urlStr, auth: init?.headers?.Authorization, body });
        if (urlStr.endsWith('/users/@me/channels')) {
          return new Response(JSON.stringify({ id: '999888777666555444' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ id: '111222333444555666' }), {
          status: dmSendStatus,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    };

    // 1. Direct invite to bob (linked) + carol (unlinked) -> opens DM & messages bob privately, NEVER calls public webhook
    const directRes = await worker.fetch(
      new Request(`${origin}/api/community/invites/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({
          gameKey: 't_valorant',
          title: 'VALORANT',
          targetUids: ['bob', 'carol'],
          note: 'Vào rank nha',
        }),
      }),
      env,
    );
    assert.equal(directRes.status, 200);
    const directJson = await directRes.json();
    assert.equal(directJson.discordSent, true);
    assert.equal(directJson.webhookStatus, 'sent');
    assert.equal(webhookCalls.length, 0);
    assert.equal(botApiCalls.length, 2);
    assert.equal(botApiCalls[0].url, 'https://discord.com/api/v10/users/@me/channels');
    assert.equal(botApiCalls[0].auth, `Bot ${botToken}`);
    assert.deepEqual(botApiCalls[0].body, { recipient_id: VALID_DISCORD_ID_BOB });
    assert.equal(botApiCalls[1].url, 'https://discord.com/api/v10/channels/999888777666555444/messages');
    assert.ok(botApiCalls[1].body.content.includes('mời bạn vào trận **VALORANT**'));

    // 2. Now-playing stream-request also delivers privately via Bot DM without hitting public webhook
    botApiCalls.length = 0;
    await putLivePlayer(worker.fetch, env, bobToken, {
      gameKey: '1091500',
      title: 'Cyberpunk 2077',
      steamId: 1091500,
    });
    const streamRes = await worker.fetch(
      new Request(`${origin}/api/community/now-playing/stream-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({ gameKey: '1091500', targetUids: ['bob'] }),
      }),
      env,
    );
    assert.equal(streamRes.status, 200);
    const streamJson = await streamRes.json();
    assert.equal(streamJson.discordSent, true);
    assert.equal(webhookCalls.length, 0);
    assert.equal(botApiCalls.length, 2);
    assert.ok(botApiCalls[1].body.content.includes('muốn xem bạn stream **Cyberpunk 2077**'));

    // 3. Closed DMs (403) fails gracefully WITHOUT leaking to public webhook channel
    botApiCalls.length = 0;
    dmSendStatus = 403;
    const closedDmRes = await worker.fetch(
      new Request(`${origin}/api/community/invites/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({
          gameKey: 't_dota2',
          title: 'Dota 2',
          targetUids: ['bob'],
        }),
      }),
      env,
    );
    assert.equal(closedDmRes.status, 200);
    const closedDmJson = await closedDmRes.json();
    assert.equal(closedDmJson.ok, true);
    assert.equal(closedDmJson.discordSent, false);
    assert.equal(closedDmJson.webhookStatus, 'failed');
    assert.equal(webhookCalls.length, 0);

    // 4. Broadcast @everyone invite STILL uses public webhook and writes 0 D1 notifications
    botApiCalls.length = 0;
    const notifBefore = d1.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM community_notifications')
      .get().cnt;
    const broadcastRes = await worker.fetch(
      new Request(`${origin}/api/community/invites/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
        body: JSON.stringify({
          gameKey: 't_leagueoflegends',
          title: 'League of Legends',
          broadcastAll: true,
        }),
      }),
      env,
    );
    assert.equal(broadcastRes.status, 200);
    const broadcastJson = await broadcastRes.json();
    assert.equal(broadcastJson.discordSent, true);
    assert.equal(broadcastJson.invitedCount, 0);
    assert.equal(webhookCalls.length, 1);
    assert.ok(webhookCalls[0].content.startsWith('📢 @everyone —'));
    assert.equal(botApiCalls.length, 0);
    const notifAfter = d1.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM community_notifications')
      .get().cnt;
    assert.equal(notifAfter, notifBefore);
  });
});

// ============================================================================
// 4. Electron Main Notifications & Now Playing (R1, R3)
// ============================================================================
describe('R1/R3: Electron Main Notifications & Now Playing', () => {
  let createdSockets = [];
  const straySeenFile = path.join(process.cwd(), 'community-notifications.json');
  let runSeq = 0;

  beforeEach(() => {
    runSeq += 1;
    if (fs.existsSync(straySeenFile)) {
      fs.rmSync(straySeenFile, { force: true });
    }
    initDb(':memory:');
    createdSockets = [];
    stopCommunityNotifications();
    configureCommunityNotifications(null);
    setCommunityNotificationsPaused(false);
    consumePendingCommunityNotifyOpen();
    consumePendingCommunityNotifyContext();
  });

  afterEach(() => {
    stopCommunityNotifications();
    configureCommunityNotifications(null);
    setCommunityNotificationsPaused(false);
    consumePendingCommunityNotifyOpen();
    consumePendingCommunityNotifyContext();
    closeDb();
    if (fs.existsSync(straySeenFile)) {
      fs.rmSync(straySeenFile, { force: true });
    }
  });

  function createFakeNotificationCtor() {
    const instances = [];
    class FakeNotification {
      static isSupported() {
        return true;
      }
      constructor(opts) {
        this.opts = opts;
        this.listeners = new Map();
        this.shown = false;
        instances.push(this);
      }
      on(event, fn) {
        if (!this.listeners.has(event)) this.listeners.set(event, []);
        this.listeners.get(event).push(fn);
      }
      show() {
        this.shown = true;
      }
      emit(event, ...args) {
        for (const fn of this.listeners.get(event) || []) fn(...args);
      }
    }
    return { FakeNotification, instances };
  }

  function createFakeWebSocketCtor() {
    class FakeWebSocket {
      constructor(url) {
        this.url = url;
        this.readyState = 1; // OPEN
        this.onopen = null;
        this.onmessage = null;
        this.onclose = null;
        this.onerror = null;
        this.closed = false;
        createdSockets.push(this);
      }
      close() {
        this.closed = true;
        this.readyState = 3;
      }
    }
    return FakeWebSocket;
  }

  function createHiddenWindow() {
    const sent = [];
    return {
      sent,
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => false,
      isFocused: () => false,
      restore() {},
      show() {},
      setAlwaysOnTop() {},
      focus() {},
      webContents: {
        isDestroyed: () => false,
        isLoading: () => false,
        send(channel, ...args) {
          sent.push({ channel, args });
        },
        once() {},
      },
    };
  }

  it('urgent game_invite / stream_request WS ping bypasses Gaming Quiet Mode and works on cold start (!seen)', async () => {
    const { FakeNotification, instances } = createFakeNotificationCtor();
    const FakeWebSocket = createFakeWebSocketCtor();
    const win = createHiddenWindow();
    const liveEvents = [];

    let fetchCalls = 0;
    const inviteId = `invite-cold-${Date.now()}-${runSeq}`;
    let itemsToReturn = [
      {
        id: inviteId,
        postId: '',
        kind: 'game_invite',
        nickname: 'Bob',
        gameKey: 't_valorant',
        gameTitle: 'VALORANT',
        read: false,
        createdAt: '2026-12-09T03:00:00.000Z',
      },
    ];

    startCommunityNotifications(() => win, () => {}, {
      webSocketCtor: FakeWebSocket,
      workerBaseUrl: 'https://worker.example.com',
      getSession: () => ({ user: { uid: 'alice' } }),
      getSettings: () => ({ communityNotifyEnabled: true, communityNotifyIntervalMinutes: 10 }),
      fetchNotifications: async () => {
        fetchCalls += 1;
        return { items: itemsToReturn };
      },
      onLiveNotify: (evt) => liveEvents.push(evt),
      notificationCtor: FakeNotification,
    });

    assert.equal(createdSockets.length, 1);
    assert.equal(createdSockets[0].url, 'wss://worker.example.com/api/community/live');

    // Enter Gaming Quiet Mode (paused = true) BEFORE cold-start first poll!
    setCommunityNotificationsPaused(true);
    assert.equal(isCommunityNotificationsPaused(), true);

    // Routine WS notify ping while paused must NOT poll immediately
    createdSockets[0].onmessage({
      data: JSON.stringify({ type: 'notify', uid: 'alice' }),
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fetchCalls, 0);

    // Urgent game_invite WS ping MUST bypass paused quiet mode AND surface cold-start unread invite
    createdSockets[0].onmessage({
      data: JSON.stringify({
        type: 'notify',
        uid: 'alice',
        kind: 'game_invite',
        gameKey: 't_valorant',
        gameTitle: 'VALORANT',
      }),
    });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(fetchCalls, 1);
    assert.equal(liveEvents.length, 1);
    assert.deepEqual(liveEvents[0], {
      kind: 'game_invite',
      gameKey: 't_valorant',
      gameTitle: 'VALORANT',
    });
    assert.equal(instances.length, 1);
    assert.equal(instances[0].shown, true);
    assert.ok(instances[0].opts.body.includes('Bob mời bạn chơi VALORANT'));
    assert.ok(
      win.sent.some(
        (m) =>
          m.channel === 'community:live-notify' &&
          m.args[0]?.kind === 'game_invite' &&
          m.args[0]?.gameKey === 't_valorant',
      ),
    );
  });

  it('Notification click captures per-toast pendingNotifyContext (and clears it for regular posts) while revealWindow still emits [] args', async () => {
    const { FakeNotification, instances } = createFakeNotificationCtor();
    const FakeWebSocket = createFakeWebSocketCtor();
    const win = createHiddenWindow();

    const tag = `${Date.now()}-${runSeq}`;
    let currentItems = [
      {
        id: `seed-${tag}`,
        postId: 'p0',
        kind: 'like',
        nickname: 'Seed',
        read: true,
        createdAt: '2026-12-09T01:00:00.000Z',
      },
    ];

    startCommunityNotifications(() => win, () => {}, {
      webSocketCtor: FakeWebSocket,
      workerBaseUrl: 'https://worker.example.com',
      getSession: () => ({ user: { uid: 'alice' } }),
      getSettings: () => ({ communityNotifyEnabled: true, communityNotifyIntervalMinutes: 10 }),
      fetchNotifications: async () => ({ items: currentItems }),
      notificationCtor: FakeNotification,
    });

    // Seed initial seen state
    await pollOnce();
    assert.equal(instances.length, 0);

    // Toast 1: stream_request notification
    const streamId = `stream-${tag}`;
    currentItems = [
      {
        id: streamId,
        postId: '',
        kind: 'stream_request',
        nickname: 'Carol',
        gameKey: '1091500',
        gameTitle: 'Cyberpunk 2077',
        read: false,
        createdAt: '2026-12-09T02:00:00.000Z',
      },
      ...currentItems,
    ];
    await pollOnce({ urgent: true });
    assert.equal(instances.length, 1);
    assert.ok(instances[0].opts.body.includes('Carol yêu cầu bạn stream Cyberpunk 2077'));

    // Toast 2: regular post notification
    currentItems = [
      {
        id: `like-${tag}`,
        postId: 'p2',
        kind: 'like',
        nickname: 'Dave',
        read: false,
        createdAt: '2026-12-09T02:05:00.000Z',
      },
      ...currentItems,
    ];
    await pollOnce();
    assert.equal(instances.length, 2);

    // Click Toast 1 (stream_request) -> sets pendingNotifyContext, revealWindow emits []
    instances[0].emit('click');
    const notifyOpenMsgs = win.sent.filter((m) => m.channel === 'community:notify-open');
    assert.equal(notifyOpenMsgs.length, 1);
    assert.deepEqual(notifyOpenMsgs[0].args, []);

    const ctx1 = consumePendingCommunityNotifyContext();
    assert.deepEqual(ctx1, {
      id: streamId,
      kind: 'stream_request',
      gameKey: '1091500',
      gameTitle: 'Cyberpunk 2077',
      actorNickname: 'Carol',
      createdAt: '2026-12-09T02:00:00.000Z',
    });
    assert.equal(consumePendingCommunityNotifyContext(), null, 'Context consume must be one-shot');

    // Click Toast 1 again then Toast 2 (regular post) -> Toast 2 must explicitly clear pendingNotifyContext to null
    instances[0].emit('click');
    instances[1].emit('click');
    assert.equal(consumePendingCommunityNotifyContext(), null);
  });

  it('syncCommunityNotificationConnection connects/disconnects across login, logout, and settings changes', () => {
    const FakeWebSocket = createFakeWebSocketCtor();
    let session = { user: { uid: 'alice' } };
    let settings = { communityNotifyEnabled: true, communityNotifyIntervalMinutes: 10 };

    configureCommunityNotifications({
      webSocketCtor: FakeWebSocket,
      workerBaseUrl: 'https://worker.example.com',
      getSession: () => session,
      getSettings: () => settings,
    });

    // Login -> connects
    syncCommunityNotificationConnection();
    assert.equal(createdSockets.length, 1);
    assert.equal(createdSockets[0].closed, false);

    // Redundant sync with same URL/session keeps existing socket
    syncCommunityNotificationConnection();
    assert.equal(createdSockets.length, 1);

    // Disable community notifications -> closes socket
    settings = { communityNotifyEnabled: false, communityNotifyIntervalMinutes: 10 };
    updateCommunityNotificationsConfig(settings);
    assert.equal(createdSockets[0].closed, true);

    // Re-enable -> opens new socket
    settings = { communityNotifyEnabled: true, communityNotifyIntervalMinutes: 10 };
    updateCommunityNotificationsConfig(settings);
    assert.equal(createdSockets.length, 2);
    assert.equal(createdSockets[1].closed, false);

    // Logout -> closes socket
    session = null;
    syncCommunityNotificationConnection();
    assert.equal(createdSockets[1].closed, true);

    // Login as different user -> opens fresh socket
    session = { user: { uid: 'bob' } };
    syncCommunityNotificationConnection();
    assert.equal(createdSockets.length, 3);
    assert.equal(createdSockets[2].closed, false);
  });

  it('now-playing.ts propagates classification from local game record into NowPlayingPayload', () => {
    const picked = pickPrimaryNowPlayingGame(
      {
        activeGames: [
          {
            gameId: 42,
            title: 'ELDEN RING',
            exeName: 'eldenring.exe',
            sessionStartTime: '2026-12-09T04:00:00.000Z',
          },
        ],
      },
      () => ({
        id: 42,
        title: 'ELDEN RING',
        steam_id: 1245620,
        playtime_minutes: 100,
        status: 'playing',
        classification: 'hybrid',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-09T04:00:00.000Z',
      }),
    );

    assert.ok(picked);
    const payload = buildNowPlayingPayload(picked.game, picked.startedAt);
    assert.ok(payload && payload.playing);
    assert.equal(payload.gameKey, '1245620');
    assert.equal(payload.classification, 'hybrid');
  });
});

// ============================================================================
// 5. Renderer Discord Prompt State Logic & Web Safety (M4)
// ============================================================================
describe('M4: Discord Prompt State Logic, Live Feed & Web Safety', () => {
  it('sticky post-update prompt persists across BugAndUpdateModal close and gates on login & modal priority', () => {
    assert.equal(capturePostUpdateDiscordPrompt(null), null);
    assert.equal(capturePostUpdateDiscordPrompt({ justUpdated: false, currentVersion: '1.0.41' }), null);

    const sticky = capturePostUpdateDiscordPrompt({ justUpdated: true, currentVersion: '1.0.41' });
    assert.deepEqual(sticky, { version: '1.0.41' });

    // Suppressed while not logged in or while higher-priority modals are open
    assert.equal(
      shouldPromptDiscordPostUpdate({
        loggedIn: false,
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
        pendingPostUpdatePrompt: sticky,
      }),
      false,
    );
    for (const blocker of ['firstRunOpen', 'bugModalOpen', 'featureTourOpen']) {
      assert.equal(
        shouldPromptDiscordPostUpdate({
          loggedIn: true,
          firstRunOpen: blocker === 'firstRunOpen',
          bugModalOpen: blocker === 'bugModalOpen',
          featureTourOpen: blocker === 'featureTourOpen',
          discordLinked: false,
          pendingPostUpdatePrompt: sticky,
        }),
        false,
        `Should defer while ${blocker} is open`,
      );
    }

    // Once BugAndUpdateModal/FirstRun/Tour close, sticky prompt triggers even after justUpdated was acknowledged
    assert.equal(
      shouldPromptDiscordPostUpdate({
        loggedIn: true,
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
        pendingPostUpdatePrompt: sticky,
        dismissedVersions: [],
      }),
      true,
    );

    // Suppressed once version dismissed or Discord already linked
    assert.equal(
      shouldPromptDiscordPostUpdate({
        loggedIn: true,
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
        pendingPostUpdatePrompt: sticky,
        dismissedVersions: new Set(['1.0.41']),
      }),
      false,
    );
    assert.equal(
      shouldPromptDiscordPostUpdate({
        loggedIn: true,
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: true,
        pendingPostUpdatePrompt: sticky,
      }),
      false,
    );
  });

  it('action gate delegates unauthenticated/webReadOnly to sign_in while allowing signed-in users without hard Discord link block', () => {
    assert.equal(
      shouldGateCommunityDiscordAction({ signedIn: false, webReadOnly: false, discordLinked: false }),
      'sign_in',
    );
    assert.equal(
      shouldGateCommunityDiscordAction({ signedIn: true, webReadOnly: true, discordLinked: true }),
      'sign_in',
    );
    assert.equal(
      shouldGateCommunityDiscordAction({ signedIn: true, webReadOnly: false, discordLinked: false }),
      'proceed',
    );
    assert.equal(
      shouldGateCommunityDiscordAction({ signedIn: true, webReadOnly: false, discordLinked: true }),
      'proceed',
    );

    assert.equal(resolveDiscordModalReasonForAction('invite'), 'invite_action');
    assert.equal(resolveDiscordModalReasonForAction('stream_request'), 'stream_request_action');
    assert.equal(isDiscordLinkRequiredError({ code: 'DISCORD_LINK_REQUIRED' }), true);
    assert.equal(
      isDiscordLinkRequiredError(new Error('Bạn cần liên kết Discord và tham gia nhóm Discord trước khi mời chơi.')),
      true,
    );
    assert.equal(isDiscordLinkRequiredError(new Error('Network timeout')), false);
  });

  it('received invite/request prompt triggers on normal startup and live WS pings, with session dismissal guard', () => {
    assert.equal(isActionableCommunityInviteKind('game_invite'), true);
    assert.equal(isActionableCommunityInviteKind('stream_request'), true);
    assert.equal(isActionableCommunityInviteKind('like'), false);

    const pendingInvite = {
      id: 'notif-1',
      kind: 'game_invite',
      gameKey: 't_valorant',
      gameTitle: 'VALORANT',
      nickname: 'Bob',
      createdAt: '2026-12-09T04:00:00.000Z',
    };
    const key = createDiscordInvitePromptContextKey(pendingInvite);
    assert.equal(key, 'notif-1');

    // Triggers on normal startup for unlinked user
    assert.equal(
      shouldPromptDiscordForReceivedInvite({
        signedIn: true,
        discordLinked: false,
        pendingInvite,
        dismissedInviteIds: new Set(),
      }),
      true,
    );

    // Dismissing the invite ID prevents repeat modal loops across tab switches
    assert.equal(
      shouldPromptDiscordForReceivedInvite({
        signedIn: true,
        discordLinked: false,
        pendingInvite,
        dismissedInviteIds: new Set([key]),
      }),
      false,
    );

    // Live WS notify triggers prompt when unlinked and not blocked by higher-priority modals
    assert.equal(
      shouldPromptDiscordForReceivedInvite({
        signedIn: true,
        discordLinked: false,
        liveNotify: { kind: 'stream_request', gameKey: '1091500', gameTitle: 'Cyberpunk 2077' },
      }),
      true,
    );
    assert.equal(
      shouldPromptDiscordForReceivedInvite({
        signedIn: true,
        discordLinked: true,
        liveNotify: { kind: 'game_invite', gameKey: 't_valorant', gameTitle: 'VALORANT' },
      }),
      false,
    );
  });

  it('DiscordLinkModal.tsx and discord-prompt.ts stay decoupled from window.electronAPI and handle null discordInviteUrl safely', () => {
    const modalSrc = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/community/DiscordLinkModal.tsx'),
      'utf8',
    );
    const promptSrc = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/community/discord-prompt.ts'),
      'utf8',
    );
    assert.equal(modalSrc.includes('electronAPI'), false, 'DiscordLinkModal.tsx must not touch window.electronAPI');
    assert.equal(promptSrc.includes('electronAPI'), false, 'discord-prompt.ts must not touch window.electronAPI');
    assert.equal(modalSrc.includes('Tôi đã tham gia nhóm Discord GameVault'), false, 'Checkbox must be removed for 1-click simplicity');
    assert.ok(
      modalSrc.includes('/me/discord/oauth/start') && modalSrc.includes('discordOAuthEnabled'),
      'DiscordLinkModal must support 1-click Discord OAuth2 flow',
    );
    assert.ok(
      modalSrc.includes('onSkipAndContinue'),
      'DiscordLinkModal must allow skipping link and sending action immediately',
    );
    assert.ok(
      modalSrc.includes('Link nhóm Discord chưa được cấu hình'),
      'Must provide non-blocking fallback hint when discordInviteUrl is null',
    );
    assert.ok(
      modalSrc.includes('Đã liên kết Discord thành công!') && modalSrc.includes('Hoàn tất'),
      'DiscordLinkModal must offer post-link Discord group join screen',
    );
  });

  it('shouldPromptDiscordOnLogin prompts unlinked signed-in users once per login session and resets on new account/login', () => {
    assert.equal(
      shouldPromptDiscordOnLogin({
        loggedIn: false,
        uid: 'u1',
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
      }),
      false,
    );
    assert.equal(
      shouldPromptDiscordOnLogin({
        loggedIn: true,
        uid: 'u1',
        firstRunOpen: true,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
      }),
      false,
    );
    assert.equal(
      shouldPromptDiscordOnLogin({
        loggedIn: true,
        uid: 'u1',
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: true,
      }),
      false,
    );
    assert.equal(
      shouldPromptDiscordOnLogin({
        loggedIn: true,
        uid: 'u1',
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
        dismissedUids: [],
      }),
      true,
    );
    assert.equal(
      shouldPromptDiscordOnLogin({
        loggedIn: true,
        uid: 'u1',
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
        dismissedUids: ['u1'],
      }),
      false,
    );
    assert.equal(
      shouldPromptDiscordOnLogin({
        loggedIn: true,
        uid: 'u2',
        firstRunOpen: false,
        bugModalOpen: false,
        featureTourOpen: false,
        discordLinked: false,
        dismissedUids: ['u1'],
      }),
      true,
    );
  });

  it('CommunityHub, ProfileEditor, and App wire all 3 Discord gates, live invite/stream buttons, and portal/no-nested-form invariants', () => {
    const hubSrc = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/community/CommunityHub.tsx'),
      'utf8',
    );
    const profileSrc = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/community/ProfileEditor.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/App.tsx'),
      'utf8',
    );

    // CommunityHub: live cards & sidebar render Mời chơi / Yêu cầu stream, recent cards do not, webReadOnly delegates to signIn()
    assert.ok(hubSrc.includes('shouldGateCommunityDiscordAction'));
    assert.ok(hubSrc.includes('/now-playing/invite'));
    assert.ok(hubSrc.includes('/now-playing/stream-request'));
    assert.ok(hubSrc.includes('Mời chơi'));
    assert.ok(hubSrc.includes('Yêu cầu stream'));
    assert.ok(hubSrc.includes('Bạn đang chơi'));
    assert.ok(hubSrc.includes('mode === "live" && liveGroup'));

    // ProfileEditor: shows Discord link status & unlink without embedding DiscordLinkModal inside its <form>
    assert.ok(profileSrc.includes('Liên kết Discord'));
    assert.ok(profileSrc.includes('/me/discord'));
    assert.equal(profileSrc.includes('<DiscordLinkModal'), false, 'DiscordLinkModal must stay outside ProfileEditor form');

    // App.tsx: sticky post-update prompt, normal-startup pendingInviteNotification, notification click context, live notify & FeatureTour pause
    assert.ok(appSrc.includes('capturePostUpdateDiscordPrompt'));
    assert.ok(appSrc.includes('shouldPromptDiscordPostUpdate'));
    assert.ok(appSrc.includes('shouldPromptDiscordOnLogin'));
    assert.ok(appSrc.includes('shouldPromptDiscordForReceivedInvite'));
    assert.ok(appSrc.includes('onQuickInviteActiveGame'));
    assert.ok(appSrc.includes('<GameInviteModal'));

    const inviteModalSrc = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/community/GameInviteModal.tsx'),
      'utf8',
    );
    const navbarSrc = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/components/Navbar.tsx'),
      'utf8',
    );
    assert.equal(inviteModalSrc.includes('electronAPI'), false, 'GameInviteModal.tsx must not touch window.electronAPI');
    assert.ok(inviteModalSrc.includes('/invite/suggestions'));
    assert.ok(inviteModalSrc.includes('/invites/send'));
    assert.ok(inviteModalSrc.includes('broadcastAll'));
    assert.ok(navbarSrc.includes('onQuickInviteActiveGame'));
    assert.ok(appSrc.includes('consumeCommunityNotifyContext'));
    assert.ok(appSrc.includes('onCommunityLiveNotify'));
    assert.ok(appSrc.includes('discordLinkModal.open'));
  });

  it('resolveInviteDisplayUrl and buildInviteGameImageCandidates qualify Worker, IGDB, local disk, and Steam fallback URLs', () => {
    const base = 'https://api.gametracking.id.vn';
    const formatLocal = (raw) => `game-media://local/${encodeURIComponent(raw.replace(/\\/g, '/'))}`;

    assert.equal(
      resolveInviteDisplayUrl('/api/images/abc.jpg', base, formatLocal),
      'https://api.gametracking.id.vn/api/images/abc.jpg',
    );
    assert.equal(
      resolveInviteDisplayUrl('https://images.igdb.com/igdb/image/upload/t_cover_big/co1234.jpg', base, formatLocal),
      'https://api.gametracking.id.vn/api/community/igdb-image/t_cover_big/co1234.jpg',
    );
    assert.equal(
      resolveInviteDisplayUrl('C:\\Games\\League\\cover.jpg', base, formatLocal),
      'game-media://local/C%3A%2FGames%2FLeague%2Fcover.jpg',
    );
    assert.equal(
      resolveInviteDisplayUrl('C:\\Games\\League\\cover.jpg', base),
      '',
    );

    const candidates = buildInviteGameImageCandidates(
      {
        coverUrl: '/api/images/sekiro.jpg',
        bannerUrl: '/api/images/sekiro.jpg',
        steamId: 814380,
      },
      base,
      formatLocal,
    );
    assert.deepEqual(candidates, [
      'https://api.gametracking.id.vn/api/images/sekiro.jpg',
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/814380/header.jpg',
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/814380/library_600x900_2x.jpg',
    ]);
  });

  it('subscribeToFeed preserves classification, playMode, discordLinked, and notify metadata', () => {
    const origWebSocket = globalThis.WebSocket;
    const origDocument = globalThis.document;
    const origWindow = globalThis.window;
    const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    const sockets = [];
    class FakeFeedSocket {
      constructor(url) {
        this.url = String(url);
        this.onmessage = null;
        this.onclose = null;
        sockets.push(this);
      }
      close() {}
    }

    globalThis.WebSocket = FakeFeedSocket;
    globalThis.document = {
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    };
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
      writable: true,
    });

    const receivedSnapshots = [];
    const receivedNotifies = [];
    let stop = () => {};
    try {
      stop = subscribeToFeed('https://worker.example.com', {
        onNowPlaying: (snap) => receivedSnapshots.push(snap),
        onNotify: (uid, meta) => receivedNotifies.push({ uid, meta }),
      });

      assert.equal(sockets.length, 1);
      sockets[0].onmessage({
        data: JSON.stringify({
          type: 'now-playing',
          players: [
            {
              uid: 'alice',
              nickname: 'Alice',
              avatarUrl: null,
              gameKey: 't_valorant',
              title: 'VALORANT',
              coverUrl: null,
              classification: 'online',
              playMode: 'online',
              discordLinked: true,
              startedAt: '2026-12-09T00:00:00.000Z',
              updatedAt: 1000,
            },
          ],
          totalPlayers: 1,
          totalGames: 1,
        }),
      });
      sockets[0].onmessage({
        data: JSON.stringify({
          type: 'notify',
          uid: 'alice',
          kind: 'game_invite',
          gameKey: 't_valorant',
          gameTitle: 'VALORANT',
        }),
      });

      assert.equal(receivedSnapshots.length, 1);
      assert.equal(receivedSnapshots[0].players[0].playMode, 'online');
      assert.equal(receivedSnapshots[0].players[0].discordLinked, true);
      assert.equal(receivedSnapshots[0].players[0].classification, 'online');

      assert.deepEqual(receivedNotifies, [
        {
          uid: 'alice',
          meta: { kind: 'game_invite', gameKey: 't_valorant', gameTitle: 'VALORANT' },
        },
      ]);
    } finally {
      stop();
      globalThis.WebSocket = origWebSocket;
      globalThis.document = origDocument;
      globalThis.window = origWindow;
      if (origNavigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
      } else {
        delete globalThis.navigator;
      }
    }
  });
});
