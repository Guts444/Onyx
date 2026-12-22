import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  type UIEvent,
} from "react";
import {
  getProgrammeStopMs,
  type EpgProgrammeSummary,
  type EpgResolvedGuide,
} from "../domain/epg";
import type { Channel } from "../domain/iptv";
import {
  resolveLiveEmptyState,
  type LivePlaybackPresentation,
} from "../features/player/liveStatus";

interface ChannelShelfProps {
  preview: ReactNode;
  hasLoadedSource: boolean;
  isLoadingSource?: boolean;
  enabledChannelCount: number;
  isFavoritesView: boolean;
  selectedGroupLabel: string | null;
  playlistName: string | null;
  channels: Channel[];
  totalChannelCount: number;
  playback: LivePlaybackPresentation;
  playbackGuide: EpgResolvedGuide | null;
  selectedChannelId: string | null;
  favoriteIdSet: Set<string>;
  getGuideByChannelId: (channelId: string) => EpgResolvedGuide | null;
  getProgrammesByChannelId: (channelId: string) => EpgProgrammeSummary[];
  canMatchEpg: boolean;
  guideNowMs: number;
  guideWindowStartMs: number;
  guideWindowEndMs: number;
  searchQuery: string;
  scrollPositionKey: string;
  scrollPositionRef: MutableRefObject<{ key: string; top: number }>;
  guideBodyRef: MutableRefObject<HTMLDivElement | null>;
  onSelectChannel: (channel: Channel) => void;
  onToggleFavorite: (channelId: string) => void;
  onOpenEpgMatcher: (channel: Channel) => void;
  onClearSearch: () => void;
  onLoadMoreChannels: () => void;
}

interface GuideSegment {
  key: string;
  title: string;
  startMs: number;
  stopMs: number;
  isPlaceholder: boolean;
  isCurrent: boolean;
}

interface ContextMenuState {
  channel: Channel;
  x: number;
  y: number;
  openedByKeyboard: boolean;
  returnFocusTo: HTMLElement | null;
}

const GUIDE_SLOT_MINUTES = 30;

function formatClock(timestamp: number, options?: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat([], {
    hour: "numeric",
    minute: "2-digit",
    ...options,
  }).format(timestamp);
}

function formatGuideDate(timestamp: number) {
  return new Intl.DateTimeFormat([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(timestamp);
}

function formatProgrammeWindow(programme: EpgProgrammeSummary | null, nextProgramme: EpgProgrammeSummary | null) {
  if (!programme) {
    return "No guide information";
  }

  const stopMs = programme.stopMs ?? nextProgramme?.startMs ?? null;
  const startLabel = formatClock(programme.startMs);
  const stopLabel = stopMs ? formatClock(stopMs) : null;
  return stopLabel ? `${startLabel} - ${stopLabel}` : startLabel;
}

function clampPercentage(value: number) {
  return Math.max(0, Math.min(100, value));
}

function buildGuideSegments(
  programmes: EpgProgrammeSummary[],
  guideNowMs: number,
  guideWindowStartMs: number,
  guideWindowEndMs: number,
) {
  if (programmes.length === 0) {
    return [
      {
        key: "placeholder",
        title: "No information",
        startMs: guideWindowStartMs,
        stopMs: guideWindowEndMs,
        isPlaceholder: true,
        isCurrent: false,
      } satisfies GuideSegment,
    ];
  }

  const segments: GuideSegment[] = [];
  let cursorMs = guideWindowStartMs;

  for (let index = 0; index < programmes.length; index += 1) {
    const programme = programmes[index];
    const inferredStopMs = getProgrammeStopMs(programmes, index, guideWindowEndMs) ?? guideWindowEndMs;

    if (programme.startMs >= guideWindowEndMs) {
      break;
    }

    if (inferredStopMs <= guideWindowStartMs) {
      continue;
    }

    const segmentStartMs = Math.max(programme.startMs, guideWindowStartMs);
    const segmentStopMs = Math.min(inferredStopMs, guideWindowEndMs);

    if (segmentStartMs > cursorMs) {
      segments.push({
        key: `gap_${cursorMs}`,
        title: "No information",
        startMs: cursorMs,
        stopMs: segmentStartMs,
        isPlaceholder: true,
        isCurrent: false,
      });
    }

    segments.push({
      key: `${programme.startMs}_${programme.title}`,
      title: programme.title,
      startMs: segmentStartMs,
      stopMs: segmentStopMs,
      isPlaceholder: false,
      isCurrent: programme.startMs <= guideNowMs && guideNowMs < inferredStopMs,
    });

    cursorMs = Math.max(cursorMs, segmentStopMs);
  }

  if (cursorMs < guideWindowEndMs) {
    segments.push({
      key: `gap_${cursorMs}`,
      title: "No information",
      startMs: cursorMs,
      stopMs: guideWindowEndMs,
      isPlaceholder: true,
      isCurrent: false,
    });
  }

  return segments;
}

export function ChannelShelf({
  preview,
  hasLoadedSource,
  isLoadingSource = false,
  enabledChannelCount,
  isFavoritesView,
  selectedGroupLabel,
  playlistName,
  channels,
  totalChannelCount,
  playback,
  playbackGuide,
  selectedChannelId,
  favoriteIdSet,
  getGuideByChannelId,
  getProgrammesByChannelId,
  canMatchEpg,
  guideNowMs,
  guideWindowStartMs,
  guideWindowEndMs,
  searchQuery,
  scrollPositionKey,
  scrollPositionRef,
  guideBodyRef,
  onSelectChannel,
  onToggleFavorite,
  onOpenEpgMatcher,
  onClearSearch,
  onLoadMoreChannels,
}: ChannelShelfProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const hasMoreChannels = channels.length < totalChannelCount;
  const trimmedSearch = searchQuery.trim();
  const emptyState = useMemo(
    () =>
      resolveLiveEmptyState({
        hasLoadedSource,
        isLoadingSource,
        enabledChannelCount,
        matchingChannelCount: totalChannelCount,
        isFavoritesView,
        searchQuery,
        selectedGroupLabel,
      }),
    [
      enabledChannelCount,
      hasLoadedSource,
      isFavoritesView,
      isLoadingSource,
      searchQuery,
      selectedGroupLabel,
      totalChannelCount,
    ],
  );

  const timeMarkers = useMemo(() => {
    const markerCount = Math.round((guideWindowEndMs - guideWindowStartMs) / (GUIDE_SLOT_MINUTES * 60 * 1000));

    return Array.from({ length: markerCount + 1 }, (_, index) =>
      guideWindowStartMs + index * GUIDE_SLOT_MINUTES * 60 * 1000,
    );
  }, [guideWindowEndMs, guideWindowStartMs]);

  const nowLineLeft = clampPercentage(
    ((guideNowMs - guideWindowStartMs) / (guideWindowEndMs - guideWindowStartMs)) * 100,
  );
  const playbackChannel = playback.channel;
  const playbackCurrentProgramme = playbackGuide?.current ?? null;
  const playbackNextProgramme = playbackGuide?.next ?? null;
  const playbackStopMs =
    playbackCurrentProgramme?.stopMs ?? playbackNextProgramme?.startMs ?? null;
  const playbackProgress =
    playbackCurrentProgramme && playbackStopMs && playbackStopMs > playbackCurrentProgramme.startMs
      ? clampPercentage(
          ((guideNowMs - playbackCurrentProgramme.startMs) /
            (playbackStopMs - playbackCurrentProgramme.startMs)) *
            100,
        )
      : 0;

  function showActionFeedback(text: string) {
    setActionFeedback(text);
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setActionFeedback(null);
    }, 3500);
  }

  useEffect(() => () => {
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
  }, []);

  function closeContextMenu(restoreFocus = false) {
    const target = restoreFocus ? contextMenu?.returnFocusTo : null;
    setContextMenu(null);
    if (target) {
      window.requestAnimationFrame(() => target.focus());
    }
  }

  useEffect(() => {
    if (!contextMenu) {
      return undefined;
    }

    const frameId = window.requestAnimationFrame(() => {
      if (contextMenu.openedByKeyboard) {
        const firstItem = contextMenuRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])");
        firstItem?.focus();
      }
    });

    const handleMouseDown = (event: MouseEvent) => {
      if (contextMenuRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };

    const handleResize = () => {
      setContextMenu(null);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeContextMenu(true);
      }
    };

    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("resize", handleResize);
    window.addEventListener("keydown", handleEscape, true);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("keydown", handleEscape, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    const restoreScrollPosition = () => {
      const body = guideBodyRef.current;
      if (!body) return;
      body.scrollTop = scrollPositionRef.current.key === scrollPositionKey
        ? scrollPositionRef.current.top
        : 0;
    };
    let settledFrameId = 0;
    const frameId = window.requestAnimationFrame(() => {
      settledFrameId = window.requestAnimationFrame(() => {
        restoreScrollPosition();
      });
    });
    const settledLayoutTimerId = window.setTimeout(restoreScrollPosition, 250);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.cancelAnimationFrame(settledFrameId);
      window.clearTimeout(settledLayoutTimerId);
    };
  }, [channels, scrollPositionKey, scrollPositionRef]);

  function handleListScroll(event: UIEvent<HTMLDivElement>) {
    scrollPositionRef.current = {
      key: scrollPositionKey,
      top: event.currentTarget.scrollTop,
    };
    if (contextMenu) {
      setContextMenu(null);
    }

    if (!hasMoreChannels) {
      return;
    }

    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;

    if (scrollHeight - scrollTop - clientHeight < 640) {
      onLoadMoreChannels();
    }
  }

  function handleOpenContextMenu(
    channel: Channel,
    clientX: number,
    clientY: number,
    openedByKeyboard: boolean,
    returnFocusTo: HTMLElement | null,
  ) {
    const maxLeft = Math.max(20, window.innerWidth - 236);
    const maxTop = Math.max(20, window.innerHeight - 160);

    setContextMenu({
      channel,
      x: Math.min(clientX, maxLeft),
      y: Math.min(clientY, maxTop),
      openedByKeyboard,
      returnFocusTo,
    });
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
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

  function toggleChannelFavorite(channel: Channel) {
    const wasFavorite = favoriteIdSet.has(channel.id);
    onToggleFavorite(channel.id);
    showActionFeedback(
      wasFavorite
        ? `Removed “${channel.name}” from Favorites.`
        : `Added “${channel.name}” to Favorites.`,
    );
  }

  const playbackBadgeTone =
    playback.kind === "playing"
      ? "playing"
      : playback.kind === "failed"
      ? "failed"
      : playback.kind === "tuning" || playback.kind === "buffering" || playback.kind === "reconnecting"
      ? "active"
      : "idle";

  return (
    <section className="channel-shelf channel-shelf--sidebar-visible">
      <div className="guide-hero guide-hero--with-sidebar">
        <div className="guide-hero__preview guide-hero__preview--with-sidebar">
          {preview}
        </div>

        <div className="guide-hero__details">
          <div className="guide-hero__status-row">
            <span className={`playback-badge playback-badge--${playbackBadgeTone}`}>
              {playback.isActuallyPlaying ? <span aria-hidden="true">▶</span> : null}
              <span>{playback.label}</span>
            </span>
            {playbackChannel ? (
              <span className="guide-hero__channel-name" title={playbackChannel.name}>
                {playbackChannel.name}
              </span>
            ) : null}
          </div>

          <h3>
            {playbackCurrentProgramme?.title ??
              playbackChannel?.name ??
              "Select a channel"}
          </h3>

          <div className="guide-hero__meta">
            <span>{formatProgrammeWindow(playbackCurrentProgramme, playbackNextProgramme)}</span>
            {playbackCurrentProgramme ? <span>{Math.round(playbackProgress)}% live</span> : null}
            {playbackChannel ? <span>{playbackChannel.group}</span> : null}
            {playlistName ? <span>{playlistName}</span> : null}
          </div>

          {playbackCurrentProgramme ? (
            <>
              <div className="guide-hero__progress">
                <span style={{ width: `${playbackProgress}%` }} />
              </div>
              <p>
                {playbackCurrentProgramme.description ??
                  playbackCurrentProgramme.subTitle ??
                  "No programme description is available for this guide entry."}
              </p>
              {playbackNextProgramme ? (
                <div className="guide-hero__next">
                  Next {formatProgrammeWindow(playbackNextProgramme, null)}: {playbackNextProgramme.title}
                </div>
              ) : null}
            </>
          ) : playbackChannel ? (
            <p>
              {playbackGuide
                ? "Guide data is available for this channel, but nothing is airing in the current window."
                : "Use a channel’s Actions menu (⋮) or right-click to favorite it or assign an EPG listing."}
            </p>
          ) : (
            <p>Pick a channel from the guide to see its live programme details.</p>
          )}
        </div>
      </div>

      <div className="guide-grid">
        <div className="guide-grid__context">
          <div className="guide-grid__context-copy">
            <span className="guide-grid__context-label">
              {trimmedSearch.length > 0 ? "Search (all enabled groups)" : "Browsing"}
            </span>
            <strong>
              {trimmedSearch.length > 0
                ? `“${trimmedSearch}”`
                : selectedGroupLabel ?? (hasLoadedSource ? "All channels" : "Live TV")}
            </strong>
            {hasLoadedSource ? (
              <span className="guide-grid__context-count">
                {totalChannelCount} {totalChannelCount === 1 ? "channel" : "channels"}
              </span>
            ) : null}
          </div>

          <div className="guide-grid__context-actions">
            {actionFeedback ? (
              <span className="guide-grid__feedback" role="status" aria-live="polite">
                {actionFeedback}
              </span>
            ) : null}
            {trimmedSearch.length > 0 ? (
              <button
                type="button"
                className="control-button guide-grid__clear-search"
                onClick={onClearSearch}
              >
                Clear search
              </button>
            ) : null}
          </div>
        </div>

        <div className="guide-grid__header">
          <div className="guide-grid__channel-header">
            <span className="guide-grid__date">{formatGuideDate(guideNowMs)}</span>
          </div>

          <div className="guide-grid__timeline-header">
            {timeMarkers.map((marker) => (
              <span key={marker} className="guide-grid__time-marker">
                {formatClock(marker)}
              </span>
            ))}
            <span className="guide-grid__now-line" style={{ left: `${nowLineLeft}%` }} />
          </div>
        </div>

        {emptyState ? (
          <div className="empty-state guide-grid__empty">
            <strong>{emptyState.title}</strong>
            <span>{emptyState.description}</span>
            {emptyState.canClearSearch ? (
              <div className="guide-grid__empty-actions">
                <button type="button" className="control-button" onClick={onClearSearch}>
                  Clear search
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div ref={guideBodyRef} className="guide-grid__body" onScroll={handleListScroll}>
            {channels.map((channel, index) => {
              const isPlaying = playback.playingChannelId === channel.id;
              const isSelected = selectedChannelId === channel.id;
              const isMenuOpen = contextMenu?.channel.id === channel.id;
              const isFavorite = favoriteIdSet.has(channel.id);
              const guide = getGuideByChannelId(channel.id);
              const programmes = getProgrammesByChannelId(channel.id);
              const segments = buildGuideSegments(
                programmes,
                guideNowMs,
                guideWindowStartMs,
                guideWindowEndMs,
              );

              const rowStatusLabel = isPlaying
                ? "Playing"
                : isSelected && playback.channel?.id === channel.id && playback.kind === "tuning"
                ? "Tuning"
                : isSelected && playback.channel?.id === channel.id && playback.kind === "buffering"
                ? "Buffering"
                : isSelected && playback.channel?.id === channel.id && playback.kind === "reconnecting"
                ? "Reconnecting"
                : isSelected && playback.channel?.id === channel.id && playback.kind === "failed"
                ? "Failed"
                : isSelected
                ? "Selected"
                : null;

              return (
                <article
                  key={channel.id}
                  className={`guide-row ${isSelected ? "guide-row--selected" : ""} ${
                    isPlaying ? "guide-row--playing" : ""
                  }`}
                >
                  <div className="guide-row__channel-cell">
                    <button
                      type="button"
                      className="guide-row__channel"
                      aria-current={isPlaying ? "true" : undefined}
                      title={channel.name}
                      onClick={() => onSelectChannel(channel)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        handleOpenContextMenu(
                          channel,
                          event.clientX,
                          event.clientY,
                          false,
                          event.currentTarget,
                        );
                      }}
                    >
                      <span className="guide-row__number">{index + 1}</span>
                      {channel.logo ? (
                        <img
                          className="guide-row__logo"
                          src={channel.logo}
                          alt=""
                          onError={(event) => {
                            event.currentTarget.style.display = "none";
                          }}
                        />
                      ) : (
                        <span className="guide-row__logo guide-row__logo--placeholder">TV</span>
                      )}
                      <span className="guide-row__channel-copy">
                        <strong className="guide-row__channel-name">{channel.name}</strong>
                        <span className="guide-row__channel-meta">
                          {guide
                            ? guide.matchSource === "manual"
                              ? "Manual EPG"
                              : "Guide matched"
                            : channel.group}
                        </span>
                      </span>
                      <span className="guide-row__full-name" aria-hidden="true">
                        {channel.name}
                      </span>
                      <span className="guide-row__indicators">
                        {rowStatusLabel ? (
                          <span
                            className={`guide-row__status-badge ${
                              isPlaying
                                ? "guide-row__status-badge--playing"
                                : rowStatusLabel === "Failed"
                                ? "guide-row__status-badge--failed"
                                : "guide-row__status-badge--selected"
                            }`}
                          >
                            {isPlaying ? "▶ " : ""}
                            {rowStatusLabel}
                          </span>
                        ) : null}
                        {isFavorite ? (
                          <span
                            className="guide-row__favorite"
                            aria-label="Favorited"
                            title="Favorite channel"
                          >
                            ★
                          </span>
                        ) : null}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="guide-row__menu-trigger"
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      aria-label={`Actions for ${channel.name}`}
                      title={`Actions for ${channel.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (isMenuOpen) {
                          closeContextMenu(false);
                          return;
                        }
                        const rect = event.currentTarget.getBoundingClientRect();
                        handleOpenContextMenu(
                          channel,
                          rect.right - 204,
                          rect.bottom + 6,
                          event.detail === 0,
                          event.currentTarget,
                        );
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          const rect = event.currentTarget.getBoundingClientRect();
                          handleOpenContextMenu(
                            channel,
                            rect.right - 204,
                            rect.bottom + 6,
                            true,
                            event.currentTarget,
                          );
                        }
                      }}
                    >
                      <span aria-hidden="true">⋮</span>
                    </button>
                  </div>

                  <div
                    className="guide-row__timeline"
                    onClick={() => onSelectChannel(channel)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      handleOpenContextMenu(
                        channel,
                        event.clientX,
                        event.clientY,
                        false,
                        null,
                      );
                    }}
                  >
                    {segments.map((segment) => {
                      const width = clampPercentage(
                        ((segment.stopMs - segment.startMs) /
                          (guideWindowEndMs - guideWindowStartMs)) *
                          100,
                      );
                      const left = clampPercentage(
                        ((segment.startMs - guideWindowStartMs) /
                          (guideWindowEndMs - guideWindowStartMs)) *
                          100,
                      );

                      return (
                        <div
                          key={segment.key}
                          className={`guide-row__programme ${
                            segment.isPlaceholder ? "guide-row__programme--placeholder" : ""
                          } ${segment.isCurrent ? "guide-row__programme--current" : ""}`}
                          style={{
                            left: `${left}%`,
                            width: `${width}%`,
                          }}
                          title={segment.title}
                        >
                          <span>{segment.title}</span>
                        </div>
                      );
                    })}
                    <span className="guide-row__now-line" style={{ left: `${nowLineLeft}%` }} />
                  </div>
                </article>
              );
            })}

            {hasMoreChannels ? (
              <button
                type="button"
                className="channel-shelf__load-more"
                onClick={onLoadMoreChannels}
              >
                Show more channels
              </button>
            ) : null}
          </div>
        )}
      </div>

      {contextMenu ? (
        <div
          ref={contextMenuRef}
          className="channel-context-menu"
          role="menu"
          aria-label={`Actions for ${contextMenu.channel.name}`}
          style={{
            left: `${contextMenu.x}px`,
            top: `${contextMenu.y}px`,
          }}
          onKeyDown={handleMenuKeyDown}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="channel-context-menu__item"
            onClick={() => {
              const targetChannel = contextMenu.channel;
              closeContextMenu(true);
              toggleChannelFavorite(targetChannel);
            }}
          >
            {favoriteIdSet.has(contextMenu.channel.id) ? "Remove Favorite" : "Add Favorite"}
          </button>
          <button
            type="button"
            role="menuitem"
            className="channel-context-menu__item"
            onClick={() => {
              const targetChannel = contextMenu.channel;
              closeContextMenu(false);
              if (canMatchEpg) {
                onOpenEpgMatcher(targetChannel);
              }
            }}
          >
            {canMatchEpg ? "Assign EPG" : "Add EPG Source First"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
