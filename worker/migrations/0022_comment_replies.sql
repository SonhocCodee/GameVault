-- Add parent_id for threaded comment replies
ALTER TABLE community_comments ADD COLUMN parent_id TEXT REFERENCES community_comments(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_community_comments_parent ON community_comments(post_id, parent_id, created_at);
