-- 0046_canonicalize_game_keys.sql
-- Idempotent cleanup: unify `s_<steamId>` -> `<steamId>` and exact-title `t_*` -> `<steamId>`
-- across game_covers and all user/community tables, preserving `/api/images/%` cloud artwork.

-- 1. game_covers: merge s_<digits> -> <digits>
INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
SELECT
  SUBSTR(game_key, 3),
  title,
  CAST(SUBSTR(game_key, 3) AS INTEGER),
  cover_url,
  banner_url,
  datetime('now')
FROM game_covers
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647
ON CONFLICT(game_key) DO UPDATE SET
  title = COALESCE(NULLIF(game_covers.title, ''), excluded.title),
  steam_id = COALESCE(game_covers.steam_id, excluded.steam_id),
  cover_url = CASE
    WHEN game_covers.cover_url LIKE '/api/images/%' THEN game_covers.cover_url
    WHEN excluded.cover_url LIKE '/api/images/%' THEN excluded.cover_url
    ELSE COALESCE(game_covers.cover_url, excluded.cover_url)
  END,
  banner_url = CASE
    WHEN game_covers.banner_url LIKE '/api/images/%' THEN game_covers.banner_url
    WHEN excluded.banner_url LIKE '/api/images/%' THEN excluded.banner_url
    ELSE COALESCE(game_covers.banner_url, excluded.banner_url)
  END,
  updated_at = datetime('now');

DELETE FROM game_covers
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

-- 2. game_covers: merge exact-title t_* rows into their canonical Steam ID row
UPDATE game_covers
SET
  cover_url = COALESCE(
    CASE WHEN cover_url LIKE '/api/images/%' THEN cover_url END,
    (SELECT t.cover_url FROM game_covers t
     WHERE t.game_key LIKE 't_%'
       AND t.cover_url LIKE '/api/images/%'
       AND LOWER(TRIM(t.title)) = LOWER(TRIM(game_covers.title))
     LIMIT 1),
    cover_url
  ),
  banner_url = COALESCE(
    CASE WHEN banner_url LIKE '/api/images/%' THEN banner_url END,
    (SELECT t.banner_url FROM game_covers t
     WHERE t.game_key LIKE 't_%'
       AND t.banner_url LIKE '/api/images/%'
       AND LOWER(TRIM(t.title)) = LOWER(TRIM(game_covers.title))
     LIMIT 1),
    banner_url
  ),
  updated_at = datetime('now')
WHERE steam_id > 0 AND steam_id < 2147483647
  AND game_key = CAST(steam_id AS TEXT)
  AND EXISTS (
    SELECT 1 FROM game_covers t
    WHERE t.game_key LIKE 't_%'
      AND LOWER(TRIM(t.title)) = LOWER(TRIM(game_covers.title))
      AND (t.cover_url LIKE '/api/images/%' OR t.banner_url LIKE '/api/images/%')
  );

DELETE FROM game_covers
WHERE game_key LIKE 't_%'
  AND EXISTS (
    SELECT 1 FROM game_covers g2
    WHERE g2.steam_id > 0 AND g2.steam_id < 2147483647
      AND g2.game_key = CAST(g2.steam_id AS TEXT)
      AND LOWER(TRIM(g2.title)) = LOWER(TRIM(game_covers.title))
  );

-- 3. user_library: merge s_<digits> -> <digits>
INSERT INTO user_library (
  uid, game_key, title, steam_id, cover_url, banner_url, status,
  playtime_minutes, recorded_playtime_minutes, last_played, completed_at,
  user_score, user_notes, is_deleted, client_updated_at, server_updated_at
)
SELECT
  uid, SUBSTR(game_key, 3), title,
  COALESCE(steam_id, CAST(SUBSTR(game_key, 3) AS INTEGER)),
  cover_url, banner_url, status, playtime_minutes, recorded_playtime_minutes,
  last_played, completed_at, user_score, user_notes, is_deleted,
  client_updated_at, datetime('now')
FROM user_library
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647
ON CONFLICT(uid, game_key) DO UPDATE SET
  steam_id = COALESCE(user_library.steam_id, excluded.steam_id),
  cover_url = CASE
    WHEN user_library.cover_url LIKE '/api/images/%' THEN user_library.cover_url
    WHEN excluded.cover_url LIKE '/api/images/%' THEN excluded.cover_url
    ELSE COALESCE(user_library.cover_url, excluded.cover_url)
  END,
  banner_url = CASE
    WHEN user_library.banner_url LIKE '/api/images/%' THEN user_library.banner_url
    WHEN excluded.banner_url LIKE '/api/images/%' THEN excluded.banner_url
    ELSE COALESCE(user_library.banner_url, excluded.banner_url)
  END,
  status = CASE
    WHEN user_library.status = 'completed' OR excluded.status = 'completed' THEN 'completed'
    ELSE user_library.status
  END,
  playtime_minutes = MAX(user_library.playtime_minutes, excluded.playtime_minutes),
  recorded_playtime_minutes = MAX(user_library.recorded_playtime_minutes, excluded.recorded_playtime_minutes),
  last_played = CASE
    WHEN excluded.last_played IS NOT NULL AND (user_library.last_played IS NULL OR excluded.last_played > user_library.last_played)
      THEN excluded.last_played ELSE user_library.last_played
  END,
  completed_at = COALESCE(user_library.completed_at, excluded.completed_at),
  user_score = COALESCE(user_library.user_score, excluded.user_score),
  user_notes = COALESCE(NULLIF(user_library.user_notes, ''), excluded.user_notes),
  is_deleted = CASE WHEN user_library.is_deleted = 0 OR excluded.is_deleted = 0 THEN 0 ELSE 1 END,
  client_updated_at = MAX(user_library.client_updated_at, excluded.client_updated_at),
  server_updated_at = datetime('now');

DELETE FROM user_library
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

-- 4. community_library: merge s_<digits> -> <digits>
INSERT INTO community_library (
  uid, game_key, title, steam_id, cover_url, status, playtime_minutes, recorded_playtime_minutes
)
SELECT
  uid, SUBSTR(game_key, 3), title,
  COALESCE(steam_id, CAST(SUBSTR(game_key, 3) AS INTEGER)),
  cover_url, status, playtime_minutes, recorded_playtime_minutes
FROM community_library
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647
ON CONFLICT(uid, game_key) DO UPDATE SET
  steam_id = COALESCE(community_library.steam_id, excluded.steam_id),
  cover_url = CASE
    WHEN community_library.cover_url LIKE '/api/images/%' THEN community_library.cover_url
    WHEN excluded.cover_url LIKE '/api/images/%' THEN excluded.cover_url
    ELSE COALESCE(community_library.cover_url, excluded.cover_url)
  END,
  status = CASE
    WHEN community_library.status = 'completed' OR excluded.status = 'completed' THEN 'completed'
    ELSE community_library.status
  END,
  playtime_minutes = MAX(community_library.playtime_minutes, excluded.playtime_minutes),
  recorded_playtime_minutes = MAX(community_library.recorded_playtime_minutes, excluded.recorded_playtime_minutes);

DELETE FROM community_library
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

-- 5. user_sessions: merge s_<digits> -> <digits>
INSERT INTO user_sessions (uid, game_key, source, start_time, end_time, duration_minutes)
SELECT uid, SUBSTR(game_key, 3), source, start_time, end_time, duration_minutes
FROM user_sessions
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647
ON CONFLICT(uid, game_key, source, start_time) DO UPDATE SET
  end_time = CASE
    WHEN excluded.end_time IS NOT NULL AND (user_sessions.end_time IS NULL OR excluded.end_time > user_sessions.end_time)
      THEN excluded.end_time ELSE user_sessions.end_time
  END,
  duration_minutes = MAX(user_sessions.duration_minutes, excluded.duration_minutes);

DELETE FROM user_sessions
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

-- 6. ratings & community_rating_history: merge s_<digits> -> <digits> (preserve PK id)
DELETE FROM ratings
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647
  AND EXISTS (
    SELECT 1 FROM ratings r2
    WHERE r2.uid = ratings.uid
      AND r2.game_key = SUBSTR(ratings.game_key, 3)
  );

UPDATE ratings
SET game_key = SUBSTR(game_key, 3),
    updated_at = datetime('now')
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

DELETE FROM community_rating_history
WHERE game_key GLOB 's_[0-9]*'
  AND score IS NULL;

UPDATE community_rating_history
SET game_key = SUBSTR(game_key, 3)
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

-- 7. community_posts (handle unique partial index on uid, game_key WHERE kind='review')
DELETE FROM community_posts
WHERE game_key GLOB 's_[0-9]*'
  AND kind = 'review'
  AND EXISTS (
    SELECT 1 FROM community_posts p2
    WHERE p2.uid = community_posts.uid
      AND p2.game_key = SUBSTR(community_posts.game_key, 3)
      AND p2.kind = 'review'
  );

UPDATE community_posts
SET game_key = SUBSTR(game_key, 3),
    steam_id = COALESCE(steam_id, CAST(SUBSTR(game_key, 3) AS INTEGER))
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

-- 8. community_review_meta, community_picks, community_votes, game_metadata, community_performance
INSERT OR IGNORE INTO community_review_meta (uid, game_key, spoiler, hidden)
SELECT uid, SUBSTR(game_key, 3), spoiler, hidden
FROM community_review_meta
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

DELETE FROM community_review_meta
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

UPDATE community_picks
SET game_key = SUBSTR(game_key, 3)
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

UPDATE community_votes
SET game_key = SUBSTR(game_key, 3)
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

INSERT OR IGNORE INTO game_metadata (
  game_key, title, steam_id, classification, source, confidence, evidence_json, fetched_at, updated_at
)
SELECT
  SUBSTR(game_key, 3), title, COALESCE(steam_id, CAST(SUBSTR(game_key, 3) AS INTEGER)),
  classification, source, confidence, evidence_json, fetched_at, updated_at
FROM game_metadata
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

DELETE FROM game_metadata
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

DELETE FROM community_performance
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647
  AND EXISTS (
    SELECT 1 FROM community_performance p2
    WHERE p2.uid = community_performance.uid
      AND p2.game_key = SUBSTR(community_performance.game_key, 3)
  );

UPDATE community_performance
SET game_key = SUBSTR(game_key, 3)
WHERE game_key GLOB 's_[0-9]*'
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) > 0
  AND CAST(SUBSTR(game_key, 3) AS INTEGER) < 2147483647;

-- 9. Flush cached ranking snapshots so BXH Tong & BXH Thang rebuild cleanly
DELETE FROM community_rank_snapshots;
