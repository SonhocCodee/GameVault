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
