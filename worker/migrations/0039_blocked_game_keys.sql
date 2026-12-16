-- Server-side blocklist for admin-deleted junk/non-game keys and cleanup of t_tft -> t_teamfighttactics
CREATE TABLE IF NOT EXISTS blocked_game_keys (
  game_key TEXT PRIMARY KEY,
  reason TEXT,
  blocked_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Deduplicate t_tft -> t_teamfighttactics in user_library
DELETE FROM user_library
WHERE LOWER(game_key) = 't_tft'
  AND EXISTS (
    SELECT 1 FROM user_library u2
    WHERE u2.uid = user_library.uid
      AND LOWER(u2.game_key) = 't_teamfighttactics'
  );

UPDATE user_library
SET game_key = 't_teamfighttactics',
    title = 'Teamfight Tactics',
    server_updated_at = datetime('now')
WHERE LOWER(game_key) = 't_tft';

-- Deduplicate t_tft -> t_teamfighttactics in community_library
DELETE FROM community_library
WHERE LOWER(game_key) = 't_tft'
  AND EXISTS (
    SELECT 1 FROM community_library c2
    WHERE c2.uid = community_library.uid
      AND LOWER(c2.game_key) = 't_teamfighttactics'
  );

UPDATE community_library
SET game_key = 't_teamfighttactics',
    title = 'Teamfight Tactics',
    updated_at = datetime('now')
WHERE LOWER(game_key) = 't_tft';

-- Deduplicate t_tft -> t_teamfighttactics in game_covers
DELETE FROM game_covers
WHERE LOWER(game_key) = 't_tft'
  AND EXISTS (
    SELECT 1 FROM game_covers g2
    WHERE LOWER(g2.game_key) = 't_teamfighttactics'
  );

UPDATE game_covers
SET game_key = 't_teamfighttactics',
    title = 'Teamfight Tactics',
    updated_at = datetime('now')
WHERE LOWER(game_key) = 't_tft';

-- Update remaining references
UPDATE ratings
SET game_key = 't_teamfighttactics',
    game_title = 'Teamfight Tactics'
WHERE LOWER(game_key) = 't_tft';

UPDATE community_posts
SET game_key = 't_teamfighttactics',
    game_title = 'Teamfight Tactics'
WHERE LOWER(game_key) = 't_tft';
