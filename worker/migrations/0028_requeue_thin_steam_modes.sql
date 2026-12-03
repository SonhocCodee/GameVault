-- Steam only tags "Online PvP"/"Online Co-op" for titles wired into Steam
-- networking, so older multiplayer games such as Call of Duty 4 or the first
-- Space Marine list a bare "Multi-player" category and were cached as offline.
-- Expiring the fetched_at lets the resolver merge the IGDB modes for these
-- rows; classifications stay untouched until the merged result is written.

UPDATE game_metadata SET fetched_at=datetime('now','-31 days')
WHERE source='steam' AND classification='offline'
  AND EXISTS (
    SELECT 1 FROM json_each(evidence_json,'$.categories')
    WHERE value IN (1,9,49)
  )
  AND NOT EXISTS (
    SELECT 1 FROM json_each(evidence_json,'$.categories')
    WHERE value IN (20,36,38)
  );
