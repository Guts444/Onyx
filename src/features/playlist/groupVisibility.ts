import type { PlaylistImport } from "../../domain/iptv";
import type { SourceLibraryIndex } from "../../domain/sourceProfiles";
import { hashString } from "../../utils/hash.ts";

export type HiddenGroupsStore = Record<string, string[]>;

function hasOwn(record: object, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * Legacy v0.7.0 preference key. Kept for local-file EPG scopes and for
 * migrating existing hidden-group entries to stable source/local keys.
 */
export function getLegacyPlaylistPreferenceKey(playlist: PlaylistImport | null) {
  if (!playlist) {
    return null;
  }

  return `library_${hashString(
    `${playlist.name}\u0001${playlist.channels.length}\u0001${playlist.groups.join("\u0001")}`,
  )}`;
}

/**
 * Stable key for one-off local M3U imports that have no saved source ID.
 * Keying by playlist name survives adding or removing channels in the file.
 */
export function getLocalPlaylistPreferenceKey(playlist: PlaylistImport | null) {
  if (!playlist) {
    return null;
  }

  return `local_${hashString(playlist.name)}`;
}

/**
 * Stable group-visibility key for the active library. Saved sources key by
 * their immutable `sourceId` so channel/group refreshes never invalidate
 * visibility choices; local file imports key by playlist name.
 */
export function getGroupVisibilityKey(
  sourceId: string | null,
  playlist: PlaylistImport | null,
) {
  if (!playlist) {
    return null;
  }

  return sourceId ?? getLocalPlaylistPreferenceKey(playlist);
}

export function normalizeHiddenGroups(groups: readonly string[]) {
  return [
    ...new Set(groups.filter((group): group is string => typeof group === "string")),
  ].sort((left, right) => left.localeCompare(right));
}

function pickBestLegacyHiddenGroups(
  store: HiddenGroupsStore,
  candidateKeys: readonly string[],
  currentGroups: readonly string[],
): string[] | null {
  const uniqueKeys = [...new Set(candidateKeys)].filter(
    (key) => hasOwn(store, key) && Array.isArray(store[key]),
  );

  if (uniqueKeys.length === 0) {
    return null;
  }

  const currentGroupSet = currentGroups.length > 0 ? new Set(currentGroups) : null;
  let bestKey: string | null = null;
  let bestGroups: string[] | null = null;
  let bestNonEmpty = -1;
  let bestOverlap = -1;
  let bestLength = -1;

  for (const key of uniqueKeys) {
    const normalized = normalizeHiddenGroups(store[key]);
    const nonEmpty = normalized.length > 0 ? 1 : 0;
    const overlap = currentGroupSet
      ? normalized.reduce(
          (count, group) => count + (currentGroupSet.has(group) ? 1 : 0),
          0,
        )
      : normalized.length;
    const length = normalized.length;

    const isBetter =
      bestKey === null ||
      nonEmpty > bestNonEmpty ||
      (nonEmpty === bestNonEmpty && overlap > bestOverlap) ||
      (nonEmpty === bestNonEmpty && overlap === bestOverlap && length > bestLength) ||
      (nonEmpty === bestNonEmpty &&
        overlap === bestOverlap &&
        length === bestLength &&
        key.localeCompare(bestKey) < 0);

    if (isBetter) {
      bestKey = key;
      bestGroups = normalized;
      bestNonEmpty = nonEmpty;
      bestOverlap = overlap;
      bestLength = length;
    }
  }

  return bestGroups;
}

export function resolveHiddenGroups(
  store: HiddenGroupsStore,
  sourceId: string | null,
  playlist: PlaylistImport | null,
  sourceLibraryIndex: SourceLibraryIndex,
): string[] {
  const stableKey = getGroupVisibilityKey(sourceId, playlist);
  if (!stableKey) {
    return [];
  }

  if (hasOwn(store, stableKey) && Array.isArray(store[stableKey])) {
    return store[stableKey];
  }

  const legacyKey = getLegacyPlaylistPreferenceKey(playlist);
  if (legacyKey && hasOwn(store, legacyKey) && Array.isArray(store[legacyKey])) {
    return store[legacyKey];
  }

  if (sourceId) {
    const trackedKeys = sourceLibraryIndex[sourceId]?.playlistPreferenceKeys ?? [];
    const fallback = pickBestLegacyHiddenGroups(
      store,
      trackedKeys,
      playlist?.groups ?? [],
    );
    if (fallback !== null) {
      return fallback;
    }
  }

  return [];
}

export function updateHiddenGroupsForKey(
  store: HiddenGroupsStore,
  key: string,
  nextHiddenGroups: readonly string[],
  obsoleteKeys: readonly string[] = [],
): HiddenGroupsStore {
  const nextStore: HiddenGroupsStore = {
    ...store,
    [key]: normalizeHiddenGroups(nextHiddenGroups),
  };

  for (const obsoleteKey of obsoleteKeys) {
    if (obsoleteKey !== key && hasOwn(nextStore, obsoleteKey)) {
      delete nextStore[obsoleteKey];
    }
  }

  return nextStore;
}

export function migrateHiddenGroupsStore(
  store: HiddenGroupsStore,
  sourceLibraryIndex: SourceLibraryIndex,
  context?: {
    sourceId: string | null;
    playlist: PlaylistImport | null;
  },
): HiddenGroupsStore {
  const sourceIds = new Set(Object.keys(sourceLibraryIndex));
  if (context?.sourceId) {
    sourceIds.add(context.sourceId);
  }

  let nextStore: HiddenGroupsStore | null = null;
  const legacyKeysToDelete = new Set<string>();

  const ensureMutableStore = () => {
    if (nextStore === null) {
      nextStore = { ...store };
    }
    return nextStore;
  };

  for (const sourceId of sourceIds) {
    const trackedKeys = sourceLibraryIndex[sourceId]?.playlistPreferenceKeys ?? [];
    const contextPlaylist = context?.sourceId === sourceId ? context.playlist : null;
    const contextLegacyKey = getLegacyPlaylistPreferenceKey(contextPlaylist);

    const legacyKeys = [...new Set([
      ...trackedKeys,
      ...(contextLegacyKey ? [contextLegacyKey] : []),
    ])].filter((key) => key !== sourceId && hasOwn(store, key));

    if (legacyKeys.length === 0) {
      continue;
    }

    if (!hasOwn(store, sourceId)) {
      let migratedGroups: string[] | null = null;

      if (
        contextLegacyKey &&
        hasOwn(store, contextLegacyKey) &&
        Array.isArray(store[contextLegacyKey])
      ) {
        migratedGroups = normalizeHiddenGroups(store[contextLegacyKey]);
      } else {
        migratedGroups = pickBestLegacyHiddenGroups(
          store,
          legacyKeys,
          contextPlaylist?.groups ?? [],
        );
      }

      if (migratedGroups !== null) {
        ensureMutableStore()[sourceId] = migratedGroups;
      }
    }

    for (const legacyKey of legacyKeys) {
      legacyKeysToDelete.add(legacyKey);
    }
  }

  if (context?.sourceId === null && context.playlist) {
    const localKey = getLocalPlaylistPreferenceKey(context.playlist);
    const legacyKey = getLegacyPlaylistPreferenceKey(context.playlist);

    if (localKey && legacyKey && legacyKey !== localKey && hasOwn(store, legacyKey)) {
      if (!hasOwn(store, localKey) && Array.isArray(store[legacyKey])) {
        ensureMutableStore()[localKey] = normalizeHiddenGroups(store[legacyKey]);
      }
      legacyKeysToDelete.add(legacyKey);
    }
  }

  if (legacyKeysToDelete.size > 0) {
    const mutable = ensureMutableStore();
    for (const legacyKey of legacyKeysToDelete) {
      if (hasOwn(mutable, legacyKey)) {
        delete mutable[legacyKey];
      }
    }
  }

  return nextStore ?? store;
}

export function removeHiddenGroupsForSource(
  store: HiddenGroupsStore,
  sourceId: string,
  trackedPreferenceKeys: readonly string[] = [],
): HiddenGroupsStore {
  const keysToRemove = new Set([sourceId, ...trackedPreferenceKeys]);
  let nextStore: HiddenGroupsStore | null = null;

  for (const key of keysToRemove) {
    if (hasOwn(store, key)) {
      if (nextStore === null) {
        nextStore = { ...store };
      }
      delete nextStore[key];
    }
  }

  return nextStore ?? store;
}
