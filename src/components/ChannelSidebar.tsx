import { useEffect, useMemo, useRef, useState } from "react";
import {
  VOD_CONTINUE_WATCHING_VIEW_ID,
  VOD_FAVORITES_VIEW_ID,
  VOD_RECENTLY_WATCHED_VIEW_ID,
  type VodNavigationState,
} from "../domain/vod";
import { filterNamedGroups } from "../features/player/liveStatus";
import { resolveVodSidebarEmptyGroupsState } from "../features/vod/providerState";

interface ChannelSidebarProps {
  activeSection: "live" | "movies" | "series";
  playlistName: string | null;
  isLoadingSource?: boolean;
  enabledGroups: string[];
  isAllChannelsActive: boolean;
  isFavoritesActive: boolean;
  activeGroup: string | null;
  favoritesCount: number;
  allChannelCount: number;
  channelCountByGroup: Record<string, number>;
  searchQuery: string;
  message: string | null;
  vodNavigation: VodNavigationState | null;
  vodSourceName: string | null;
  vodFavoritesCount: number;
  vodContinueWatchingCount: number;
  vodRecentlyWatchedCount: number;
  vodSearchScopeLabel: string | null;
  onSearchChange: (value: string) => void;
  onSelectAllChannels: () => void;
  onSelectFavorites: () => void;
  onSelectGroup: (group: string) => void;
  onSelectSection: (section: "live" | "movies" | "series") => void;
  onVodSearchChange: (value: string) => void;
  onSelectVodCategory: (categoryId: string) => void;
  onOpenUserGuide: () => void;
  onOpenSettings: () => void;
}

interface SidebarIconProps {
  type: "tv" | "movie" | "series" | "guide" | "settings";
}

function SidebarIcon({ type }: SidebarIconProps) {
  if (type === "movie") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="m8 5 2.5 4M14 5l2.5 4M3.5 9h17" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="m10 12 5 2.5-5 2.5v-5Z" fill="currentColor" />
      </svg>
    );
  }

  if (type === "series") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="6" width="18" height="13" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="m9 3 3 3 3-3M7 10h7M7 14h5M17.5 11v3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "guide") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 4.5h10.5A3.5 3.5 0 0 1 19 8v11.5H8.5A3.5 3.5 0 0 1 5 16V4.5Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M8.5 19.5A3.5 3.5 0 0 1 12 16h7M9 8h6M9 11.5h5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }

  if (type === "settings") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M19.4 13.5c.04-.49.04-.99 0-1.5l1.52-1.18a.9.9 0 0 0 .23-1.13l-1.44-2.5a.9.9 0 0 0-1.07-.42l-1.79.72a6.95 6.95 0 0 0-1.3-.75l-.27-1.89a.9.9 0 0 0-.89-.77h-2.88a.9.9 0 0 0-.89.77l-.27 1.89c-.45.18-.89.43-1.3.75l-1.79-.72a.9.9 0 0 0-1.07.42L3.85 9.7a.9.9 0 0 0 .23 1.13L5.6 12c-.04.51-.04 1.01 0 1.5l-1.52 1.18a.9.9 0 0 0-.23 1.13l1.44 2.5a.9.9 0 0 0 1.07.42l1.79-.72c.41.32.85.57 1.3.75l.27 1.89a.9.9 0 0 0 .89.77h2.88a.9.9 0 0 0 .89-.77l.27-1.89c.45-.18.89-.43 1.3-.75l1.79.72a.9.9 0 0 0 1.07-.42l1.44-2.5a.9.9 0 0 0-.23-1.13L19.4 13.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="5" width="18" height="12" rx="2.2" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M8 19h8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function ChannelSidebar({
  activeSection,
  playlistName,
  isLoadingSource = false,
  enabledGroups,
  isAllChannelsActive,
  isFavoritesActive,
  activeGroup,
  favoritesCount,
  allChannelCount,
  channelCountByGroup,
  searchQuery,
  message,
  vodNavigation,
  vodSourceName,
  vodFavoritesCount,
  vodContinueWatchingCount,
  vodRecentlyWatchedCount,
  vodSearchScopeLabel,
  onSearchChange,
  onSelectAllChannels,
  onSelectFavorites,
  onSelectGroup,
  onSelectSection,
  onVodSearchChange,
  onSelectVodCategory,
  onOpenUserGuide,
  onOpenSettings,
}: ChannelSidebarProps) {
  const hasPlaylist = playlistName !== null;
  const activeGroupRef = useRef<HTMLButtonElement | null>(null);
  const [groupFilterBySection, setGroupFilterBySection] = useState({
    live: "",
    movies: "",
    series: "",
  });

  const activeGroupFilter = groupFilterBySection[activeSection];
  const filteredLiveGroups = useMemo(
    () => filterNamedGroups(enabledGroups, (group) => group, groupFilterBySection.live),
    [enabledGroups, groupFilterBySection.live],
  );
  const filteredVodCategories = useMemo(
    () =>
      filterNamedGroups(
        vodNavigation?.categories ?? [],
        (category) => category.name,
        activeSection === "movies" ? groupFilterBySection.movies : groupFilterBySection.series,
      ),
    [activeSection, groupFilterBySection.movies, groupFilterBySection.series, vodNavigation?.categories],
  );

  function setSectionGroupFilter(value: string) {
    setGroupFilterBySection((current) => ({ ...current, [activeSection]: value }));
  }

  useEffect(() => {
    const activeNavigationId = activeSection === "live" ? activeGroup : vodNavigation?.activeCategoryId;
    if (!activeNavigationId) return undefined;
    const frameId = window.requestAnimationFrame(() => {
      activeGroupRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeGroup, activeSection, vodNavigation?.activeCategoryId]);

  const vodQuery = vodNavigation?.searchQuery ?? "";
  const isVodFavoritesActive = vodNavigation?.activeCategoryId === VOD_FAVORITES_VIEW_ID;
  const isVodContinueActive = vodNavigation?.activeCategoryId === VOD_CONTINUE_WATCHING_VIEW_ID;
  const isVodRecentActive = vodNavigation?.activeCategoryId === VOD_RECENTLY_WATCHED_VIEW_ID;
  const hasVodSource = Boolean(vodNavigation?.sourceId);

  return (
    <aside className="panel sidebar">
      <nav className="sidebar__rail" aria-label="Primary">
        <button
          type="button"
          className={`sidebar__rail-button ${activeSection === "live" ? "sidebar__rail-button--active" : ""}`}
          aria-current={activeSection === "live" ? "page" : undefined}
          onClick={() => onSelectSection("live")}
        >
          <SidebarIcon type="tv" />
          <span>Live TV</span>
        </button>

        <button
          type="button"
          className={`sidebar__rail-button ${activeSection === "movies" ? "sidebar__rail-button--active" : ""}`}
          aria-current={activeSection === "movies" ? "page" : undefined}
          onClick={() => onSelectSection("movies")}
        >
          <SidebarIcon type="movie" />
          <span>Movies</span>
        </button>

        <button
          type="button"
          className={`sidebar__rail-button ${activeSection === "series" ? "sidebar__rail-button--active" : ""}`}
          aria-current={activeSection === "series" ? "page" : undefined}
          onClick={() => onSelectSection("series")}
        >
          <SidebarIcon type="series" />
          <span>TV Shows</span>
        </button>

        <div className="sidebar__rail-spacer" />

        <button type="button" className="sidebar__rail-button" onClick={onOpenUserGuide}>
          <SidebarIcon type="guide" />
          <span>User Guide</span>
        </button>

        <button type="button" className="sidebar__rail-button" onClick={onOpenSettings}>
          <SidebarIcon type="settings" />
          <span>Settings</span>
        </button>
      </nav>

      <div className="sidebar__panel">
        {activeSection === "live" ? (
          <div className="sidebar__section">
            <header className="sidebar__section-header">
              <span className="sidebar__eyebrow">Live TV</span>
              <h2>{playlistName ?? "No source loaded"}</h2>
              <p>
                {hasPlaylist
                  ? `${enabledGroups.length} groups ready in the guide.`
                  : "Open Settings to add a source and start browsing live channels."}
              </p>
            </header>

            {hasPlaylist ? (
              <div className="sidebar__controls">
                <div className="sidebar__search-field">
                  <div className="sidebar__field-header">
                    <label htmlFor="live-channel-search" className="sidebar__search-label">
                      Search channels
                    </label>
                    <span className="sidebar__scope-badge">All enabled groups</span>
                  </div>
                  <div className="sidebar__input-wrap">
                    <input
                      id="live-channel-search"
                      type="search"
                      value={searchQuery}
                      onChange={(event) => onSearchChange(event.currentTarget.value)}
                      placeholder="Type a channel name"
                    />
                    {searchQuery.length > 0 ? (
                      <button
                        type="button"
                        className="sidebar__input-clear"
                        onClick={() => onSearchChange("")}
                        aria-label="Clear channel search"
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                </div>

                {enabledGroups.length > 0 ? (
                  <div className="sidebar__search-field sidebar__search-field--compact">
                    <div className="sidebar__field-header">
                      <label htmlFor="live-group-filter" className="sidebar__search-label">
                        Filter groups
                      </label>
                      <span className="sidebar__scope-count">
                        {activeGroupFilter.trim().length > 0
                          ? `${filteredLiveGroups.length} of ${enabledGroups.length}`
                          : `${enabledGroups.length} groups`}
                      </span>
                    </div>
                    <div className="sidebar__input-wrap">
                      <input
                        id="live-group-filter"
                        type="search"
                        value={groupFilterBySection.live}
                        onChange={(event) => setSectionGroupFilter(event.currentTarget.value)}
                        placeholder="Find a group name"
                      />
                      {groupFilterBySection.live.length > 0 ? (
                        <button
                          type="button"
                          className="sidebar__input-clear"
                          onClick={() => setSectionGroupFilter("")}
                          aria-label="Clear group filter"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {!hasPlaylist ? (
              <div className="empty-state">
                <strong>{isLoadingSource ? "Loading saved source…" : "Nothing loaded yet"}</strong>
                <span>
                  {isLoadingSource
                    ? "Restoring channels from your saved provider."
                    : "Your saved sources stay local. Add one from Settings to build the guide."}
                </span>
              </div>
            ) : (
              <div className="sidebar__group-list">
                <div className="sidebar__pinned-views" role="group" aria-label="Pinned Live TV views">
                  <button
                    ref={isAllChannelsActive ? activeGroupRef : undefined}
                    type="button"
                    aria-current={isAllChannelsActive ? "true" : undefined}
                    className={`sidebar__group-card sidebar__group-card--pinned ${
                      isAllChannelsActive ? "sidebar__group-card--active" : ""
                    }`}
                    onClick={onSelectAllChannels}
                  >
                    <span className="sidebar__group-name">All channels</span>
                    <span className="sidebar__group-count">{allChannelCount} channels</span>
                  </button>

                  <button
                    ref={isFavoritesActive ? activeGroupRef : undefined}
                    type="button"
                    aria-current={isFavoritesActive ? "true" : undefined}
                    className={`sidebar__group-card sidebar__group-card--pinned ${
                      isFavoritesActive ? "sidebar__group-card--active" : ""
                    }`}
                    onClick={onSelectFavorites}
                  >
                    <span className="sidebar__group-name">Favorites</span>
                    <span className="sidebar__group-count">{favoritesCount} channels</span>
                  </button>
                </div>

                {enabledGroups.length > 0 ? (
                  <>
                    <div className="sidebar__list-divider">
                      <span>Groups</span>
                    </div>
                    {filteredLiveGroups.length === 0 ? (
                      <div className="empty-state sidebar__filter-empty">
                        <strong>No groups match “{groupFilterBySection.live.trim()}”</strong>
                        <span>Pinned views above remain available.</span>
                        <button
                          type="button"
                          className="control-button"
                          onClick={() => setSectionGroupFilter("")}
                        >
                          Clear group filter
                        </button>
                      </div>
                    ) : (
                      filteredLiveGroups.map((group) => {
                        const isActive = activeGroup === group;
                        return (
                          <button
                            key={group}
                            ref={isActive ? activeGroupRef : undefined}
                            type="button"
                            aria-current={isActive ? "true" : undefined}
                            className={`sidebar__group-card ${
                              isActive ? "sidebar__group-card--active" : ""
                            }`}
                            onClick={() => onSelectGroup(group)}
                            title={group}
                          >
                            <span className="sidebar__group-name">{group}</span>
                            <span className="sidebar__group-count">
                              {channelCountByGroup[group] ?? 0} channels
                            </span>
                          </button>
                        );
                      })
                    )}
                  </>
                ) : null}
              </div>
            )}
          </div>
        ) : (
          <div className="sidebar__section">
            <header className="sidebar__section-header">
              <span className="sidebar__eyebrow">On Demand</span>
              <h2>{vodSourceName ?? (activeSection === "movies" ? "Movies" : "TV Shows")}</h2>
              <p>
                {vodNavigation?.providerError && (vodNavigation.categories.length === 0)
                  ? "Could not load provider groups."
                  : `${vodNavigation?.categories.length ?? 0} groups available. Catalogs load one group at a time.`}
              </p>
            </header>

            {hasVodSource ? (
              <div className="sidebar__controls">
                <div className="sidebar__search-field">
                  <div className="sidebar__field-header">
                    <label htmlFor={`vod-title-search-${activeSection}`} className="sidebar__search-label">
                      Search {activeSection === "movies" ? "movies" : "TV shows"}
                    </label>
                    <span
                      className="sidebar__scope-badge"
                      title={vodSearchScopeLabel ?? "Current view"}
                    >
                      In: {vodSearchScopeLabel ?? "Current view"}
                    </span>
                  </div>
                  <div className="sidebar__input-wrap">
                    <input
                      id={`vod-title-search-${activeSection}`}
                      type="search"
                      value={vodQuery}
                      onChange={(event) => onVodSearchChange(event.currentTarget.value)}
                      placeholder="Filter titles in this view"
                      disabled={!vodNavigation?.activeCategoryId}
                    />
                    {vodQuery.length > 0 ? (
                      <button
                        type="button"
                        className="sidebar__input-clear"
                        onClick={() => onVodSearchChange("")}
                        aria-label="Clear title search"
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                </div>

                {(vodNavigation?.categories.length ?? 0) > 0 ? (
                  <div className="sidebar__search-field sidebar__search-field--compact">
                    <div className="sidebar__field-header">
                      <label htmlFor={`vod-group-filter-${activeSection}`} className="sidebar__search-label">
                        Filter groups
                      </label>
                      <span className="sidebar__scope-count">
                        {activeGroupFilter.trim().length > 0
                          ? `${filteredVodCategories.length} of ${vodNavigation?.categories.length ?? 0}`
                          : `${vodNavigation?.categories.length ?? 0} groups`}
                      </span>
                    </div>
                    <div className="sidebar__input-wrap">
                      <input
                        id={`vod-group-filter-${activeSection}`}
                        type="search"
                        value={activeGroupFilter}
                        onChange={(event) => setSectionGroupFilter(event.currentTarget.value)}
                        placeholder="Find a group name"
                      />
                      {activeGroupFilter.length > 0 ? (
                        <button
                          type="button"
                          className="sidebar__input-clear"
                          onClick={() => setSectionGroupFilter("")}
                          aria-label="Clear group filter"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {hasVodSource ? (
              <div className="sidebar__group-list">
                <div className="sidebar__pinned-views" role="group" aria-label="Pinned library views">
                  <button
                    ref={isVodFavoritesActive ? activeGroupRef : undefined}
                    type="button"
                    aria-current={isVodFavoritesActive ? "true" : undefined}
                    className={`sidebar__group-card sidebar__group-card--pinned ${
                      isVodFavoritesActive ? "sidebar__group-card--active" : ""
                    }`}
                    onClick={() => onSelectVodCategory(VOD_FAVORITES_VIEW_ID)}
                  >
                    <span className="sidebar__group-name">Favorites</span>
                    <span className="sidebar__group-count">
                      {vodFavoritesCount} {vodFavoritesCount === 1 ? "saved" : "saved"}
                    </span>
                  </button>

                  <button
                    ref={isVodContinueActive ? activeGroupRef : undefined}
                    type="button"
                    aria-current={isVodContinueActive ? "true" : undefined}
                    className={`sidebar__group-card sidebar__group-card--pinned ${
                      isVodContinueActive ? "sidebar__group-card--active" : ""
                    }`}
                    onClick={() => onSelectVodCategory(VOD_CONTINUE_WATCHING_VIEW_ID)}
                  >
                    <span className="sidebar__group-name">Continue Watching</span>
                    <span className="sidebar__group-count">
                      {vodContinueWatchingCount} in progress
                    </span>
                  </button>

                  <button
                    ref={isVodRecentActive ? activeGroupRef : undefined}
                    type="button"
                    aria-current={isVodRecentActive ? "true" : undefined}
                    className={`sidebar__group-card sidebar__group-card--pinned ${
                      isVodRecentActive ? "sidebar__group-card--active" : ""
                    }`}
                    onClick={() => onSelectVodCategory(VOD_RECENTLY_WATCHED_VIEW_ID)}
                  >
                    <span className="sidebar__group-name">Recently Watched</span>
                    <span className="sidebar__group-count">
                      {vodRecentlyWatchedCount} watched
                    </span>
                  </button>
                </div>

                <div className="sidebar__list-divider">
                  <span>Provider groups</span>
                </div>

                {vodNavigation?.loadingCategories ? (
                  <div className="empty-state">
                    <strong>Loading groups…</strong>
                  </div>
                ) : vodNavigation && vodNavigation.categories.length > 0 ? (
                  filteredVodCategories.length === 0 ? (
                    <div className="empty-state sidebar__filter-empty">
                      <strong>No groups match “{activeGroupFilter.trim()}”</strong>
                      <span>Pinned views above remain available.</span>
                      <button
                        type="button"
                        className="control-button"
                        onClick={() => setSectionGroupFilter("")}
                      >
                        Clear group filter
                      </button>
                    </div>
                  ) : (
                    filteredVodCategories.map((category) => {
                      const isActive = category.id === vodNavigation.activeCategoryId;
                      return (
                        <button
                          key={category.id}
                          ref={isActive ? activeGroupRef : undefined}
                          type="button"
                          aria-current={isActive ? "true" : undefined}
                          className={`sidebar__group-card ${
                            isActive ? "sidebar__group-card--active" : ""
                          }`}
                          onClick={() => onSelectVodCategory(category.id)}
                          title={category.name}
                        >
                          <span className="sidebar__group-name">{category.name}</span>
                          <span className="sidebar__group-count">
                            {isActive && vodNavigation.activeCatalogCount > 0
                              ? `${vodNavigation.activeCatalogCount} titles`
                              : activeSection === "movies"
                              ? "Movie group"
                              : "TV show group"}
                          </span>
                        </button>
                      );
                    })
                  )
                ) : (() => {
                  const emptyGroups = resolveVodSidebarEmptyGroupsState({
                    providerError: vodNavigation?.providerError,
                    totalCategoryCount:
                      vodNavigation?.totalCategoryCount ?? vodNavigation?.categories.length ?? 0,
                  });
                  return (
                    <div className="empty-state">
                      <strong>{emptyGroups.title}</strong>
                      <span>{emptyGroups.description}</span>
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div className="empty-state">
                <strong>No Xtream provider ready</strong>
                <span>Add and enable an Xtream source under Settings → Sources.</span>
              </div>
            )}
          </div>
        )}

        {message ? <div className="sidebar__notice">{message}</div> : null}
      </div>
    </aside>
  );
}
