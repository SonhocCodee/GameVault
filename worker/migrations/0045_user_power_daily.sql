-- Daily aggregated PC power telemetry per user & machine (1 row/machine/day)
CREATE TABLE IF NOT EXISTS user_power_daily (
  uid TEXT NOT NULL,
  machine_key TEXT NOT NULL,
  local_date TEXT NOT NULL,
  machine_name TEXT NOT NULL DEFAULT '',
  duration_seconds REAL NOT NULL DEFAULT 0,
  gaming_seconds REAL NOT NULL DEFAULT 0,
  idle_seconds REAL NOT NULL DEFAULT 0,
  vga_wh REAL NOT NULL DEFAULT 0,
  cpu_wh REAL NOT NULL DEFAULT 0,
  monitor_wh REAL NOT NULL DEFAULT 0,
  system_base_wh REAL NOT NULL DEFAULT 0,
  fan_led_wh REAL NOT NULL DEFAULT 0,
  psu_loss_wh REAL NOT NULL DEFAULT 0,
  total_wh REAL NOT NULL DEFAULT 0,
  gaming_wh REAL NOT NULL DEFAULT 0,
  idle_wh REAL NOT NULL DEFAULT 0,
  cost_vnd REAL NOT NULL DEFAULT 0,
  rate_vnd_per_kwh REAL NOT NULL DEFAULT 3000,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (uid, machine_key, local_date)
);
CREATE INDEX IF NOT EXISTS idx_user_power_daily_uid_date
  ON user_power_daily (uid, local_date DESC);
