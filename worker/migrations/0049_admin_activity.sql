-- Reuse existing sync traffic. Only a new (day, uid) fires the 0048 counter.
CREATE TRIGGER IF NOT EXISTS admin_dau_power_insert AFTER INSERT ON user_power_daily
WHEN NEW.duration_seconds > 0 AND date(NEW.local_date) = NEW.local_date
 AND NEW.local_date BETWEEN '2000-01-01' AND date('now','+7 hours')
BEGIN
  INSERT INTO admin_user_daily_active(day, uid) VALUES (NEW.local_date, NEW.uid)
  ON CONFLICT(day, uid) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS admin_dau_power_started AFTER UPDATE OF duration_seconds ON user_power_daily
WHEN OLD.duration_seconds = 0 AND NEW.duration_seconds > 0 AND date(NEW.local_date) = NEW.local_date
 AND NEW.local_date BETWEEN '2000-01-01' AND date('now','+7 hours')
BEGIN
  INSERT INTO admin_user_daily_active(day, uid) VALUES (NEW.local_date, NEW.uid)
  ON CONFLICT(day, uid) DO NOTHING;
END;

-- Tracker stamps are UTC. The PowerShell watcher stores local wall time.
-- Exclude imported libraries and manual edits. Count the observed start and
-- last day, without inventing activity between disconnected timestamps.
CREATE TRIGGER IF NOT EXISTS admin_dau_session_insert AFTER INSERT ON user_sessions
WHEN NEW.source IN ('tracker','ptwatch') AND NEW.duration_minutes > 0
BEGIN
  INSERT INTO admin_user_daily_active(day, uid)
  SELECT day, NEW.uid FROM (
    SELECT date(NEW.start_time, CASE NEW.source WHEN 'tracker' THEN '+7 hours' ELSE '+0 hours' END) AS day
    UNION
    SELECT date(NEW.end_time, CASE NEW.source WHEN 'tracker' THEN '+7 hours' ELSE '+0 hours' END)
  ) WHERE day BETWEEN '2000-01-01' AND date('now','+7 hours')
  ON CONFLICT(day, uid) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS admin_dau_session_end AFTER UPDATE OF end_time, duration_minutes ON user_sessions
WHEN NEW.source IN ('tracker','ptwatch') AND NEW.duration_minutes > 0
 AND (OLD.duration_minutes = 0 OR date(NEW.end_time, CASE NEW.source WHEN 'tracker' THEN '+7 hours' ELSE '+0 hours' END)
 IS NOT date(COALESCE(OLD.end_time,OLD.start_time), CASE NEW.source WHEN 'tracker' THEN '+7 hours' ELSE '+0 hours' END))
BEGIN
  INSERT INTO admin_user_daily_active(day, uid)
  SELECT day, NEW.uid FROM (
    SELECT date(NEW.start_time, CASE NEW.source WHEN 'tracker' THEN '+7 hours' ELSE '+0 hours' END) AS day WHERE OLD.duration_minutes = 0
    UNION
    SELECT date(NEW.end_time, CASE NEW.source WHEN 'tracker' THEN '+7 hours' ELSE '+0 hours' END)
  ) WHERE day BETWEEN '2000-01-01' AND date('now','+7 hours')
  ON CONFLICT(day, uid) DO NOTHING;
END;

-- One-time reconciliation. The primary key makes retries safe.
WITH evidence(day, uid) AS (
  SELECT local_date, uid FROM user_power_daily WHERE duration_seconds > 0 AND date(local_date) = local_date
  UNION ALL
  SELECT date(CASE edge WHEN 0 THEN start_time ELSE end_time END,
              CASE source WHEN 'tracker' THEN '+7 hours' ELSE '+0 hours' END), uid
  FROM user_sessions CROSS JOIN (SELECT 0 AS edge UNION ALL SELECT 1)
  WHERE source IN ('tracker','ptwatch') AND duration_minutes > 0
)
INSERT INTO admin_user_daily_active(day, uid)
SELECT day, uid FROM evidence
WHERE day BETWEEN '2000-01-01' AND date('now','+7 hours')
ON CONFLICT(day, uid) DO NOTHING;
