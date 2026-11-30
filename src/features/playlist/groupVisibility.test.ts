import assert from "node:assert/strict";
import test from "node:test";
import type { Channel, PlaylistImport } from "../../domain/iptv";
import type { SourceLibraryIndex } from "../../domain/sourceProfiles";
import {
  getGroupVisibilityKey,
  getLegacyPlaylistPreferenceKey,
  getLocalPlaylistPreferenceKey,
  migrateHiddenGroupsStore,
  removeHiddenGroupsForSource,
  resolveHiddenGroups,
  updateHiddenGroupsForKey,
} from "./groupVisibility.ts";

function makeChannel(index: number, group: string): Channel {
  return {
    id: `ch-${index}`,
    name: `Channel ${index}`,
    group,
    stream: null,
    originalStream: null,
    isPlayable: true,
    playabilityError: null,
    logo: null,
    tvgId: null,
    tvgName: null,
  };
}

function makePlaylist(
  name: string,
  groups: string[],
  channelCount: number,
): PlaylistImport {
  const channels = Array.from({ length: channelCount }, (_, index) =>
    makeChannel(index, groups[index % groups.length] ?? "Ungrouped"),
  );
  return {
    name,
    channels,
    groups,
    importedAt: "2026-11-30T15:00:00.000Z",
    disabledChannelCount: 0,
    skippedEntryCount: 0,
  };
}

test("saved source visibility survives channel count and group list changes on refresh", () => {
  const sourceId = "source_xtream_abc";
  const initialPlaylist = makePlaylist("Provider Xtream", ["Sports", "News", "Kids"], 100);
  const refreshedPlaylist = makePlaylist(
    "Provider Xtream",
    ["Sports", "News", "Kids", "Movies 24/7"],
    101,
  );

  const keyBefore = getGroupVisibilityKey(sourceId, initialPlaylist);
  const keyAfter = getGroupVisibilityKey(sourceId, refreshedPlaylist);
  assert.equal(keyBefore, sourceId);
  assert.equal(keyAfter, sourceId);
  assert.notEqual(
    getLegacyPlaylistPreferenceKey(initialPlaylist),
    getLegacyPlaylistPreferenceKey(refreshedPlaylist),
  );

  const store = updateHiddenGroupsForKey({}, keyBefore!, ["News", "Kids"]);
  const hiddenAfterRefresh = resolveHiddenGroups(store, sourceId, refreshedPlaylist, {});
  assert.deepEqual(hiddenAfterRefresh, ["Kids", "News"]);

  const hiddenSet = new Set(hiddenAfterRefresh);
  const enabledAfterRefresh = refreshedPlaylist.groups.filter((group) => !hiddenSet.has(group));
  assert.deepEqual(enabledAfterRefresh, ["Sports", "Movies 24/7"]);
});

test("local file visibility key stays stable when the same file is re-imported with edits", () => {
  const original = makePlaylist("my-list.m3u", ["A", "B"], 10);
  const edited = makePlaylist("my-list.m3u", ["A", "B", "C"], 14);

  const keyBefore = getGroupVisibilityKey(null, original);
  const keyAfter = getGroupVisibilityKey(null, edited);
  assert.equal(keyBefore, getLocalPlaylistPreferenceKey(original));
  assert.equal(keyAfter, keyBefore);
});

test("migrates exact legacy key match for saved source and cleans up orphaned legacy keys", () => {
  const sourceId = "source_xtream_1";
  const cachedPlaylist = makePlaylist("Demo Xtream", ["Sports", "News", "Kids"], 50);
  const currentLegacyKey = getLegacyPlaylistPreferenceKey(cachedPlaylist)!;
  const olderLegacyKey = "library_older";

  const index: SourceLibraryIndex = {
    [sourceId]: {
      channelIds: ["ch-0"],
      playlistPreferenceKeys: [olderLegacyKey, currentLegacyKey],
    },
  };
  const store = {
    [olderLegacyKey]: ["News"],
    [currentLegacyKey]: ["Kids", "News"],
  };

  assert.deepEqual(resolveHiddenGroups(store, sourceId, cachedPlaylist, index), [
    "Kids",
    "News",
  ]);

  const migrated = migrateHiddenGroupsStore(store, index, {
    sourceId,
    playlist: cachedPlaylist,
  });
  assert.deepEqual(migrated, {
    [sourceId]: ["Kids", "News"],
  });
  assert.equal(
    migrateHiddenGroupsStore(migrated, index, { sourceId, playlist: cachedPlaylist }),
    migrated,
  );
});

test("recovers hidden groups after a hash-reset when current snapshot key is missing", () => {
  const sourceId = "source_xtream_2";
  const refreshedPlaylist = makePlaylist(
    "Big Provider",
    ["US Sports", "UK Sports", "News", "Kids", "Music"],
    57456,
  );
  const missingRefreshedKey = getLegacyPlaylistPreferenceKey(refreshedPlaylist)!;

  const index: SourceLibraryIndex = {
    [sourceId]: {
      channelIds: ["ch-0"],
      playlistPreferenceKeys: [
        "library_old_1",
        "library_old_2",
        "library_old_3",
        missingRefreshedKey,
      ],
    },
  };
  const store = {
    library_old_1: ["News", "Kids"],
    library_old_2: ["UK Sports", "News", "Kids", "Music"],
    library_old_3: ["News", "Kids", "Music"],
  };

  assert.deepEqual(resolveHiddenGroups(store, sourceId, refreshedPlaylist, index), [
    "Kids",
    "Music",
    "News",
    "UK Sports",
  ]);

  const migrated = migrateHiddenGroupsStore(store, index, {
    sourceId,
    playlist: refreshedPlaylist,
  });
  assert.deepEqual(migrated, {
    [sourceId]: ["Kids", "Music", "News", "UK Sports"],
  });
});

test("preserves explicit Enable All (empty array) on stable key or exact legacy match", () => {
  const sourceId = "source_xtream_3";
  const playlist = makePlaylist("Provider", ["A", "B", "C"], 10);
  const currentLegacyKey = getLegacyPlaylistPreferenceKey(playlist)!;
  const index: SourceLibraryIndex = {
    [sourceId]: {
      channelIds: ["ch-0"],
      playlistPreferenceKeys: ["library_stale", currentLegacyKey],
    },
  };

  // Already on stable key with explicit empty list: must not be overwritten by stale legacy key.
  const stableEmptyStore = {
    [sourceId]: [],
    library_stale: ["A", "B"],
  };
  assert.deepEqual(resolveHiddenGroups(stableEmptyStore, sourceId, playlist, index), []);
  assert.deepEqual(
    migrateHiddenGroupsStore(stableEmptyStore, index, { sourceId, playlist }),
    { [sourceId]: [] },
  );

  // Exact legacy key is explicitly empty: must win over older non-empty legacy key.
  const exactLegacyEmptyStore = {
    [currentLegacyKey]: [],
    library_stale: ["A", "B"],
  };
  assert.deepEqual(resolveHiddenGroups(exactLegacyEmptyStore, sourceId, playlist, index), []);
  assert.deepEqual(
    migrateHiddenGroupsStore(exactLegacyEmptyStore, index, { sourceId, playlist }),
    { [sourceId]: [] },
  );
});

test("migrates local file legacy key to stable local key", () => {
  const playlist = makePlaylist("local.m3u", ["A", "B"], 5);
  const legacyKey = getLegacyPlaylistPreferenceKey(playlist)!;
  const localKey = getLocalPlaylistPreferenceKey(playlist)!;
  const store = { [legacyKey]: ["B"] };

  assert.deepEqual(resolveHiddenGroups(store, null, playlist, {}), ["B"]);
  const migrated = migrateHiddenGroupsStore(store, {}, { sourceId: null, playlist });
  assert.deepEqual(migrated, { [localKey]: ["B"] });
});

test("migrates shared legacy key to both saved sources before removing it", () => {
  const index: SourceLibraryIndex = {
    source_a: { channelIds: [], playlistPreferenceKeys: ["library_shared"] },
    source_b: { channelIds: [], playlistPreferenceKeys: ["library_shared"] },
  };
  const migrated = migrateHiddenGroupsStore({ library_shared: ["News"] }, index);
  assert.deepEqual(migrated, {
    source_a: ["News"],
    source_b: ["News"],
  });
});

test("removeHiddenGroupsForSource deletes both stable source key and tracked legacy keys", () => {
  const store = {
    source_a: ["News"],
    library_legacy_a: ["News"],
    source_b: ["Kids"],
  };
  assert.deepEqual(
    removeHiddenGroupsForSource(store, "source_a", ["library_legacy_a"]),
    { source_b: ["Kids"] },
  );
  assert.equal(removeHiddenGroupsForSource(store, "source_missing", []), store);
});
