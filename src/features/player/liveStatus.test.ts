import assert from "node:assert/strict";
import test from "node:test";
import type { Channel } from "../../domain/iptv.ts";
import {
  filterNamedGroups,
  resolveLiveEmptyState,
  resolveLivePlaybackPresentation,
} from "./liveStatus.ts";

const SKY_CHANNEL: Channel = {
  id: "ch-sky",
  name: "UK | SKY SPORTS MAIN EVENT HD",
  group: "UK | SPORTS",
  stream: null,
  originalStream: null,
  logo: null,
  tvgId: null,
  tvgName: null,
  isPlayable: true,
  playabilityError: null,
};

const IDLE_RECOVERY = {
  phase: "idle" as const,
  attempt: 0,
  maxAttempts: 0,
  message: null,
  lastError: null,
  retryAt: null,
};

test("Live TV empty states distinguish loading source, no source, no visible channels, search miss, and empty Favorites", () => {
  const loadingSource = resolveLiveEmptyState({
    hasLoadedSource: false,
    isLoadingSource: true,
    enabledChannelCount: 0,
    matchingChannelCount: 0,
    isFavoritesView: false,
    searchQuery: "",
    selectedGroupLabel: null,
  });
  assert.equal(loadingSource?.kind, "loading-source");
  assert.equal(loadingSource?.canClearSearch, false);

  const noSource = resolveLiveEmptyState({
    hasLoadedSource: false,
    enabledChannelCount: 0,
    matchingChannelCount: 0,
    isFavoritesView: false,
    searchQuery: "",
    selectedGroupLabel: null,
  });
  assert.equal(noSource?.kind, "no-source");
  assert.equal(noSource?.canClearSearch, false);

  const noVisible = resolveLiveEmptyState({
    hasLoadedSource: true,
    enabledChannelCount: 0,
    matchingChannelCount: 0,
    isFavoritesView: false,
    searchQuery: "",
    selectedGroupLabel: "All channels",
  });
  assert.equal(noVisible?.kind, "no-visible-channels");

  const searchMiss = resolveLiveEmptyState({
    hasLoadedSource: true,
    enabledChannelCount: 515,
    matchingChannelCount: 0,
    isFavoritesView: false,
    searchQuery: "zzznonexistent",
    selectedGroupLabel: "UK | FORMULA 1 PPV",
  });
  assert.equal(searchMiss?.kind, "search-miss");
  assert.equal(searchMiss?.canClearSearch, true);
  assert.ok(searchMiss?.title.includes("zzznonexistent"));
  assert.ok(searchMiss?.description.includes("UK | FORMULA 1 PPV"));

  const emptyFavorites = resolveLiveEmptyState({
    hasLoadedSource: true,
    enabledChannelCount: 515,
    matchingChannelCount: 0,
    isFavoritesView: true,
    searchQuery: "",
    selectedGroupLabel: "Favorites",
  });
  assert.equal(emptyFavorites?.kind, "empty-favorites");
  assert.equal(emptyFavorites?.canClearSearch, false);
});

test("default selection, stopped player, and failed tune are never labeled as playing", () => {
  const defaultSelected = resolveLivePlaybackPresentation({
    player: {
      playbackMode: null,
      idleActive: true,
      loading: false,
      buffering: false,
      error: null,
      initError: null,
      recovery: IDLE_RECOVERY,
      status: "Native player ready",
    },
    tunedChannel: null,
    selectedChannel: SKY_CHANNEL,
  });
  assert.equal(defaultSelected.kind, "selected");
  assert.equal(defaultSelected.isActuallyPlaying, false);
  assert.equal(defaultSelected.playingChannelId, null);

  const stopped = resolveLivePlaybackPresentation({
    player: {
      playbackMode: "live",
      idleActive: true,
      loading: false,
      buffering: false,
      error: null,
      initError: null,
      recovery: IDLE_RECOVERY,
      status: "Playback stopped",
    },
    tunedChannel: SKY_CHANNEL,
    selectedChannel: SKY_CHANNEL,
  });
  assert.equal(stopped.kind, "stopped");
  assert.equal(stopped.isActuallyPlaying, false);
  assert.equal(stopped.playingChannelId, null);

  const failed = resolveLivePlaybackPresentation({
    player: {
      playbackMode: "live",
      idleActive: true,
      loading: false,
      buffering: false,
      error: "The stream could not be opened.",
      initError: null,
      recovery: { ...IDLE_RECOVERY, phase: "failed" },
      status: "Playback error",
    },
    tunedChannel: SKY_CHANNEL,
    selectedChannel: SKY_CHANNEL,
  });
  assert.equal(failed.kind, "failed");
  assert.equal(failed.isActuallyPlaying, false);
  assert.equal(failed.playingChannelId, null);

  const playing = resolveLivePlaybackPresentation({
    player: {
      playbackMode: "live",
      idleActive: false,
      loading: false,
      buffering: false,
      error: null,
      initError: null,
      recovery: { ...IDLE_RECOVERY, phase: "playing" },
      status: "Playing live stream",
    },
    tunedChannel: SKY_CHANNEL,
    selectedChannel: SKY_CHANNEL,
  });
  assert.equal(playing.kind, "playing");
  assert.equal(playing.label, "Now playing");
  assert.equal(playing.isActuallyPlaying, true);
  assert.equal(playing.playingChannelId, SKY_CHANNEL.id);
});

test("group filtering handles large synthetic group lists locally", () => {
  const syntheticGroups = Array.from({ length: 450 }, (_, index) => ({
    id: String(index + 1),
    name: index === 312 ? "UK | FORMULA 1 PPV" : `Category ${index + 1}`,
  }));
  const matches = filterNamedGroups(syntheticGroups, (group) => group.name, "formula 1");
  assert.deepEqual(matches, [{ id: "313", name: "UK | FORMULA 1 PPV" }]);
  assert.equal(filterNamedGroups(syntheticGroups, (group) => group.name, "   ").length, 450);
});
