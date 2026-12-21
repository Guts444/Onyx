import assert from "node:assert/strict";
import test from "node:test";
import type { SavedXtreamSource } from "../../domain/sourceProfiles.ts";
import type { VodCatalogItem, VodDetails } from "../../domain/vod.ts";
import {
  clearCompletedVodPlaybackPosition,
  clearVodHistoryForSection,
  commitVodPlaybackPosition,
  countVodHistoryForSection,
  createEpisodePlaybackItem,
  createMoviePlaybackItem,
  describeClearVodHistoryScope,
  enrichVodFavoritesFromCatalog,
  enrichVodFavoritesFromDetails,
  enrichVodHistoryFromCatalog,
  isVodFavorite,
  recordVodHistory,
  removeSourceVodFavorites,
  removeSourceVodHistory,
  reviveVodFavorites,
  reviveVodHistory,
  selectVodContinueWatching,
  selectVodFavorites,
  selectVodHistory,
  toggleVodFavorite,
  VOD_HISTORY_LIMIT,
  type VodFavoriteStore,
  type VodHistoryStore,
} from "./library.ts";
import {
  enrichVodPositionsFromCatalog,
  enrichVodPositionsFromDetails,
  removeSourcePositions,
  reviveVodPositions,
  vodPositionKey,
  type VodPositionStore,
} from "./positions.ts";
import {
  formatVodRating,
  normalizeVodRating,
  resolveVodArtworkSrc,
  sanitizeSafeVodArtworkUrl,
} from "./model.ts";

function makeSource(id: string, name: string): SavedXtreamSource {
  return {
    id,
    kind: "xtream",
    name,
    enabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastLoadedAt: null,
    domain: `https://${id}.example`,
    username: "viewer",
    password: "secret-password",
  };
}

const SOURCE_A = makeSource("source_xtream_a", "Provider A");
const SOURCE_B = makeSource("source_xtream_b", "Provider B");

test("cross-provider regression: Live A with VOD B and no Live source with VOD B save under VOD B", () => {
  // Simulates Live TV activeSourceId = SOURCE_A (or null) while user selects SOURCE_B in Movies.
  const activeLiveSourceIds: (string | null)[] = [SOURCE_A.id, null];
  for (const activeLiveSourceId of activeLiveSourceIds) {
    assert.notEqual(activeLiveSourceId, SOURCE_B.id);

    const playbackItem = createMoviePlaybackItem({
      source: SOURCE_B,
      streamOrigin: "https://stream-b.example",
      id: "101",
      title: "Provider B Movie",
      containerExtension: "mp4",
      categoryId: "cat-action",
      cover: "https://cdn-b.example/poster.jpg",
      year: "2026",
      rating: 8.4,
      durationSecs: 600,
    });

    assert.equal(playbackItem.sourceId, SOURCE_B.id);

    // Periodic save -> restart round-trip -> read back for SOURCE_B and SOURCE_A.
    let positions: VodPositionStore = {};
    positions = commitVodPlaybackPosition(positions, playbackItem, 125, 600, 1000);
    const reloaded = reviveVodPositions(JSON.parse(JSON.stringify(positions)));

    // Ensure no stream URL or credential leaked into persisted state.
    const serialized = JSON.stringify(reloaded);
    assert.ok(!serialized.includes("secret-password"));
    assert.ok(!serialized.includes("/movie/viewer/"));

    const bKey = vodPositionKey(SOURCE_B.id, "movie", "101");
    const aKey = vodPositionKey(SOURCE_A.id, "movie", "101");
    assert.ok(bKey && reloaded[bKey]);
    assert.equal(reloaded[bKey].position, 125);
    assert.equal(aKey && reloaded[aKey], undefined);

    const bContinue = selectVodContinueWatching(reloaded, SOURCE_B.id, "movie", new Set());
    const aContinue = selectVodContinueWatching(reloaded, SOURCE_A.id, "movie", new Set());
    assert.equal(bContinue.length, 1);
    assert.equal(bContinue[0].title, "Provider B Movie");
    assert.equal(bContinue[0].position, 125);
    assert.equal(aContinue.length, 0);
  }
});

test("overlapping IDs across providers and media kinds stay independent", () => {
  let favorites: VodFavoriteStore = {};
  let positions: VodPositionStore = {};
  let history: VodHistoryStore = {};

  // Same ID "500" as movie on A, series on A, and movie on B.
  favorites = toggleVodFavorite(favorites, {
    sourceId: SOURCE_A.id,
    kind: "movie",
    id: "500",
    title: "A Movie 500",
    categoryId: "1",
  }, 10);
  favorites = toggleVodFavorite(favorites, {
    sourceId: SOURCE_A.id,
    kind: "series",
    id: "500",
    title: "A Series 500",
    categoryId: "2",
  }, 20);
  favorites = toggleVodFavorite(favorites, {
    sourceId: SOURCE_B.id,
    kind: "movie",
    id: "500",
    title: "B Movie 500",
    categoryId: "1",
  }, 30);

  assert.equal(isVodFavorite(favorites, SOURCE_A.id, "movie", "500"), true);
  assert.equal(isVodFavorite(favorites, SOURCE_A.id, "series", "500"), true);
  assert.equal(isVodFavorite(favorites, SOURCE_B.id, "movie", "500"), true);
  assert.equal(isVodFavorite(favorites, SOURCE_B.id, "series", "500"), false);

  const movieA = createMoviePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    id: "500",
    title: "A Movie 500",
    containerExtension: "mp4",
    durationSecs: 600,
  });
  const movieB = createMoviePlaybackItem({
    source: SOURCE_B,
    streamOrigin: "https://stream-b.example",
    id: "500",
    title: "B Movie 500",
    containerExtension: "mkv",
    durationSecs: 600,
  });

  positions = commitVodPlaybackPosition(positions, movieA, 100, 600, 100);
  positions = commitVodPlaybackPosition(positions, movieB, 300, 600, 200);
  history = recordVodHistory(history, movieA, 100);
  history = recordVodHistory(history, movieB, 200);

  // Switching back to A shows A's exact progress & favorites, never B's.
  assert.equal(selectVodContinueWatching(positions, SOURCE_A.id, "movie", new Set())[0].position, 100);
  assert.equal(selectVodContinueWatching(positions, SOURCE_B.id, "movie", new Set())[0].position, 300);

  // Deleting SOURCE_B removes only SOURCE_B's data.
  favorites = removeSourceVodFavorites(favorites, SOURCE_B.id);
  positions = removeSourcePositions(positions, SOURCE_B.id);
  history = removeSourceVodHistory(history, SOURCE_B.id);

  assert.equal(selectVodFavorites(favorites, SOURCE_B.id, "movie", new Set()).length, 0);
  assert.equal(selectVodContinueWatching(positions, SOURCE_B.id, "movie", new Set()).length, 0);
  assert.equal(selectVodHistory(history, SOURCE_B.id, "movie", new Set()).length, 0);

  assert.equal(selectVodFavorites(favorites, SOURCE_A.id, "movie", new Set()).length, 1);
  assert.equal(selectVodFavorites(favorites, SOURCE_A.id, "series", new Set()).length, 1);
  assert.equal(selectVodContinueWatching(positions, SOURCE_A.id, "movie", new Set()).length, 1);
  assert.equal(selectVodHistory(history, SOURCE_A.id, "movie", new Set()).length, 1);
});

test("series with multiple episodes shows one Continue Watching card for latest episode and keeps all episode positions", () => {
  const ep1 = createEpisodePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    seriesId: "700",
    seriesTitle: "Dark Matter",
    categoryId: "10",
    episode: {
      id: "e1",
      title: "Pilot",
      season: 1,
      episode: 1,
      containerExtension: "mp4",
      plot: null,
      durationSecs: 2400,
      cover: null,
    },
  });
  const ep4 = createEpisodePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    seriesId: "700",
    seriesTitle: "Dark Matter",
    categoryId: "10",
    episode: {
      id: "e4",
      title: "Corridor",
      season: 2,
      episode: 4,
      containerExtension: "mkv",
      plot: null,
      durationSecs: 2700,
      cover: null,
    },
  });

  let positions: VodPositionStore = {};
  let history: VodHistoryStore = {};
  positions = commitVodPlaybackPosition(positions, ep1, 600, 2400, 1000);
  history = recordVodHistory(history, ep1, 1000);
  positions = commitVodPlaybackPosition(positions, ep4, 900, 2700, 2000);
  history = recordVodHistory(history, ep4, 2000);

  // Continue Watching groups into one card for series 700 pointing to S2 E4.
  const continueItems = selectVodContinueWatching(positions, SOURCE_A.id, "series", new Set());
  assert.equal(continueItems.length, 1);
  assert.equal(continueItems[0].catalogId, "700");
  assert.equal(continueItems[0].playableId, "e4");
  assert.equal(continueItems[0].season, 2);
  assert.equal(continueItems[0].episode, 4);
  assert.equal(continueItems[0].position, 900);

  // Both individual episode positions remain stored for details view.
  assert.equal(positions[vodPositionKey(SOURCE_A.id, "episode", "e1")!]?.position, 600);
  assert.equal(positions[vodPositionKey(SOURCE_A.id, "episode", "e4")!]?.position, 900);

  // Finishing S2 E4 clears S2 E4 from Continue Watching, reveals S1 E1 if still resumable,
  // and keeps S2 E4 at the top of Recently Watched.
  positions = clearCompletedVodPlaybackPosition(positions, ep4);
  assert.equal(positions[vodPositionKey(SOURCE_A.id, "episode", "e4")!], undefined);
  const afterComplete = selectVodContinueWatching(positions, SOURCE_A.id, "series", new Set());
  assert.equal(afterComplete.length, 1);
  assert.equal(afterComplete[0].playableId, "e1");

  const recent = selectVodHistory(history, SOURCE_A.id, "series", new Set());
  assert.deepEqual(recent.map((item) => item.id), ["e4", "e1"]);

  // Replaying S1 E1 moves it to top without duplicates.
  history = recordVodHistory(history, ep1, 3000);
  const replayed = selectVodHistory(history, SOURCE_A.id, "series", new Set());
  assert.deepEqual(replayed.map((item) => item.id), ["e1", "e4"]);
});

test("clear history is scoped to provider and section and preserves favorites and positions", () => {
  let favorites: VodFavoriteStore = {};
  let positions: VodPositionStore = {};
  let history: VodHistoryStore = {};

  favorites = toggleVodFavorite(favorites, {
    sourceId: SOURCE_A.id,
    kind: "movie",
    id: "101",
    title: "Saved Movie",
  }, 10);

  const movieA = createMoviePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    id: "101",
    title: "Saved Movie",
    containerExtension: "mp4",
    durationSecs: 600,
  });
  const episodeA = createEpisodePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    seriesId: "501",
    seriesTitle: "Saved Series",
    episode: {
      id: "201",
      title: "Pilot",
      season: 1,
      episode: 1,
      containerExtension: "mp4",
      plot: null,
      durationSecs: 600,
      cover: null,
    },
  });
  const movieB = createMoviePlaybackItem({
    source: SOURCE_B,
    streamOrigin: "https://stream-b.example",
    id: "101",
    title: "Provider B Movie",
    containerExtension: "mp4",
    durationSecs: 600,
  });

  positions = commitVodPlaybackPosition(positions, movieA, 120, 600, 100);
  history = recordVodHistory(history, movieA, 100);
  history = recordVodHistory(history, episodeA, 200);
  history = recordVodHistory(history, movieB, 300);

  history = clearVodHistoryForSection(history, SOURCE_A.id, "movie");

  assert.equal(selectVodHistory(history, SOURCE_A.id, "movie", new Set()).length, 0);
  assert.equal(selectVodHistory(history, SOURCE_A.id, "series", new Set()).length, 1);
  assert.equal(selectVodHistory(history, SOURCE_B.id, "movie", new Set()).length, 1);
  assert.equal(selectVodFavorites(favorites, SOURCE_A.id, "movie", new Set()).length, 1);
  assert.equal(selectVodContinueWatching(positions, SOURCE_A.id, "movie", new Set()).length, 1);
});

test("clear history scope counts include hidden groups, search filters, and all-hidden history", () => {
  let history: VodHistoryStore = {};
  history = recordVodHistory(
    history,
    createMoviePlaybackItem({
      source: SOURCE_A,
      streamOrigin: "https://stream-a.example",
      id: "10",
      title: "Visible Movie",
      categoryId: "10",
      containerExtension: "mp4",
    }),
    100,
  );
  history = recordVodHistory(
    history,
    createMoviePlaybackItem({
      source: SOURCE_A,
      streamOrigin: "https://stream-a.example",
      id: "20",
      title: "Hidden Group Movie",
      categoryId: "20",
      containerExtension: "mp4",
    }),
    200,
  );
  history = recordVodHistory(
    history,
    createEpisodePlaybackItem({
      source: SOURCE_A,
      streamOrigin: "https://stream-a.example",
      seriesId: "50",
      seriesTitle: "Series A",
      categoryId: "20",
      episode: {
        id: "501",
        title: "Ep 1",
        season: 1,
        episode: 1,
        containerExtension: "mp4",
        plot: null,
        durationSecs: 1800,
        cover: null,
      },
    }),
    300,
  );

  // Mixed visible + hidden: visible filter shows 1, but clear scope counts all 2 movies.
  const partialHidden = new Set(["20"]);
  assert.equal(selectVodHistory(history, SOURCE_A.id, "movie", partialHidden).length, 1);
  assert.equal(selectVodHistory(history, SOURCE_A.id, "movie", partialHidden, "no-match").length, 0);
  const partialCounts = countVodHistoryForSection(history, SOURCE_A.id, "movie", partialHidden);
  assert.deepEqual(partialCounts, { total: 2, visible: 1, hidden: 1 });
  const partialDescription = describeClearVodHistoryScope({
    counts: partialCounts,
    sectionLabel: "Movies",
    providerName: SOURCE_A.name,
  });
  assert.match(partialDescription, /all 2 entries/i);
  assert.match(partialDescription, /including 1 in hidden groups/i);

  // All-hidden history: visible is 0, total is still 2 so Clear history stays reachable.
  const allHidden = new Set(["10", "20"]);
  assert.equal(selectVodHistory(history, SOURCE_A.id, "movie", allHidden).length, 0);
  const allHiddenCounts = countVodHistoryForSection(history, SOURCE_A.id, "movie", allHidden);
  assert.deepEqual(allHiddenCounts, { total: 2, visible: 0, hidden: 2 });
  const allHiddenDescription = describeClearVodHistoryScope({
    counts: allHiddenCounts,
    sectionLabel: "Movies",
    providerName: SOURCE_A.name,
  });
  assert.match(allHiddenDescription, /all 2 entries/i);
  assert.match(allHiddenDescription, /including 2 in hidden groups/i);

  // Confirming clears both movies (matching total = 2) and preserves Source A TV show history.
  const cleared = clearVodHistoryForSection(history, SOURCE_A.id, "movie");
  assert.deepEqual(countVodHistoryForSection(cleared, SOURCE_A.id, "movie", allHidden), {
    total: 0,
    visible: 0,
    hidden: 0,
  });
  assert.deepEqual(countVodHistoryForSection(cleared, SOURCE_A.id, "series", allHidden), {
    total: 1,
    visible: 0,
    hidden: 1,
  });
});

test("hidden groups hide saved entries without deleting them and restore when re-enabled", () => {
  let favorites: VodFavoriteStore = {};
  let positions: VodPositionStore = {};
  let history: VodHistoryStore = {};

  favorites = toggleVodFavorite(favorites, {
    sourceId: SOURCE_A.id,
    kind: "movie",
    id: "101",
    title: "Hidden Cat Film",
    categoryId: "cat-hidden",
  }, 10);

  const movie = createMoviePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    id: "101",
    title: "Hidden Cat Film",
    categoryId: "cat-hidden",
    containerExtension: "mp4",
    durationSecs: 600,
  });
  positions = commitVodPlaybackPosition(positions, movie, 120, 600, 20);
  history = recordVodHistory(history, movie, 20);

  const hidden = new Set(["cat-hidden"]);
  assert.equal(selectVodFavorites(favorites, SOURCE_A.id, "movie", hidden).length, 0);
  assert.equal(selectVodContinueWatching(positions, SOURCE_A.id, "movie", hidden).length, 0);
  assert.equal(selectVodHistory(history, SOURCE_A.id, "movie", hidden).length, 0);

  // Underlying stores are untouched; re-enabling the group restores everything.
  const emptyHidden = new Set<string>();
  assert.equal(selectVodFavorites(favorites, SOURCE_A.id, "movie", emptyHidden).length, 1);
  assert.equal(selectVodContinueWatching(positions, SOURCE_A.id, "movie", emptyHidden).length, 1);
  assert.equal(selectVodHistory(history, SOURCE_A.id, "movie", emptyHidden).length, 1);
});

test("legacy v0.7.1 positions survive revival and enrich lazily on catalog/details load without guessing", () => {
  const legacyDiskPayload = {
    [`${SOURCE_A.id}|movie|101`]: { position: 95, duration: 600, updatedAt: 100 },
    [`${SOURCE_A.id}|episode|201`]: { position: 240, duration: 1800, updatedAt: 200 },
  };
  let positions = reviveVodPositions(legacyDiskPayload);

  // Both legacy entries remain visible in Continue Watching without fabricating history.
  const moviesBefore = selectVodContinueWatching(positions, SOURCE_A.id, "movie", new Set());
  assert.equal(moviesBefore.length, 1);
  assert.equal(moviesBefore[0].playableId, "101");
  assert.equal(moviesBefore[0].title, "Movie #101");

  const seriesBefore = selectVodContinueWatching(positions, SOURCE_A.id, "series", new Set());
  assert.equal(seriesBefore.length, 1);
  assert.equal(seriesBefore[0].playableId, "201");
  assert.equal(seriesBefore[0].catalogId, null);
  assert.equal(seriesBefore[0].isLegacyUnlinked, true);

  // Loading movie catalog enriches movie 101 without scanning anything else.
  const movieCatalog: VodCatalogItem[] = [
    {
      id: "101",
      title: "The Arrival",
      categoryId: "1",
      cover: "https://cdn.example/arrival.jpg",
      plot: "Plot",
      rating: 7.9,
      year: "2024",
      containerExtension: "mp4",
      added: null,
    },
  ];
  positions = enrichVodPositionsFromCatalog(positions, SOURCE_A.id, "movie", movieCatalog);
  const moviesAfter = selectVodContinueWatching(positions, SOURCE_A.id, "movie", new Set());
  assert.equal(moviesAfter[0].title, "The Arrival");
  assert.equal(moviesAfter[0].containerExtension, "mp4");

  // Loading series details enriches legacy episode 201 with its real parent seriesId.
  const seriesDetails: VodDetails = {
    kind: "series",
    id: "501",
    title: "Harness Series",
    plot: "Two episodes",
    cover: "https://cdn.example/series.jpg",
    backdrop: null,
    rating: 8.1,
    year: "2024",
    genre: null,
    cast: null,
    director: null,
    durationSecs: null,
    containerExtension: null,
    seasons: [
      {
        number: 1,
        name: "Season 1",
        cover: null,
        episodes: [
          {
            id: "201",
            title: "Pilot",
            season: 1,
            episode: 1,
            containerExtension: "mp4",
            plot: "Opening",
            durationSecs: 1800,
            cover: null,
          },
        ],
      },
    ],
  };
  positions = enrichVodPositionsFromDetails(positions, SOURCE_A.id, seriesDetails, "10");
  const seriesAfter = selectVodContinueWatching(positions, SOURCE_A.id, "series", new Set());
  assert.equal(seriesAfter[0].catalogId, "501");
  assert.equal(seriesAfter[0].title, "Harness Series");
  assert.equal(seriesAfter[0].episodeTitle, "Pilot");
  assert.equal(seriesAfter[0].season, 1);
  assert.equal(seriesAfter[0].episode, 1);
  assert.equal(seriesAfter[0].isLegacyUnlinked, false);

  // Calling enrich again with identical data preserves referential identity.
  assert.equal(enrichVodPositionsFromDetails(positions, SOURCE_A.id, seriesDetails, "10"), positions);
});

test("favorites are never silently evicted and history is bounded with credential sanitization", () => {
  let favorites: VodFavoriteStore = {};
  for (let index = 0; index < 650; index += 1) {
    favorites = toggleVodFavorite(favorites, {
      sourceId: SOURCE_A.id,
      kind: "movie",
      id: `m-${index}`,
      title: `Movie ${index}`,
      cover: index === 0 ? "https://provider.example/movie/user/secret/1.jpg" : "https://cdn.example/ok.jpg",
      rating: index === 1 ? 0 : 7.5,
    }, index);
  }
  const revivedFavorites = reviveVodFavorites(favorites);
  assert.equal(Object.keys(revivedFavorites).length, 650);
  // Unsafe artwork stripped, zero rating normalized to null.
  assert.equal(revivedFavorites[`${SOURCE_A.id}|movie|m-0`].cover, null);
  assert.equal(revivedFavorites[`${SOURCE_A.id}|movie|m-1`].rating, null);

  let history: VodHistoryStore = {};
  for (let index = 0; index < VOD_HISTORY_LIMIT + 35; index += 1) {
    history = recordVodHistory(
      history,
      createMoviePlaybackItem({
        source: SOURCE_A,
        streamOrigin: "https://stream-a.example",
        id: `h-${index}`,
        title: `History ${index}`,
        containerExtension: "mp4",
        cover: "https://cdn.example/poster.jpg?token=secret-value",
        durationSecs: 600,
      }),
      index,
    );
  }
  const revivedHistory = reviveVodHistory(history);
  assert.equal(Object.keys(revivedHistory).length, VOD_HISTORY_LIMIT);
  assert.equal(revivedHistory[`${SOURCE_A.id}|movie|h-0`], undefined);
  assert.equal(revivedHistory[`${SOURCE_A.id}|movie|h-${VOD_HISTORY_LIMIT + 34}`].cover, null);
});

test("artwork sanitizer and rating normalization reject unsafe URLs and zero ratings", () => {
  const userinfoUrl = ["https://", "demo", ":", "sample", "@cdn.example/p.jpg"].join("");
  const awsSignedUrl =
    "https://cdn.example/p.jpg?X-Amz-Signature=fixture&X-Amz-Credential=fixture&X-Amz-Security-Token=fixture";
  assert.equal(sanitizeSafeVodArtworkUrl("https://cdn.example/p.jpg"), "https://cdn.example/p.jpg");
  assert.equal(
    sanitizeSafeVodArtworkUrl("https://cdn.example/p.jpg?size=large&w=300"),
    "https://cdn.example/p.jpg?size=large&w=300",
  );
  assert.equal(sanitizeSafeVodArtworkUrl(userinfoUrl), null);
  assert.equal(sanitizeSafeVodArtworkUrl("https://cdn.example/movie/u/p/1.jpg"), null);
  assert.equal(sanitizeSafeVodArtworkUrl("https://cdn.example/p.jpg?api_key=abc"), null);
  assert.equal(sanitizeSafeVodArtworkUrl(awsSignedUrl), null);
  assert.equal(sanitizeSafeVodArtworkUrl("https://cdn.example/p.jpg?Policy=abc&Key-Pair-Id=def"), null);
  assert.equal(sanitizeSafeVodArtworkUrl("https://cdn.example/p.jpg?unknownParam=1"), null);
  assert.equal(
    sanitizeSafeVodArtworkUrl("https://cdn.example/p.jpg?size=way-too-long-token-value-1234567890"),
    null,
  );
  assert.equal(sanitizeSafeVodArtworkUrl("javascript:alert(1)"), null);

  assert.equal(normalizeVodRating(0), null);
  assert.equal(normalizeVodRating(-2), null);
  assert.equal(normalizeVodRating(Number.NaN), null);
  assert.equal(normalizeVodRating(7.2), 7.2);
  assert.equal(formatVodRating(0), null);
  assert.equal(formatVodRating(8.24), "8.2");

  // Broken-image fallback state resets automatically when artwork URL changes.
  assert.equal(resolveVodArtworkSrc(null, null), null);
  assert.equal(resolveVodArtworkSrc("https://cdn.example/a.jpg", null), "https://cdn.example/a.jpg");
  assert.equal(resolveVodArtworkSrc("https://cdn.example/a.jpg", "https://cdn.example/a.jpg"), null);
  assert.equal(
    resolveVodArtworkSrc("https://cdn.example/b.jpg", "https://cdn.example/a.jpg"),
    "https://cdn.example/b.jpg",
  );
});

test("signed artwork parameters are omitted across creation, enrichment, revival, and serialized stores", () => {
  const signedCover =
    "https://cdn.example/poster.jpg?X-Amz-Signature=sigfixture&X-Amz-Credential=credfixture&X-Amz-Security-Token=tokfixture";
  const safeCover = "https://cdn.example/poster-clean.jpg?w=300";

  // Favorites: creation, enrichment, revival
  let favorites = toggleVodFavorite(
    {},
    {
      sourceId: SOURCE_A.id,
      kind: "movie",
      id: "70",
      title: "Signed Film",
      cover: signedCover,
    },
    10,
  );
  assert.equal(favorites[`${SOURCE_A.id}|movie|70`].cover, null);
  // Inject a tainted cover to simulate pre-hardening persisted state and verify revival + enrichment strip it.
  const taintedFavorites = {
    [`${SOURCE_A.id}|movie|70`]: {
      ...favorites[`${SOURCE_A.id}|movie|70`],
      cover: signedCover,
    },
  };
  assert.equal(reviveVodFavorites(taintedFavorites)[`${SOURCE_A.id}|movie|70`].cover, null);
  favorites = enrichVodFavoritesFromCatalog(taintedFavorites, SOURCE_A.id, "movie", [
    {
      id: "70",
      title: "Signed Film",
      categoryId: "1",
      cover: signedCover,
      plot: null,
      rating: 7.1,
      year: "2025",
      containerExtension: "mp4",
      added: null,
    },
  ]);
  assert.equal(favorites[`${SOURCE_A.id}|movie|70`].cover, null);
  favorites = enrichVodFavoritesFromDetails(
    taintedFavorites,
    SOURCE_A.id,
    {
      kind: "movie",
      id: "70",
      title: "Signed Film",
      plot: null,
      cover: signedCover,
      backdrop: null,
      rating: 7.1,
      year: "2025",
      genre: null,
      cast: null,
      director: null,
      durationSecs: 5000,
      containerExtension: "mp4",
      seasons: [],
    },
    "1",
  );
  assert.equal(favorites[`${SOURCE_A.id}|movie|70`].cover, null);

  // Positions: creation, enrichment, revival
  const movieItem = createMoviePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    id: "70",
    title: "Signed Film",
    containerExtension: "mp4",
    cover: signedCover,
    durationSecs: 5000,
  });
  let positions = commitVodPlaybackPosition({}, movieItem, 120, 5000, 100);
  assert.equal(positions[`${SOURCE_A.id}|movie|70`].cover, undefined);
  const taintedPositions: VodPositionStore = {
    [`${SOURCE_A.id}|movie|70`]: {
      ...positions[`${SOURCE_A.id}|movie|70`],
      cover: signedCover,
    },
  };
  assert.equal(reviveVodPositions(taintedPositions)[`${SOURCE_A.id}|movie|70`].cover, undefined);
  positions = enrichVodPositionsFromCatalog(taintedPositions, SOURCE_A.id, "movie", [
    {
      id: "70",
      title: "Signed Film",
      categoryId: "1",
      cover: signedCover,
      plot: null,
      rating: 7.1,
      year: "2025",
      containerExtension: "mp4",
      added: null,
    },
  ]);
  assert.equal(positions[`${SOURCE_A.id}|movie|70`].cover, undefined);
  positions = enrichVodPositionsFromDetails(
    taintedPositions,
    SOURCE_A.id,
    {
      kind: "movie",
      id: "70",
      title: "Signed Film",
      plot: null,
      cover: signedCover,
      backdrop: null,
      rating: 7.1,
      year: "2025",
      genre: null,
      cast: null,
      director: null,
      durationSecs: 5000,
      containerExtension: "mp4",
      seasons: [],
    },
    "1",
  );
  assert.equal(positions[`${SOURCE_A.id}|movie|70`].cover, undefined);

  // History: creation, enrichment, revival
  let history = recordVodHistory({}, movieItem, 100);
  assert.equal(history[`${SOURCE_A.id}|movie|70`].cover, null);
  const taintedHistory: VodHistoryStore = {
    [`${SOURCE_A.id}|movie|70`]: {
      ...history[`${SOURCE_A.id}|movie|70`],
      cover: signedCover,
    },
  };
  assert.equal(reviveVodHistory(taintedHistory)[`${SOURCE_A.id}|movie|70`].cover, null);
  history = enrichVodHistoryFromCatalog(taintedHistory, SOURCE_A.id, "movie", [
    {
      id: "70",
      title: "Signed Film",
      categoryId: "1",
      cover: safeCover,
      plot: null,
      rating: 7.1,
      year: "2025",
      containerExtension: "mp4",
      added: null,
    },
  ]);
  assert.equal(history[`${SOURCE_A.id}|movie|70`].cover, safeCover);

  // Verify serialized JSON across all three stores contains zero signed token fragments.
  const serializedAll = JSON.stringify({ favorites, positions, history });
  for (const forbidden of ["X-Amz-Signature", "X-Amz-Credential", "X-Amz-Security-Token", "sigfixture"]) {
    assert.equal(serializedAll.includes(forbidden), false);
  }
});

test("catalog and details enrichment update existing favorites and history cleanly", () => {
  let favorites: VodFavoriteStore = toggleVodFavorite({}, {
    sourceId: SOURCE_A.id,
    kind: "movie",
    id: "42",
    title: "Old Title",
  }, 1);
  const catalog: VodCatalogItem[] = [{
    id: "42",
    title: "New Title",
    categoryId: "5",
    cover: "https://cdn.example/42.jpg",
    plot: null,
    rating: 8.0,
    year: "2026",
    containerExtension: "mkv",
    added: null,
  }];
  favorites = enrichVodFavoritesFromCatalog(favorites, SOURCE_A.id, "movie", catalog);
  assert.equal(favorites[`${SOURCE_A.id}|movie|42`].title, "New Title");
  assert.equal(favorites[`${SOURCE_A.id}|movie|42`].categoryId, "5");
  assert.equal(enrichVodFavoritesFromCatalog(favorites, SOURCE_A.id, "movie", catalog), favorites);

  favorites = enrichVodFavoritesFromDetails(favorites, SOURCE_A.id, {
    kind: "movie",
    id: "42",
    title: "Director Cut",
    plot: "Full plot",
    cover: "https://cdn.example/42-hd.jpg",
    backdrop: null,
    rating: 8.5,
    year: "2026",
    genre: null,
    cast: null,
    director: null,
    durationSecs: 7200,
    containerExtension: "mkv",
    seasons: [],
  }, "5");
  assert.equal(favorites[`${SOURCE_A.id}|movie|42`].title, "Director Cut");

  let history = recordVodHistory({}, createMoviePlaybackItem({
    source: SOURCE_A,
    streamOrigin: "https://stream-a.example",
    id: "42",
    title: "Old Title",
    containerExtension: "mkv",
  }), 10);
  history = enrichVodHistoryFromCatalog(history, SOURCE_A.id, "movie", catalog);
  assert.equal(history[`${SOURCE_A.id}|movie|42`].title, "New Title");
  assert.equal(history[`${SOURCE_A.id}|movie|42`].categoryId, "5");
});
