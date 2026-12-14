-- Re-open the GameVault Shop storefront so players can browse and purchase items.
UPDATE shop_config
SET enabled = 1,
    launched_at = COALESCE(launched_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
WHERE id = 1;
