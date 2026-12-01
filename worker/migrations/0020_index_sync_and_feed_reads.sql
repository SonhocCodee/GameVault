-- Cover checks on idle syncs and like counts on every feed page.
CREATE INDEX IF NOT EXISTS idx_game_covers_updated ON game_covers(updated_at);
CREATE INDEX IF NOT EXISTS idx_community_likes_post ON community_likes(post_id);

-- These exact-key lookups already use the tables' primary keys.
DROP INDEX IF EXISTS idx_game_covers_key;
DROP INDEX IF EXISTS idx_image_store_key;
