-- User online presence tracking (event-driven: app open / app quit)
ALTER TABLE users ADD COLUMN is_online INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_active_at TEXT;
ALTER TABLE users ADD COLUMN active_game TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN active_machine TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_users_online_active
  ON users (is_online, last_active_at DESC);
