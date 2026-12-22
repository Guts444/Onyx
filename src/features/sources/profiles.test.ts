import { test } from "node:test";
import assert from "node:assert";
import type {
  SavedPlaylistSource,
  SourceLibraryIndexEntry,
} from "../../domain/sourceProfiles.ts";
import {
  markSourceLoaded,
  mergeSourceLibraryIndexEntry,
  scrubSourceProfileSecrets,
  updateSourceProfile,
} from "./profiles.ts";

const savedSources: Record<string, SavedPlaylistSource> = {
  source_m3u_url_1: {
    id: "source_m3u_url_1",
    kind: "m3u_url",
    name: "M3U",
    enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastLoadedAt: null,
    url: "https://example.com/list.m3u",
  },
  source_xtream_1: {
    id: "source_xtream_1",
    kind: "xtream",
    name: "Xtream",
    enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastLoadedAt: null,
    domain: "example.com",
    username: "user",
    password: "secret-password",
  },
};

test("scrubSourceProfileSecrets removes all remote URLs and Xtream passwords before persistence", () => {
  const scrubbed = scrubSourceProfileSecrets(savedSources);
  assert.deepStrictEqual(scrubbed, {
    ...savedSources,
    source_m3u_url_1: {
      ...savedSources.source_m3u_url_1,
      url: "",
    },
    source_xtream_1: {
      ...savedSources.source_xtream_1,
      password: "",
    },
  });
  const serialized = JSON.stringify(scrubbed);
  assert.equal(serialized.includes("https://example.com/list.m3u"), false);
  assert.equal(serialized.includes("secret-password"), false);
});

test("mergeSourceLibraryIndexEntry unions known channel ids and playlist keys", () => {
  const currentEntry: SourceLibraryIndexEntry = {
    channelIds: ["channel_2", "channel_1"],
    playlistPreferenceKeys: ["library_b"],
  };

  assert.deepStrictEqual(
    mergeSourceLibraryIndexEntry(currentEntry, ["channel_3", "channel_1"], "library_a"),
    {
      channelIds: ["channel_1", "channel_2", "channel_3"],
      playlistPreferenceKeys: ["library_a", "library_b"],
    },
  );
});

test("markSourceLoaded advances lastLoadedAt without changing updatedAt, while updateSourceProfile advances updatedAt", () => {
  const initial = savedSources.source_xtream_1;
  const loaded = markSourceLoaded(initial);
  assert.strictEqual(loaded.updatedAt, initial.updatedAt);
  assert.notStrictEqual(loaded.lastLoadedAt, null);

  const edited = updateSourceProfile(loaded, { domain: "new.example.com" });
  assert.notStrictEqual(edited.updatedAt, loaded.updatedAt);
  assert.strictEqual(edited.lastLoadedAt, loaded.lastLoadedAt);
});
