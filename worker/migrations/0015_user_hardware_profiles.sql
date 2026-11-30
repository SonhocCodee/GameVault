-- Multi-machine hardware profiles per user
CREATE TABLE IF NOT EXISTS user_hardware_profiles (
  uid TEXT NOT NULL,
  machine_key TEXT NOT NULL,
  machine_name TEXT NOT NULL DEFAULT '',
  gpu TEXT NOT NULL DEFAULT '',
  cpu TEXT NOT NULL DEFAULT '',
  ram_gb INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (uid, machine_key)
);

CREATE INDEX IF NOT EXISTS idx_user_hw_uid_last_seen
  ON user_hardware_profiles (uid, last_seen_at DESC);

-- Backfill existing single-profile rows from users
INSERT OR IGNORE INTO user_hardware_profiles (
  uid,
  machine_key,
  machine_name,
  gpu,
  cpu,
  ram_gb,
  first_seen_at,
  last_seen_at
)
SELECT
  uid,
  'legacy-default',
  'PC',
  COALESCE(gpu, ''),
  COALESCE(cpu, ''),
  COALESCE(ram_gb, 0),
  COALESCE(created_at, datetime('now')),
  COALESCE(updated_at, datetime('now'))
FROM users
WHERE COALESCE(gpu, '') != ''
   OR COALESCE(cpu, '') != ''
   OR COALESCE(ram_gb, 0) > 0;
