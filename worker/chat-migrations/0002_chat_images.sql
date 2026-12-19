CREATE TABLE IF NOT EXISTS chat_images (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  data BLOB NOT NULL CHECK(length(data) <= 65536)
);
CREATE INDEX IF NOT EXISTS chat_images_expiry ON chat_images(expires);

-- Bound temporary storage to 125 MiB even during concurrent uploads.
CREATE TRIGGER IF NOT EXISTS chat_images_capacity BEFORE INSERT ON chat_images
WHEN (SELECT COUNT(*) FROM chat_images) >= 2000
BEGIN
  SELECT RAISE(ABORT, 'chat image capacity');
END;
