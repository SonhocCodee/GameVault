export interface PostUpdateScanPrompt {
  version: string;
}

const POST_UPDATE_SCAN_STORAGE_PREFIX = 'gv_post_update_scan_version:';

/**
 * Captures a sticky post-update scan trigger when the app just updated to a
 * new version, so local game discovery with review runs once after modals close.
 */
export function capturePostUpdateScanPrompt(
  info?: { justUpdated?: boolean; currentVersion?: string | null } | null
): PostUpdateScanPrompt | null {
  if (!info?.justUpdated) return null;
  const version = String(info.currentVersion || '').trim() || 'current';
  return { version };
}

export function getPostUpdateScanStorageKey(uid: string): string {
  return `${POST_UPDATE_SCAN_STORAGE_PREFIX}${uid}`;
}

export function shouldPromptScanPostUpdate(input: {
  loggedIn: boolean;
  uid?: string | null;
  onboardingChecked: boolean;
  loading: boolean;
  firstRunOpen: boolean;
  bugModalOpen: boolean;
  featureTourOpen: boolean;
  discordModalOpen: boolean;
  scanPreviewOpen: boolean;
  pendingPostUpdateScan: PostUpdateScanPrompt | null;
  completedVersionForUid?: string | null;
}): boolean {
  if (!input.loggedIn || !input.uid || !input.onboardingChecked || input.loading) return false;
  if (
    input.firstRunOpen ||
    input.bugModalOpen ||
    input.featureTourOpen ||
    input.discordModalOpen ||
    input.scanPreviewOpen
  ) {
    return false;
  }
  if (!input.pendingPostUpdateScan?.version) return false;
  if (input.completedVersionForUid === input.pendingPostUpdateScan.version) return false;
  return true;
}
