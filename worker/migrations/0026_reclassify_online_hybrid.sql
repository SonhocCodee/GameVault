-- Cached rows were resolved before the online/hybrid rule change: any
-- single-player tag forced a title into offline, even when the same title also
-- ships online multiplayer. Permanent online worlds are now online, and a
-- single-player title with online multiplayer is hybrid. Rows are rewritten in
-- place so the boards do not wait for the 30-day metadata TTL.

UPDATE game_metadata SET classification='online',updated_at=datetime('now')
WHERE source IN ('steam','igdb') AND classification='offline'
  AND (
    (source='steam' AND EXISTS (
      SELECT 1 FROM json_each(evidence_json,'$.categories') WHERE value=20
    ))
    OR (source='igdb' AND EXISTS (
      SELECT 1 FROM json_each(evidence_json,'$.gameModes')
      WHERE value IN (5,6)
    ))
  );

UPDATE game_metadata SET classification='hybrid',updated_at=datetime('now')
WHERE source='steam' AND classification='offline'
  AND json_extract(evidence_json,'$.singlePlayer')=1
  AND EXISTS (
    SELECT 1 FROM json_each(evidence_json,'$.categories')
    WHERE value IN (36,38)
  );

UPDATE game_metadata SET classification='hybrid',updated_at=datetime('now')
WHERE source='igdb' AND classification='offline'
  AND EXISTS (
    SELECT 1 FROM json_each(evidence_json,'$.gameModes') WHERE value=1
  )
  AND EXISTS (
    SELECT 1 FROM json_each(evidence_json,'$.multiplayerModes')
    WHERE json_extract(value,'$.onlinecoop')=1
      OR json_extract(value,'$.onlinemax')>1
  );
