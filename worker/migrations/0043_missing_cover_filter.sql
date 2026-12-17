CREATE INDEX IF NOT EXISTS idx_missing_covers_updated ON game_covers(updated_at DESC)
WHERE cover_url IS NULL OR cover_url = '' OR banner_url IS NULL OR banner_url = '';
