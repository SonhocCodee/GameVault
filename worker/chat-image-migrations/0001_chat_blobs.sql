-- Message membership is verified in CHAT_DB before fetching any bytes.
CREATE TABLE IF NOT EXISTS chat_image_blobs (
  sender TEXT NOT NULL,
  nonce TEXT NOT NULL,
  peer TEXT NOT NULL,
  expires INTEGER NOT NULL,
  data BLOB NOT NULL CHECK(length(data) <= 65536),
  PRIMARY KEY(sender, nonce)
);
CREATE INDEX IF NOT EXISTS chat_image_blobs_expiry ON chat_image_blobs(expires);

CREATE TRIGGER IF NOT EXISTS chat_image_blobs_capacity BEFORE INSERT ON chat_image_blobs
WHEN (SELECT COUNT(*) FROM chat_image_blobs) >= 2000
 AND NOT EXISTS (SELECT 1 FROM chat_image_blobs WHERE sender=NEW.sender AND nonce=NEW.nonce)
BEGIN
  SELECT RAISE(ABORT, 'chat image capacity');
END;
