import type { VodCatalogItem, VodDetails, VodKind } from "../../domain/vod";
import {
  normalizeVodRating,
  sanitizeSafeVodArtworkUrl,
  sanitizeSafeVodExtension,
  sanitizeSafeVodId,
  sanitizeSafeVodText,
  sanitizeSafeVodYear,
} from "./model.ts";

export type VodPositionKind = "movie" | "episode";

export interface VodPositionMetadata {
  title?: string;
  seriesId?: string;
  seriesTitle?: string;
  episodeTitle?: string;
  season?: number;
  episode?: number;
  categoryId?: string;
  cover?: string | null;
  year?: string | null;
  rating?: number | null;
  containerExtension?: string | null;
}

export interface VodPositionEntry extends VodPositionMetadata {
  position: number;
  duration: number;
  updatedAt: number;
}

export type VodPositionStore = Record<string, VodPositionEntry>;

export const VOD_POSITION_LIMIT = 500;
export const VOD_MINIMUM_SECONDS = 10;
export const VOD_END_FRACTION = 0.95;

const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;
const POSITION_KEY_PATTERN = /^([A-Za-z0-9._-]{1,100})\|(movie|episode)\|([A-Za-z0-9._-]{1,100})$/;

/** Identifies one playable item without ever touching its stream URL. */
export function vodPositionKey(
  sourceId: string | null,
  kind: VodPositionKind,
  itemId: string,
): string | null {
  if (sourceId === null || !SAFE_SEGMENT.test(sourceId) || !SAFE_SEGMENT.test(itemId)) {
    return null;
  }
  return `${sourceId}|${kind}|${itemId}`;
}

export function parseVodPositionKey(
  key: string,
): { sourceId: string; kind: VodPositionKind; itemId: string } | null {
  const match = POSITION_KEY_PATTERN.exec(key);
  if (!match) return null;
  return {
    sourceId: match[1],
    kind: match[2] as VodPositionKind,
    itemId: match[3],
  };
}

export function isVodPositionWorthSaving(position: number | null, duration: number | null): boolean {
  if (position === null || duration === null) return false;
  if (!Number.isFinite(position) || !Number.isFinite(duration)) return false;
  if (duration <= 0) return false;
  if (position < VOD_MINIMUM_SECONDS) return false;
  return position < duration * VOD_END_FRACTION;
}

function sanitizePositiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.floor(value);
  return rounded >= 0 && rounded <= 100_000 ? rounded : undefined;
}

function sanitizePositionMetadata(metadata: VodPositionMetadata | undefined): VodPositionMetadata {
  if (!metadata) return {};
  const result: VodPositionMetadata = {};
  const title = sanitizeSafeVodText(metadata.title, 200);
  if (title !== null) result.title = title;
  const seriesId = sanitizeSafeVodId(metadata.seriesId);
  if (seriesId !== null) result.seriesId = seriesId;
  const seriesTitle = sanitizeSafeVodText(metadata.seriesTitle, 200);
  if (seriesTitle !== null) result.seriesTitle = seriesTitle;
  const episodeTitle = sanitizeSafeVodText(metadata.episodeTitle, 200);
  if (episodeTitle !== null) result.episodeTitle = episodeTitle;
  const season = sanitizePositiveInt(metadata.season);
  if (season !== undefined) result.season = season;
  const episode = sanitizePositiveInt(metadata.episode);
  if (episode !== undefined) result.episode = episode;
  const categoryId = sanitizeSafeVodId(metadata.categoryId);
  if (categoryId !== null) result.categoryId = categoryId;
  const cover = sanitizeSafeVodArtworkUrl(metadata.cover);
  if (cover !== null) result.cover = cover;
  const year = sanitizeSafeVodYear(metadata.year);
  if (year !== null) result.year = year;
  const rating = normalizeVodRating(metadata.rating);
  if (rating !== null) result.rating = rating;
  const containerExtension = sanitizeSafeVodExtension(metadata.containerExtension);
  if (containerExtension !== null) result.containerExtension = containerExtension;
  return result;
}

function mergeMetadata(
  existing: VodPositionEntry | undefined,
  incoming: VodPositionMetadata | undefined,
): VodPositionMetadata {
  const base = sanitizePositionMetadata(existing);
  const next = sanitizePositionMetadata(incoming);
  return {
    ...base,
    ...next,
  };
}

function sameMetadata(left: VodPositionEntry | undefined, right: VodPositionEntry): boolean {
  if (!left) return false;
  return (
    left.title === right.title &&
    left.seriesId === right.seriesId &&
    left.seriesTitle === right.seriesTitle &&
    left.episodeTitle === right.episodeTitle &&
    left.season === right.season &&
    left.episode === right.episode &&
    left.categoryId === right.categoryId &&
    left.cover === right.cover &&
    left.year === right.year &&
    left.rating === right.rating &&
    left.containerExtension === right.containerExtension
  );
}

function sameEntry(left: VodPositionEntry | undefined, right: VodPositionEntry): boolean {
  if (!left) return false;
  return (
    Math.abs(left.position - right.position) < 1 &&
    Math.abs(left.duration - right.duration) < 1 &&
    sameMetadata(left, right)
  );
}

function prune(store: VodPositionStore, limit: number): VodPositionStore {
  const keys = Object.keys(store);
  if (keys.length <= limit) return store;
  const ordered = keys
    .map((key) => [key, store[key].updatedAt] as const)
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit);
  const next: VodPositionStore = {};
  for (const [key] of ordered) next[key] = store[key];
  return next;
}

/**
 * Returns the same store object when nothing changed, so a periodic flush does
 * not rewrite app state every ten seconds.
 */
export function saveVodPosition(
  store: VodPositionStore,
  key: string | null,
  position: number | null,
  duration: number | null,
  now: number,
  metadata?: VodPositionMetadata,
): VodPositionStore {
  if (key === null) return store;
  // Unknown state must never erase a good position: a failed open or a quit
  // that raced the player reports null, not "started over".
  if (position === null || !Number.isFinite(position)) return store;
  if (duration === null || !Number.isFinite(duration) || duration <= 0) return store;
  if (!isVodPositionWorthSaving(position, duration)) {
    return clearVodPosition(store, key);
  }
  const entry: VodPositionEntry = {
    position: Math.floor(position),
    duration: Math.floor(duration),
    updatedAt: now,
    ...mergeMetadata(store[key], metadata),
  };
  if (sameEntry(store[key], entry)) return store;
  return prune({ ...store, [key]: entry }, VOD_POSITION_LIMIT);
}

export function clearVodPosition(store: VodPositionStore, key: string | null): VodPositionStore {
  if (key === null || !(key in store)) return store;
  const next = { ...store };
  delete next[key];
  return next;
}

export function removeSourcePositions(store: VodPositionStore, sourceId: string): VodPositionStore {
  const prefix = `${sourceId}|`;
  const keys = Object.keys(store).filter((key) => key.startsWith(prefix));
  if (keys.length === 0) return store;
  const next = { ...store };
  for (const key of keys) delete next[key];
  return next;
}

/**
 * Enriches existing saved positions (including legacy v0.7.1 entries) when a
 * catalog category is loaded. Never creates entries or guesses series ownership.
 */
export function enrichVodPositionsFromCatalog(
  store: VodPositionStore,
  sourceId: string,
  kind: VodKind,
  items: readonly VodCatalogItem[],
): VodPositionStore {
  if (items.length === 0 || Object.keys(store).length === 0) return store;
  let next: VodPositionStore | null = null;

  if (kind === "movie") {
    for (const item of items) {
      const key = vodPositionKey(sourceId, "movie", item.id);
      if (!key || !(key in store)) continue;
      const existing = (next ?? store)[key];
      const merged: VodPositionEntry = {
        position: existing.position,
        duration: existing.duration,
        updatedAt: existing.updatedAt,
        ...mergeMetadata(existing, {
          title: item.title,
          categoryId: item.categoryId || undefined,
          cover: item.cover,
          year: item.year,
          rating: item.rating,
          containerExtension: item.containerExtension,
        }),
      };
      if (!sameMetadata(existing, merged)) {
        next ??= { ...store };
        next[key] = merged;
      }
    }
    return next ?? store;
  }

  const seriesById = new Map<string, VodCatalogItem>();
  for (const item of items) seriesById.set(item.id, item);

  const prefix = `${sourceId}|episode|`;
  for (const [key, existing] of Object.entries(store)) {
    if (!key.startsWith(prefix) || !existing.seriesId) continue;
    const series = seriesById.get(existing.seriesId);
    if (!series) continue;
    const merged: VodPositionEntry = {
      position: existing.position,
      duration: existing.duration,
      updatedAt: existing.updatedAt,
      ...mergeMetadata(existing, {
        seriesTitle: series.title,
        categoryId: series.categoryId || undefined,
        cover: existing.cover ?? series.cover,
        year: series.year,
        rating: series.rating,
      }),
    };
    if (!sameMetadata(existing, merged)) {
      next ??= { ...store };
      next[key] = merged;
    }
  }
  return next ?? store;
}

/**
 * Enriches existing saved positions (including legacy v0.7.1 episode entries
 * that lacked seriesId) when a title's details are opened.
 */
export function enrichVodPositionsFromDetails(
  store: VodPositionStore,
  sourceId: string,
  details: VodDetails,
  categoryId?: string | null,
): VodPositionStore {
  if (Object.keys(store).length === 0) return store;
  let next: VodPositionStore | null = null;

  if (details.kind === "movie") {
    const key = vodPositionKey(sourceId, "movie", details.id);
    if (!key || !(key in store)) return store;
    const existing = store[key];
    const merged: VodPositionEntry = {
      position: existing.position,
      duration: existing.duration,
      updatedAt: existing.updatedAt,
      ...mergeMetadata(existing, {
        title: details.title,
        categoryId: categoryId ?? existing.categoryId,
        cover: details.cover,
        year: details.year,
        rating: details.rating,
        containerExtension: details.containerExtension,
      }),
    };
    if (!sameMetadata(existing, merged)) {
      return { ...store, [key]: merged };
    }
    return store;
  }

  for (const season of details.seasons) {
    for (const episode of season.episodes) {
      const key = vodPositionKey(sourceId, "episode", episode.id);
      if (!key || !(key in store)) continue;
      const existing = (next ?? store)[key];
      const merged: VodPositionEntry = {
        position: existing.position,
        duration: existing.duration,
        updatedAt: existing.updatedAt,
        ...mergeMetadata(existing, {
          title: `${details.title} — ${episode.title}`,
          seriesId: details.id,
          seriesTitle: details.title,
          episodeTitle: episode.title,
          season: episode.season,
          episode: episode.episode,
          categoryId: categoryId ?? existing.categoryId,
          cover: details.cover ?? episode.cover,
          year: details.year,
          rating: details.rating,
          containerExtension: episode.containerExtension,
        }),
      };
      if (!sameMetadata(existing, merged)) {
        next ??= { ...store };
        next[key] = merged;
      }
    }
  }

  return next ?? store;
}

/** Defensive read of persisted data: anything malformed is treated as absent. */
export function reviveVodPositions(value: unknown): VodPositionStore {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const store: VodPositionStore = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!POSITION_KEY_PATTERN.test(key)) continue;
    if (typeof entry !== "object" || entry === null) continue;
    const candidate = entry as Partial<VodPositionEntry>;
    if (
      typeof candidate.position !== "number" ||
      typeof candidate.duration !== "number" ||
      typeof candidate.updatedAt !== "number" ||
      !Number.isFinite(candidate.position) ||
      !Number.isFinite(candidate.duration) ||
      !Number.isFinite(candidate.updatedAt)
    ) {
      continue;
    }
    store[key] = {
      position: candidate.position,
      duration: candidate.duration,
      updatedAt: candidate.updatedAt,
      ...sanitizePositionMetadata(candidate),
    };
  }
  return prune(store, VOD_POSITION_LIMIT);
}
