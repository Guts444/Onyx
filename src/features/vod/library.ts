import type { SavedXtreamSource } from "../../domain/sourceProfiles";
import type { VodCatalogItem, VodDetails, VodEpisode, VodKind, VodPlaybackItem } from "../../domain/vod";
import {
  buildXtreamVodStreamUrl,
  normalizeVodRating,
  sanitizeSafeVodArtworkUrl,
  sanitizeSafeVodExtension,
  sanitizeSafeVodId,
  sanitizeSafeVodText,
  sanitizeSafeVodYear,
} from "./model.ts";
import {
  clearVodPosition,
  isVodPositionWorthSaving,
  parseVodPositionKey,
  saveVodPosition,
  vodPositionKey,
  type VodPositionEntry,
  type VodPositionMetadata,
  type VodPositionStore,
} from "./positions.ts";

export interface VodFavoriteEntry {
  sourceId: string;
  kind: VodKind;
  id: string;
  title: string;
  categoryId: string | null;
  cover: string | null;
  year: string | null;
  rating: number | null;
  containerExtension: string | null;
  addedAt: number;
}

export type VodFavoriteStore = Record<string, VodFavoriteEntry>;

export interface VodFavoriteInput {
  sourceId: string;
  kind: VodKind;
  id: string;
  title: string;
  categoryId?: string | null;
  cover?: string | null;
  year?: string | null;
  rating?: number | null;
  containerExtension?: string | null;
}

export interface VodHistoryEntry {
  sourceId: string;
  kind: "movie" | "episode";
  id: string;
  catalogId: string;
  title: string;
  episodeTitle: string | null;
  season: number | null;
  episode: number | null;
  categoryId: string | null;
  cover: string | null;
  year: string | null;
  rating: number | null;
  containerExtension: string | null;
  durationSecs: number | null;
  watchedAt: number;
}

export type VodHistoryStore = Record<string, VodHistoryEntry>;

export interface ContinueWatchingItem {
  key: string;
  sourceId: string;
  kind: VodKind;
  /** Movie ID or episode ID to resume. */
  playableId: string;
  /** Movie ID or parent series ID (null only for unlinked v0.7.1 episode entries). */
  catalogId: string | null;
  title: string;
  episodeTitle: string | null;
  season: number | null;
  episode: number | null;
  categoryId: string | null;
  cover: string | null;
  year: string | null;
  rating: number | null;
  containerExtension: string | null;
  position: number;
  duration: number;
  updatedAt: number;
  /** True when loaded from a v0.7.1 episode position lacking series ownership. */
  isLegacyUnlinked: boolean;
}

export const VOD_HISTORY_LIMIT = 200;

const FAVORITE_KEY_PATTERN = /^([A-Za-z0-9._-]{1,100})\|(movie|series)\|([A-Za-z0-9._-]{1,100})$/;
const HISTORY_KEY_PATTERN = /^([A-Za-z0-9._-]{1,100})\|(movie|episode)\|([A-Za-z0-9._-]{1,100})$/;

export function vodFavoriteKey(
  sourceId: string | null,
  kind: VodKind,
  itemId: string,
): string | null {
  const safeSourceId = sanitizeSafeVodId(sourceId);
  const safeItemId = sanitizeSafeVodId(itemId);
  if (!safeSourceId || !safeItemId) return null;
  return `${safeSourceId}|${kind}|${safeItemId}`;
}

export function vodHistoryKey(
  sourceId: string | null,
  kind: "movie" | "episode",
  itemId: string,
): string | null {
  return vodPositionKey(sourceId, kind, itemId);
}

export function isVodFavorite(
  store: VodFavoriteStore,
  sourceId: string | null,
  kind: VodKind,
  itemId: string,
): boolean {
  const key = vodFavoriteKey(sourceId, kind, itemId);
  return key !== null && key in store;
}

export function toggleVodFavorite(
  store: VodFavoriteStore,
  input: VodFavoriteInput,
  now: number,
): VodFavoriteStore {
  const key = vodFavoriteKey(input.sourceId, input.kind, input.id);
  if (!key) return store;
  if (key in store) {
    const next = { ...store };
    delete next[key];
    return next;
  }
  const title = sanitizeSafeVodText(input.title, 200) ?? `Title #${input.id}`;
  const entry: VodFavoriteEntry = {
    sourceId: input.sourceId,
    kind: input.kind,
    id: input.id,
    title,
    categoryId: sanitizeSafeVodId(input.categoryId),
    cover: sanitizeSafeVodArtworkUrl(input.cover),
    year: sanitizeSafeVodYear(input.year),
    rating: normalizeVodRating(input.rating),
    containerExtension: sanitizeSafeVodExtension(input.containerExtension),
    addedAt: now,
  };
  return { ...store, [key]: entry };
}

export function removeVodFavorite(store: VodFavoriteStore, key: string | null): VodFavoriteStore {
  if (!key || !(key in store)) return store;
  const next = { ...store };
  delete next[key];
  return next;
}

export function removeSourceVodFavorites(
  store: VodFavoriteStore,
  sourceId: string,
): VodFavoriteStore {
  const prefix = `${sourceId}|`;
  const keys = Object.keys(store).filter((key) => key.startsWith(prefix));
  if (keys.length === 0) return store;
  const next = { ...store };
  for (const key of keys) delete next[key];
  return next;
}

function sameFavoriteMetadata(left: VodFavoriteEntry, right: VodFavoriteEntry): boolean {
  return (
    left.title === right.title &&
    left.categoryId === right.categoryId &&
    left.cover === right.cover &&
    left.year === right.year &&
    left.rating === right.rating &&
    left.containerExtension === right.containerExtension
  );
}

export function enrichVodFavoritesFromCatalog(
  store: VodFavoriteStore,
  sourceId: string,
  kind: VodKind,
  items: readonly VodCatalogItem[],
): VodFavoriteStore {
  if (items.length === 0 || Object.keys(store).length === 0) return store;
  let next: VodFavoriteStore | null = null;
  for (const item of items) {
    const key = vodFavoriteKey(sourceId, kind, item.id);
    if (!key || !(key in store)) continue;
    const existing = (next ?? store)[key];
    const updated: VodFavoriteEntry = {
      ...existing,
      title: sanitizeSafeVodText(item.title, 200) ?? existing.title,
      categoryId: sanitizeSafeVodId(item.categoryId) ?? existing.categoryId,
      cover: sanitizeSafeVodArtworkUrl(item.cover) ?? sanitizeSafeVodArtworkUrl(existing.cover),
      year: sanitizeSafeVodYear(item.year) ?? existing.year,
      rating: normalizeVodRating(item.rating) ?? existing.rating,
      containerExtension: sanitizeSafeVodExtension(item.containerExtension) ?? existing.containerExtension,
    };
    if (!sameFavoriteMetadata(existing, updated)) {
      next ??= { ...store };
      next[key] = updated;
    }
  }
  return next ?? store;
}

export function enrichVodFavoritesFromDetails(
  store: VodFavoriteStore,
  sourceId: string,
  details: VodDetails,
  categoryId?: string | null,
): VodFavoriteStore {
  const key = vodFavoriteKey(sourceId, details.kind, details.id);
  if (!key || !(key in store)) return store;
  const existing = store[key];
  const updated: VodFavoriteEntry = {
    ...existing,
    title: sanitizeSafeVodText(details.title, 200) ?? existing.title,
    categoryId: sanitizeSafeVodId(categoryId) ?? existing.categoryId,
    cover: sanitizeSafeVodArtworkUrl(details.cover) ?? sanitizeSafeVodArtworkUrl(existing.cover),
    year: sanitizeSafeVodYear(details.year) ?? existing.year,
    rating: normalizeVodRating(details.rating) ?? existing.rating,
    containerExtension: sanitizeSafeVodExtension(details.containerExtension) ?? existing.containerExtension,
  };
  if (sameFavoriteMetadata(existing, updated)) return store;
  return { ...store, [key]: updated };
}

/**
 * Validates persisted VOD favorites on read. Valid favorites are never silently
 * evicted by a count cap.
 */
export function reviveVodFavorites(value: unknown): VodFavoriteStore {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const store: VodFavoriteStore = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const match = FAVORITE_KEY_PATTERN.exec(key);
    if (!match || typeof raw !== "object" || raw === null) continue;
    const [, sourceId, kind, id] = match;
    const candidate = raw as Partial<VodFavoriteEntry>;
    const addedAt =
      typeof candidate.addedAt === "number" && Number.isFinite(candidate.addedAt)
        ? candidate.addedAt
        : 0;
    const title = sanitizeSafeVodText(candidate.title, 200) ?? `Title #${id}`;
    store[key] = {
      sourceId,
      kind: kind as VodKind,
      id,
      title,
      categoryId: sanitizeSafeVodId(candidate.categoryId),
      cover: sanitizeSafeVodArtworkUrl(candidate.cover),
      year: sanitizeSafeVodYear(candidate.year),
      rating: normalizeVodRating(candidate.rating),
      containerExtension: sanitizeSafeVodExtension(candidate.containerExtension),
      addedAt,
    };
  }
  return store;
}

function pruneHistory(store: VodHistoryStore, limit: number): VodHistoryStore {
  const keys = Object.keys(store);
  if (keys.length <= limit) return store;
  const ordered = keys
    .map((key) => [key, store[key].watchedAt] as const)
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit);
  const next: VodHistoryStore = {};
  for (const [key] of ordered) next[key] = store[key];
  return next;
}

function sanitizeOptionalNumber(value: unknown, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.floor(value);
  return rounded >= 0 && rounded <= max ? rounded : null;
}

export function recordVodHistory(
  store: VodHistoryStore,
  item: VodPlaybackItem,
  now: number,
): VodHistoryStore {
  const key = vodHistoryKey(item.sourceId, item.kind, item.id);
  const catalogId = sanitizeSafeVodId(item.catalogId);
  if (!key || !catalogId) return store;
  const existing = store[key];
  const displayTitle = item.kind === "episode"
    ? sanitizeSafeVodText(item.seriesTitle ?? item.title, 200) ?? existing?.title ?? `Series #${catalogId}`
    : sanitizeSafeVodText(item.title, 200) ?? existing?.title ?? `Movie #${item.id}`;
  const episodeTitle = item.kind === "episode"
    ? sanitizeSafeVodText(item.episodeTitle, 200) ?? existing?.episodeTitle ?? null
    : null;
  const entry: VodHistoryEntry = {
    sourceId: item.sourceId,
    kind: item.kind,
    id: item.id,
    catalogId,
    title: displayTitle,
    episodeTitle,
    season: item.kind === "episode" ? sanitizeOptionalNumber(item.season, 10_000) ?? existing?.season ?? null : null,
    episode: item.kind === "episode" ? sanitizeOptionalNumber(item.episode, 100_000) ?? existing?.episode ?? null : null,
    categoryId: sanitizeSafeVodId(item.categoryId) ?? existing?.categoryId ?? null,
    cover: sanitizeSafeVodArtworkUrl(item.cover) ?? sanitizeSafeVodArtworkUrl(existing?.cover),
    year: sanitizeSafeVodYear(item.year) ?? existing?.year ?? null,
    rating: normalizeVodRating(item.rating) ?? existing?.rating ?? null,
    containerExtension: sanitizeSafeVodExtension(item.containerExtension) ?? existing?.containerExtension ?? null,
    durationSecs: sanitizeOptionalNumber(item.durationSecs, 86_400 * 7) ?? existing?.durationSecs ?? null,
    watchedAt: now,
  };
  return pruneHistory({ ...store, [key]: entry }, VOD_HISTORY_LIMIT);
}

export interface VodHistorySectionCounts {
  total: number;
  visible: number;
  hidden: number;
}

/**
 * Counts every history entry that `clearVodHistoryForSection` will delete for
 * `(sourceId, sectionKind)`, separated into currently visible vs hidden-group
 * entries so UI counts and confirmation text always match the mutation scope.
 */
export function countVodHistoryForSection(
  store: VodHistoryStore,
  sourceId: string | null,
  sectionKind: VodKind,
  hiddenCategories: ReadonlySet<string>,
): VodHistorySectionCounts {
  if (!sourceId) return { total: 0, visible: 0, hidden: 0 };
  const entryKind = sectionKind === "movie" ? "movie" : "episode";
  let total = 0;
  let hidden = 0;
  for (const entry of Object.values(store)) {
    if (entry.sourceId !== sourceId || entry.kind !== entryKind) continue;
    total += 1;
    if (isHiddenCategory(entry.categoryId, hiddenCategories)) {
      hidden += 1;
    }
  }
  return { total, visible: total - hidden, hidden };
}

export function describeClearVodHistoryScope(params: {
  counts: VodHistorySectionCounts;
  sectionLabel: string;
  providerName: string;
}): string {
  const { counts, sectionLabel, providerName } = params;
  const entryWord = counts.total === 1 ? "entry" : "entries";
  const hiddenClause =
    counts.hidden > 0
      ? `, including ${counts.hidden} in hidden groups`
      : ", including any entries from hidden groups";
  return `This removes all ${counts.total} ${entryWord} from Recently Watched in ${sectionLabel} for ${providerName}${hiddenClause}. Your Favorites, Continue Watching resume positions, other sections, and other providers will be kept.`;
}

export function clearVodHistoryForSection(
  store: VodHistoryStore,
  sourceId: string,
  sectionKind: VodKind,
): VodHistoryStore {
  const entryKind = sectionKind === "movie" ? "movie" : "episode";
  const prefix = `${sourceId}|${entryKind}|`;
  const keys = Object.keys(store).filter((key) => key.startsWith(prefix));
  if (keys.length === 0) return store;
  const next = { ...store };
  for (const key of keys) delete next[key];
  return next;
}

export function removeSourceVodHistory(
  store: VodHistoryStore,
  sourceId: string,
): VodHistoryStore {
  const prefix = `${sourceId}|`;
  const keys = Object.keys(store).filter((key) => key.startsWith(prefix));
  if (keys.length === 0) return store;
  const next = { ...store };
  for (const key of keys) delete next[key];
  return next;
}

function sameHistoryMetadata(left: VodHistoryEntry, right: VodHistoryEntry): boolean {
  return (
    left.title === right.title &&
    left.episodeTitle === right.episodeTitle &&
    left.season === right.season &&
    left.episode === right.episode &&
    left.categoryId === right.categoryId &&
    left.cover === right.cover &&
    left.year === right.year &&
    left.rating === right.rating &&
    left.containerExtension === right.containerExtension &&
    left.durationSecs === right.durationSecs
  );
}

export function enrichVodHistoryFromCatalog(
  store: VodHistoryStore,
  sourceId: string,
  kind: VodKind,
  items: readonly VodCatalogItem[],
): VodHistoryStore {
  if (items.length === 0 || Object.keys(store).length === 0) return store;
  let next: VodHistoryStore | null = null;
  const byId = new Map<string, VodCatalogItem>();
  for (const item of items) byId.set(item.id, item);

  const prefix = `${sourceId}|${kind === "movie" ? "movie" : "episode"}|`;
  for (const [key, existing] of Object.entries(store)) {
    if (!key.startsWith(prefix)) continue;
    const item = byId.get(existing.catalogId);
    if (!item) continue;
    const updated: VodHistoryEntry = {
      ...existing,
      title: sanitizeSafeVodText(item.title, 200) ?? existing.title,
      categoryId: sanitizeSafeVodId(item.categoryId) ?? existing.categoryId,
      cover: sanitizeSafeVodArtworkUrl(item.cover) ?? sanitizeSafeVodArtworkUrl(existing.cover),
      year: sanitizeSafeVodYear(item.year) ?? existing.year,
      rating: normalizeVodRating(item.rating) ?? existing.rating,
      containerExtension: kind === "movie"
        ? sanitizeSafeVodExtension(item.containerExtension) ?? existing.containerExtension
        : existing.containerExtension,
    };
    if (!sameHistoryMetadata(existing, updated)) {
      next ??= { ...store };
      next[key] = updated;
    }
  }
  return next ?? store;
}

export function enrichVodHistoryFromDetails(
  store: VodHistoryStore,
  sourceId: string,
  details: VodDetails,
  categoryId?: string | null,
): VodHistoryStore {
  if (Object.keys(store).length === 0) return store;
  let next: VodHistoryStore | null = null;

  if (details.kind === "movie") {
    const key = vodHistoryKey(sourceId, "movie", details.id);
    if (!key || !(key in store)) return store;
    const existing = store[key];
    const updated: VodHistoryEntry = {
      ...existing,
      title: sanitizeSafeVodText(details.title, 200) ?? existing.title,
      categoryId: sanitizeSafeVodId(categoryId) ?? existing.categoryId,
      cover: sanitizeSafeVodArtworkUrl(details.cover) ?? sanitizeSafeVodArtworkUrl(existing.cover),
      year: sanitizeSafeVodYear(details.year) ?? existing.year,
      rating: normalizeVodRating(details.rating) ?? existing.rating,
      containerExtension: sanitizeSafeVodExtension(details.containerExtension) ?? existing.containerExtension,
      durationSecs: sanitizeOptionalNumber(details.durationSecs, 86_400 * 7) ?? existing.durationSecs,
    };
    return sameHistoryMetadata(existing, updated) ? store : { ...store, [key]: updated };
  }

  for (const season of details.seasons) {
    for (const episode of season.episodes) {
      const key = vodHistoryKey(sourceId, "episode", episode.id);
      if (!key || !(key in store)) continue;
      const existing = (next ?? store)[key];
      const updated: VodHistoryEntry = {
        ...existing,
        title: sanitizeSafeVodText(details.title, 200) ?? existing.title,
        episodeTitle: sanitizeSafeVodText(episode.title, 200) ?? existing.episodeTitle,
        season: episode.season,
        episode: episode.episode,
        categoryId: sanitizeSafeVodId(categoryId) ?? existing.categoryId,
        cover: sanitizeSafeVodArtworkUrl(details.cover ?? episode.cover) ?? sanitizeSafeVodArtworkUrl(existing.cover),
        year: sanitizeSafeVodYear(details.year) ?? existing.year,
        rating: normalizeVodRating(details.rating) ?? existing.rating,
        containerExtension: sanitizeSafeVodExtension(episode.containerExtension) ?? existing.containerExtension,
        durationSecs: sanitizeOptionalNumber(episode.durationSecs, 86_400 * 7) ?? existing.durationSecs,
      };
      if (!sameHistoryMetadata(existing, updated)) {
        next ??= { ...store };
        next[key] = updated;
      }
    }
  }
  return next ?? store;
}

export function reviveVodHistory(value: unknown): VodHistoryStore {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const store: VodHistoryStore = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const match = HISTORY_KEY_PATTERN.exec(key);
    if (!match || typeof raw !== "object" || raw === null) continue;
    const [, sourceId, kind, id] = match;
    const candidate = raw as Partial<VodHistoryEntry>;
    const catalogId = sanitizeSafeVodId(candidate.catalogId) ?? (kind === "movie" ? id : null);
    if (!catalogId) continue;
    if (typeof candidate.watchedAt !== "number" || !Number.isFinite(candidate.watchedAt)) continue;
    const title =
      sanitizeSafeVodText(candidate.title, 200) ??
      (kind === "movie" ? `Movie #${id}` : `Series #${catalogId}`);
    store[key] = {
      sourceId,
      kind: kind as "movie" | "episode",
      id,
      catalogId,
      title,
      episodeTitle: kind === "episode" ? sanitizeSafeVodText(candidate.episodeTitle, 200) : null,
      season: kind === "episode" ? sanitizeOptionalNumber(candidate.season, 10_000) : null,
      episode: kind === "episode" ? sanitizeOptionalNumber(candidate.episode, 100_000) : null,
      categoryId: sanitizeSafeVodId(candidate.categoryId),
      cover: sanitizeSafeVodArtworkUrl(candidate.cover),
      year: sanitizeSafeVodYear(candidate.year),
      rating: normalizeVodRating(candidate.rating),
      containerExtension: sanitizeSafeVodExtension(candidate.containerExtension),
      durationSecs: sanitizeOptionalNumber(candidate.durationSecs, 86_400 * 7),
      watchedAt: candidate.watchedAt,
    };
  }
  return pruneHistory(store, VOD_HISTORY_LIMIT);
}

/**
 * Extracts safe metadata from an active playback item so saved positions remain
 * self-describing after restart without persisting stream URLs or credentials.
 */
export function buildPositionMetadataFromPlaybackItem(item: VodPlaybackItem): VodPositionMetadata {
  return {
    title: item.title,
    seriesId: item.kind === "episode" ? item.catalogId : undefined,
    seriesTitle: item.kind === "episode" ? (item.seriesTitle ?? undefined) : undefined,
    episodeTitle: item.kind === "episode" ? (item.episodeTitle ?? undefined) : undefined,
    season: item.kind === "episode" && item.season !== null ? item.season : undefined,
    episode: item.kind === "episode" && item.episode !== null ? item.episode : undefined,
    categoryId: item.categoryId ?? undefined,
    cover: item.cover,
    year: item.year,
    rating: item.rating,
    containerExtension: item.containerExtension,
  };
}

/**
 * Saves VOD progress strictly under `item.sourceId` (the VOD provider), never
 * under the currently active Live TV source.
 */
export function commitVodPlaybackPosition(
  store: VodPositionStore,
  item: VodPlaybackItem,
  position: number | null,
  duration: number | null,
  now: number,
): VodPositionStore {
  const key = vodPositionKey(item.sourceId, item.kind, item.id);
  if (!key) return store;
  return saveVodPosition(
    store,
    key,
    position,
    duration,
    now,
    buildPositionMetadataFromPlaybackItem(item),
  );
}

/**
 * Clears saved progress for a completed VOD item under its actual VOD source.
 */
export function clearCompletedVodPlaybackPosition(
  store: VodPositionStore,
  item: VodPlaybackItem,
): VodPositionStore {
  const key = vodPositionKey(item.sourceId, item.kind, item.id);
  return clearVodPosition(store, key);
}

export function formatEpisodeTag(season: number | null, episode: number | null): string | null {
  if (season === null && episode === null) return null;
  if (season !== null && episode !== null) return `S${season} E${episode}`;
  if (episode !== null) return `E${episode}`;
  return `S${season}`;
}

function matchesSearch(fields: readonly (string | null | undefined)[], rawQuery: string): boolean {
  const query = rawQuery.trim().toLocaleLowerCase();
  if (query.length === 0) return true;
  return fields.some((value) => (value ?? "").toLocaleLowerCase().includes(query));
}

function isHiddenCategory(categoryId: string | null | undefined, hiddenCategories: ReadonlySet<string>): boolean {
  return typeof categoryId === "string" && categoryId.length > 0 && hiddenCategories.has(categoryId);
}

export function selectVodFavorites(
  store: VodFavoriteStore,
  sourceId: string | null,
  kind: VodKind,
  hiddenCategories: ReadonlySet<string>,
  searchQuery = "",
): VodFavoriteEntry[] {
  if (!sourceId) return [];
  return Object.values(store)
    .filter(
      (entry) =>
        entry.sourceId === sourceId &&
        entry.kind === kind &&
        !isHiddenCategory(entry.categoryId, hiddenCategories) &&
        matchesSearch([entry.title, entry.year], searchQuery),
    )
    .sort((left, right) => right.addedAt - left.addedAt || left.title.localeCompare(right.title));
}

export function selectVodHistory(
  store: VodHistoryStore,
  sourceId: string | null,
  kind: VodKind,
  hiddenCategories: ReadonlySet<string>,
  searchQuery = "",
): VodHistoryEntry[] {
  if (!sourceId) return [];
  const entryKind = kind === "movie" ? "movie" : "episode";
  return Object.values(store)
    .filter((entry) => {
      if (entry.sourceId !== sourceId || entry.kind !== entryKind) return false;
      if (isHiddenCategory(entry.categoryId, hiddenCategories)) return false;
      const episodeTag = formatEpisodeTag(entry.season, entry.episode);
      return matchesSearch([entry.title, entry.episodeTitle, episodeTag, entry.year], searchQuery);
    })
    .sort((left, right) => right.watchedAt - left.watchedAt || left.title.localeCompare(right.title));
}

function toContinueWatchingMovie(
  key: string,
  sourceId: string,
  itemId: string,
  entry: VodPositionEntry,
): ContinueWatchingItem {
  return {
    key,
    sourceId,
    kind: "movie",
    playableId: itemId,
    catalogId: itemId,
    title: entry.title ?? `Movie #${itemId}`,
    episodeTitle: null,
    season: null,
    episode: null,
    categoryId: entry.categoryId ?? null,
    cover: entry.cover ?? null,
    year: entry.year ?? null,
    rating: normalizeVodRating(entry.rating),
    containerExtension: entry.containerExtension ?? null,
    position: entry.position,
    duration: entry.duration,
    updatedAt: entry.updatedAt,
    isLegacyUnlinked: false,
  };
}

function toContinueWatchingEpisode(
  key: string,
  sourceId: string,
  itemId: string,
  entry: VodPositionEntry,
): ContinueWatchingItem {
  const isLegacyUnlinked = !entry.seriesId;
  return {
    key,
    sourceId,
    kind: "series",
    playableId: itemId,
    catalogId: entry.seriesId ?? null,
    title: entry.seriesTitle ?? (entry.seriesId ? `Series #${entry.seriesId}` : `Episode #${itemId}`),
    episodeTitle: entry.episodeTitle ?? null,
    season: entry.season ?? null,
    episode: entry.episode ?? null,
    categoryId: entry.categoryId ?? null,
    cover: entry.cover ?? null,
    year: entry.year ?? null,
    rating: normalizeVodRating(entry.rating),
    containerExtension: entry.containerExtension ?? null,
    position: entry.position,
    duration: entry.duration,
    updatedAt: entry.updatedAt,
    isLegacyUnlinked,
  };
}

/**
 * Selects resumable items for Continue Watching scoped to a provider and section.
 * For TV Shows, groups linked episodes into a single card per series carrying
 * the latest resumable episode while preserving unlinked legacy v0.7.1 entries.
 */
export function selectVodContinueWatching(
  positions: VodPositionStore,
  sourceId: string | null,
  kind: VodKind,
  hiddenCategories: ReadonlySet<string>,
  searchQuery = "",
): ContinueWatchingItem[] {
  if (!sourceId) return [];
  const positionKind = kind === "movie" ? "movie" : "episode";
  const items: ContinueWatchingItem[] = [];
  const latestBySeriesId = new Map<string, ContinueWatchingItem>();

  for (const [key, entry] of Object.entries(positions)) {
    const parsed = parseVodPositionKey(key);
    if (!parsed || parsed.sourceId !== sourceId || parsed.kind !== positionKind) continue;
    if (!isVodPositionWorthSaving(entry.position, entry.duration)) continue;
    if (isHiddenCategory(entry.categoryId, hiddenCategories)) continue;

    if (kind === "movie") {
      items.push(toContinueWatchingMovie(key, sourceId, parsed.itemId, entry));
      continue;
    }

    const candidate = toContinueWatchingEpisode(key, sourceId, parsed.itemId, entry);
    if (candidate.catalogId === null) {
      items.push(candidate);
      continue;
    }
    const current = latestBySeriesId.get(candidate.catalogId);
    if (!current || candidate.updatedAt > current.updatedAt) {
      latestBySeriesId.set(candidate.catalogId, candidate);
    }
  }

  for (const grouped of latestBySeriesId.values()) {
    items.push(grouped);
  }

  return items
    .filter((item) => {
      const episodeTag = formatEpisodeTag(item.season, item.episode);
      return matchesSearch([item.title, item.episodeTitle, episodeTag, item.year], searchQuery);
    })
    .sort((left, right) => right.updatedAt - left.updatedAt || left.title.localeCompare(right.title));
}

export function createMoviePlaybackItem(params: {
  source: SavedXtreamSource;
  streamOrigin: string;
  id: string;
  title: string;
  containerExtension: string;
  categoryId?: string | null;
  cover?: string | null;
  plot?: string | null;
  year?: string | null;
  rating?: number | null;
  durationSecs?: number | null;
}): VodPlaybackItem {
  return {
    sourceId: params.source.id,
    kind: "movie",
    id: params.id,
    catalogId: params.id,
    title: params.title,
    seriesTitle: null,
    episodeTitle: null,
    categoryId: params.categoryId ?? null,
    stream: buildXtreamVodStreamUrl(
      params.source,
      params.streamOrigin,
      "movie",
      params.id,
      params.containerExtension,
    ),
    cover: params.cover ?? null,
    plot: params.plot ?? null,
    year: params.year ?? null,
    rating: normalizeVodRating(params.rating),
    containerExtension: params.containerExtension,
    season: null,
    episode: null,
    durationSecs: params.durationSecs ?? null,
  };
}

export function createEpisodePlaybackItem(params: {
  source: SavedXtreamSource;
  streamOrigin: string;
  seriesId: string;
  seriesTitle: string;
  episode: Pick<
    VodEpisode,
    "id" | "title" | "season" | "episode" | "containerExtension" | "plot" | "durationSecs" | "cover"
  >;
  categoryId?: string | null;
  seriesCover?: string | null;
  seriesPlot?: string | null;
  year?: string | null;
  rating?: number | null;
}): VodPlaybackItem {
  const { episode } = params;
  return {
    sourceId: params.source.id,
    kind: "episode",
    id: episode.id,
    catalogId: params.seriesId,
    title: `${params.seriesTitle} — ${episode.title}`,
    seriesTitle: params.seriesTitle,
    episodeTitle: episode.title,
    categoryId: params.categoryId ?? null,
    stream: buildXtreamVodStreamUrl(
      params.source,
      params.streamOrigin,
      "episode",
      episode.id,
      episode.containerExtension,
    ),
    cover: params.seriesCover ?? episode.cover ?? null,
    plot: episode.plot ?? params.seriesPlot ?? null,
    year: params.year ?? null,
    rating: normalizeVodRating(params.rating),
    containerExtension: episode.containerExtension,
    season: episode.season,
    episode: episode.episode,
    durationSecs: episode.durationSecs,
  };
}
