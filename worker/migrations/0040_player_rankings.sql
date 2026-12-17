CREATE INDEX IF NOT EXISTS idx_blocks_incoming ON community_blocks(blocked_uid);
CREATE INDEX IF NOT EXISTS idx_library_player_top ON community_library(uid, playtime_minutes DESC, game_key);
