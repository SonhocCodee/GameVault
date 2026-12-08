CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL DEFAULT ''
);

INSERT OR IGNORE INTO app_config (key, value_json, updated_at, updated_by)
VALUES (
  'electricity_pricing',
  '{"defaultRateVndPerKwh":3000,"currency":"VND","sourceLabel":"EVN Default (Mặc định hệ thống)","sourceUrl":null,"autoRefreshEnabled":false,"lastRefreshedAt":null}',
  datetime('now'),
  'system'
);

CREATE TABLE IF NOT EXISTS monitor_wattage_cache (
  monitor_key TEXT PRIMARY KEY NOT NULL,
  manufacturer TEXT NOT NULL DEFAULT '',
  model_name TEXT NOT NULL DEFAULT '',
  diagonal_inches REAL,
  width_px INTEGER,
  height_px INTEGER,
  refresh_hz INTEGER,
  rated_watts REAL NOT NULL CHECK(rated_watts >= 3 AND rated_watts <= 500),
  source TEXT NOT NULL DEFAULT 'heuristic' CHECK(source IN ('admin','preset','heuristic','community')),
  sample_count INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_monitor_cache_updated ON monitor_wattage_cache(updated_at DESC);
