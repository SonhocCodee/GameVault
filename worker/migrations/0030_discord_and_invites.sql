ALTER TABLE community_profiles ADD COLUMN discord_id TEXT;
ALTER TABLE community_profiles ADD COLUMN discord_linked_at TEXT;
CREATE INDEX IF NOT EXISTS idx_community_profiles_discord_id
  ON community_profiles(discord_id) WHERE discord_id IS NOT NULL;

ALTER TABLE community_notifications ADD COLUMN game_key TEXT;
ALTER TABLE community_notifications ADD COLUMN game_title TEXT;
ALTER TABLE community_notifications ADD COLUMN payload_json TEXT;
