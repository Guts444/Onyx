import type { SavedXtreamSource } from "../../domain/sourceProfiles";
import type { VodCatalogItem } from "../../domain/vod";

const SAFE_ID = /^[A-Za-z0-9._-]{1,100}$/;
const SAFE_EXTENSION = /^[A-Za-z0-9]{1,12}$/;
const MAX_ARTWORK_URL_LENGTH = 1024;
const SAFE_ARTWORK_QUERY_VALUE = /^[A-Za-z0-9._-]{1,24}$/;

/**
 * Conservative allowlist of benign display-only query parameters permitted in
 * persisted artwork URLs. Any other query parameter (including cloud presigned
 * bearer parameters such as X-Amz-Signature / X-Amz-Credential /
 * X-Amz-Security-Token) causes the artwork URL to be omitted from persisted
 * metadata while transient in-session display remains separate.
 */
const SAFE_PERSISTED_ARTWORK_QUERY_KEYS = new Set([
  "w",
  "width",
  "h",
  "height",
  "size",
  "q",
  "quality",
  "format",
  "fm",
  "fit",
  "dpr",
]);

export function normalizeVodRating(rating: number | null | undefined): number | null {
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating <= 0) {
    return null;
  }
  return rating;
}

export function formatVodRating(rating: number | null | undefined): string | null {
  const normalized = normalizeVodRating(rating);
  return normalized === null ? null : normalized.toFixed(1);
}

export function sanitizeSafeVodId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_ID.test(trimmed) ? trimmed : null;
}

export function sanitizeSafeVodExtension(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return SAFE_EXTENSION.test(trimmed) ? trimmed : null;
}

function decodePublicPathSegment(segment: string): string | null {
  if (/%[0-9a-fA-F]?([^0-9a-fA-F]|$)/.test(segment)) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(segment);
    if (decoded.includes("%") || decoded.includes("/") || decoded.includes("\\")) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function hasXtreamStreamPath(pathname: string): boolean {
  const rawSegments = pathname.split("/").filter((segment) => segment.length > 0);
  const decodedSegments: string[] = [];
  for (const segment of rawSegments) {
    const decoded = decodePublicPathSegment(segment);
    if (decoded === null) return true;
    decodedSegments.push(decoded.toLowerCase());
  }
  for (let index = 0; index + 3 < decodedSegments.length; index += 1) {
    const head = decodedSegments[index];
    if (
      (head === "live" || head === "movie" || head === "series") &&
      decodedSegments[index + 1].length > 0 &&
      decodedSegments[index + 2].length > 0 &&
      decodedSegments[index + 3].length > 0
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates artwork URLs before storing them in local app state so credentials,
 * auth query parameters, or Xtream stream paths can never be persisted.
 */
export function sanitizeSafeVodArtworkUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ARTWORK_URL_LENGTH) return null;
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username.length > 0 || parsed.password.length > 0) return null;
  if (hasXtreamStreamPath(parsed.pathname)) return null;

  const safeEntries: [string, string][] = [];
  for (const [key, entryValue] of parsed.searchParams.entries()) {
    const normalizedKey = key.trim().toLowerCase();
    if (
      !SAFE_PERSISTED_ARTWORK_QUERY_KEYS.has(normalizedKey) ||
      !SAFE_ARTWORK_QUERY_VALUE.test(entryValue)
    ) {
      return null;
    }
    safeEntries.push([normalizedKey, entryValue]);
  }

  parsed.search = "";
  for (const [key, entryValue] of safeEntries) {
    parsed.searchParams.append(key, entryValue);
  }
  parsed.hash = "";
  const result = parsed.toString();
  return result.length <= MAX_ARTWORK_URL_LENGTH ? result : null;
}

export function resolveVodArtworkSrc(
  src: string | null | undefined,
  failedSrc: string | null,
): string | null {
  if (typeof src !== "string") return null;
  const trimmed = src.trim();
  if (trimmed.length === 0 || failedSrc === trimmed) return null;
  return trimmed;
}

export function sanitizeSafeVodText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return null;
  const lower = cleaned.toLowerCase();
  if (lower.startsWith("bearer ") || /https?:\/\/[^\s]*@/i.test(cleaned)) {
    return null;
  }
  if (/\/(?:live|movie|series)\/[^/\s]+\/[^/\s]+\/[^/\s]+/i.test(cleaned)) {
    return null;
  }
  return cleaned.slice(0, maxLength);
}

export function sanitizeSafeVodYear(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "").slice(0, 4);
  return digits.length === 4 ? digits : null;
}

export function buildXtreamVodStreamUrl(
  source: SavedXtreamSource,
  streamOrigin: string,
  kind: "movie" | "episode",
  itemId: string,
  containerExtension: string,
) {
  const username = source.username.trim();
  const password = source.password;
  if (
    !source.enabled ||
    username.length === 0 ||
    password.length === 0 ||
    !SAFE_ID.test(itemId) ||
    !SAFE_EXTENSION.test(containerExtension)
  ) {
    throw new Error("The VOD playback descriptor is not valid.");
  }

  let origin: URL;
  try {
    origin = new URL(streamOrigin);
  } catch {
    throw new Error("The VOD playback descriptor is not valid.");
  }
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.username.length > 0 ||
    origin.password.length > 0
  ) {
    throw new Error("The VOD playback descriptor is not valid.");
  }

  const section = kind === "movie" ? "movie" : "series";
  origin.pathname = [
    "",
    section,
    encodeURIComponent(username),
    encodeURIComponent(password),
    `${encodeURIComponent(itemId)}.${containerExtension.toLowerCase()}`,
  ].join("/");
  origin.search = "";
  origin.hash = "";
  return origin.toString();
}

export function filterVodCatalog(items: readonly VodCatalogItem[], rawQuery: string) {
  const query = rawQuery.trim().toLocaleLowerCase();
  if (query.length === 0) return [...items];
  return items.filter((item) =>
    [item.title, item.plot ?? "", item.year ?? ""]
      .some((value) => value.toLocaleLowerCase().includes(query)),
  );
}
