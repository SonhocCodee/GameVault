-- Admin moderation reads: open report queue, per-target report counts and
-- the reports attached to one post.
CREATE INDEX IF NOT EXISTS idx_community_reports_status
    ON community_reports(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_community_reports_target
    ON community_reports(target_type, target_id, status);
