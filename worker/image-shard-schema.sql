-- Dedicated Cloudflare D1 Image Shard Schema
-- Stores binary BLOBs separately from the primary relational database (`game-vault-d1`).

CREATE TABLE IF NOT EXISTS image_store (
    key TEXT PRIMARY KEY NOT NULL,
    mime_type TEXT NOT NULL,
    data BLOB NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS community_image_blobs (
    key TEXT PRIMARY KEY NOT NULL,
    mime_type TEXT NOT NULL,
    data BLOB NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shard_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    total_bytes INTEGER NOT NULL DEFAULT 0,
    image_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO shard_meta (id, total_bytes, image_count) VALUES (1, 0, 0);

-- Keep shard_meta synchronized without full-table SUM(length(data)) scans.
-- Note: Writes must use `ON CONFLICT(key) DO UPDATE` rather than `INSERT OR REPLACE`
-- so SQLite triggers account for updates accurately.

CREATE TRIGGER IF NOT EXISTS trg_image_store_insert
AFTER INSERT ON image_store
BEGIN
    UPDATE shard_meta
    SET total_bytes = MAX(0, total_bytes + LENGTH(NEW.data)),
        image_count = MAX(0, image_count + 1),
        updated_at = datetime('now')
    WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_image_store_update
AFTER UPDATE OF data ON image_store
BEGIN
    UPDATE shard_meta
    SET total_bytes = MAX(0, total_bytes + LENGTH(NEW.data) - LENGTH(OLD.data)),
        updated_at = datetime('now')
    WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_image_store_delete
AFTER DELETE ON image_store
BEGIN
    UPDATE shard_meta
    SET total_bytes = MAX(0, total_bytes - LENGTH(OLD.data)),
        image_count = MAX(0, image_count - 1),
        updated_at = datetime('now')
    WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_comm_blobs_insert
AFTER INSERT ON community_image_blobs
BEGIN
    UPDATE shard_meta
    SET total_bytes = MAX(0, total_bytes + LENGTH(NEW.data)),
        image_count = MAX(0, image_count + 1),
        updated_at = datetime('now')
    WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_comm_blobs_update
AFTER UPDATE OF data ON community_image_blobs
BEGIN
    UPDATE shard_meta
    SET total_bytes = MAX(0, total_bytes + LENGTH(NEW.data) - LENGTH(OLD.data)),
        updated_at = datetime('now')
    WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_comm_blobs_delete
AFTER DELETE ON community_image_blobs
BEGIN
    UPDATE shard_meta
    SET total_bytes = MAX(0, total_bytes - LENGTH(OLD.data)),
        image_count = MAX(0, image_count - 1),
        updated_at = datetime('now')
    WHERE id = 1;
END;
