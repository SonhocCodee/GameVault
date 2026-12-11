CREATE TABLE IF NOT EXISTS release_calendar (
  igdb_id INTEGER PRIMARY KEY,
  release_month TEXT,
  review_month TEXT NOT NULL,
  game_json TEXT NOT NULL,
  hypes INTEGER NOT NULL DEFAULT 0,
  steam_rank INTEGER,
  suggested_by TEXT CHECK (suggested_by IN ('publisher', 'steam', 'interest')),
  visibility TEXT NOT NULL DEFAULT 'pending' CHECK (visibility IN ('pending', 'published', 'hidden')),
  synced_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_release_calendar_review ON release_calendar (review_month, hypes DESC);
CREATE INDEX IF NOT EXISTS idx_release_calendar_public ON release_calendar (release_month) WHERE visibility = 'published';
