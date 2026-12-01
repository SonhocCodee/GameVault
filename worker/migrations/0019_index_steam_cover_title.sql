-- Look up Steam aliases by normalized title and pick the lowest matching ID.
CREATE INDEX IF NOT EXISTS idx_game_covers_normalized_title_steam
    ON game_covers(LOWER(TRIM(title)), steam_id)
    WHERE steam_id > 0 AND steam_id < 2147483647;
