-- Rebalance daily quests to 40 coins/day max:
-- - Post reward is now handled by insertShopPost in worker (10 coins/day, requires image or >= 30 chars)
-- - Comment & like_given each grant 2 coins, capped at 10 coins/day combined

DROP TRIGGER IF EXISTS shop_post_reward;

DROP TRIGGER IF EXISTS shop_like_reward;
CREATE TRIGGER shop_like_reward AFTER INSERT ON community_likes
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id,subject_id)
  SELECT 'like-given:'||NEW.uid||':'||p.id,
    NEW.uid, date('now','+7 hours'), 'like_given', 2, p.id, NEW.uid
  FROM community_posts p JOIN users u ON u.uid=NEW.uid
  WHERE p.id=NEW.post_id AND p.hidden=0 AND p.uid<>NEW.uid AND trim(p.body)<>''
    AND EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
    AND (SELECT coalesce(sum(amount),0) FROM shop_ledger
         WHERE uid=NEW.uid AND day=date('now','+7 hours') AND reason IN ('comment','like_given')) + 2 <= 10
    AND NOT EXISTS(SELECT 1 FROM shop_seen_likes WHERE actor_uid=NEW.uid AND post_id=NEW.post_id)
    AND NOT EXISTS(SELECT 1 FROM community_profiles cp WHERE cp.uid=NEW.uid AND cp.suspended=1)
    AND datetime(u.created_at)<=datetime('now','-1 day');
  INSERT OR IGNORE INTO shop_seen_likes(actor_uid,post_id) VALUES(NEW.uid,NEW.post_id);
END;
