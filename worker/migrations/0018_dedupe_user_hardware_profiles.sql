-- Reconcile old installation/configuration aliases only when their owner and
-- hardware identify an unambiguous machine. Distinct stable IDs or concrete
-- hostnames are deliberately retained, even when their hardware is identical.
-- This migration is rerunnable and preserves the full first/last-seen range.

WITH normalized AS (
  SELECT *,
    LOWER(TRIM(cpu)) AS cpu_key,
    LOWER(TRIM(gpu)) AS gpu_key,
    CASE WHEN LOWER(TRIM(machine_name)) IN ('', 'pc')
      THEN '' ELSE LOWER(TRIM(machine_name)) END AS hostname_key,
    CASE WHEN machine_key NOT GLOB 'pc-*'
      AND machine_key NOT GLOB 'hw-*' AND machine_key != 'legacy-default'
      THEN 1 ELSE 0 END AS stable_key,
    CASE
      WHEN machine_key NOT GLOB 'pc-*' AND machine_key NOT GLOB 'hw-*'
        AND machine_key != 'legacy-default' THEN 0
      WHEN machine_key GLOB 'pc-*' AND LOWER(TRIM(machine_name)) NOT IN ('', 'pc') THEN 1
      WHEN machine_key GLOB 'pc-*' THEN 2
      WHEN machine_key GLOB 'hw-*' THEN 3
      ELSE 4
    END AS identity_priority
  FROM user_hardware_profiles
), unambiguous AS (
  SELECT uid, cpu_key, gpu_key, ram_gb
  FROM normalized
  GROUP BY uid, cpu_key, gpu_key, ram_gb
  HAVING COUNT(DISTINCT CASE WHEN stable_key = 1 THEN machine_key END) <= 1
     AND COUNT(DISTINCT NULLIF(hostname_key, '')) <= 1
), ranked AS (
  SELECT n.uid, n.machine_key,
    ROW_NUMBER() OVER identity_group AS identity_rank,
    MIN(NULLIF(n.first_seen_at, '')) OVER hardware_group AS first_seen,
    MAX(NULLIF(n.last_seen_at, '')) OVER hardware_group AS last_seen,
    MAX(CASE WHEN n.hostname_key != '' THEN TRIM(n.machine_name) ELSE '' END)
      OVER hardware_group AS concrete_name
  FROM normalized n
  INNER JOIN unambiguous u ON u.uid = n.uid AND u.cpu_key = n.cpu_key
    AND u.gpu_key = n.gpu_key AND u.ram_gb = n.ram_gb
  WINDOW hardware_group AS (PARTITION BY n.uid, n.cpu_key, n.gpu_key, n.ram_gb),
    identity_group AS (hardware_group ORDER BY n.identity_priority, n.last_seen_at DESC, n.machine_key)
)
UPDATE user_hardware_profiles AS profile
SET first_seen_at = COALESCE((SELECT first_seen FROM ranked
      WHERE uid = profile.uid AND machine_key = profile.machine_key), first_seen_at),
    last_seen_at = COALESCE((SELECT last_seen FROM ranked
      WHERE uid = profile.uid AND machine_key = profile.machine_key), last_seen_at),
    machine_name = CASE WHEN LOWER(TRIM(machine_name)) IN ('', 'pc') THEN
      COALESCE(NULLIF((SELECT concrete_name FROM ranked
        WHERE uid = profile.uid AND machine_key = profile.machine_key), ''), machine_name)
      ELSE machine_name END
WHERE EXISTS (SELECT 1 FROM ranked
  WHERE uid = profile.uid AND machine_key = profile.machine_key AND identity_rank = 1);

WITH normalized AS (
  SELECT *,
    LOWER(TRIM(cpu)) AS cpu_key,
    LOWER(TRIM(gpu)) AS gpu_key,
    CASE WHEN LOWER(TRIM(machine_name)) IN ('', 'pc')
      THEN '' ELSE LOWER(TRIM(machine_name)) END AS hostname_key,
    CASE WHEN machine_key NOT GLOB 'pc-*'
      AND machine_key NOT GLOB 'hw-*' AND machine_key != 'legacy-default'
      THEN 1 ELSE 0 END AS stable_key,
    CASE
      WHEN machine_key NOT GLOB 'pc-*' AND machine_key NOT GLOB 'hw-*'
        AND machine_key != 'legacy-default' THEN 0
      WHEN machine_key GLOB 'pc-*' AND LOWER(TRIM(machine_name)) NOT IN ('', 'pc') THEN 1
      WHEN machine_key GLOB 'pc-*' THEN 2
      WHEN machine_key GLOB 'hw-*' THEN 3
      ELSE 4
    END AS identity_priority
  FROM user_hardware_profiles
), unambiguous AS (
  SELECT uid, cpu_key, gpu_key, ram_gb
  FROM normalized
  GROUP BY uid, cpu_key, gpu_key, ram_gb
  HAVING COUNT(DISTINCT CASE WHEN stable_key = 1 THEN machine_key END) <= 1
     AND COUNT(DISTINCT NULLIF(hostname_key, '')) <= 1
), ranked AS (
  SELECT n.uid, n.machine_key,
    ROW_NUMBER() OVER (PARTITION BY n.uid, n.cpu_key, n.gpu_key, n.ram_gb
      ORDER BY n.identity_priority, n.last_seen_at DESC, n.machine_key) AS identity_rank
  FROM normalized n
  INNER JOIN unambiguous u ON u.uid = n.uid AND u.cpu_key = n.cpu_key
    AND u.gpu_key = n.gpu_key AND u.ram_gb = n.ram_gb
)
DELETE FROM user_hardware_profiles AS profile
WHERE EXISTS (SELECT 1 FROM ranked
  WHERE uid = profile.uid AND machine_key = profile.machine_key AND identity_rank > 1);
