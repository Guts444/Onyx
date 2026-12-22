import type {
  SavedM3uUrlSource,
  SavedPlaylistSource,
  SourceLibraryIndexEntry,
  SavedXtreamSource,
} from "../../domain/sourceProfiles";
interface BaseSourceDraft<K extends SavedPlaylistSource["kind"]> {
  id: string;
  kind: K;
  name: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoadedAt: string | null;
}

function createBaseSource<K extends SavedPlaylistSource["kind"]>(
  kind: K,
  name: string,
): BaseSourceDraft<K> {
  const timestamp = new Date().toISOString();

  return {
    // 🛡️ Sentinel: Use crypto.randomUUID() instead of Math.random() for secure, guaranteed unique ID generation
    id: `source_${kind}_${crypto.randomUUID()}`,
    kind,
    name,
    enabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
    lastLoadedAt: null,
  };
}

export function createM3uUrlSource(url = "", name = "Saved M3U URL"): SavedM3uUrlSource {
  return {
    ...createBaseSource("m3u_url", name),
    url,
  };
}

export function createXtreamSource(
  domain = "",
  username = "",
  password = "",
  name = "Saved Xtream Login",
): SavedXtreamSource {
  return {
    ...createBaseSource("xtream", name),
    domain,
    username,
    password,
  };
}

export function isSourceProfileReady(source: SavedPlaylistSource) {
  if (!source.enabled) {
    return false;
  }

  if (source.kind === "m3u_url") {
    return source.url.trim().length > 0;
  }

  return (
    source.domain.trim().length > 0 &&
    source.username.trim().length > 0 &&
    source.password.length > 0
  );
}

export function markSourceLoaded(source: SavedPlaylistSource) {
  const timestamp = new Date().toISOString();

  // Bookkeeping only: leave `updatedAt` untouched so a background Live refresh
  // does not look like a provider configuration change to VOD browsers.
  return {
    ...source,
    lastLoadedAt: timestamp,
  };
}

export function updateSourceProfile(
  source: SavedPlaylistSource,
  patch: Partial<SavedPlaylistSource>,
): SavedPlaylistSource {
  return {
    ...source,
    ...patch,
    updatedAt: new Date().toISOString(),
  } as SavedPlaylistSource;
}

export function scrubSourceProfileSecrets(
  sources: Record<string, SavedPlaylistSource>,
): Record<string, SavedPlaylistSource> {
  const scrubbedSources: Record<string, SavedPlaylistSource> = {};

  for (const [sourceId, source] of Object.entries(sources)) {
    scrubbedSources[sourceId] =
      source.kind === "xtream"
        ? { ...source, password: "" }
        : { ...source, url: "" };
  }

  return scrubbedSources;
}

export function mergeSourceLibraryIndexEntry(
  currentEntry: SourceLibraryIndexEntry | undefined,
  channelIds: string[],
  playlistPreferenceKey: string | null,
): SourceLibraryIndexEntry {
  const nextChannelIds = new Set(currentEntry?.channelIds ?? []);
  const nextPlaylistPreferenceKeys = new Set(currentEntry?.playlistPreferenceKeys ?? []);

  for (const channelId of channelIds) {
    nextChannelIds.add(channelId);
  }

  if (playlistPreferenceKey) {
    nextPlaylistPreferenceKeys.add(playlistPreferenceKey);
  }

  return {
    // Channel ids are ASCII hex, so code-unit order is stable and avoids the
    // locale collator's cost on a set that can hold hundreds of thousands.
    channelIds: [...nextChannelIds].sort(),
    playlistPreferenceKeys: [...nextPlaylistPreferenceKeys].sort((left, right) =>
      left.localeCompare(right),
    ),
  };
}

