export interface CommunityPostCreated {
  type: "post-created";
  postId: string;
  sequence: number;
}

export const COMMUNITY_LIVE_PATH = "/api/community/live";
export const COMMUNITY_LIVE_REPLAY_LIMIT = 30;
export const COMMUNITY_POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
