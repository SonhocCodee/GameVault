-- Rebalance daily community/like rewards and onboarding missions:
-- - Post/comment daily reward: 4 -> 8 coins (1 per day, shared between post/comment)
-- - Daily like reward: +4 coins (1 per day, non-self, non-suspended, account > 1 day)
-- - Onboarding: remove 'profile', increase 'community' (10 -> 12) and add 'like' (8)

DROP TRIGGER IF EXISTS shop_post_reward;
CREATE TRIGGER shop_post_reward AFTER INSERT ON community_posts
WHEN NEW.hidden = 0 AND NEW.kind <> 'review' AND trim(NEW.body) <> ''
  AND EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
  SELECT 'post:'||NEW.id, NEW.uid, date('now','+7 hours'), 'post', 8, NEW.id
  WHERE NOT EXISTS (
    SELECT 1 FROM shop_ledger WHERE uid=NEW.uid AND day=date('now','+7 hours') AND reason IN ('post','comment')
  );
END;

DROP TRIGGER IF EXISTS shop_like_reward;
CREATE TRIGGER shop_like_reward AFTER INSERT ON community_likes
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id,subject_id)
  SELECT 'like-given:'||NEW.uid||':'||p.id,
    NEW.uid, date('now','+7 hours'), 'like_given', 4, p.id, NEW.uid
  FROM community_posts p JOIN users u ON u.uid=NEW.uid
  WHERE p.id=NEW.post_id AND p.hidden=0 AND p.uid<>NEW.uid AND trim(p.body)<>''
    AND EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM shop_ledger WHERE uid=NEW.uid AND day=date('now','+7 hours') AND reason='like_given'
    )
    AND NOT EXISTS(SELECT 1 FROM shop_seen_likes WHERE actor_uid=NEW.uid AND post_id=NEW.post_id)
    AND NOT EXISTS(SELECT 1 FROM community_profiles cp WHERE cp.uid=NEW.uid AND cp.suspended=1)
    AND datetime(u.created_at)<=datetime('now','-1 day');
  INSERT OR IGNORE INTO shop_seen_likes(actor_uid,post_id) VALUES(NEW.uid,NEW.post_id);
END;

DROP TRIGGER IF EXISTS shop_first_contribution;
CREATE TRIGGER shop_first_contribution AFTER INSERT ON shop_ledger
WHEN NEW.reason IN ('post','comment')
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
  VALUES ('onboarding:'||NEW.uid||':community',NEW.uid,NEW.day,'onboarding',12,'community');
END;

CREATE TRIGGER IF NOT EXISTS shop_first_like AFTER INSERT ON shop_ledger
WHEN NEW.reason = 'like_given'
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
  VALUES ('onboarding:'||NEW.uid||':like',NEW.uid,NEW.day,'onboarding',8,'like');
END;
