CREATE TABLE IF NOT EXISTS shop_config (
  id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 0, launched_at TEXT
);
INSERT OR IGNORE INTO shop_config(id) VALUES (1);

CREATE TABLE IF NOT EXISTS shop_ledger (
  event_id TEXT PRIMARY KEY, uid TEXT NOT NULL, day TEXT NOT NULL,
  reason TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount <> 0),
  source_id TEXT, item_id TEXT, subject_id TEXT, subject_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_shop_ledger_uid_day ON shop_ledger(uid, day, reason);
CREATE INDEX IF NOT EXISTS idx_shop_ledger_history ON shop_ledger(uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shop_ledger_source ON shop_ledger(source_id, reason);

CREATE TABLE IF NOT EXISTS shop_owned (
  uid TEXT NOT NULL, item_id TEXT NOT NULL, first_equipped_at TEXT, PRIMARY KEY(uid, item_id)
);
CREATE TABLE IF NOT EXISTS shop_equipped (
  uid TEXT NOT NULL, slot TEXT NOT NULL CHECK(slot IN ('avatar','frame','banner','name')),
  item_id TEXT NOT NULL, PRIMARY KEY(uid, slot)
);
CREATE TABLE IF NOT EXISTS shop_play_windows (
  uid TEXT NOT NULL, day TEXT NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL,
  PRIMARY KEY(uid, day, starts, ends)
);
CREATE INDEX IF NOT EXISTS idx_shop_play_day ON shop_play_windows(day);

CREATE TABLE IF NOT EXISTS shop_seen_likes (
  actor_uid TEXT NOT NULL, post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
  PRIMARY KEY(actor_uid,post_id)
);
INSERT OR IGNORE INTO shop_seen_likes(actor_uid,post_id) SELECT uid,post_id FROM community_likes;

CREATE TRIGGER IF NOT EXISTS shop_grant_purchase AFTER INSERT ON shop_ledger
WHEN NEW.reason = 'purchase'
BEGIN
  INSERT INTO shop_owned(uid,item_id) VALUES(NEW.uid,NEW.item_id);
END;

CREATE TRIGGER IF NOT EXISTS shop_first_equipment AFTER INSERT ON shop_equipped
BEGIN
  UPDATE shop_owned SET first_equipped_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE uid=NEW.uid AND item_id=NEW.item_id AND first_equipped_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS shop_first_equipment_change AFTER UPDATE OF item_id ON shop_equipped
BEGIN
  UPDATE shop_owned SET first_equipped_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE uid=NEW.uid AND item_id=NEW.item_id AND first_equipped_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS shop_post_reward AFTER INSERT ON community_posts
WHEN NEW.hidden = 0 AND NEW.kind <> 'review' AND trim(NEW.body) <> ''
  AND EXISTS (SELECT 1 FROM shop_config WHERE enabled=1)
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
  SELECT 'post:'||NEW.id, NEW.uid, date('now','+7 hours'), 'post', 10, NEW.id
  WHERE NOT EXISTS (
    SELECT 1 FROM shop_ledger WHERE uid=NEW.uid AND day=date('now','+7 hours') AND reason='post'
  );
END;

CREATE TRIGGER IF NOT EXISTS shop_like_reward AFTER INSERT ON community_likes
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id,subject_id)
  SELECT CASE side.n WHEN 1 THEN 'like-given:' ELSE 'like-received:' END || NEW.uid || ':' || p.id,
    CASE side.n WHEN 1 THEN NEW.uid ELSE p.uid END, date('now','+7 hours'),
    CASE side.n WHEN 1 THEN 'like_given' ELSE 'like_received' END,
    CASE side.n WHEN 1 THEN 1 ELSE 3 END, p.id, NEW.uid
  FROM community_posts p JOIN users u ON u.uid=NEW.uid
    CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2) side
  WHERE p.id=NEW.post_id AND p.hidden=0 AND p.uid<>NEW.uid AND trim(p.body)<>''
    AND EXISTS (SELECT 1 FROM shop_config WHERE enabled=1)
    AND NOT EXISTS(SELECT 1 FROM shop_seen_likes WHERE actor_uid=NEW.uid AND post_id=NEW.post_id)
    AND NOT EXISTS(SELECT 1 FROM community_profiles cp WHERE cp.uid=NEW.uid AND cp.suspended=1)
    AND datetime(u.created_at)<=datetime('now','-1 day');
  INSERT OR IGNORE INTO shop_seen_likes(actor_uid,post_id) VALUES(NEW.uid,NEW.post_id);
END;
