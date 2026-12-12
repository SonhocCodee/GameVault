-- Allow coin earning (posts, comments, likes, play) to continue even when the shop storefront is closed (enabled = 0),
-- as long as the shop has been launched at least once (launched_at IS NOT NULL).
DROP TRIGGER IF EXISTS shop_post_reward;
CREATE TRIGGER shop_post_reward AFTER INSERT ON community_posts
WHEN NEW.hidden = 0 AND NEW.kind <> 'review' AND trim(NEW.body) <> ''
  AND EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
  SELECT 'post:'||NEW.id, NEW.uid, date('now','+7 hours'), 'post', 10, NEW.id
  WHERE NOT EXISTS (
    SELECT 1 FROM shop_ledger WHERE uid=NEW.uid AND day=date('now','+7 hours') AND reason='post'
  );
END;

DROP TRIGGER IF EXISTS shop_like_reward;
CREATE TRIGGER shop_like_reward AFTER INSERT ON community_likes
BEGIN
  INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id,subject_id)
  SELECT CASE side.n WHEN 1 THEN 'like-given:' ELSE 'like-received:' END || NEW.uid || ':' || p.id,
    CASE side.n WHEN 1 THEN NEW.uid ELSE p.uid END, date('now','+7 hours'),
    CASE side.n WHEN 1 THEN 'like_given' ELSE 'like_received' END,
    CASE side.n WHEN 1 THEN 1 ELSE 3 END, p.id, NEW.uid
  FROM community_posts p JOIN users u ON u.uid=NEW.uid
    CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2) side
  WHERE p.id=NEW.post_id AND p.hidden=0 AND p.uid<>NEW.uid AND trim(p.body)<>''
    AND EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM shop_seen_likes WHERE actor_uid=NEW.uid AND post_id=NEW.post_id)
    AND NOT EXISTS(SELECT 1 FROM community_profiles cp WHERE cp.uid=NEW.uid AND cp.suspended=1)
    AND datetime(u.created_at)<=datetime('now','-1 day');
  INSERT OR IGNORE INTO shop_seen_likes(actor_uid,post_id) VALUES(NEW.uid,NEW.post_id);
END;
