ALTER TABLE release_calendar ADD COLUMN released_at TEXT;
ALTER TABLE release_calendar ADD COLUMN last_launch_check_at TEXT;

CREATE INDEX IF NOT EXISTS idx_release_calendar_launch_checks
  ON release_calendar (last_launch_check_at, release_month) WHERE visibility = 'published' AND released_at IS NULL;

CREATE TABLE IF NOT EXISTS release_calendar_interests (
  igdb_id INTEGER NOT NULL,
  uid TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (igdb_id, uid)
);
CREATE INDEX IF NOT EXISTS idx_release_calendar_interests_uid ON release_calendar_interests (uid);
