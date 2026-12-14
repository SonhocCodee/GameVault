CREATE TABLE shop_codes (
  uid TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE
);
CREATE TABLE shop_referral_devices (
  uid TEXT NOT NULL, device TEXT NOT NULL, PRIMARY KEY(uid,device)
);
CREATE INDEX shop_device_owners ON shop_referral_devices(device,uid);
CREATE TABLE shop_referrals (
  id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
  invitee TEXT PRIMARY KEY,
  inviter TEXT NOT NULL CHECK(inviter<>invitee),
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  expires INTEGER NOT NULL DEFAULT (unixepoch('now','+14 days')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','review','paid','rejected')),
  flag TEXT, reviewer TEXT, paid INTEGER
);
CREATE INDEX shop_inviter_history ON shop_referrals(inviter,created DESC);
CREATE INDEX shop_inviter_paid ON shop_referrals(inviter,paid);
CREATE INDEX shop_review_queue ON shop_referrals(status,created);
CREATE TABLE shop_referral_days (
  uid TEXT NOT NULL, day TEXT NOT NULL, seconds INTEGER NOT NULL,
  PRIMARY KEY(uid,day)
);

-- Both entries commit with the status transition or all three changes roll back.
CREATE TRIGGER shop_referral_payment AFTER UPDATE OF status ON shop_referrals
WHEN NEW.status='paid' AND OLD.status IN ('pending','review')
BEGIN
  INSERT INTO shop_ledger(event_id,uid,day,reason,amount,source_id) VALUES
    ('referral:inviter:'||NEW.id,NEW.inviter,date('now','+7 hours'),'referral_inviter',400,NEW.id),
    ('referral:invitee:'||NEW.id,NEW.invitee,date('now','+7 hours'),'referral_invitee',200,NEW.id);
END;
