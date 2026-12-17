CREATE TABLE IF NOT EXISTS admin_user_growth (
  day TEXT PRIMARY KEY NOT NULL,
  added INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- Seed once. Replaying the schema must preserve subsequent deletions.
INSERT INTO admin_user_growth(day, added)
SELECT date(created_at, '+7 hours'), COUNT(*) FROM users
WHERE NOT EXISTS (SELECT 1 FROM admin_user_growth)
  AND date(created_at, '+7 hours') IS NOT NULL
GROUP BY 1;

CREATE TRIGGER IF NOT EXISTS admin_growth_insert AFTER INSERT ON users BEGIN
  INSERT INTO admin_user_growth(day, added)
  VALUES (COALESCE(date(NEW.created_at, '+7 hours'), date('now', '+7 hours')), 1)
  ON CONFLICT(day) DO UPDATE SET added = added + 1;
END;
CREATE TRIGGER IF NOT EXISTS admin_growth_delete AFTER DELETE ON users BEGIN
  INSERT INTO admin_user_growth(day, removed) VALUES (date('now', '+7 hours'), 1)
  ON CONFLICT(day) DO UPDATE SET removed = removed + 1;
END;
