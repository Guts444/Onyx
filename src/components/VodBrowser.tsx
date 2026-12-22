import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { SavedXtreamSource } from "../domain/sourceProfiles";
import {
  isVodPinnedViewId,
  VOD_CONTINUE_WATCHING_VIEW_ID,
  VOD_FAVORITES_VIEW_ID,
  VOD_RECENTLY_WATCHED_VIEW_ID,
  type VodCatalogItem,
  type VodDetails,
  type VodKind,
  type VodNavigationState,
  type VodPlaybackItem,
} from "../domain/vod";
import { getErrorMessage } from "../features/errors/messages";
import {
  cancelVodOperation,
  createVodOperationId,
  fetchVodCatalog,
  fetchVodCategories,
  fetchVodDetails,
} from "../features/vod/api";
import { resolveVodDetailsView } from "../features/vod/detailsState";
import {
  countVodHistoryForSection,
  createEpisodePlaybackItem,
  createMoviePlaybackItem,
  describeClearVodHistoryScope,
  formatEpisodeTag,
  isVodFavorite,
  selectVodContinueWatching,
  selectVodFavorites,
  selectVodHistory,
  type ContinueWatchingItem,
  type VodFavoriteInput,
  type VodFavoriteStore,
  type VodHistoryEntry,
  type VodHistoryStore,
} from "../features/vod/library";
import { filterVodCatalog, formatVodRating } from "../features/vod/model";
import { vodPositionKey, type VodPositionStore } from "../features/vod/positions";
import { resolveVodProviderPlaybackState } from "../features/vod/providerState";
import { createVodResumeCoordinator } from "../features/vod/resumeCoordinator";
import { VodArtworkImage } from "./VodArtworkImage";

interface VodBrowserProps {
  kind: VodKind;
  sources: SavedXtreamSource[];
  preferredSourceId: string | null;
  isActive: boolean;
  navigation: VodNavigationState;
  hiddenCategoryIds: string[];
  positions: VodPositionStore;
  favorites: VodFavoriteStore;
  history: VodHistoryStore;
  navigationResetTick: number;
  onNavigationChange: (patch: Partial<VodNavigationState>) => void;
  onPlay: (item: VodPlaybackItem, startAt?: number | null) => void;
  onToggleFavorite: (input: VodFavoriteInput) => void;
  onClearHistory: (sourceId: string, kind: VodKind) => void;
  onClearPosition: (key: string) => void;
  onEnrichCatalog: (sourceId: string, kind: VodKind, items: VodCatalogItem[]) => void;
  onEnrichDetails: (sourceId: string, details: VodDetails, categoryId?: string | null) => void;
}

interface SelectedVodTitle extends VodCatalogItem {
  preferredSeason?: number | null;
}

interface VodCardContextMenu {
  x: number;
  y: number;
  title: string;
  catalogItem: SelectedVodTitle | null;
  favoriteInput: VodFavoriteInput | null;
  resumeAction: (() => void) | null;
  resumeLabel: string | null;
  startOverAction: (() => void) | null;
  removePositionKey: string | null;
  returnFocusTo: HTMLElement | null;
}

const PAGE_SIZE = 72;

function formatDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function formatPosition(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
    : `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function formatWatchedAt(timestamp: number) {
  try {
    return new Intl.DateTimeFormat([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(timestamp);
  } catch {
    return "";
  }
}

function progressPercentage(position: number, duration: number) {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(2, Math.min(100, Math.round((position / duration) * 100)));
}

export function VodBrowser({
  kind,
  sources,
  preferredSourceId,
  isActive,
  navigation,
  hiddenCategoryIds,
  positions,
  favorites,
  history,
  navigationResetTick,
  onNavigationChange,
  onPlay,
  onToggleFavorite,
  onClearHistory,
  onClearPosition,
  onEnrichCatalog,
  onEnrichDetails,
}: VodBrowserProps) {
  const [sourceId, setSourceId] = useState<string | null>(navigation.sourceId ?? preferredSourceId);
  const [catalog, setCatalog] = useState<VodCatalogItem[]>([]);
  const [renderLimit, setRenderLimit] = useState(PAGE_SIZE);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [providerRetryTick, setProviderRetryTick] = useState(0);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogLimitNotice, setCatalogLimitNotice] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<SelectedVodTitle | null>(null);
  const [details, setDetails] = useState<VodDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [detailsRetryTick, setDetailsRetryTick] = useState(0);
  const [seasonNumber, setSeasonNumber] = useState<number | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [directActionError, setDirectActionError] = useState<string | null>(null);
  const [resumingKey, setResumingKey] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<VodCardContextMenu | null>(null);
  const [confirmClearHistoryOpen, setConfirmClearHistoryOpen] = useState(false);

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const activeCategoryRef = useRef<string | null>(navigation.activeCategoryId);
  const streamOriginRef = useRef<string | null>(navigation.streamOrigin);
  const lastProviderKeyRef = useRef<string | null>(null);
  const resumeCoordinatorRef = useRef(createVodResumeCoordinator(cancelVodOperation));
  const feedbackTimerRef = useRef<number | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const clearHistoryTriggerRef = useRef<HTMLButtonElement | null>(null);
  const clearHistoryCancelRef = useRef<HTMLButtonElement | null>(null);

  activeCategoryRef.current = navigation.activeCategoryId;
  streamOriginRef.current = navigation.streamOrigin;

  const deferredQuery = useDeferredValue(navigation.searchQuery);
  const source = sources.find((candidate) => candidate.id === sourceId) ?? sources[0] ?? null;
  resumeCoordinatorRef.current.syncContext({ isActive, sourceId: source?.id ?? null });
  const hiddenCategorySet = useMemo(() => new Set(hiddenCategoryIds), [hiddenCategoryIds]);
  const visibleCategories = useMemo(
    () => navigation.categories.filter((category) => !hiddenCategorySet.has(category.id)),
    [hiddenCategorySet, navigation.categories],
  );
  const categoryId = navigation.activeCategoryId;
  const isPinnedView = isVodPinnedViewId(categoryId);
  const providerPlaybackState = useMemo(
    () =>
      resolveVodProviderPlaybackState({
        streamOrigin: navigation.streamOrigin,
        loadingCategories: navigation.loadingCategories,
        providerError,
        providerName: source?.name ?? "this provider",
      }),
    [navigation.loadingCategories, navigation.streamOrigin, providerError, source?.name],
  );

  const detailsView = useMemo(
    () =>
      resolveVodDetailsView({
        kind,
        selectedItem,
        details,
        loading: detailsLoading,
        error: detailsError,
      }),
    [details, detailsError, detailsLoading, kind, selectedItem],
  );
  const activeDetails = detailsView.activeDetails;

  const moviePositionKey = source && activeDetails && kind === "movie"
    ? vodPositionKey(source.id, "movie", activeDetails.id)
    : null;
  const savedMoviePosition = moviePositionKey ? positions[moviePositionKey] ?? null : null;

  const favoriteItems = useMemo(
    () => selectVodFavorites(favorites, source?.id ?? null, kind, hiddenCategorySet, deferredQuery),
    [deferredQuery, favorites, hiddenCategorySet, kind, source?.id],
  );
  const continueItems = useMemo(
    () => selectVodContinueWatching(positions, source?.id ?? null, kind, hiddenCategorySet, deferredQuery),
    [deferredQuery, hiddenCategorySet, kind, positions, source?.id],
  );
  const historyItems = useMemo(
    () => selectVodHistory(history, source?.id ?? null, kind, hiddenCategorySet, deferredQuery),
    [deferredQuery, hiddenCategorySet, history, kind, source?.id],
  );
  const historySectionCounts = useMemo(
    () => countVodHistoryForSection(history, source?.id ?? null, kind, hiddenCategorySet),
    [hiddenCategorySet, history, kind, source?.id],
  );

  function showFeedback(text: string) {
    setActionFeedback(text);
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setActionFeedback(null);
    }, 3500);
  }

  function cancelPendingDirectResume() {
    resumeCoordinatorRef.current.invalidate();
    setResumingKey(null);
  }

  function openSelectedTitle(item: SelectedVodTitle) {
    cancelPendingDirectResume();
    setSelectedItem(item);
  }

  useEffect(() => {
    if (!isActive) {
      setResumingKey(null);
    }
  }, [isActive]);

  useEffect(() => () => {
    cancelPendingDirectResume();
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
  }, []);

  useEffect(() => {
    if (source && source.id !== sourceId) setSourceId(source.id);
  }, [source, sourceId]);

  useEffect(() => {
    if (!source) return undefined;
    const providerKey = `${kind}|${source.id}|${source.updatedAt}`;
    const isRetrySameProvider = lastProviderKeyRef.current === providerKey;
    lastProviderKeyRef.current = providerKey;

    cancelPendingDirectResume();
    const categoriesOperationId = createVodOperationId(`${kind}_categories`);
    let cancelled = false;
    const preservePinned = isVodPinnedViewId(activeCategoryRef.current);

    if (isRetrySameProvider) {
      onNavigationChange({ loadingCategories: true, providerError: null });
    } else {
      onNavigationChange({
        sourceId: source.id,
        streamOrigin: null,
        categories: [],
        activeCategoryId: preservePinned ? activeCategoryRef.current : null,
        searchQuery: "",
        loadingCategories: true,
        providerError: null,
        activeCatalogCount: 0,
      });
      setCatalogError(null);
      setCatalogLimitNotice(null);
      setCatalog([]);
      setSelectedItem(null);
      setDetails(null);
      setDetailsError(null);
      setRenderLimit(PAGE_SIZE);
    }
    setProviderError(null);
    setDirectActionError(null);

    void fetchVodCategories(source, kind, categoriesOperationId)
      .then((response) => {
        if (cancelled) return;
        const nextCategories = response.categories;
        const nextVisible = nextCategories.filter((category) => !hiddenCategorySet.has(category.id));
        const currentView = activeCategoryRef.current;
        const nextActive = isVodPinnedViewId(currentView)
          ? currentView
          : nextVisible.some((category) => category.id === currentView)
          ? currentView
          : nextVisible[0]?.id ?? VOD_FAVORITES_VIEW_ID;
        setProviderError(null);
        onNavigationChange({
          streamOrigin: response.streamOrigin,
          categories: nextCategories,
          activeCategoryId: nextActive,
          providerError: null,
        });
      })
      .catch((error) => {
        if (!cancelled) {
          const safeError = getErrorMessage(error, "The provider connection could not be established.");
          setProviderError(safeError);
          onNavigationChange({ providerError: safeError });
        }
      })
      .finally(() => {
        if (!cancelled) onNavigationChange({ loadingCategories: false });
      });

    return () => {
      cancelled = true;
      void cancelVodOperation(categoriesOperationId).catch(() => undefined);
    };
  }, [kind, source?.id, source?.updatedAt, providerRetryTick]);

  useEffect(() => {
    if (
      categoryId === null ||
      isVodPinnedViewId(categoryId) ||
      visibleCategories.some((category) => category.id === categoryId)
    ) {
      return;
    }
    onNavigationChange({
      activeCategoryId: visibleCategories[0]?.id ?? VOD_FAVORITES_VIEW_ID,
      activeCatalogCount: 0,
    });
  }, [categoryId, visibleCategories]);

  useEffect(() => {
    cancelPendingDirectResume();
    setSelectedItem(null);
    setDetails(null);
    setDetailsError(null);
    setContextMenu(null);
  }, [navigationResetTick]);

  useEffect(() => {
    cancelPendingDirectResume();
    setDirectActionError(null);
    setContextMenu(null);
    setSelectedItem(null);
    setDetails(null);
    setDetailsError(null);

    if (!source || categoryId === null || isVodPinnedViewId(categoryId)) {
      setLoadingCatalog(false);
      setCatalogError(null);
      setCatalogLimitNotice(null);
      if (!isVodPinnedViewId(categoryId)) {
        setCatalog([]);
        onNavigationChange({ activeCatalogCount: 0 });
      }
      return undefined;
    }

    const operationId = createVodOperationId(`${kind}_catalog`);
    let cancelled = false;
    setLoadingCatalog(true);
    setCatalogError(null);
    setCatalogLimitNotice(null);
    setCatalog([]);
    onNavigationChange({ activeCatalogCount: 0 });
    setRenderLimit(PAGE_SIZE);

    void fetchVodCatalog(source, kind, categoryId, operationId)
      .then((response) => {
        if (!cancelled) {
          setCatalog(response.items);
          setCatalogLimitNotice(
            response.truncated
              ? `This provider category exceeds Onyx's safety limit. Showing the first ${response.itemLimit.toLocaleString()} valid titles.`
              : null,
          );
          onNavigationChange({ activeCatalogCount: response.items.length });
          onEnrichCatalog(source.id, kind, response.items);
        }
      })
      .catch((error) => {
        if (!cancelled) setCatalogError(getErrorMessage(error, "The provider catalog could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });

    return () => {
      cancelled = true;
      void cancelVodOperation(operationId).catch(() => undefined);
    };
  }, [categoryId, kind, source?.id, source?.updatedAt]);

  useEffect(() => {
    if (!selectedItem || !source) {
      setDetails(null);
      setDetailsLoading(false);
      setDetailsError(null);
      setSeasonNumber(null);
      return undefined;
    }
    const operationId = createVodOperationId(`${kind}_details`);
    let cancelled = false;
    setDetails(null);
    setDetailsLoading(true);
    setDetailsError(null);
    setSeasonNumber(null);

    void fetchVodDetails(source, kind, selectedItem.id, operationId)
      .then((nextDetails) => {
        if (cancelled) return;
        setDetails(nextDetails);
        const preferredSeason =
          selectedItem.preferredSeason !== undefined &&
          selectedItem.preferredSeason !== null &&
          nextDetails.seasons.some((season) => season.number === selectedItem.preferredSeason)
            ? selectedItem.preferredSeason
            : nextDetails.seasons[0]?.number ?? null;
        setSeasonNumber(preferredSeason);
        onEnrichDetails(source.id, nextDetails, selectedItem.categoryId || null);
      })
      .catch((error) => {
        if (!cancelled) setDetailsError(getErrorMessage(error, "The title details could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) setDetailsLoading(false);
      });

    return () => {
      cancelled = true;
      void cancelVodOperation(operationId).catch(() => undefined);
    };
  }, [detailsRetryTick, kind, selectedItem?.id, source?.id, source?.updatedAt]);

  const filteredCatalog = useMemo(
    () => filterVodCatalog(catalog, deferredQuery),
    [catalog, deferredQuery],
  );

  const activeListLength =
    categoryId === VOD_FAVORITES_VIEW_ID
      ? favoriteItems.length
      : categoryId === VOD_CONTINUE_WATCHING_VIEW_ID
      ? continueItems.length
      : categoryId === VOD_RECENTLY_WATCHED_VIEW_ID
      ? historyItems.length
      : filteredCatalog.length;

  useEffect(() => {
    setRenderLimit(PAGE_SIZE);
  }, [categoryId, deferredQuery, kind, source?.id]);

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || renderLimit >= activeListLength) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRenderLimit((current) => Math.min(activeListLength, current + PAGE_SIZE));
        }
      },
      { rootMargin: "500px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [activeListLength, renderLimit, selectedItem]);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const frameId = window.requestAnimationFrame(() => {
      const firstItem = contextMenuRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])");
      firstItem?.focus();
    });
    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (contextMenuRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };
    const handleResize = () => setContextMenu(null);
    window.addEventListener("mousedown", handleOutsideMouseDown);
    window.addEventListener("resize", handleResize);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("mousedown", handleOutsideMouseDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!confirmClearHistoryOpen) return undefined;
    const frameId = window.requestAnimationFrame(() => {
      clearHistoryCancelRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [confirmClearHistoryOpen]);

  if (!isActive) return null;

  if (!source) {
    return (
      <section className="panel vod-empty-state">
        <span className="sidebar__eyebrow">{kind === "movie" ? "Movies" : "TV Shows"}</span>
        <h1>Add an Xtream source first</h1>
        <p>VOD libraries are available from enabled Xtream providers. Open Settings → Sources to add one.</p>
      </section>
    );
  }

  const activeCategoryName =
    categoryId === VOD_FAVORITES_VIEW_ID
      ? "Favorites"
      : categoryId === VOD_CONTINUE_WATCHING_VIEW_ID
      ? "Continue Watching"
      : categoryId === VOD_RECENTLY_WATCHED_VIEW_ID
      ? "Recently Watched"
      : visibleCategories.find((category) => category.id === categoryId)?.name ??
        (kind === "movie" ? "Movies" : "TV Shows");

  const trimmedQuery = navigation.searchQuery.trim();

  function closeContextMenu(restoreFocus = false) {
    const target = restoreFocus ? contextMenu?.returnFocusTo : null;
    setContextMenu(null);
    if (target) {
      window.requestAnimationFrame(() => target.focus());
    }
  }

  function handleContextMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeContextMenu(true);
      return;
    }
    if (event.key === "Tab") {
      setContextMenu(null);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [
      ...(contextMenuRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? []),
    ];
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
        ? items.length - 1
        : currentIndex < 0
        ? 0
        : (currentIndex + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[nextIndex].focus();
  }

  function openCardContextMenu(
    menu: Omit<VodCardContextMenu, "x" | "y">,
    clientX: number,
    clientY: number,
  ) {
    const maxLeft = Math.max(16, window.innerWidth - 236);
    const maxTop = Math.max(16, window.innerHeight - 210);
    setContextMenu({
      ...menu,
      x: Math.min(clientX, maxLeft),
      y: Math.min(clientY, maxTop),
    });
  }

  function toggleFavoriteWithFeedback(input: VodFavoriteInput) {
    const currentlyFavorite = isVodFavorite(favorites, input.sourceId, input.kind, input.id);
    onToggleFavorite(input);
    showFeedback(
      currentlyFavorite
        ? `Removed “${input.title}” from Favorites.`
        : `Added “${input.title}” to Favorites.`,
    );
  }

  function playMovie(startAt: number | null) {
    cancelPendingDirectResume();
    if (!isActive || !activeDetails || !source) return;
    const streamOrigin = streamOriginRef.current;
    if (!streamOrigin) {
      setDirectActionError(
        providerPlaybackState.disabledReason ?? "Playback is unavailable until Onyx reconnects to the provider.",
      );
      return;
    }
    const extension = activeDetails.containerExtension ?? selectedItem?.containerExtension ?? "mp4";
    onPlay(
      createMoviePlaybackItem({
        source,
        streamOrigin,
        id: activeDetails.id,
        title: activeDetails.title,
        containerExtension: extension,
        categoryId: selectedItem?.categoryId || null,
        cover: activeDetails.cover ?? selectedItem?.cover ?? null,
        plot: activeDetails.plot ?? selectedItem?.plot ?? null,
        year: activeDetails.year ?? selectedItem?.year ?? null,
        rating: activeDetails.rating ?? selectedItem?.rating ?? null,
        durationSecs: activeDetails.durationSecs,
      }),
      startAt,
    );
  }

  function playEpisode(
    episode: VodDetails["seasons"][number]["episodes"][number],
    startAt: number | null,
  ) {
    cancelPendingDirectResume();
    if (!isActive || !activeDetails || !source) return;
    const streamOrigin = streamOriginRef.current;
    if (!streamOrigin) {
      setDirectActionError(
        providerPlaybackState.disabledReason ?? "Playback is unavailable until Onyx reconnects to the provider.",
      );
      return;
    }
    onPlay(
      createEpisodePlaybackItem({
        source,
        streamOrigin,
        seriesId: activeDetails.id,
        seriesTitle: activeDetails.title,
        episode,
        categoryId: selectedItem?.categoryId || null,
        seriesCover: activeDetails.cover ?? selectedItem?.cover ?? null,
        seriesPlot: activeDetails.plot ?? selectedItem?.plot ?? null,
        year: activeDetails.year ?? selectedItem?.year ?? null,
        rating: activeDetails.rating ?? selectedItem?.rating ?? null,
      }),
      startAt,
    );
  }

  async function handleDirectResume(item: ContinueWatchingItem, startAt: number | null) {
    // Every newer playback intent invalidates any older in-flight Resume lookup,
    // including when the new intent takes the fast path without fetching details.
    cancelPendingDirectResume();
    if (!isActive || !source) return;
    const streamOrigin = streamOriginRef.current;
    if (!streamOrigin) {
      setDirectActionError("Still connecting to the provider. Try again in a moment.");
      return;
    }

    setDirectActionError(null);

    if (item.kind === "movie" && item.containerExtension) {
      onPlay(
        createMoviePlaybackItem({
          source,
          streamOrigin,
          id: item.playableId,
          title: item.title,
          containerExtension: item.containerExtension,
          categoryId: item.categoryId,
          cover: item.cover,
          year: item.year,
          rating: item.rating,
          durationSecs: item.duration,
        }),
        startAt,
      );
      return;
    }

    if (item.kind === "series" && item.catalogId && item.containerExtension) {
      onPlay(
        createEpisodePlaybackItem({
          source,
          streamOrigin,
          seriesId: item.catalogId,
          seriesTitle: item.title,
          categoryId: item.categoryId,
          seriesCover: item.cover,
          year: item.year,
          rating: item.rating,
          episode: {
            id: item.playableId,
            title: item.episodeTitle ?? (formatEpisodeTag(item.season, item.episode) ?? `Episode #${item.playableId}`),
            season: item.season ?? 0,
            episode: item.episode ?? 0,
            containerExtension: item.containerExtension,
            plot: null,
            durationSecs: item.duration,
            cover: item.cover,
          },
        }),
        startAt,
      );
      return;
    }

    if (!item.catalogId) {
      setDirectActionError("Open this show in its category once to link full episode details.");
      return;
    }

    const operationId = createVodOperationId(`${kind}_resume`);
    const token = resumeCoordinatorRef.current.begin(source.id, operationId);
    if (!token) return;
    setResumingKey(item.key);

    try {
      const fetched = await fetchVodDetails(source, item.kind, item.catalogId, operationId);
      const latestOrigin = streamOriginRef.current;
      if (!resumeCoordinatorRef.current.canDispatch(token, Boolean(latestOrigin)) || !latestOrigin) {
        return;
      }
      onEnrichDetails(source.id, fetched, item.categoryId);

      if (item.kind === "movie") {
        const extension = fetched.containerExtension ?? "mp4";
        onPlay(
          createMoviePlaybackItem({
            source,
            streamOrigin: latestOrigin,
            id: fetched.id,
            title: fetched.title,
            containerExtension: extension,
            categoryId: item.categoryId,
            cover: fetched.cover ?? item.cover,
            plot: fetched.plot,
            year: fetched.year ?? item.year,
            rating: fetched.rating ?? item.rating,
            durationSecs: fetched.durationSecs ?? item.duration,
          }),
          startAt,
        );
        return;
      }

      const matchedEpisode = fetched.seasons
        .flatMap((season) => season.episodes)
        .find((episode) => episode.id === item.playableId);
      if (!matchedEpisode) {
        setDirectActionError("This episode is no longer available from the provider.");
        return;
      }
      onPlay(
        createEpisodePlaybackItem({
          source,
          streamOrigin: latestOrigin,
          seriesId: fetched.id,
          seriesTitle: fetched.title,
          categoryId: item.categoryId,
          seriesCover: fetched.cover ?? item.cover,
          seriesPlot: fetched.plot,
          year: fetched.year ?? item.year,
          rating: fetched.rating ?? item.rating,
          episode: matchedEpisode,
        }),
        startAt,
      );
    } catch (error) {
      if (!resumeCoordinatorRef.current.canDispatch(token, true)) return;
      setDirectActionError(getErrorMessage(error, "This title could not be resumed from the provider."));
    } finally {
      if (resumeCoordinatorRef.current.finish(token)) {
        setResumingKey(null);
      }
    }
  }

  function handleDirectPlayHistoryItem(entry: VodHistoryEntry, startAt: number | null) {
    if (!source || !navigation.streamOrigin) {
      setDirectActionError("Still connecting to the provider. Try again in a moment.");
      return;
    }
    const syntheticContinue: ContinueWatchingItem = {
      key: `history:${entry.sourceId}|${entry.kind}|${entry.id}`,
      sourceId: entry.sourceId,
      kind: entry.kind === "movie" ? "movie" : "series",
      playableId: entry.id,
      catalogId: entry.catalogId,
      title: entry.title,
      episodeTitle: entry.episodeTitle,
      season: entry.season,
      episode: entry.episode,
      categoryId: entry.categoryId,
      cover: entry.cover,
      year: entry.year,
      rating: entry.rating,
      containerExtension: entry.containerExtension,
      position: startAt ?? 0,
      duration: entry.durationSecs ?? 0,
      updatedAt: entry.watchedAt,
      isLegacyUnlinked: false,
    };
    void handleDirectResume(syntheticContinue, startAt);
  }

  if (selectedItem) {
    const activeSeason = activeDetails?.seasons.find((season) => season.number === seasonNumber) ?? null;
    const isSelectedFavorite = isVodFavorite(favorites, source.id, kind, selectedItem.id);
    const detailsRatingLabel = formatVodRating(activeDetails?.rating ?? selectedItem.rating);
    const selectedFavoriteInput: VodFavoriteInput = {
      sourceId: source.id,
      kind,
      id: selectedItem.id,
      title: activeDetails?.title ?? selectedItem.title,
      categoryId: selectedItem.categoryId || null,
      cover: activeDetails?.cover ?? selectedItem.cover ?? null,
      year: activeDetails?.year ?? selectedItem.year ?? null,
      rating: activeDetails?.rating ?? selectedItem.rating ?? null,
      containerExtension: activeDetails?.containerExtension ?? selectedItem.containerExtension ?? null,
    };

    return (
      <section className="vod-details">
        <div className="vod-details__topbar">
          <button
            type="button"
            className="control-button vod-back-button"
            onClick={() => setSelectedItem(null)}
          >
            ← Back to {activeCategoryName}
          </button>
          {actionFeedback ? (
            <div className="vod-feedback-pill" role="status" aria-live="polite">
              {actionFeedback}
            </div>
          ) : null}
        </div>

        {providerPlaybackState.bannerMessage ? (
          <div className="sidebar__notice vod-inline-notice" role="alert">
            <span>{providerPlaybackState.bannerMessage}</span>
            <button
              type="button"
              className="control-button vod-inline-notice__action"
              disabled={!providerPlaybackState.canRetryConnection}
              onClick={() => setProviderRetryTick((tick) => tick + 1)}
            >
              {navigation.loadingCategories ? "Retrying…" : "Retry connection"}
            </button>
          </div>
        ) : null}

        <div
          className="panel vod-details__hero"
          style={
            activeDetails?.backdrop
              ? {
                  backgroundImage: `linear-gradient(90deg, rgba(7, 13, 21, .97), rgba(7, 13, 21, .74)), url("${activeDetails.backdrop}")`,
                }
              : undefined
          }
        >
          <VodArtworkImage
            className="vod-details__poster"
            src={activeDetails?.cover ?? selectedItem.cover}
            fallback={
              <div className="vod-details__poster vod-poster-placeholder">
                {selectedItem.title.slice(0, 1)}
              </div>
            }
          />

          <div className="vod-details__copy">
            <span className="sidebar__eyebrow">{kind === "movie" ? "Movie" : "TV Show"}</span>
            <h1>{activeDetails?.title ?? selectedItem.title}</h1>
            <div className="vod-meta-row">
              {activeDetails?.year ?? selectedItem.year ? (
                <span>{activeDetails?.year ?? selectedItem.year}</span>
              ) : null}
              {detailsRatingLabel ? <span>★ {detailsRatingLabel}</span> : null}
              {formatDuration(activeDetails?.durationSecs ?? null) ? (
                <span>{formatDuration(activeDetails?.durationSecs ?? null)}</span>
              ) : null}
              {activeDetails?.genre ? <span>{activeDetails.genre}</span> : null}
            </div>

            {detailsView.synopsis.kind === "plot" ? (
              <p>{detailsView.synopsis.text}</p>
            ) : detailsView.synopsis.kind === "loading" ? (
              <div className="vod-details__skeleton" aria-busy="true" aria-live="polite">
                <span className="vod-skeleton-line" />
                <span className="vod-skeleton-line vod-skeleton-line--short" />
                <span className="vod-loading-copy">Loading details…</span>
              </div>
            ) : detailsView.synopsis.kind === "error" ? (
              <div className="vod-details__error" role="alert">
                <span>{detailsView.synopsis.message}</span>
                <div className="vod-details__error-actions">
                  <button
                    type="button"
                    className="control-button"
                    onClick={() => setDetailsRetryTick((tick) => tick + 1)}
                  >
                    Retry
                  </button>
                  {isSelectedFavorite ? (
                    <button
                      type="button"
                      className="control-button control-button--danger"
                      onClick={() => toggleFavoriteWithFeedback(selectedFavoriteInput)}
                    >
                      Remove from Favorites
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="vod-details__muted">No description was provided.</p>
            )}

            {activeDetails?.director ? <small>Director: {activeDetails.director}</small> : null}
            {activeDetails?.cast ? <small>Cast: {activeDetails.cast}</small> : null}
            {detailsLoading && detailsView.synopsis.kind === "plot" ? (
              <span className="vod-loading-copy" aria-live="polite">
                Loading full details…
              </span>
            ) : null}
            {detailsError && detailsView.synopsis.kind === "plot" ? (
              <div className="vod-details__error" role="alert">
                <span>{detailsError}</span>
                <div className="vod-details__error-actions">
                  <button
                    type="button"
                    className="control-button"
                    onClick={() => setDetailsRetryTick((tick) => tick + 1)}
                  >
                    Retry
                  </button>
                  {isSelectedFavorite ? (
                    <button
                      type="button"
                      className="control-button control-button--danger"
                      onClick={() => toggleFavoriteWithFeedback(selectedFavoriteInput)}
                    >
                      Remove from Favorites
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="vod-resume-actions">
              {kind === "movie" && activeDetails ? (
                savedMoviePosition ? (
                  <>
                    <button
                      type="button"
                      className="control-button control-button--primary vod-play-button"
                      disabled={!providerPlaybackState.canPlay}
                      title={providerPlaybackState.disabledReason ?? undefined}
                      onClick={() => playMovie(savedMoviePosition.position)}
                    >
                      ▶ Resume from {formatPosition(savedMoviePosition.position)}
                    </button>
                    <button
                      type="button"
                      className="control-button"
                      disabled={!providerPlaybackState.canPlay}
                      title={providerPlaybackState.disabledReason ?? undefined}
                      onClick={() => playMovie(null)}
                    >
                      Start over
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="control-button control-button--primary vod-play-button"
                    disabled={!providerPlaybackState.canPlay}
                    title={providerPlaybackState.disabledReason ?? undefined}
                    onClick={() => playMovie(null)}
                  >
                    ▶ Play Movie
                  </button>
                )
              ) : null}

              <button
                type="button"
                className={`control-button vod-favorite-button ${
                  isSelectedFavorite ? "vod-favorite-button--active" : ""
                }`}
                aria-pressed={isSelectedFavorite}
                onClick={() => toggleFavoriteWithFeedback(selectedFavoriteInput)}
              >
                <span aria-hidden="true">{isSelectedFavorite ? "★" : "☆"}</span>
                <span>{isSelectedFavorite ? "Favorited" : "Add to Favorites"}</span>
              </button>
            </div>
            {!providerPlaybackState.canPlay && providerPlaybackState.disabledReason ? (
              <p className="vod-details__muted">{providerPlaybackState.disabledReason}</p>
            ) : null}
          </div>
        </div>

        {kind === "series" && activeDetails ? (
          <div className="panel vod-episodes">
            <div className="vod-season-tabs" role="tablist" aria-label="Seasons">
              {activeDetails.seasons.map((season) => (
                <button
                  key={season.number}
                  type="button"
                  role="tab"
                  aria-selected={season.number === seasonNumber}
                  className={`control-button ${
                    season.number === seasonNumber ? "control-button--primary" : ""
                  }`}
                  onClick={() => setSeasonNumber(season.number)}
                >
                  {season.name}
                </button>
              ))}
            </div>
            {activeSeason ? (
              <div className="vod-episode-list">
                {activeSeason.episodes.map((episode) => {
                  const episodeKey = source
                    ? vodPositionKey(source.id, "episode", episode.id)
                    : null;
                  const saved = episodeKey ? positions[episodeKey] ?? null : null;
                  return (
                    <article key={episode.id} className="vod-episode-card">
                      <VodArtworkImage
                        src={episode.cover}
                        loading="lazy"
                        fallback={<div className="vod-episode-card__placeholder">E{episode.episode}</div>}
                      />
                      <div>
                        <span className="sidebar__eyebrow">
                          Season {episode.season}, Episode {episode.episode}
                        </span>
                        <h3>{episode.title}</h3>
                        <p>{episode.plot ?? "No episode description was provided."}</p>
                        <div className="vod-episode-meta">
                          {formatDuration(episode.durationSecs) ? (
                            <small>{formatDuration(episode.durationSecs)}</small>
                          ) : null}
                          {saved ? (
                            <small>
                              Saved at {formatPosition(saved.position)} / {formatPosition(saved.duration)}
                            </small>
                          ) : null}
                        </div>
                      </div>
                      {saved ? (
                        <div className="vod-episode-actions">
                          <button
                            type="button"
                            className="control-button control-button--primary"
                            disabled={!providerPlaybackState.canPlay}
                            title={providerPlaybackState.disabledReason ?? undefined}
                            onClick={() => playEpisode(episode, saved.position)}
                          >
                            ▶ Resume {formatPosition(saved.position)}
                          </button>
                          <button
                            type="button"
                            className="control-button"
                            disabled={!providerPlaybackState.canPlay}
                            title={providerPlaybackState.disabledReason ?? undefined}
                            onClick={() => playEpisode(episode, null)}
                          >
                            Start over
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="control-button control-button--primary"
                          disabled={!providerPlaybackState.canPlay}
                          title={providerPlaybackState.disabledReason ?? undefined}
                          onClick={() => playEpisode(episode, null)}
                        >
                          ▶ Play
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state">No episodes were provided for this series.</div>
            )}
          </div>
        ) : null}
      </section>
    );
  }

  const sectionLabel = kind === "movie" ? "Movies" : "TV Shows";
  const headerSubtitle =
    categoryId === VOD_FAVORITES_VIEW_ID
      ? `Saved ${kind === "movie" ? "movies" : "series"} for ${source.name}. Saved locally without downloading the full catalog.`
      : categoryId === VOD_CONTINUE_WATCHING_VIEW_ID
      ? `Pick up where you left off in ${source.name}.`
      : categoryId === VOD_RECENTLY_WATCHED_VIEW_ID
      ? `Recently started ${kind === "movie" ? "movies" : "episodes"} for ${source.name}.`
      : "Loaded one provider category at a time, keeping Live TV startup fast.";

  return (
    <section className="vod-browser">
      <header className="vod-browser__header">
        <div>
          <span className="sidebar__eyebrow">
            {sectionLabel} • {activeCategoryName}
          </span>
          <h1>{isPinnedView ? activeCategoryName : sectionLabel}</h1>
          <p>{headerSubtitle}</p>
        </div>

        <div className="vod-browser__header-actions">
          {categoryId === VOD_RECENTLY_WATCHED_VIEW_ID && historySectionCounts.total > 0 ? (
            <button
              ref={clearHistoryTriggerRef}
              type="button"
              className="control-button control-button--danger"
              onClick={() => setConfirmClearHistoryOpen(true)}
            >
              Clear history
            </button>
          ) : null}
          <label className="vod-source-select">
            <span>Provider</span>
            <select value={source.id} onChange={(event) => setSourceId(event.currentTarget.value)}>
              {sources.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <div className="vod-live-region" role="status" aria-live="polite">
        {actionFeedback ? <div className="vod-feedback-pill">{actionFeedback}</div> : null}
      </div>

      {providerPlaybackState.bannerMessage ? (
        <div className="sidebar__notice vod-inline-notice" role="alert">
          <span>{providerPlaybackState.bannerMessage}</span>
          <button
            type="button"
            className="control-button vod-inline-notice__action"
            disabled={!providerPlaybackState.canRetryConnection}
            onClick={() => setProviderRetryTick((tick) => tick + 1)}
          >
            {navigation.loadingCategories ? "Retrying…" : "Retry connection"}
          </button>
        </div>
      ) : null}

      {directActionError ? (
        <div className="sidebar__notice vod-inline-notice" role="alert">
          <span>{directActionError}</span>
          <button
            type="button"
            className="control-button vod-inline-notice__action"
            onClick={() => setDirectActionError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {navigation.loadingCategories && !isPinnedView ? (
        <div className="panel vod-empty-state">
          <strong>Loading groups…</strong>
          <span>Onyx loads one provider category at a time instead of downloading the entire VOD catalog.</span>
        </div>
      ) : null}

      {loadingCatalog && !isPinnedView ? (
        <div className="panel vod-empty-state">
          <strong>Loading {activeCategoryName}…</strong>
          <span>Large categories can take a moment on first open.</span>
        </div>
      ) : null}

      {catalogError && !isPinnedView ? <div className="sidebar__notice">{catalogError}</div> : null}
      {catalogLimitNotice && !isPinnedView ? (
        <div className="sidebar__notice">{catalogLimitNotice}</div>
      ) : null}

      {/* Pinned View: Favorites */}
      {categoryId === VOD_FAVORITES_VIEW_ID ? (
        favoriteItems.length === 0 ? (
          <div className="panel vod-empty-state">
            <strong>
              {trimmedQuery.length > 0
                ? `No favorite ${kind === "movie" ? "movies" : "TV shows"} match “${trimmedQuery}”`
                : `No favorite ${kind === "movie" ? "movies" : "TV shows"} yet`}
            </strong>
            <span>
              {trimmedQuery.length > 0
                ? "Clear the search to view all saved favorites for this provider."
                : `Select the star on any ${kind === "movie" ? "movie" : "TV show"} poster or details page to save it here as your watchlist for ${source.name}.`}
            </span>
            {trimmedQuery.length > 0 ? (
              <button
                type="button"
                className="control-button"
                onClick={() => onNavigationChange({ searchQuery: "" })}
              >
                Clear search
              </button>
            ) : null}
          </div>
        ) : (
          <div className="vod-grid">
            {favoriteItems.slice(0, renderLimit).map((item) => {
              const ratingLabel = formatVodRating(item.rating);
              const catalogItem: SelectedVodTitle = {
                id: item.id,
                title: item.title,
                categoryId: item.categoryId ?? "",
                cover: item.cover,
                plot: null,
                rating: item.rating,
                year: item.year,
                containerExtension: item.containerExtension,
                added: null,
              };
              const favoriteInput: VodFavoriteInput = {
                sourceId: source.id,
                kind,
                id: item.id,
                title: item.title,
                categoryId: item.categoryId,
                cover: item.cover,
                year: item.year,
                rating: item.rating,
                containerExtension: item.containerExtension,
              };
              const movieKey = kind === "movie" ? vodPositionKey(source.id, "movie", item.id) : null;
              const savedMovie = movieKey ? positions[movieKey] ?? null : null;

              return (
                <article
                  key={`${item.sourceId}|${item.kind}|${item.id}`}
                  className="vod-card"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openCardContextMenu(
                      {
                        title: item.title,
                        catalogItem,
                        favoriteInput,
                        resumeAction: null,
                        resumeLabel: null,
                        startOverAction: null,
                        removePositionKey: null,
                        returnFocusTo: event.currentTarget.querySelector("button"),
                      },
                      event.clientX,
                      event.clientY,
                    );
                  }}
                >
                  <div className="vod-card__poster-wrap">
                    <button
                      type="button"
                      className="vod-card__trigger"
                      onClick={() => openSelectedTitle(catalogItem)}
                    >
                      <div className="vod-card__poster">
                        <VodArtworkImage
                          src={item.cover}
                          loading="lazy"
                          fallback={<span className="vod-card__initial">{item.title.slice(0, 1)}</span>}
                        />
                        {ratingLabel ? <span className="vod-card__rating">★ {ratingLabel}</span> : null}
                        {savedMovie ? (
                          <div
                            className="vod-card__progress-track"
                            role="progressbar"
                            aria-label={`Watched ${progressPercentage(savedMovie.position, savedMovie.duration)}%`}
                            aria-valuenow={progressPercentage(savedMovie.position, savedMovie.duration)}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <span
                              style={{
                                width: `${progressPercentage(savedMovie.position, savedMovie.duration)}%`,
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                      <strong className="vod-card__title" title={item.title}>
                        {item.title}
                      </strong>
                      <span className="vod-card__meta">
                        {[
                          item.year,
                          kind === "series" ? "Series" : null,
                          savedMovie ? `Resume ${formatPosition(savedMovie.position)}` : null,
                        ]
                          .filter(Boolean)
                          .join(" • ") || (kind === "movie" ? "Movie" : "TV Show")}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="vod-card__favorite vod-card__favorite--active"
                      aria-pressed={true}
                      aria-label={`Remove ${item.title} from favorites`}
                      title="Remove from Favorites"
                      onClick={() => toggleFavoriteWithFeedback(favoriteInput)}
                    >
                      ★
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : null}

      {/* Pinned View: Continue Watching */}
      {categoryId === VOD_CONTINUE_WATCHING_VIEW_ID ? (
        continueItems.length === 0 ? (
          <div className="panel vod-empty-state">
            <strong>
              {trimmedQuery.length > 0
                ? `No in-progress ${kind === "movie" ? "movies" : "TV shows"} match “${trimmedQuery}”`
                : `Nothing to continue in ${sectionLabel}`}
            </strong>
            <span>
              {trimmedQuery.length > 0
                ? "Clear the search to view all in-progress titles for this provider."
                : `Watch at least 10 seconds of a ${kind === "movie" ? "movie" : "show episode"} on ${source.name} to resume it here.`}
            </span>
            {trimmedQuery.length > 0 ? (
              <button
                type="button"
                className="control-button"
                onClick={() => onNavigationChange({ searchQuery: "" })}
              >
                Clear search
              </button>
            ) : null}
          </div>
        ) : (
          <div className="vod-grid vod-grid--library">
            {continueItems.slice(0, renderLimit).map((item) => {
              const pct = progressPercentage(item.position, item.duration);
              const episodeTag = formatEpisodeTag(item.season, item.episode);
              const ratingLabel = formatVodRating(item.rating);
              const canOpenDetails = item.catalogId !== null;
              const catalogItem: SelectedVodTitle | null = item.catalogId
                ? {
                    id: item.catalogId,
                    title: item.title,
                    categoryId: item.categoryId ?? "",
                    cover: item.cover,
                    plot: null,
                    rating: item.rating,
                    year: item.year,
                    containerExtension: item.kind === "movie" ? item.containerExtension : null,
                    added: null,
                    preferredSeason: item.season,
                  }
                : null;
              const favoriteInput: VodFavoriteInput | null = item.catalogId
                ? {
                    sourceId: source.id,
                    kind,
                    id: item.catalogId,
                    title: item.title,
                    categoryId: item.categoryId,
                    cover: item.cover,
                    year: item.year,
                    rating: item.rating,
                    containerExtension: item.kind === "movie" ? item.containerExtension : null,
                  }
                : null;
              const isFav = item.catalogId
                ? isVodFavorite(favorites, source.id, kind, item.catalogId)
                : false;
              const isResumingThis = resumingKey === item.key;
              const resumeButtonLabel = episodeTag
                ? `▶ Resume ${episodeTag} (${formatPosition(item.position)})`
                : `▶ Resume ${formatPosition(item.position)}`;

              return (
                <article
                  key={item.key}
                  className="vod-card vod-card--continue"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openCardContextMenu(
                      {
                        title: item.title,
                        catalogItem,
                        favoriteInput,
                        resumeAction: item.isLegacyUnlinked
                          ? null
                          : () => {
                              void handleDirectResume(item, item.position);
                            },
                        resumeLabel: `Resume from ${formatPosition(item.position)}`,
                        startOverAction: item.isLegacyUnlinked
                          ? null
                          : () => {
                              void handleDirectResume(item, null);
                            },
                        removePositionKey: item.key,
                        returnFocusTo: event.currentTarget.querySelector("button"),
                      },
                      event.clientX,
                      event.clientY,
                    );
                  }}
                >
                  <div className="vod-card__poster-wrap">
                    <button
                      type="button"
                      className="vod-card__trigger"
                      disabled={!canOpenDetails}
                      onClick={() => {
                        if (catalogItem) openSelectedTitle(catalogItem);
                      }}
                    >
                      <div className="vod-card__poster">
                        <VodArtworkImage
                          src={item.cover}
                          loading="lazy"
                          fallback={<span className="vod-card__initial">{item.title.slice(0, 1)}</span>}
                        />
                        {ratingLabel ? <span className="vod-card__rating">★ {ratingLabel}</span> : null}
                        <div
                          className="vod-card__progress-track"
                          role="progressbar"
                          aria-label={`${pct}% watched`}
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                      <strong className="vod-card__title" title={item.title}>
                        {item.title}
                      </strong>
                      {kind === "series" ? (
                        <span className="vod-card__subtitle" title={item.episodeTitle ?? undefined}>
                          {item.isLegacyUnlinked
                            ? "Saved progress — open show to link details"
                            : [episodeTag, item.episodeTitle].filter(Boolean).join(" • ") ||
                              `Episode #${item.playableId}`}
                        </span>
                      ) : null}
                      <span className="vod-card__meta">
                        {formatPosition(item.position)} / {formatPosition(item.duration)}
                      </span>
                    </button>

                    {favoriteInput ? (
                      <button
                        type="button"
                        className={`vod-card__favorite ${isFav ? "vod-card__favorite--active" : ""}`}
                        aria-pressed={isFav}
                        aria-label={
                          isFav
                            ? `Remove ${item.title} from favorites`
                            : `Add ${item.title} to favorites`
                        }
                        title={isFav ? "Remove from Favorites" : "Add to Favorites"}
                        onClick={() => toggleFavoriteWithFeedback(favoriteInput)}
                      >
                        {isFav ? "★" : "☆"}
                      </button>
                    ) : null}
                  </div>

                  {!item.isLegacyUnlinked ? (
                    <button
                      type="button"
                      className="control-button control-button--primary vod-card__resume-button"
                      disabled={isResumingThis || !providerPlaybackState.canPlay}
                      title={!providerPlaybackState.canPlay ? (providerPlaybackState.disabledReason ?? undefined) : undefined}
                      onClick={() => {
                        void handleDirectResume(item, item.position);
                      }}
                    >
                      {isResumingThis ? "Opening…" : resumeButtonLabel}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="control-button vod-card__resume-button"
                      onClick={() => {
                        onClearPosition(item.key);
                        showFeedback(`Cleared saved progress for ${item.title}.`);
                      }}
                    >
                      Clear saved progress
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : null}

      {/* Pinned View: Recently Watched */}
      {categoryId === VOD_RECENTLY_WATCHED_VIEW_ID ? (
        historyItems.length === 0 ? (
          <div className="panel vod-empty-state">
            <strong>
              {trimmedQuery.length > 0
                ? `No recently watched ${kind === "movie" ? "movies" : "TV shows"} match “${trimmedQuery}”`
                : historySectionCounts.hidden > 0
                ? `All recently watched ${kind === "movie" ? "movies" : "TV shows"} are in hidden groups`
                : `No recently watched ${kind === "movie" ? "movies" : "TV shows"} yet`}
            </strong>
            <span>
              {trimmedQuery.length > 0
                ? "Clear the search to view all recently watched titles for this provider."
                : historySectionCounts.hidden > 0
                ? `${historySectionCounts.hidden} ${
                    historySectionCounts.hidden === 1 ? "entry is" : "entries are"
                  } hidden by your group visibility settings for ${source.name}. Show those groups to browse them, or use Clear history above to remove them.`
                : `Titles appear here once playback actually starts on ${source.name}.`}
            </span>
            {trimmedQuery.length > 0 ? (
              <button
                type="button"
                className="control-button"
                onClick={() => onNavigationChange({ searchQuery: "" })}
              >
                Clear search
              </button>
            ) : null}
          </div>
        ) : (
          <div className="vod-grid vod-grid--library">
            {historyItems.slice(0, renderLimit).map((item) => {
              const episodeTag = formatEpisodeTag(item.season, item.episode);
              const ratingLabel = formatVodRating(item.rating);
              const posKey = vodPositionKey(item.sourceId, item.kind, item.id);
              const savedPos = posKey ? positions[posKey] ?? null : null;
              const catalogItem: SelectedVodTitle = {
                id: item.catalogId,
                title: item.title,
                categoryId: item.categoryId ?? "",
                cover: item.cover,
                plot: null,
                rating: item.rating,
                year: item.year,
                containerExtension: item.kind === "movie" ? item.containerExtension : null,
                added: null,
                preferredSeason: item.season,
              };
              const favoriteInput: VodFavoriteInput = {
                sourceId: source.id,
                kind,
                id: item.catalogId,
                title: item.title,
                categoryId: item.categoryId,
                cover: item.cover,
                year: item.year,
                rating: item.rating,
                containerExtension: item.kind === "movie" ? item.containerExtension : null,
              };
              const isFav = isVodFavorite(favorites, source.id, kind, item.catalogId);
              const watchedLabel = formatWatchedAt(item.watchedAt);

              return (
                <article
                  key={`${item.sourceId}|${item.kind}|${item.id}`}
                  className="vod-card"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openCardContextMenu(
                      {
                        title: item.title,
                        catalogItem,
                        favoriteInput,
                        resumeAction: () =>
                          handleDirectPlayHistoryItem(item, savedPos ? savedPos.position : null),
                        resumeLabel: savedPos
                          ? `Resume from ${formatPosition(savedPos.position)}`
                          : "Play again",
                        startOverAction: savedPos
                          ? () => handleDirectPlayHistoryItem(item, null)
                          : null,
                        removePositionKey: null,
                        returnFocusTo: event.currentTarget.querySelector("button"),
                      },
                      event.clientX,
                      event.clientY,
                    );
                  }}
                >
                  <div className="vod-card__poster-wrap">
                    <button
                      type="button"
                      className="vod-card__trigger"
                      onClick={() => openSelectedTitle(catalogItem)}
                    >
                      <div className="vod-card__poster">
                        <VodArtworkImage
                          src={item.cover}
                          loading="lazy"
                          fallback={<span className="vod-card__initial">{item.title.slice(0, 1)}</span>}
                        />
                        {ratingLabel ? <span className="vod-card__rating">★ {ratingLabel}</span> : null}
                        {savedPos ? (
                          <div
                            className="vod-card__progress-track"
                            role="progressbar"
                            aria-label={`${progressPercentage(savedPos.position, savedPos.duration)}% watched`}
                            aria-valuenow={progressPercentage(savedPos.position, savedPos.duration)}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <span
                              style={{
                                width: `${progressPercentage(savedPos.position, savedPos.duration)}%`,
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                      <strong className="vod-card__title" title={item.title}>
                        {item.title}
                      </strong>
                      {kind === "series" ? (
                        <span className="vod-card__subtitle" title={item.episodeTitle ?? undefined}>
                          {[episodeTag, item.episodeTitle].filter(Boolean).join(" • ") ||
                            `Episode #${item.id}`}
                        </span>
                      ) : null}
                      <span className="vod-card__meta">
                        {[
                          savedPos ? `Paused at ${formatPosition(savedPos.position)}` : "Watched",
                          watchedLabel,
                        ]
                          .filter(Boolean)
                          .join(" • ")}
                      </span>
                    </button>

                    <button
                      type="button"
                      className={`vod-card__favorite ${isFav ? "vod-card__favorite--active" : ""}`}
                      aria-pressed={isFav}
                      aria-label={
                        isFav
                          ? `Remove ${item.title} from favorites`
                          : `Add ${item.title} to favorites`
                      }
                      title={isFav ? "Remove from Favorites" : "Add to Favorites"}
                      onClick={() => toggleFavoriteWithFeedback(favoriteInput)}
                    >
                      {isFav ? "★" : "☆"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : null}

      {/* Normal Category View */}
      {!isPinnedView ? (
        <>
          {!navigation.loadingCategories &&
          !loadingCatalog &&
          categoryId !== null &&
          !catalogError &&
          filteredCatalog.length === 0 ? (
            <div className="panel vod-empty-state">
              <strong>
                {trimmedQuery.length > 0
                  ? `No titles match “${trimmedQuery}”`
                  : "No titles found"}
              </strong>
              <span>
                {trimmedQuery.length > 0
                  ? `No titles in ${activeCategoryName} match your search.`
                  : "Try another category or check Settings → Library."}
              </span>
              {trimmedQuery.length > 0 ? (
                <button
                  type="button"
                  className="control-button"
                  onClick={() => onNavigationChange({ searchQuery: "" })}
                >
                  Clear search
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="vod-grid">
            {filteredCatalog.slice(0, renderLimit).map((item) => {
              const ratingLabel = formatVodRating(item.rating);
              const isFav = isVodFavorite(favorites, source.id, kind, item.id);
              const favoriteInput: VodFavoriteInput = {
                sourceId: source.id,
                kind,
                id: item.id,
                title: item.title,
                categoryId: item.categoryId || categoryId || null,
                cover: item.cover,
                year: item.year,
                rating: item.rating,
                containerExtension: item.containerExtension,
              };
              const movieKey = kind === "movie" ? vodPositionKey(source.id, "movie", item.id) : null;
              const savedMovie = movieKey ? positions[movieKey] ?? null : null;

              return (
                <article
                  key={item.id}
                  className="vod-card"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openCardContextMenu(
                      {
                        title: item.title,
                        catalogItem: item,
                        favoriteInput,
                        resumeAction: null,
                        resumeLabel: null,
                        startOverAction: null,
                        removePositionKey: null,
                        returnFocusTo: event.currentTarget.querySelector("button"),
                      },
                      event.clientX,
                      event.clientY,
                    );
                  }}
                >
                  <div className="vod-card__poster-wrap">
                    <button
                      type="button"
                      className="vod-card__trigger"
                      onClick={() => openSelectedTitle(item)}
                    >
                      <div className="vod-card__poster">
                        <VodArtworkImage
                          src={item.cover}
                          loading="lazy"
                          fallback={<span className="vod-card__initial">{item.title.slice(0, 1)}</span>}
                        />
                        {ratingLabel ? <span className="vod-card__rating">★ {ratingLabel}</span> : null}
                        {savedMovie ? (
                          <div
                            className="vod-card__progress-track"
                            role="progressbar"
                            aria-label={`${progressPercentage(savedMovie.position, savedMovie.duration)}% watched`}
                            aria-valuenow={progressPercentage(savedMovie.position, savedMovie.duration)}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <span
                              style={{
                                width: `${progressPercentage(savedMovie.position, savedMovie.duration)}%`,
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                      <strong className="vod-card__title" title={item.title}>
                        {item.title}
                      </strong>
                      <span className="vod-card__meta">
                        {[item.year, kind === "series" ? "Series" : null]
                          .filter(Boolean)
                          .join(" • ")}
                      </span>
                    </button>

                    <button
                      type="button"
                      className={`vod-card__favorite ${isFav ? "vod-card__favorite--active" : ""}`}
                      aria-pressed={isFav}
                      aria-label={
                        isFav
                          ? `Remove ${item.title} from favorites`
                          : `Add ${item.title} to favorites`
                      }
                      title={isFav ? "Remove from Favorites" : "Add to Favorites"}
                      onClick={() => toggleFavoriteWithFeedback(favoriteInput)}
                    >
                      {isFav ? "★" : "☆"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : null}

      <div ref={loadMoreRef} className="vod-load-sentinel">
        {renderLimit < activeListLength
          ? `Loading more — ${renderLimit} of ${activeListLength}`
          : activeListLength > 0
          ? `${activeListLength} ${activeListLength === 1 ? "title" : "titles"}`
          : ""}
      </div>

      {/* Poster Context Menu */}
      {contextMenu ? (
        <div
          ref={contextMenuRef}
          className="channel-context-menu"
          role="menu"
          aria-label={`Actions for ${contextMenu.title}`}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onKeyDown={handleContextMenuKeyDown}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {contextMenu.catalogItem ? (
            <button
              type="button"
              role="menuitem"
              className="channel-context-menu__item"
              onClick={() => {
                const target = contextMenu.catalogItem;
                closeContextMenu(false);
                if (target) openSelectedTitle(target);
              }}
            >
              Open details
            </button>
          ) : null}

          {contextMenu.resumeAction && contextMenu.resumeLabel ? (
            <button
              type="button"
              role="menuitem"
              className="channel-context-menu__item"
              disabled={!providerPlaybackState.canPlay}
              title={!providerPlaybackState.canPlay ? (providerPlaybackState.disabledReason ?? undefined) : undefined}
              onClick={() => {
                const run = contextMenu.resumeAction;
                closeContextMenu(false);
                run?.();
              }}
            >
              {contextMenu.resumeLabel}
            </button>
          ) : null}

          {contextMenu.startOverAction ? (
            <button
              type="button"
              role="menuitem"
              className="channel-context-menu__item"
              disabled={!providerPlaybackState.canPlay}
              title={!providerPlaybackState.canPlay ? (providerPlaybackState.disabledReason ?? undefined) : undefined}
              onClick={() => {
                const run = contextMenu.startOverAction;
                closeContextMenu(false);
                run?.();
              }}
            >
              Start over
            </button>
          ) : null}

          {contextMenu.favoriteInput ? (
            <button
              type="button"
              role="menuitem"
              className="channel-context-menu__item"
              onClick={() => {
                const fav = contextMenu.favoriteInput;
                closeContextMenu(true);
                if (fav) toggleFavoriteWithFeedback(fav);
              }}
            >
              {isVodFavorite(favorites, contextMenu.favoriteInput.sourceId, contextMenu.favoriteInput.kind, contextMenu.favoriteInput.id)
                ? "Remove from Favorites"
                : "Add to Favorites"}
            </button>
          ) : null}

          {contextMenu.removePositionKey ? (
            <button
              type="button"
              role="menuitem"
              className="channel-context-menu__item"
              onClick={() => {
                const keyToRemove = contextMenu.removePositionKey;
                const title = contextMenu.title;
                closeContextMenu(true);
                if (keyToRemove) {
                  onClearPosition(keyToRemove);
                  showFeedback(`Removed “${title}” from Continue Watching.`);
                }
              }}
            >
              Remove from Continue Watching
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Scoped Clear History Confirmation Modal */}
      {confirmClearHistoryOpen ? (
        <div
          className="settings-overlay vod-confirm-overlay"
          role="presentation"
          onClick={() => {
            setConfirmClearHistoryOpen(false);
            clearHistoryTriggerRef.current?.focus();
          }}
        >
          <section
            className="panel vod-confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="clear-history-title"
            aria-describedby="clear-history-description"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setConfirmClearHistoryOpen(false);
                clearHistoryTriggerRef.current?.focus();
              }
            }}
          >
            <span className="settings-drawer__eyebrow">Recently Watched</span>
            <h2 id="clear-history-title">
              Clear {kind === "movie" ? "movie" : "TV show"} history for {source.name}?
            </h2>
            <p id="clear-history-description">
              {describeClearVodHistoryScope({
                counts: historySectionCounts,
                sectionLabel,
                providerName: source.name,
              })}
            </p>
            <div className="vod-confirm-dialog__actions">
              <button
                ref={clearHistoryCancelRef}
                type="button"
                className="control-button"
                onClick={() => {
                  setConfirmClearHistoryOpen(false);
                  clearHistoryTriggerRef.current?.focus();
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="control-button control-button--danger"
                onClick={() => {
                  onClearHistory(source.id, kind);
                  setConfirmClearHistoryOpen(false);
                  showFeedback(`Cleared Recently Watched ${sectionLabel.toLowerCase()} for ${source.name}.`);
                }}
              >
                Clear history
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
