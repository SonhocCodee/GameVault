-- Keep the wallet and all previously earned items. Detailed windows expire after
-- 48 hours, but their union per local day remains available for achievements.
CREATE TABLE IF NOT EXISTS shop_activity (
  uid TEXT NOT NULL,
  day TEXT NOT NULL,
  seconds INTEGER NOT NULL CHECK (seconds BETWEEN 0 AND 86400),
  PRIMARY KEY (uid, day)
);

DROP TRIGGER IF EXISTS shop_like_reward;
DROP TRIGGER IF EXISTS shop_post_reward;
CREATE TRIGGER shop_post_reward AFTER INSERT ON community_posts
WHEN NEW.hidden = 0 AND NEW.kind <> 'review' AND trim(NEW.body) <> ''
  AND EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
  SELECT 'post:'||NEW.id, NEW.uid, date('now','+7 hours'), 'post', 4, NEW.id
  WHERE NOT EXISTS (
    SELECT 1 FROM shop_ledger WHERE uid=NEW.uid AND day=date('now','+7 hours') AND reason IN ('post','comment')
  );
END;

CREATE TRIGGER IF NOT EXISTS shop_first_contribution AFTER INSERT ON shop_ledger
WHEN NEW.reason IN ('post','comment')
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
  VALUES ('onboarding:'||NEW.uid||':community',NEW.uid,NEW.day,'onboarding',10,'community');
END;
