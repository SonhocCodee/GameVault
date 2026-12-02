-- A desktop timestamp can be ahead of D1's clock. Keep subsequent edits and
-- deletions at or after that timestamp so history IDs can break the tie.
DROP TRIGGER IF EXISTS monthly_rating_update;
CREATE TRIGGER monthly_rating_update AFTER UPDATE ON ratings
WHEN NEW.score IS NOT OLD.score OR NEW.review IS NOT OLD.review OR NEW.dropped IS NOT OLD.dropped
BEGIN
  INSERT INTO community_rating_history(uid, game_key, game_title, cover_url, score, effective_at)
  VALUES (NEW.uid, NEW.game_key, NEW.game_title, NEW.cover_url, NEW.score,
    MAX(strftime('%Y-%m-%dT%H:%M:%fZ','now'), COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ',OLD.updated_at), '')));
END;

DROP TRIGGER IF EXISTS monthly_rating_delete;
CREATE TRIGGER monthly_rating_delete AFTER DELETE ON ratings BEGIN
  INSERT INTO community_rating_history(uid, game_key, game_title, cover_url, score, effective_at)
  VALUES (OLD.uid, OLD.game_key, OLD.game_title, OLD.cover_url, NULL,
    MAX(strftime('%Y-%m-%dT%H:%M:%fZ','now'), COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ',OLD.updated_at), '')));
END;
