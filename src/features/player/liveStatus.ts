import type { Channel } from "../../domain/iptv";
import type { MpvPlayerState } from "./mpv";

export type LiveEmptyState =
  | {
      kind: "loading-source";
      title: string;
      description: string;
      canClearSearch: false;
    }
  | {
      kind: "no-source";
      title: string;
      description: string;
      canClearSearch: false;
    }
  | {
      kind: "no-visible-channels";
      title: string;
      description: string;
      canClearSearch: false;
    }
  | {
      kind: "search-miss";
      title: string;
      description: string;
      query: string;
      canClearSearch: true;
    }
  | {
      kind: "empty-favorites";
      title: string;
      description: string;
      canClearSearch: false;
    }
  | {
      kind: "empty-group";
      title: string;
      description: string;
      canClearSearch: false;
    };

export function resolveLiveEmptyState(params: {
  hasLoadedSource: boolean;
  isLoadingSource?: boolean;
  enabledChannelCount: number;
  matchingChannelCount: number;
  isFavoritesView: boolean;
  searchQuery: string;
  selectedGroupLabel: string | null;
}): LiveEmptyState | null {
  const {
    hasLoadedSource,
    isLoadingSource = false,
    enabledChannelCount,
    matchingChannelCount,
    isFavoritesView,
    searchQuery,
    selectedGroupLabel,
  } = params;

  if (matchingChannelCount > 0) return null;

  if (!hasLoadedSource) {
    if (isLoadingSource) {
      return {
        kind: "loading-source",
        title: "Loading saved source…",
        description: "Restoring your live TV guide from your saved provider.",
        canClearSearch: false,
      };
    }
    return {
      kind: "no-source",
      title: "No source loaded",
      description: "Load a source from Settings to build the live TV guide.",
      canClearSearch: false,
    };
  }

  if (enabledChannelCount === 0) {
    return {
      kind: "no-visible-channels",
      title: "No visible channels",
      description: "All groups are hidden or this source has no playable channels. Enable groups in Settings → Library.",
      canClearSearch: false,
    };
  }

  const trimmedQuery = searchQuery.trim();
  if (trimmedQuery.length > 0) {
    const restoreTarget = selectedGroupLabel ?? "the selected group";
    return {
      kind: "search-miss",
      title: `No matches for “${trimmedQuery}”`,
      description: `No enabled channels match “${trimmedQuery}”. Clear search to return to ${restoreTarget}.`,
      query: trimmedQuery,
      canClearSearch: true,
    };
  }

  if (isFavoritesView) {
    return {
      kind: "empty-favorites",
      title: "No favorite channels yet",
      description: "Use a channel’s menu button or right-click a channel row to add it to Favorites.",
      canClearSearch: false,
    };
  }

  return {
    kind: "empty-group",
    title: selectedGroupLabel ? `No channels in ${selectedGroupLabel}` : "No channels in this group",
    description: "Choose another group from the sidebar.",
    canClearSearch: false,
  };
}

export type LivePlaybackBadgeKind =
  | "playing"
  | "tuning"
  | "buffering"
  | "reconnecting"
  | "failed"
  | "stopped"
  | "selected"
  | "none";

export interface LivePlaybackPresentation {
  kind: LivePlaybackBadgeKind;
  label: string;
  /** True only when the channel is actively playing (never default, stopped, or failed). */
  isActuallyPlaying: boolean;
  /** ID of the channel actively playing, or null when nothing is playing. */
  playingChannelId: string | null;
  /** Channel displayed beside the mini-player (tuned channel if any, else selected preview). */
  channel: Channel | null;
}

export function resolveLivePlaybackPresentation(params: {
  player: Pick<
    MpvPlayerState,
    "playbackMode" | "idleActive" | "loading" | "buffering" | "error" | "initError" | "recovery" | "status"
  >;
  tunedChannel: Channel | null;
  selectedChannel: Channel | null;
}): LivePlaybackPresentation {
  const { player, tunedChannel, selectedChannel } = params;
  const channel = tunedChannel ?? selectedChannel;

  if (!channel) {
    return {
      kind: "none",
      label: "No channel selected",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel: null,
    };
  }

  // A default selection that the user has never tuned must never be labeled playing.
  if (!tunedChannel) {
    return {
      kind: "selected",
      label: "Selected",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel,
    };
  }

  if (
    channel.playabilityError ||
    player.initError !== null ||
    player.error !== null ||
    player.recovery.phase === "failed"
  ) {
    return {
      kind: "failed",
      label: "Playback failed",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel,
    };
  }

  if (player.playbackMode !== "live") {
    return {
      kind: "stopped",
      label: "Stopped",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel,
    };
  }

  if (player.recovery.phase === "waiting") {
    return {
      kind: "reconnecting",
      label: "Reconnecting",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel,
    };
  }

  if (player.idleActive) {
    return {
      kind: "stopped",
      label: "Stopped",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel,
    };
  }

  if (player.buffering) {
    return {
      kind: "buffering",
      label: "Buffering",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel,
    };
  }

  if (player.loading || player.recovery.phase === "loading") {
    return {
      kind: "tuning",
      label: "Tuning",
      isActuallyPlaying: false,
      playingChannelId: null,
      channel,
    };
  }

  if (player.recovery.phase === "playing") {
    return {
      kind: "playing",
      label: "Now playing",
      isActuallyPlaying: true,
      playingChannelId: channel.id,
      channel,
    };
  }

  return {
    kind: "stopped",
    label: "Stopped",
    isActuallyPlaying: false,
    playingChannelId: null,
    channel,
  };
}

export function filterNamedGroups<T>(
  groups: readonly T[],
  getName: (group: T) => string,
  rawFilter: string,
): T[] {
  const query = rawFilter.trim().toLocaleLowerCase();
  if (query.length === 0) return [...groups];
  return groups.filter((group) => getName(group).toLocaleLowerCase().includes(query));
}
