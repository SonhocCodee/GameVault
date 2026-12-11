import type { ShopLook } from './shop.ts';
import type { CalendarGame } from './release-calendar.ts';

export interface CommunitySearchRequest {
  scope: "posts" | "players";
  query: string;
  sequence: number;
}
export interface PublicGame {
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl?: string | null;
  calendarRelease?: CalendarGame;
}
export interface CommunityConfigResponse {
  googleClientId: string | null;
  discordInviteUrl: string | null;
  discordWebhookConfigured: boolean;
  discordOAuthEnabled?: boolean;
}
export interface PendingInviteNotificationSummary {
  id: string;
  kind: "game_invite" | "stream_request";
  gameKey: string | null;
  gameTitle: string | null;
  nickname: string;
  createdAt: string;
}
export interface PublicProfile {
  uid: string;
  shopLook?: ShopLook;
  nickname: string;
  bio: string;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  avatarPreset?: string | null;
  bannerPreset?: string | null;
  bannerGameKey?: string | null;
  defaultAvatarUrl?: string | null;
  defaultBannerUrl?: string | null;
  shareLibrary: boolean;
  tutorialCompleted?: boolean;
  suspended?: boolean;
  isAdmin?: boolean;
  blocked?: boolean;
  isFollowing?: boolean;
  followersCount?: number;
  followingCount?: number;
  totalGames?: number;
  completedGames?: number;
  playedGames?: number;
  totalMinutes?: number;
  recordedMinutes?: number;
  games?: SharedLibraryGame[];
  discordId?: string | null;
  discordLinked?: boolean;
  discordLinkedAt?: string | null;
  discordInviteUrl?: string | null;
  discordOAuthEnabled?: boolean;
  pendingInviteNotification?: PendingInviteNotificationSummary | null;
}
export interface CommunityMeResponse extends PublicProfile {
  discordId: string | null;
  discordLinked: boolean;
  discordLinkedAt: string | null;
  discordInviteUrl: string | null;
  discordOAuthEnabled?: boolean;
  pendingInviteNotification: PendingInviteNotificationSummary | null;
}
export interface DiscordLinkRequest {
  discordId: string;
}
export interface DiscordLinkResponse {
  success: boolean;
  discordId: string | null;
  discordLinked: boolean;
  discordLinkedAt?: string | null;
}
export interface DiscordOAuthStartResponse {
  authorizeUrl: string;
  expiresAt: number;
}
export type DiscordWebhookStatus = "sent" | "not_configured" | "failed";
export interface DiscordLinkRequiredError {
  error: string;
  code: "DISCORD_LINK_REQUIRED";
  discordInviteUrl: string | null;
}
export interface NowPlayingInviteRequest {
  gameKey: string;
  title?: string;
  targetUids: string[];
  note?: string;
}
export interface NowPlayingInviteResponse {
  ok: boolean;
  invitedCount: number;
  targetUids: string[];
  discordSent: boolean;
  webhookStatus: DiscordWebhookStatus;
}
export interface NowPlayingStreamRequest {
  gameKey: string;
  title?: string;
  targetUids: string[];
  note?: string;
}
export interface NowPlayingStreamRequestResponse {
  ok: boolean;
  requestedCount: number;
  targetUids: string[];
  discordSent: boolean;
  webhookStatus: DiscordWebhookStatus;
}
export interface InviteSuggestedPlayer {
  uid: string;
  nickname: string;
  avatarUrl?: string | null;
  discordLinked: boolean;
  playtimeMinutes?: number;
  isPlaying?: boolean;
  playingGameTitle?: string | null;
}
export interface InviteSuggestionsResponse {
  gameKey: string | null;
  matchedPlayers: InviteSuggestedPlayer[];
  otherPlayers: InviteSuggestedPlayer[];
}
export interface SendCommunityInviteRequest {
  gameKey: string;
  title?: string;
  steamId?: number | null;
  coverUrl?: string | null;
  bannerUrl?: string | null;
  targetUids?: string[];
  broadcastAll?: boolean;
  note?: string;
}
export interface SendCommunityInviteResponse {
  ok: boolean;
  broadcastAll: boolean;
  invitedCount: number;
  targetUids: string[];
  discordSent: boolean;
  webhookStatus: DiscordWebhookStatus;
}
export interface SharedLibraryGame extends PublicGame {
  status: string;
  playtimeMinutes: number;
  recordedPlaytimeMinutes?: number;
  completedAt?: string | null;
  lastPlayed?: string | null;
  userScore?: number | null;
  bannerUrl?: string | null;
  localGameId?: number;
}
export interface PlayerRanking {
  uid: string;
  nickname: string;
  avatarUrl?: string | null;
  shopLook?: ShopLook;
  bio?: string;
  bannerUrl?: string | null;
  totalMinutes: number;
  recordedMinutes?: number;
  completedGames: number;
  totalGames: number;
  topGames?: SharedLibraryGame[];
}
export interface MonthlyPlayerRankings {
  month: string;
  currentMonth: string;
  firstMonth: string;
  timezone: string;
  state: "live" | "ended";
  updatedAt: string;
  items: PlayerRanking[];
  hasMore: boolean;
  nextOffset: number;
}
export interface GamePlayer {
  uid: string;
  nickname: string;
  avatarUrl?: string | null;
  shopLook?: ShopLook;
  status: string;
  playtimeMinutes: number | null;
  recordedPlaytimeMinutes?: number | null;
  performance: PerformanceReport | null;
}
export type PostKind =
  "photo" | "thought" | "question" | "completed" | "review";
export interface CommunityPost extends PublicGame {
  id: string;
  uid: string;
  shopLook?: ShopLook;
  nickname: string;
  avatarUrl?: string | null;
  kind: PostKind;
  body: string;
  spoiler: boolean;
  edited: boolean;
  createdAt: string;
  images: string[];
  likes: number;
  comments: number;
  liked: boolean;
  saved: boolean;
  reviewScore?: number | null;
  reviewDropped?: boolean;
  /** Latest shared library total for this author and game, not a posting-time snapshot. */
  playtimeMinutes?: number | null;
}
export interface CommunityComment {
  shopLook?: ShopLook;
  vipTier?: number | null;
  id: string;
  postId: string;
  parentId?: string | null;
  uid: string;
  nickname: string;
  avatarUrl?: string | null;
  body: string;
  createdAt: string;
}
export interface CommentHistory {
  id: string;
  postId: string;
  body: string;
  createdAt: string;
  gameTitle: string;
  spoiler: boolean;
}
export interface CommunityReview {
  id: string;
  uid: string;
  shopLook?: ShopLook;
  nickname: string;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  avatarPreset?: string | null;
  bannerPreset?: string | null;
  vipTier?: number | null;
  gameKey: string;
  score: number;
  review: string;
  spoiler: boolean;
  playtimeMinutes: number;
  dropped: boolean;
  updatedAt: string;
}
export interface SharedConfigFile {
  fileName: string;
  folderHint: string;
  adapter: string;
  content: string;
  size: number;
}
export interface GraphicsContext {
  width: number | null;
  height: number | null;
  preset: string;
  upscaling: string;
  frameGeneration: string;
  rayTracing: string;
  source: "manual" | "config" | "display" | "unknown";
  gameVersion?: string;
  details?: Record<string, string>;
  configFiles?: SharedConfigFile[];
}
export interface PerformanceReport extends PublicGame {
  id?: string;
  uid?: string;
  nickname?: string;
  avatarUrl?: string | null;
  shopLook?: ShopLook;
  completionStatus: "played" | "completed";
  cpu: string;
  gpu: string;
  ramGb: number;
  fpsAverage: number;
  fpsLow?: number | null;
  samples: number;
  graphics: GraphicsContext;
  source: "presentmon" | "manual";
  measuredAt: string;
  notes?: string;
}
export interface SteamRequirements extends PublicGame {
  description?: string | null;
  genres?: string[];
  developers?: string[];
  releaseDate?: string | null;
  comingSoon?: boolean;
  screenshots?: Array<{ thumbnail: string; full: string }>;
  fallbackCoverUrl?: string | null;
  source?: "steam" | "igdb" | null;
  minimum: string | null;
  recommended: string | null;
  sourceUrl: string | null;
  fetchedAt: string;
  available: boolean;
}
export interface GameRanking extends PublicGame {
  bannerUrl?: string | null;
  classification: "online" | "hybrid" | "offline" | "unknown";
  classificationSource?: string;
  classificationConfidence?: number;
  players: number;
  completedPlayers: number;
  totalMinutes: number;
  recordedMinutes?: number;
  averageScore: number | null;
  reviewCount: number;
}
export interface MonthlyGameRanking extends PublicGame {
  bannerUrl?: string | null;
  classification: "online" | "hybrid" | "offline" | "unknown";
  players: number;
  totalMinutes: number;
  averageScore: number | null;
  reviewCount: number;
  rankingScore: number | null;
}
export interface MonthlyRankings {
  month: string;
  currentMonth: string;
  firstMonth: string;
  timezone: string;
  state: "live" | "ended";
  updatedAt: string;
  scoring: { priorScore: number; priorWeight: number };
  online: MonthlyGameRanking[];
  singlePlayer: MonthlyGameRanking[];
  onlineCount: number;
  singlePlayerCount: number;
  unclassifiedCount: number;
}
export interface Page<T> {
  items: T[];
  hasMore: boolean;
  nextOffset: number;
}
export type CommunityNotificationKind =
  | "like"
  | "comment"
  | "new_post"
  | "game_invite"
  | "stream_request"
  | "game_release";
export interface CommunityNotification {
  id: string;
  postId: string;
  kind: CommunityNotificationKind;
  uid?: string;
  nickname: string;
  avatarUrl?: string | null;
  shopLook?: ShopLook;
  gameKey?: string | null;
  gameTitle?: string | null;
  steamId?: number | null;
  note?: string | null;
  read: boolean;
  createdAt: string;
}
export type CommunityNotificationItem = CommunityNotification;
export interface ModerationReport {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: string;
  createdAt: string;
  targetBody?: string;
  targetUid?: string;
  targetAuthor?: string;
  targetCreatedAt?: string | null;
  targetHidden?: boolean;
  reporterUid?: string;
  reporter?: string;
  openReports?: number;
}
export type CommunityRequest = <T>(
  path: string,
  method?: string,
  body?: unknown,
) => Promise<T>;
export interface CommunityAdapter {
  request: CommunityRequest;
  upload: (file: File) => Promise<{
    key: string;
  }>;
  publicBase: string;
  signIn: () => Promise<void>;
}
export interface ConfigCandidate {
  path: string;
  adapter: string;
  name: string;
  size: number;
  graphics: Partial<GraphicsContext>;
}
export interface PerformancePreview {
  game: PublicGame & {
    status: string;
  };
  context: GraphicsContext;
  reports: Array<
    PerformanceReport & {
      sessionId: number;
      snapshotAvailable: boolean;
    }
  >;
  candidates: ConfigCandidate[];
  supported: boolean;
}
export interface SteamTopGame {
  rank: number;
  steamRank: number;
  steamId: number;
  gameKey: string;
  title: string;
  coverUrl: string | null;
  currentPlayers: number;
  peakPlayers: number;
}
export interface SteamTopResponse {
  items: SteamTopGame[];
  offline?: SteamTopGame[];
  online?: SteamTopGame[];
  updatedAt: number;
}
