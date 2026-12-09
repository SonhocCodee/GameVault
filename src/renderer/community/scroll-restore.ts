export interface CommunityRouteLike {
  game?: unknown;
  post?: unknown;
  profile?: unknown;
}

export interface ScrollTransitionResult {
  savedScrollY: number | null;
  action: "scroll-top" | "restore" | "none";
  restoreY: number | null;
}

export function hasCommunityRoute(route: CommunityRouteLike): boolean {
  return Boolean(route.game || route.post || route.profile);
}

export function resolveRouteScrollTransition({
  fromRoute,
  toRoute,
  savedScrollY,
  currentScrollY,
  resetScroll = false,
}: {
  fromRoute: CommunityRouteLike;
  toRoute: CommunityRouteLike;
  savedScrollY: number | null;
  currentScrollY: number;
  resetScroll?: boolean;
}): ScrollTransitionResult {
  if (resetScroll) {
    return {
      savedScrollY: null,
      action: "scroll-top",
      restoreY: null,
    };
  }

  const fromDetail = hasCommunityRoute(fromRoute);
  const toDetail = hasCommunityRoute(toRoute);

  if (!fromDetail && toDetail) {
    return {
      savedScrollY: Math.max(0, currentScrollY),
      action: "scroll-top",
      restoreY: null,
    };
  }

  if (fromDetail && toDetail) {
    return {
      savedScrollY,
      action: "scroll-top",
      restoreY: null,
    };
  }

  if (fromDetail && !toDetail) {
    if (savedScrollY !== null) {
      return {
        savedScrollY: null,
        action: "restore",
        restoreY: savedScrollY,
      };
    }
    return {
      savedScrollY: null,
      action: "scroll-top",
      restoreY: null,
    };
  }

  return {
    savedScrollY: null,
    action: "none",
    restoreY: null,
  };
}
