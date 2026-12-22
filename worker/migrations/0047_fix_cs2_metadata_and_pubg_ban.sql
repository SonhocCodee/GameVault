-- Account bans & unban appeals for banned game enforcement (PUBG)
CREATE TABLE IF NOT EXISTS account_bans (
  uid TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT 'pubg_detected',
  detected_exe TEXT,
  detected_title TEXT,
  banned_at TEXT NOT NULL DEFAULT (datetime('now')),
  unbanned_at TEXT,
  unbanned_by TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  offense_count INTEGER NOT NULL DEFAULT 1,
  permanent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_account_bans_active_banned_at ON account_bans(active, banned_at DESC);

CREATE TABLE IF NOT EXISTS account_unban_appeals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  admin_note TEXT,
  reviewed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_unban_appeals_uid_created ON account_unban_appeals(uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_unban_appeals_status_created ON account_unban_appeals(status, created_at DESC);

-- Repair cached game_metadata rows where Steam authoritatively reported online-only
-- (singlePlayer=0, online/multiplayer=1) but IGDB flipped classification to hybrid.
UPDATE game_metadata
SET classification = 'online',
    updated_at = datetime('now')
WHERE source = 'steam+igdb'
  AND classification = 'hybrid'
  AND json_extract(evidence_json, '$.providers[0].singlePlayer') = 0
  AND (
    json_extract(evidence_json, '$.providers[0].online') = 1
    OR json_extract(evidence_json, '$.providers[0].multiplayer') = 1
  );

-- Blocklist PUBG permanently
INSERT OR REPLACE INTO blocked_game_keys (game_key, reason, blocked_at) VALUES
  ('578080', 'banned_pubg', datetime('now')),
  ('s_578080', 'banned_pubg', datetime('now')),
  ('622590', 'banned_pubg', datetime('now')),
  ('s_622590', 'banned_pubg', datetime('now')),
  ('750170', 'banned_pubg', datetime('now')),
  ('s_750170', 'banned_pubg', datetime('now')),
  ('t_pubg', 'banned_pubg', datetime('now')),
  ('t_pubgbattlegrounds', 'banned_pubg', datetime('now')),
  ('t_playerunknownsbattlegrounds', 'banned_pubg', datetime('now'));

-- Purge PUBG from shared catalog, libraries, ratings, and metadata
DELETE FROM game_covers
WHERE LOWER(game_key) IN ('578080','s_578080','622590','s_622590','750170','s_750170','t_pubg','t_pubgbattlegrounds','t_playerunknownsbattlegrounds')
   OR steam_id IN (578080, 622590, 750170);

DELETE FROM community_library
WHERE LOWER(game_key) IN ('578080','s_578080','622590','s_622590','750170','s_750170','t_pubg','t_pubgbattlegrounds','t_playerunknownsbattlegrounds')
   OR steam_id IN (578080, 622590, 750170);

DELETE FROM user_library
WHERE LOWER(game_key) IN ('578080','s_578080','622590','s_622590','750170','s_750170','t_pubg','t_pubgbattlegrounds','t_playerunknownsbattlegrounds')
   OR steam_id IN (578080, 622590, 750170);

DELETE FROM ratings
WHERE LOWER(game_key) IN ('578080','s_578080','622590','s_622590','750170','s_750170','t_pubg','t_pubgbattlegrounds','t_playerunknownsbattlegrounds');

DELETE FROM community_rating_history
WHERE LOWER(game_key) IN ('578080','s_578080','622590','s_622590','750170','s_750170','t_pubg','t_pubgbattlegrounds','t_playerunknownsbattlegrounds');

DELETE FROM game_metadata
WHERE LOWER(game_key) IN ('578080','s_578080','622590','s_622590','750170','s_750170','t_pubg','t_pubgbattlegrounds','t_playerunknownsbattlegrounds')
   OR steam_id IN (578080, 622590, 750170);

-- Invalidate cached ranking snapshots so CS2 moves to Online and PUBG disappears immediately
DELETE FROM community_rank_snapshots;
