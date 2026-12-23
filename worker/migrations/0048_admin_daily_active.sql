-- UTC+7 (Vietnam) daily active users (DAU) tracking.
-- Retention-safe: heartbeat updates never write unless the UTC+7 day changes or the user goes online.

CREATE TABLE IF NOT EXISTS admin_user_daily_active (
  day TEXT NOT NULL,
  uid TEXT NOT NULL,
  PRIMARY KEY (day, uid)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS admin_daily_active_stats (
  day TEXT PRIMARY KEY NOT NULL,
  active_users INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- Seed once when the DAU pair table is empty.
INSERT OR IGNORE INTO admin_user_daily_active(day, uid)
SELECT date(last_active_at, '+7 hours'), uid FROM users
WHERE NOT EXISTS (SELECT 1 FROM admin_user_daily_active)
  AND last_active_at IS NOT NULL
  AND date(last_active_at, '+7 hours') IS NOT NULL;

-- Seed aggregated stats once when the stats table is empty.
INSERT INTO admin_daily_active_stats(day, active_users)
SELECT day, COUNT(*) FROM admin_user_daily_active
WHERE NOT EXISTS (SELECT 1 FROM admin_daily_active_stats)
GROUP BY day;

CREATE TRIGGER IF NOT EXISTS admin_dau_row_inserted AFTER INSERT ON admin_user_daily_active BEGIN
  INSERT INTO admin_daily_active_stats(day, active_users) VALUES (NEW.day, 1)
  ON CONFLICT(day) DO UPDATE SET active_users = active_users + 1;
END;

CREATE TRIGGER IF NOT EXISTS admin_dau_user_insert AFTER INSERT ON users
WHEN NEW.is_online = 1 AND NEW.last_active_at IS NOT NULL AND date(NEW.last_active_at, '+7 hours') IS NOT NULL BEGIN
  INSERT OR IGNORE INTO admin_user_daily_active(day, uid) VALUES (date(NEW.last_active_at, '+7 hours'), NEW.uid);
END;

CREATE TRIGGER IF NOT EXISTS admin_dau_user_active AFTER UPDATE OF last_active_at, is_online ON users
WHEN NEW.is_online = 1 AND NEW.last_active_at IS NOT NULL AND date(NEW.last_active_at, '+7 hours') IS NOT NULL
  AND (OLD.last_active_at IS NULL OR OLD.is_online IS NOT 1 OR date(NEW.last_active_at, '+7 hours') != date(OLD.last_active_at, '+7 hours')) BEGIN
  INSERT OR IGNORE INTO admin_user_daily_active(day, uid) VALUES (date(NEW.last_active_at, '+7 hours'), NEW.uid);
END;
