import type { RouteHandler, LeaderboardEntry, LeaderboardResponse } from '../types.ts';
import { authenticate } from '../auth.ts';
import { jsonResponse } from '../utils.ts';
import { visibleTo } from '../community-common.ts';
import {
  canonicalNonSteamGameKeySql,
  canonicalNonSteamGameTitleSql,
} from '../../../src/shared/game-identity.ts';

const steamTitleMatch = (titleExpr: string) =>
  `(SELECT CAST(g2.steam_id AS TEXT) FROM game_covers g2
    WHERE g2.steam_id>0 AND g2.steam_id<2147483647
      AND LOWER(TRIM(g2.title))=LOWER(TRIM(${titleExpr}))
    ORDER BY g2.steam_id ASC LIMIT 1)`;

const canonicalReviewKey = `CASE
  WHEN r.game_key GLOB 's_[0-9]*' THEN SUBSTR(r.game_key,3)
  WHEN r.game_key LIKE 't_%' OR r.game_key='2147483647'
    THEN COALESCE(${steamTitleMatch('r.game_title')},${canonicalNonSteamGameKeySql('r.game_key')})
  ELSE ${canonicalNonSteamGameKeySql('r.game_key')} END`;

export const handleLeaderboard: RouteHandler = async (request, env, ctx) => {
  const url = ctx.url;
  const limitParam = parseInt(url.searchParams.get('limit') || '50', 10);
  const offsetParam = parseInt(url.searchParams.get('offset') || '0', 10);

  const limit = isNaN(limitParam) || limitParam <= 0 ? 50 : Math.min(limitParam, 500);
  const offset = isNaN(offsetParam) || offsetParam < 0 ? 0 : offsetParam;

  // Optional authentication: if user is logged in, calculate myScore
  const authUser = await authenticate(request, env);
  const requestingUid = authUser?.uid || '';

  const totalStmt = await env.DB.prepare(
    `SELECT COUNT(DISTINCT ${canonicalReviewKey}) AS total FROM ratings r
     LEFT JOIN community_review_meta m ON m.uid=r.uid AND m.game_key=r.game_key
     LEFT JOIN community_profiles cp ON cp.uid=r.uid
     WHERE COALESCE(m.hidden,0)=0 AND COALESCE(cp.suspended,0)=0 AND ${visibleTo('r')}`
  ).bind(requestingUid,requestingUid).first<{ total: number }>();
  const total = totalStmt?.total ? Number(totalStmt.total) : 0;

  const entriesResult = await env.DB.prepare(
    `SELECT
       ${canonicalReviewKey} AS gameKey,
       MAX(${canonicalNonSteamGameTitleSql(canonicalReviewKey, 'r.game_title')}) AS gameTitle,
       MAX(r.cover_url) AS coverUrl,
       ROUND(AVG(r.score), 1) AS avgScore,
       COUNT(DISTINCT r.uid) AS reviewCount,
       ROUND(SUM(CASE WHEN r.dropped = 1 THEN 1.0 ELSE 0.0 END) / COUNT(*), 2) AS dropRate,
       SUM(r.playtime_minutes) AS totalPlaytimeMinutes,
        MAX(CASE WHEN r.uid = ? THEN r.score ELSE NULL END) AS myScore
      FROM ratings r
      LEFT JOIN community_review_meta m ON m.uid=r.uid AND m.game_key=r.game_key
      LEFT JOIN community_profiles cp ON cp.uid=r.uid
      WHERE COALESCE(m.hidden,0)=0 AND COALESCE(cp.suspended,0)=0 AND ${visibleTo('r')}
      GROUP BY ${canonicalReviewKey}
     ORDER BY reviewCount DESC, avgScore DESC
     LIMIT ? OFFSET ?`
  )
    .bind(requestingUid, requestingUid, requestingUid, limit, offset)
    .all<any>();

  const rows = entriesResult.results || [];
  const entries: LeaderboardEntry[] = rows.map((r: any) => ({
    gameKey: String(r.gameKey),
    gameTitle: String(r.gameTitle),
    coverUrl: r.coverUrl || null,
    avgScore: r.avgScore != null ? Number(r.avgScore) : 0,
    reviewCount: r.reviewCount != null ? Number(r.reviewCount) : 0,
    dropRate: r.dropRate != null ? Number(r.dropRate) : 0,
    totalPlaytimeMinutes: r.totalPlaytimeMinutes != null ? Number(r.totalPlaytimeMinutes) : 0,
    myScore: r.myScore != null ? Number(r.myScore) : null,
    guMatchScore: null,
  }));

  const response: LeaderboardResponse = {
    entries,
    total,
    limit,
    offset,
  };

  return jsonResponse(response);
};
