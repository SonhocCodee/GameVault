CREATE INDEX IF NOT EXISTS idx_users_recent
  ON users(COALESCE(last_active_at, updated_at, created_at) DESC, uid);

CREATE TABLE IF NOT EXISTS admin_user_count (
  id INTEGER PRIMARY KEY CHECK(id=1),
  total INTEGER NOT NULL
);
INSERT OR REPLACE INTO admin_user_count(id,total) SELECT 1, COUNT(*) FROM users;
CREATE TRIGGER IF NOT EXISTS admin_user_added AFTER INSERT ON users BEGIN
  UPDATE admin_user_count SET total=total+1 WHERE id=1;
END;
CREATE TRIGGER IF NOT EXISTS admin_user_removed AFTER DELETE ON users BEGIN
  UPDATE admin_user_count SET total=total-1 WHERE id=1;
END;
