-- GameVault Cloudflare D1 Database Schema

-- 1. Users Table (Profile & Hardware)
CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL DEFAULT '',
    photo_url TEXT,
    gpu TEXT NOT NULL DEFAULT '',
    cpu TEXT NOT NULL DEFAULT '',
    ram_gb INTEGER NOT NULL DEFAULT 0,
    is_online INTEGER NOT NULL DEFAULT 0,
    last_active_at TEXT,
    active_game TEXT NOT NULL DEFAULT '',
    active_machine TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_online_active ON users(is_online, last_active_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_recent
  ON users(COALESCE(last_active_at, updated_at, created_at) DESC, uid);

CREATE TABLE IF NOT EXISTS admin_user_count (
  id INTEGER PRIMARY KEY CHECK(id=1),
  total INTEGER NOT NULL
);
INSERT OR REPLACE INTO admin_user_count(id,total) SELECT 1, COUNT(*) FROM users;
CREATE TRIGGER IF NOT EXISTS admin_user_added AFTER INSERT ON users BEGIN
  UPDATE admin_user_count SET total=total+1 WHERE id=1;
END;
CREATE TRIGGER IF NOT EXISTS admin_user_removed AFTER DELETE ON users BEGIN
  UPDATE admin_user_count SET total=total-1 WHERE id=1;
END;

CREATE TABLE IF NOT EXISTS admin_user_growth (
  day TEXT PRIMARY KEY NOT NULL,
  added INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- Seed once. Replaying the schema must preserve subsequent deletions.
INSERT INTO admin_user_growth(day, added)
SELECT date(created_at, '+7 hours'), COUNT(*) FROM users
WHERE NOT EXISTS (SELECT 1 FROM admin_user_growth)
  AND date(created_at, '+7 hours') IS NOT NULL
GROUP BY 1;

CREATE TRIGGER IF NOT EXISTS admin_growth_insert AFTER INSERT ON users BEGIN
  INSERT INTO admin_user_growth(day, added)
  VALUES (COALESCE(date(NEW.created_at, '+7 hours'), date('now', '+7 hours')), 1)
  ON CONFLICT(day) DO UPDATE SET added = added + 1;
END;
CREATE TRIGGER IF NOT EXISTS admin_growth_delete AFTER DELETE ON users BEGIN
  INSERT INTO admin_user_growth(day, removed) VALUES (date('now', '+7 hours'), 1)
  ON CONFLICT(day) DO UPDATE SET removed = removed + 1;
END;

-- 2. Ratings Table (Game Reviews & Metrics)
CREATE TABLE IF NOT EXISTS ratings (
    id TEXT PRIMARY KEY NOT NULL,
    uid TEXT NOT NULL,
    game_key TEXT NOT NULL,
    game_title TEXT NOT NULL,
    cover_url TEXT,
    score REAL NOT NULL CHECK(score >= 1 AND score <= 10),
    review TEXT NOT NULL DEFAULT '',
    dropped INTEGER NOT NULL DEFAULT 0 CHECK(dropped IN (0, 1)),
    drop_reason TEXT,
    playtime_minutes INTEGER NOT NULL DEFAULT 0,
    fps INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    CONSTRAINT unq_ratings_uid_game UNIQUE(uid, game_key)
);

-- 3. Community Picks Table (Monthly State)
CREATE TABLE IF NOT EXISTS community_follows (
    uid TEXT NOT NULL,
    followed_uid TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (uid, followed_uid),
    CHECK (uid <> followed_uid)
);
CREATE INDEX IF NOT EXISTS idx_community_followers ON community_follows(followed_uid, uid);

CREATE TABLE IF NOT EXISTS community_picks (
    month TEXT PRIMARY KEY NOT NULL, -- Format: YYYY-MM
    state TEXT NOT NULL DEFAULT 'voting' CHECK(state IN ('voting', 'playing', 'done')),
    game_key TEXT,
    game_title TEXT,
    cover_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. Community Votes Table (Per-User Votes per Month)
CREATE TABLE IF NOT EXISTS community_votes (
    id TEXT PRIMARY KEY NOT NULL,
    month TEXT NOT NULL,
    uid TEXT NOT NULL,
    game_key TEXT NOT NULL,
    game_title TEXT NOT NULL,
    cover_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CONSTRAINT unq_votes_month_uid UNIQUE(month, uid)
);

-- 5. User Library Table (Multi-Device Library Sync)
CREATE TABLE IF NOT EXISTS user_library (
    uid TEXT NOT NULL,
    game_key TEXT NOT NULL,
    title TEXT NOT NULL,
    steam_id INTEGER,
    cover_url TEXT,
    banner_url TEXT,
    status TEXT NOT NULL DEFAULT 'backlog' CHECK(status IN ('playing', 'completed', 'paused', 'dropped', 'backlog')),
    playtime_minutes INTEGER NOT NULL DEFAULT 0,
    recorded_playtime_minutes INTEGER NOT NULL DEFAULT 0,
    last_played TEXT,
    completed_at TEXT,
    user_score REAL,
    user_notes TEXT,
    is_deleted INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0, 1)),
    client_updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    server_updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (uid, game_key)
);

-- 6. Central Game Covers Catalog (Single source of truth for all users)
CREATE TABLE IF NOT EXISTS game_covers (
    game_key TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    steam_id INTEGER,
    cover_url TEXT,
    banner_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 7. Image Store (D1 fallback when R2 IMAGES_BUCKET is not bound)
CREATE TABLE IF NOT EXISTS image_store (
    key TEXT PRIMARY KEY NOT NULL,
    mime_type TEXT NOT NULL,
    data BLOB NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_ratings_game_key ON ratings(game_key);
CREATE INDEX IF NOT EXISTS idx_ratings_uid ON ratings(uid);
CREATE INDEX IF NOT EXISTS idx_ratings_game_score ON ratings(game_key, score);
CREATE INDEX IF NOT EXISTS idx_community_votes_month_game ON community_votes(month, game_key);
CREATE INDEX IF NOT EXISTS idx_community_votes_uid ON community_votes(uid);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_user_library_uid ON user_library(uid);
CREATE INDEX IF NOT EXISTS idx_user_library_status ON user_library(uid, status);
CREATE INDEX IF NOT EXISTS idx_user_library_updated ON user_library(uid, server_updated_at);
CREATE INDEX IF NOT EXISTS idx_missing_covers_updated ON game_covers(updated_at DESC)
WHERE cover_url IS NULL OR cover_url = '' OR banner_url IS NULL OR banner_url = '';
CREATE INDEX IF NOT EXISTS idx_game_covers_updated ON game_covers(updated_at);
CREATE INDEX IF NOT EXISTS idx_game_covers_normalized_title_steam
    ON game_covers(LOWER(TRIM(title)), steam_id)
    WHERE steam_id > 0 AND steam_id < 2147483647;
CREATE TABLE IF NOT EXISTS game_metadata (
    game_key TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    steam_id INTEGER,
    classification TEXT NOT NULL DEFAULT 'unknown' CHECK(classification IN ('online','hybrid','offline','unknown')),
    source TEXT NOT NULL DEFAULT 'unknown',
    confidence REAL NOT NULL DEFAULT 0,
    evidence_json TEXT NOT NULL DEFAULT '{}',
    fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_game_metadata_classification ON game_metadata(classification);

-- Public community tables (also available as a versioned migration).
CREATE TABLE IF NOT EXISTS community_profiles (
 uid TEXT PRIMARY KEY, nickname TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '',
 share_library INTEGER NOT NULL DEFAULT 1, suspended INTEGER NOT NULL DEFAULT 0,
 avatar_preset TEXT, banner_preset TEXT,
 banner_game_key TEXT, banner_game_url TEXT,
 discord_id TEXT, discord_linked_at TEXT,
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_community_profiles_discord_id
  ON community_profiles(discord_id) WHERE discord_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS community_library (
 uid TEXT NOT NULL, game_key TEXT NOT NULL, title TEXT NOT NULL, steam_id INTEGER,
 cover_url TEXT, status TEXT NOT NULL, playtime_minutes INTEGER NOT NULL DEFAULT 0,
 recorded_playtime_minutes INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(uid, game_key)
);
CREATE INDEX IF NOT EXISTS idx_community_library_game ON community_library(game_key);
CREATE INDEX IF NOT EXISTS idx_library_player_top ON community_library(uid, playtime_minutes DESC, game_key);
CREATE TABLE IF NOT EXISTS community_posts (
 id TEXT PRIMARY KEY, uid TEXT NOT NULL, game_key TEXT NOT NULL, game_title TEXT NOT NULL,
 steam_id INTEGER, cover_url TEXT, kind TEXT NOT NULL, body TEXT NOT NULL,
 spoiler INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_community_posts_feed ON community_posts(hidden, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_posts_game ON community_posts(game_key, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_community_review_post ON community_posts(uid,game_key) WHERE kind='review';
CREATE TABLE IF NOT EXISTS community_images (
 key TEXT PRIMARY KEY, uid TEXT NOT NULL, post_id TEXT REFERENCES community_posts(id) ON DELETE CASCADE,
 mime TEXT NOT NULL, data BLOB, size INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_community_images_post ON community_images(post_id);
CREATE TABLE IF NOT EXISTS community_likes (
 uid TEXT NOT NULL, post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE, PRIMARY KEY(uid,post_id)
);
CREATE INDEX IF NOT EXISTS idx_community_likes_post ON community_likes(post_id);
CREATE TABLE IF NOT EXISTS community_saved (
 uid TEXT NOT NULL, post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE, PRIMARY KEY(uid,post_id)
);
CREATE TABLE IF NOT EXISTS community_comments (
 id TEXT PRIMARY KEY, uid TEXT NOT NULL, post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
 parent_id TEXT REFERENCES community_comments(id) ON DELETE CASCADE,
 body TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_community_comments_post ON community_comments(post_id,created_at);
CREATE INDEX IF NOT EXISTS idx_community_comments_parent ON community_comments(post_id,parent_id,created_at);
CREATE TABLE IF NOT EXISTS community_review_meta (
 uid TEXT NOT NULL, game_key TEXT NOT NULL, spoiler INTEGER NOT NULL DEFAULT 0,
 hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(uid,game_key)
);
CREATE TABLE IF NOT EXISTS community_blocks (
 uid TEXT NOT NULL, blocked_uid TEXT NOT NULL, PRIMARY KEY(uid,blocked_uid)
);
CREATE INDEX IF NOT EXISTS idx_blocks_incoming ON community_blocks(blocked_uid);
CREATE TABLE IF NOT EXISTS community_notifications (
 id TEXT PRIMARY KEY, uid TEXT NOT NULL, actor_uid TEXT NOT NULL, post_id TEXT NOT NULL,
 kind TEXT NOT NULL, game_key TEXT, game_title TEXT, payload_json TEXT,
 is_read INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(uid,actor_uid,post_id,kind)
);
CREATE INDEX IF NOT EXISTS idx_community_notifications_user ON community_notifications(uid,created_at DESC);
CREATE TABLE IF NOT EXISTS community_reports (
 id TEXT PRIMARY KEY, reporter_uid TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL,
 reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(reporter_uid,target_type,target_id)
);
CREATE INDEX IF NOT EXISTS idx_community_reports_status
    ON community_reports(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_community_reports_target
    ON community_reports(target_type, target_id, status);
CREATE TABLE IF NOT EXISTS community_performance (
 id TEXT PRIMARY KEY, uid TEXT NOT NULL, game_key TEXT NOT NULL, game_title TEXT NOT NULL,
 data_json TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(uid,game_key)
);
CREATE INDEX IF NOT EXISTS idx_community_performance_game ON community_performance(game_key);
CREATE TABLE IF NOT EXISTS community_rate_limits (
 actor TEXT NOT NULL, action TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL,
 PRIMARY KEY(actor,action,window)
);
CREATE TABLE IF NOT EXISTS community_steam_cache (
 key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
 uid TEXT NOT NULL,
 game_key TEXT NOT NULL,
 source TEXT NOT NULL,
 start_time TEXT NOT NULL,
 end_time TEXT,
 duration_minutes INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (uid, game_key, source, start_time)
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_uid ON user_sessions(uid);

CREATE TABLE IF NOT EXISTS user_sync_state (
 uid TEXT PRIMARY KEY NOT NULL,
 sync_epoch INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Keep score changes so historical months never use a later rating.
CREATE TABLE IF NOT EXISTS community_rating_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  game_key TEXT NOT NULL,
  game_title TEXT NOT NULL,
  cover_url TEXT,
  score REAL CHECK(score IS NULL OR (score >= 1 AND score <= 10)),
  effective_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rating_history_game_user_time
  ON community_rating_history(uid, game_key, effective_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_rating_history_time ON community_rating_history(effective_at);
CREATE INDEX IF NOT EXISTS idx_user_sessions_month ON user_sessions(start_time, uid, game_key);

-- Only the latest known pre-migration score can be recovered honestly.
INSERT INTO community_rating_history(uid, game_key, game_title, cover_url, score, effective_at)
SELECT r.uid, r.game_key, r.game_title, r.cover_url, r.score, r.updated_at
FROM ratings r
WHERE NOT EXISTS (
  SELECT 1 FROM community_rating_history h WHERE h.uid=r.uid AND h.game_key=r.game_key
);

CREATE TRIGGER IF NOT EXISTS monthly_rating_insert AFTER INSERT ON ratings BEGIN
  INSERT INTO community_rating_history(uid, game_key, game_title, cover_url, score, effective_at)
  VALUES (NEW.uid, NEW.game_key, NEW.game_title, NEW.cover_url, NEW.score, NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS monthly_rating_update AFTER UPDATE ON ratings
WHEN NEW.score IS NOT OLD.score OR NEW.review IS NOT OLD.review OR NEW.dropped IS NOT OLD.dropped
BEGIN
  INSERT INTO community_rating_history(uid, game_key, game_title, cover_url, score, effective_at)
  VALUES (NEW.uid, NEW.game_key, NEW.game_title, NEW.cover_url, NEW.score,
    MAX(strftime('%Y-%m-%dT%H:%M:%fZ','now'), COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ',OLD.updated_at), '')));
END;
CREATE TRIGGER IF NOT EXISTS monthly_rating_delete AFTER DELETE ON ratings BEGIN
  INSERT INTO community_rating_history(uid, game_key, game_title, cover_url, score, effective_at)
  VALUES (OLD.uid, OLD.game_key, OLD.game_title, OLD.cover_url, NULL,
    MAX(strftime('%Y-%m-%dT%H:%M:%fZ','now'), COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ',OLD.updated_at), '')));
END;

CREATE TABLE IF NOT EXISTS user_hardware_profiles (
  uid TEXT NOT NULL,
  machine_key TEXT NOT NULL,
  machine_name TEXT NOT NULL DEFAULT '',
  gpu TEXT NOT NULL DEFAULT '',
  cpu TEXT NOT NULL DEFAULT '',
  ram_gb INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (uid, machine_key)
);
CREATE INDEX IF NOT EXISTS idx_user_hw_uid_last_seen
  ON user_hardware_profiles (uid, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL DEFAULT ''
);

INSERT OR IGNORE INTO app_config (key, value_json, updated_at, updated_by)
VALUES (
  'electricity_pricing',
  '{"defaultRateVndPerKwh":3000,"currency":"VND","sourceLabel":"EVN Default (Mặc định hệ thống)","sourceUrl":null,"autoRefreshEnabled":false,"lastRefreshedAt":null}',
  datetime('now'),
  'system'
);

CREATE TABLE IF NOT EXISTS monitor_wattage_cache (
  monitor_key TEXT PRIMARY KEY NOT NULL,
  manufacturer TEXT NOT NULL DEFAULT '',
  model_name TEXT NOT NULL DEFAULT '',
  diagonal_inches REAL,
  width_px INTEGER,
  height_px INTEGER,
  refresh_hz INTEGER,
  rated_watts REAL NOT NULL CHECK(rated_watts >= 3 AND rated_watts <= 500),
  source TEXT NOT NULL DEFAULT 'heuristic' CHECK(source IN ('admin','preset','heuristic','community')),
  sample_count INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_monitor_cache_updated ON monitor_wattage_cache(updated_at DESC);

CREATE TABLE IF NOT EXISTS release_calendar (
  igdb_id INTEGER PRIMARY KEY,
  release_month TEXT,
  review_month TEXT NOT NULL,
  game_json TEXT NOT NULL,
  hypes INTEGER NOT NULL DEFAULT 0,
  steam_rank INTEGER,
  suggested_by TEXT CHECK (suggested_by IN ('publisher', 'steam', 'interest')),
  visibility TEXT NOT NULL DEFAULT 'pending' CHECK (visibility IN ('pending', 'published', 'hidden')),
  synced_at INTEGER NOT NULL,
  released_at TEXT,
  last_launch_check_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_release_calendar_review ON release_calendar (review_month, hypes DESC);
CREATE INDEX IF NOT EXISTS idx_release_calendar_public ON release_calendar (release_month) WHERE visibility = 'published';
CREATE INDEX IF NOT EXISTS idx_release_calendar_launch_checks
  ON release_calendar (last_launch_check_at, release_month) WHERE visibility = 'published' AND released_at IS NULL;

CREATE TABLE IF NOT EXISTS release_calendar_interests (
  igdb_id INTEGER NOT NULL,
  uid TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (igdb_id, uid)
);
CREATE INDEX IF NOT EXISTS idx_release_calendar_interests_uid ON release_calendar_interests (uid);

-- Bounded chunks keep large rankings below the D1 per-row size limit.
CREATE TABLE IF NOT EXISTS community_rank_snapshots (
  kind TEXT NOT NULL,
  part INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  items TEXT NOT NULL,
  PRIMARY KEY (kind, part)
);

CREATE TRIGGER IF NOT EXISTS invalidate_rank_profile_visibility
AFTER UPDATE OF share_library, suspended ON community_profiles
WHEN OLD.share_library <> NEW.share_library OR OLD.suspended <> NEW.suspended
BEGIN
  DELETE FROM community_rank_snapshots;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_rank_profile_delete
AFTER DELETE ON community_profiles BEGIN
  DELETE FROM community_rank_snapshots;
END;
CREATE TRIGGER IF NOT EXISTS invalidate_rank_review_delete
AFTER DELETE ON ratings BEGIN
  DELETE FROM community_rank_snapshots WHERE kind <> 'players';
END;
CREATE TRIGGER IF NOT EXISTS invalidate_rank_review_hidden
AFTER UPDATE OF hidden ON community_review_meta WHEN OLD.hidden <> NEW.hidden
BEGIN
  DELETE FROM community_rank_snapshots WHERE kind <> 'players';
END;
CREATE TRIGGER IF NOT EXISTS invalidate_rank_review_moderation
AFTER INSERT ON community_review_meta WHEN NEW.hidden = 1
BEGIN
  DELETE FROM community_rank_snapshots WHERE kind <> 'players';
END;

CREATE TABLE IF NOT EXISTS blocked_game_keys (
  game_key TEXT PRIMARY KEY,
  reason TEXT,
  blocked_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_power_daily (
  uid TEXT NOT NULL,
  machine_key TEXT NOT NULL,
  local_date TEXT NOT NULL,
  machine_name TEXT NOT NULL DEFAULT '',
  duration_seconds REAL NOT NULL DEFAULT 0,
  gaming_seconds REAL NOT NULL DEFAULT 0,
  idle_seconds REAL NOT NULL DEFAULT 0,
  vga_wh REAL NOT NULL DEFAULT 0,
  cpu_wh REAL NOT NULL DEFAULT 0,
  monitor_wh REAL NOT NULL DEFAULT 0,
  system_base_wh REAL NOT NULL DEFAULT 0,
  fan_led_wh REAL NOT NULL DEFAULT 0,
  psu_loss_wh REAL NOT NULL DEFAULT 0,
  total_wh REAL NOT NULL DEFAULT 0,
  gaming_wh REAL NOT NULL DEFAULT 0,
  idle_wh REAL NOT NULL DEFAULT 0,
  cost_vnd REAL NOT NULL DEFAULT 0,
  rate_vnd_per_kwh REAL NOT NULL DEFAULT 3000,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (uid, machine_key, local_date)
);
CREATE INDEX IF NOT EXISTS idx_user_power_daily_uid_date
  ON user_power_daily (uid, local_date DESC);
