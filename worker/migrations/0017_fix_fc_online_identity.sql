-- Reassign FC Online records mislinked to Steam AppID 1361330 to canonical non-Steam key t_fconline

UPDATE OR IGNORE user_library
SET game_key = 't_fconline',
    title = 'FC Online',
    steam_id = NULL,
    cover_url = NULL,
    banner_url = NULL,
    server_updated_at = datetime('now')
WHERE game_key = '1361330'
  AND LOWER(TRIM(title)) IN ('fc online', 'ea sports fc online', 'fifa online 4');

DELETE FROM user_library
WHERE game_key = '1361330'
  AND LOWER(TRIM(title)) IN ('fc online', 'ea sports fc online', 'fifa online 4');

UPDATE OR IGNORE community_library
SET game_key = 't_fconline',
    title = 'FC Online',
    steam_id = NULL,
    cover_url = NULL
WHERE game_key = '1361330'
  AND LOWER(TRIM(title)) IN ('fc online', 'ea sports fc online', 'fifa online 4');

DELETE FROM community_library
WHERE game_key = '1361330'
  AND LOWER(TRIM(title)) IN ('fc online', 'ea sports fc online', 'fifa online 4');

UPDATE OR IGNORE user_sessions
SET game_key = 't_fconline'
WHERE game_key = '1361330'
  AND EXISTS (
    SELECT 1 FROM game_covers gc
    WHERE gc.game_key = '1361330'
      AND LOWER(TRIM(gc.title)) IN ('fc online', 'ea sports fc online', 'fifa online 4')
  );

DELETE FROM game_covers
WHERE game_key = '1361330'
  AND LOWER(TRIM(title)) IN ('fc online', 'ea sports fc online', 'fifa online 4');

INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
VALUES (
  't_fconline',
  'FC Online',
  NULL,
  'https://images.igdb.com/igdb/image/upload/t_cover_big/co74g5.jpg',
  'https://images.igdb.com/igdb/image/upload/t_1080p/ar6pm.jpg',
  datetime('now')
)
ON CONFLICT(game_key) DO UPDATE SET
  cover_url = COALESCE(NULLIF(game_covers.cover_url, ''), excluded.cover_url),
  banner_url = COALESCE(NULLIF(game_covers.banner_url, ''), excluded.banner_url),
  updated_at = datetime('now');

DELETE FROM game_metadata
WHERE game_key = '1361330'
  AND LOWER(TRIM(title)) IN ('fc online', 'ea sports fc online', 'fifa online 4');

INSERT INTO game_metadata(game_key,title,steam_id,classification,source,confidence,evidence_json,fetched_at,updated_at)
VALUES ('t_fconline','FC Online',NULL,'online','manual',1,'{"reason":"FC Online is an online multiplayer football game"}',datetime('now'),datetime('now'))
ON CONFLICT(game_key) DO UPDATE SET
  classification='online',
  source='manual',
  confidence=1,
  updated_at=datetime('now');

DELETE FROM community_steam_cache
WHERE key IN (
  'details-v4:1361330',
  'steam-resolve:fconline',
  'steam-resolve:easportsfconline',
  'steam-resolve:fifaonline4'
);

DELETE FROM image_store
WHERE key LIKE 'cover_1361330_%';
