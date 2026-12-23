-- An outer users UPSERT can override INSERT OR IGNORE inside a trigger.
-- Explicitly resolve the day/account conflict without aborting presence.
DROP TRIGGER IF EXISTS admin_dau_user_insert;
DROP TRIGGER IF EXISTS admin_dau_user_active;

CREATE TRIGGER admin_dau_user_insert AFTER INSERT ON users
WHEN NEW.is_online = 1 AND date(NEW.last_active_at, '+7 hours') IS NOT NULL
BEGIN
  INSERT INTO admin_user_daily_active(day, uid) VALUES (date(NEW.last_active_at, '+7 hours'), NEW.uid)
  ON CONFLICT(day, uid) DO NOTHING;
END;

CREATE TRIGGER admin_dau_user_active AFTER UPDATE OF last_active_at, is_online ON users
WHEN NEW.is_online = 1 AND date(NEW.last_active_at, '+7 hours') IS NOT NULL
 AND (OLD.is_online IS NOT 1 OR date(NEW.last_active_at, '+7 hours') IS NOT date(OLD.last_active_at, '+7 hours'))
BEGIN
  INSERT INTO admin_user_daily_active(day, uid) VALUES (date(NEW.last_active_at, '+7 hours'), NEW.uid)
  ON CONFLICT(day, uid) DO NOTHING;
END;
