export type VodKind = "movie" | "series";

export const VOD_FAVORITES_VIEW_ID = "__onyx_vod_favorites__";
export const VOD_CONTINUE_WATCHING_VIEW_ID = "__onyx_vod_continue_watching__";
export const VOD_RECENTLY_WATCHED_VIEW_ID = "__onyx_vod_recently_watched__";

export type VodPinnedViewId =
  | typeof VOD_FAVORITES_VIEW_ID
  | typeof VOD_CONTINUE_WATCHING_VIEW_ID
  | typeof VOD_RECENTLY_WATCHED_VIEW_ID;

export function isVodPinnedViewId(value: string | null): value is VodPinnedViewId {
  return (
    value === VOD_FAVORITES_VIEW_ID ||
    value === VOD_CONTINUE_WATCHING_VIEW_ID ||
    value === VOD_RECENTLY_WATCHED_VIEW_ID
  );
}

export interface VodNavigationState {
  sourceId: string | null;
  streamOrigin: string | null;
  categories: VodCategory[];
  totalCategoryCount?: number;
  activeCategoryId: string | null;
  searchQuery: string;
  loadingCategories: boolean;
  providerError?: string | null;
  activeCatalogCount: number;
}

export interface VodCategory {
  id: string;
  name: string;
}

export interface VodCategoriesResponse {
  streamOrigin: string;
  categories: VodCategory[];
}

export interface VodCatalogItem {
  id: string;
  title: string;
  categoryId: string;
  cover: string | null;
  plot: string | null;
  rating: number | null;
  year: string | null;
  containerExtension: string | null;
  added: string | null;
}

export interface VodCatalogResponse {
  items: VodCatalogItem[];
  truncated: boolean;
  itemLimit: number;
}

export interface VodEpisode {
  id: string;
  title: string;
  season: number;
  episode: number;
  containerExtension: string;
  plot: string | null;
  durationSecs: number | null;
  cover: string | null;
}

export interface VodSeason {
  number: number;
  name: string;
  cover: string | null;
  episodes: VodEpisode[];
}

export interface VodDetails {
  kind: VodKind;
  id: string;
  title: string;
  plot: string | null;
  cover: string | null;
  backdrop: string | null;
  rating: number | null;
  year: string | null;
  genre: string | null;
  cast: string | null;
  director: string | null;
  durationSecs: number | null;
  containerExtension: string | null;
  seasons: VodSeason[];
}

export interface VodPlaybackItem {
  sourceId: string;
  kind: "movie" | "episode";
  id: string;
  catalogId: string;
  title: string;
  seriesTitle: string | null;
  episodeTitle: string | null;
  categoryId: string | null;
  stream: string;
  cover: string | null;
  plot: string | null;
  year: string | null;
  rating: number | null;
  containerExtension: string | null;
  season: number | null;
  episode: number | null;
  durationSecs: number | null;
}
