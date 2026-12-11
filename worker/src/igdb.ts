import type { Env } from './types.ts';

export const IGDB_API_URL = 'https://api.igdb.com/v4/games';

let cachedToken: { clientId: string; token: string; expiresAt: number } | null = null;

export async function getTwitchAccessToken(env: Env): Promise<{ clientId: string; token: string } | null> {
  const clientId = env.TWITCH_CLIENT_ID;
  if (!clientId || !env.TWITCH_CLIENT_SECRET) return null;
  if (cachedToken?.clientId === clientId && Date.now() < cachedToken.expiresAt) {
    return { clientId, token: cachedToken.token };
  }
  try {
    const url = `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(clientId)}` +
      `&client_secret=${encodeURIComponent(env.TWITCH_CLIENT_SECRET)}&grant_type=client_credentials`;
    const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const data = await response.json() as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    cachedToken = {
      clientId,
      token: data.access_token,
      expiresAt: Date.now() + Math.max(60, (data.expires_in || 3600) - 300) * 1000,
    };
    return { clientId, token: data.access_token };
  } catch {
    return null;
  }
}
