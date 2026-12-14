import { SHOP_REWARDS, type ShopState } from '../../src/shared/shop.ts';
import type { Env } from './types.ts';

const { playSteps, weeklySteps, hourSteps, daySteps, onboarding } = SHOP_REWARDS;
const activeSeconds = playSteps[0].minutes * 60;

// Evaluate the week of the actual game session, even when an offline upload
// crosses a Monday boundary. All dates have already been split at UTC+7.
const statsSql = `SELECT
  coalesce(sum(seconds),0) AS totalSeconds,
  count(*) FILTER (WHERE seconds>=${activeSeconds}) AS activeDays,
  count(*) FILTER (WHERE seconds>=${activeSeconds} AND day BETWEEN
    date(?, 'weekday 0','-6 days') AND date(?, 'weekday 0')) AS weeklyDays
  FROM shop_activity WHERE uid=?`;

export async function missionProgress(env: Env, uid: string, day: string): Promise<NonNullable<ShopState['missions']>> {
  const [stats, earned] = await Promise.all([
    env.DB.prepare(statsSql).bind(day, day, uid).first<{ totalSeconds: number; activeDays: number; weeklyDays: number }>(),
    env.DB.prepare("SELECT source_id FROM shop_ledger WHERE uid=? AND reason='onboarding'")
      .bind(uid).all<{ source_id: string }>(),
  ]);
  return {
    weeklyDays: stats?.weeklyDays ?? 0,
    totalMinutes: Math.floor((stats?.totalSeconds ?? 0) / 60),
    activeDays: stats?.activeDays ?? 0,
    onboarding: earned.results?.map(row => row.source_id) ?? [],
  };
}

// Recover one-off rewards from server-side state, including existing accounts
// that already synced their library or completed their public profile.
export function accountMissions(env: Env, uid: string, day: string) {
  return env.DB.prepare(`INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
    SELECT 'onboarding:'||?||':'||task,?,?,'onboarding',coins,task FROM (
      SELECT 'profile' AS task, ? AS coins WHERE EXISTS (
        SELECT 1 FROM community_profiles WHERE uid=? AND trim(bio)<>'' AND suspended=0)
      UNION ALL SELECT 'library',? WHERE EXISTS (
        SELECT 1 FROM user_library WHERE uid=? AND is_deleted=0)
      UNION ALL SELECT 'equip',? WHERE EXISTS (
        SELECT 1 FROM shop_equipped WHERE uid=?)
    )`).bind(uid, uid, day, onboarding.profile, uid, onboarding.library, uid, onboarding.equip, uid);
}

// The ledger's primary key makes threshold credits idempotent on retries.
// Reuse the four old play event IDs to avoid duplicate rewards on rollout day.
export function playMissions(env: Env, uid: string, day: string) {
  return [
    env.DB.prepare(`INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount)
      SELECT 'play:'||uid||':'||day||':'||(step.key+1),uid,day,'play',json_extract(step.value,'$.coins')
      FROM shop_activity CROSS JOIN json_each(?) step
      WHERE uid=? AND day=? AND seconds>=60*json_extract(step.value,'$.minutes')`)
      .bind(JSON.stringify(playSteps), uid, day),
    env.DB.prepare(`INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
      WITH stats AS (${statsSql}), earned AS (
        SELECT 'onboarding' AS reason,'play' AS task,? AS coins FROM stats WHERE activeDays>=1
        UNION ALL
        SELECT 'weekly',date(?, 'weekday 0','-6 days')||':'||json_extract(value,'$.days'),json_extract(value,'$.coins')
          FROM stats CROSS JOIN json_each(?) WHERE weeklyDays>=json_extract(value,'$.days')
        UNION ALL
        SELECT 'milestone','hours:'||json_extract(value,'$.hours'),json_extract(value,'$.coins')
          FROM stats CROSS JOIN json_each(?) WHERE totalSeconds>=3600*json_extract(value,'$.hours')
        UNION ALL
        SELECT 'milestone','days:'||json_extract(value,'$.days'),json_extract(value,'$.coins')
          FROM stats CROSS JOIN json_each(?) WHERE activeDays>=json_extract(value,'$.days')
      )
      SELECT reason||':'||?||':'||task,?,?,reason,coins,task FROM earned`)
      .bind(day, day, uid, onboarding.play, day, JSON.stringify(weeklySteps), JSON.stringify(hourSteps),
        JSON.stringify(daySteps), uid, uid, day),
  ];
}
