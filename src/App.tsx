import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { ChannelEpgMatchDialog } from "./components/ChannelEpgMatchDialog";
import { ChannelShelf } from "./components/ChannelShelf";
import { ChannelSidebar } from "./components/ChannelSidebar";
import type { AutoResumeMode } from "./components/GeneralSettingsPanel";
import { PlayerPanel } from "./components/PlayerPanel";
import { SettingsDrawer, type SettingsTab } from "./components/SettingsDrawer";
import type { SourceProgressState } from "./components/SourceProfilesPanel";
import { UserGuideDrawer } from "./components/UserGuideDrawer";
import { VodBrowser } from "./components/VodBrowser";
import { VodPlayerPanel } from "./components/VodPlayerPanel";
import {
  createEpgSource,
  getEpgSourceLabel,
  getProgrammeSnapshot,
  isEpgSourceReady,
  normalizeEpgSources,
  updateEpgSource,
  type EpgDirectoryChannel,
  type EpgDirectoryResponse,
  type EpgProgrammeSummary,
  type EpgResolvedGuide,
  type EpgSource,
  type SavedEpgMappingStore,
} from "./domain/epg";
import type { Channel, PlaylistImport } from "./domain/iptv";
import type {
  LegacyPlaylistSnapshot,
  PlaylistCacheSnapshot,
  PlaylistSelectionState,
  SavedPlaylistSource,
  SavedXtreamSource,
  SourceLibraryIndex,
} from "./domain/sourceProfiles";
import {
  VOD_CONTINUE_WATCHING_VIEW_ID,
  VOD_FAVORITES_VIEW_ID,
  VOD_RECENTLY_WATCHED_VIEW_ID,
  type VodKind,
  type VodNavigationState,
  type VodPlaybackItem,
} from "./domain/vod";
import {
  deleteEpgCache,
  getEpgCacheDiagnostics,
  getEpgProgrammeWindows,
  loadEpgCacheDirectories,
  refreshEpgCache,
} from "./features/epg/api";
import {
  formatEpgDirectoryDiagnostics,
  formatEpgFailureStatus,
  formatEpgStoreDiagnostics,
  sanitizeEpgSourceLabel,
} from "./features/epg/diagnostics";
import {
  createEpgChannelIndex,
  createEpgMappingScope,
  getChannelManualMappingKeys,
  migrateSavedEpgMappings,
  reconstructEpgCacheDirectories,
  resolveEpgChannelMatch,
  serializeEpgMappings,
} from "./features/epg/matching";
import {
  beginEpgSourceOperation,
  createEpgOperationCoordinator,
  finishEpgSourceOperation,
  getEpgAutoUpdateIdentity,
  getEpgSourceCommitState,
  getEpgStartupIdentity,

  type EpgOperationToken,
  type EpgSourceBusyState,
} from "./features/epg/operations";
import {
  applyEpgUrlDraft,
  canRunEpgMappingMigration,
  deleteEpgUrlBeforeCommit,
  EPG_SOURCES_STORAGE_KEY,
  getEpgSecretHydrationFingerprint,
  hydrateEpgSecrets,
  loadEpgUrl,
  requireEpgMappingMigrationReady,
  saveEpgUrlsBeforePersist,
  serializeEpgSources,
} from "./features/epg/secrets";
import { getErrorMessage } from "./features/errors/messages";
import { DEFAULT_PLAYER_VOLUME, useMpvPlayer } from "./features/player/mpv";
import { resolveLivePlaybackPresentation } from "./features/player/liveStatus";
import {
  commitIfCurrentPlaybackRevision,
  LatestPlaybackOperationCoordinator,
} from "./features/player/operations";
import {
  getGroupVisibilityKey,
  getLegacyPlaylistPreferenceKey,
  migrateHiddenGroupsStore,
  removeHiddenGroupsForSource,
  resolveHiddenGroups,
  updateHiddenGroupsForKey,
  type HiddenGroupsStore,
} from "./features/playlist/groupVisibility";
import { parseM3uInChunks } from "./features/playlist/m3u";
import { createLocalM3uSourceIdentityAsync } from "./features/playlist/channelFactory";
import { cancelPlaylistOperation, downloadPlaylistFromUrl } from "./features/playlist/remote";
import { importXtreamPlaylist } from "./features/playlist/xtream";
import { materializeChannelForPlayback } from "./features/playlist/materialize";
import {
  createPlaylistCacheSnapshot,
  createPlaylistPersistenceCoordinator,
  isChannelPlaybackReady,
  preparePlaylistSnapshotForStorageInChunks,
  resolvePlaylistSelectionHydration,
  revivePlaylistCacheSnapshot,
  revivePlaylistSelectionState,
  sanitizePlaylistCacheSnapshot,
  serializePlaylistCacheSnapshot,
  serializePlaylistSelectionState,
  shouldRefreshPlaylistCache,
} from "./features/playlist/snapshot";
import { redactCredentials } from "./features/playlist/redaction";
import {
  createSourceRevisionTracker,
  createStartupSourceRestoreState,
  getSourceOperationCommitState,
  migrateImportedChannelReferences,
  migrateStartupPlaybackSession,
  resolveStartupResumeOutcome,
  resolveStartupResumeReadiness,
} from "./features/sources/appIntegration";
import {
  getSourceSecretHydrationFingerprint,
  hydrateSourceSecrets,
  type SourceSecretHydrationSettlement,
} from "./features/sources/hydration";
import {
  beginSourceBusy,
  createSourceOperationCoordinator,
  finishSourceBusy,
  type SourceBusyState,
  type SourceOperationToken,
} from "./features/sources/operations";
import { createSourceMutationCoordinator } from "./features/sources/mutations";
import {
  createM3uUrlSource,
  createXtreamSource,
  isSourceProfileReady,
  mergeSourceLibraryIndexEntry,
  markSourceLoaded,
  scrubSourceProfileSecrets,
  updateSourceProfile,
} from "./features/sources/profiles";
import {
  deleteSourceSecretBeforeCommit,
  loadM3uUrl,
  loadXtreamPassword,
  SAVED_SOURCES_PERSISTENCE_KEY,
  saveSourceSecretsBeforePersist,
  saveXtreamPasswordBeforeCommit,
} from "./features/sources/secrets";
import {
  getHiddenVodCategoryIds,
  normalizeVodCategoryVisibilityStore,
  removeVodCategoryVisibilitySource,
  updateHiddenVodCategoryIds,
  type VodCategoryVisibilityStore,
} from "./features/vod/preferences";
import {
  clearCompletedVodPlaybackPosition,
  clearVodHistoryForSection,
  commitVodPlaybackPosition,
  enrichVodFavoritesFromCatalog,
  enrichVodFavoritesFromDetails,
  enrichVodHistoryFromCatalog,
  enrichVodHistoryFromDetails,
  recordVodHistory,
  removeSourceVodFavorites,
  removeSourceVodHistory,
  reviveVodFavorites,
  reviveVodHistory,
  selectVodContinueWatching,
  selectVodFavorites,
  selectVodHistory,
  toggleVodFavorite,
  type VodFavoriteInput,
  type VodFavoriteStore,
  type VodHistoryStore,
} from "./features/vod/library";
import { canStartVodPlaybackForSection } from "./features/vod/resumeCoordinator";
import {
  clearVodPosition,
  enrichVodPositionsFromCatalog,
  enrichVodPositionsFromDetails,
  removeSourcePositions,
  reviveVodPositions,
  type VodPositionStore,
} from "./features/vod/positions";
import {
  nextVodDisplay,
  planPlayerRestore,
  readWindowThenApplyMinimum,
  type VodDisplay,
  type WindowReading,
  type WindowSnapshot,
} from "./features/player/display";
import {
  planLiveViewTransition,
  runLiveViewTransition,
  type LiveDisplay,
} from "./features/player/views";
import {
  applyVodWindowedWindow,
  captureWindowSnapshot,
  isLinuxDesktopHost,
  leaveVodWindow,
  listenNativeFullscreen,
  maximizeWindow,
  readNativeFullscreen,
  setLibraryWindowMinimum,
  setVodWindowedMinimum,
  setWindowPosition,
  setWindowSize,
} from "./features/window/vodWindow";
import { DiagnosticsOverlay } from "./components/DiagnosticsOverlay";
import { useDiagnostics } from "./features/player/useDiagnostics";
import { usePersistentState } from "./hooks/usePersistentState";
import { hashString } from "./utils/hash";
import "./App.css";

const FAVORITES_STORAGE_KEY = "iptv-player:favorites";
const RECENTS_STORAGE_KEY = "iptv-player:recents";
const GROUP_VISIBILITY_STORAGE_KEY = "iptv-player:hidden-groups";
const VOD_POSITIONS_STORAGE_KEY = "iptv-player:vod-positions";
const VOD_FAVORITES_STORAGE_KEY = "iptv-player:vod-favorites";
const VOD_HISTORY_STORAGE_KEY = "iptv-player:vod-history";
const VOD_POSITION_FLUSH_MS = 10_000;
const COLLAPSED_GROUPS_STORAGE_KEY = "iptv-player:collapsed-groups";
const SAVED_SOURCES_STORAGE_KEY = SAVED_SOURCES_PERSISTENCE_KEY;
const SOURCE_LIBRARY_INDEX_STORAGE_KEY = "iptv-player:source-library-index";
const ACTIVE_SOURCE_STORAGE_KEY = "iptv-player:active-source";
const PLAYLIST_SNAPSHOT_STORAGE_KEY = "iptv-player:playlist-snapshot";
const PLAYLIST_SELECTION_STORAGE_KEY = "iptv-player:playlist-selection";
const COLLAPSED_SOURCE_CARDS_STORAGE_KEY = "iptv-player:collapsed-source-cards";

const EPG_MANUAL_MATCHES_STORAGE_KEY = "iptv-player:epg-manual-matches";
const PLAYER_RESUME_STORAGE_KEY = "iptv-player:playback-session";
const PLAYER_VOLUME_STORAGE_KEY = "iptv-player:player-volume";
const AUTO_RESUME_MODE_STORAGE_KEY = "iptv-player:auto-resume-mode";
const VOD_CATEGORY_VISIBILITY_STORAGE_KEY = "iptv-player:vod-hidden-categories";
const RECENT_CHANNEL_LIMIT = 12;
const ALL_CHANNELS_GROUP_ID = "__iptv_player_all__";
const FAVORITES_GROUP_ID = "__iptv_player_favorites__";
const CHANNEL_RENDER_INITIAL_LIMIT = 320;
const CHANNEL_RENDER_BATCH_SIZE = 320;
const GUIDE_SLOT_MINUTES = 30;
const GUIDE_VISIBLE_SLOT_COUNT = 4;
const GUIDE_CLOCK_REFRESH_MS = 30 * 1000;
interface PlaybackSession {
  sourceId: string | null;
  channelId: string | null;
  shouldResume: boolean;
  resumeSourceId: string | null;
  resumeChannelId: string | null;
  resumeInFullscreen: boolean;
}

function createEmptyVodNavigationState(): VodNavigationState {
  return {
    sourceId: null,
    streamOrigin: null,
    categories: [],
    activeCategoryId: null,
    searchQuery: "",
    loadingCategories: false,
    activeCatalogCount: 0,
  };
}

function pushRecentId(recentIds: string[], channelId: string) {
  const nextIds = [channelId];

  for (const id of recentIds) {
    if (nextIds.length >= RECENT_CHANNEL_LIMIT) {
      break;
    }

    if (id !== channelId) {
      nextIds.push(id);
    }
  }

  return nextIds;
}

function getEpgPlaylistScope(sourceId: string | null, playlist: PlaylistImport | null) {
  if (!playlist) {
    return null;
  }

  return sourceId ?? getLegacyPlaylistPreferenceKey(playlist) ?? `playlist_${hashString(playlist.name)}`;
}

function getUniqueReadyEpgSources(sources: EpgSource[], enabledOnly = false) {
  const uniqueSources: EpgSource[] = [];

  for (const source of sources) {
    if (enabledOnly && !source.enabled) {
      continue;
    }

    if (!isEpgSourceReady(source)) {
      continue;
    }

    uniqueSources.push(source);
  }

  return uniqueSources;
}

function removeMappingsForGuideSource(
  currentMappings: SavedEpgMappingStore,
  sourceId: string,
) {
  const scopePrefix = `${sourceId}\u0001`;
  const nextMappings = { ...currentMappings };

  for (const mappingScope of Object.keys(nextMappings)) {
    if (mappingScope.startsWith(scopePrefix)) {
      delete nextMappings[mappingScope];
    }
  }

  return nextMappings;
}

function removeMappingsForSourceScope(
  currentMappings: SavedEpgMappingStore,
  sourceScopeId: string,
) {
  const nextMappings = { ...currentMappings };

  for (const mappingScope of Object.keys(nextMappings)) {
    if (mappingScope.endsWith(`\u0001${sourceScopeId}`)) {
      delete nextMappings[mappingScope];
    }
  }

  return nextMappings;
}

/**
 * Shown when a library is deliberately not cached. A saved source can be
 * reloaded on the next launch; an imported file cannot, because it has no
 * saved source identity. The profile name is redacted and never replaced by
 * the source URL, which lives in the OS credential store.
 */
function buildSnapshotNotCachedNotice(sourceId: string | null, sourceName: string | null) {
  if (sourceId === null) {
    return "This playlist is too large to keep between launches. Onyx cannot reload an imported file, so import it again when you need it.";
  }
  const sourceLabel = redactCredentials(sourceName?.trim() || "this source");
  return `This library is too large to keep between launches. Onyx will reload it from ${sourceLabel} when it starts.`;
}

function App() {
  const epgSourcesPersistenceRef = useRef<EpgSource[]>([]);
  const epgMappingMigrationReadyRef = useRef(false);
  const [favoriteIds, setFavoriteIds, favoriteIdsHydrated, favoriteIdsMetadata] = usePersistentState<string[]>(
    FAVORITES_STORAGE_KEY,
    [],
  );
  const [recentIds, setRecentIds, recentIdsHydrated, recentIdsMetadata] = usePersistentState<string[]>(
    RECENTS_STORAGE_KEY,
    [],
  );
  const [
    vodPositions,
    setVodPositions,
    vodPositionsHydrated,
    vodPositionsMetadata,
    vodPositionsPersistenceFailed,
  ] = usePersistentState<VodPositionStore>(
    VOD_POSITIONS_STORAGE_KEY,
    {},
    reviveVodPositions,
  );
  const [
    vodFavorites,
    setVodFavorites,
    vodFavoritesHydrated,
    vodFavoritesMetadata,
    vodFavoritesPersistenceFailed,
  ] = usePersistentState<VodFavoriteStore>(
    VOD_FAVORITES_STORAGE_KEY,
    {},
    reviveVodFavorites,
  );
  const [
    vodHistory,
    setVodHistory,
    vodHistoryHydrated,
    vodHistoryMetadata,
    vodHistoryPersistenceFailed,
  ] = usePersistentState<VodHistoryStore>(
    VOD_HISTORY_STORAGE_KEY,
    {},
    reviveVodHistory,
  );
  const [hiddenGroupsByLibrary, setHiddenGroupsByLibrary, hiddenGroupsHydrated] =
    usePersistentState<HiddenGroupsStore>(GROUP_VISIBILITY_STORAGE_KEY, {});
  const [collapsedGroupsByLibrary, setCollapsedGroupsByLibrary, collapsedGroupsHydrated] = usePersistentState<
    Record<string, boolean>
  >(COLLAPSED_GROUPS_STORAGE_KEY, {});
  const [collapsedSourceIds, setCollapsedSourceIds, collapsedSourceIdsHydrated] =
    usePersistentState<string[]>(COLLAPSED_SOURCE_CARDS_STORAGE_KEY, []);
  const [savedSources, setSavedSources, savedSourcesHydrated, savedSourcesMetadata, savedSourcesPersistenceFailed] =
    usePersistentState<Record<string, SavedPlaylistSource>>(
      SAVED_SOURCES_STORAGE_KEY,
      {},
      (parsedValue) => {
        if (Array.isArray(parsedValue)) {
          const record: Record<string, SavedPlaylistSource> = {};
          for (const source of parsedValue) {
            record[source.id] = source as SavedPlaylistSource;
          }
          return record;
      }
      return parsedValue as Record<string, SavedPlaylistSource>;
    },
    scrubSourceProfileSecrets,
    saveSourceSecretsBeforePersist,
  );
  const [sourceLibraryIndex, setSourceLibraryIndex, sourceLibraryIndexHydrated, sourceLibraryIndexMetadata, sourceLibraryIndexPersistenceFailed] =
    usePersistentState<SourceLibraryIndex>(SOURCE_LIBRARY_INDEX_STORAGE_KEY, {});
  const [activeSourceId, setActiveSourceId, activeSourceIdHydrated] = usePersistentState<string | null>(
    ACTIVE_SOURCE_STORAGE_KEY,
    null,
  );
  const [epgSources, setEpgSources, epgSourcesHydrated, , epgSourcesPersistenceFailed] = usePersistentState<EpgSource[]>(
    EPG_SOURCES_STORAGE_KEY,
    [],
    normalizeEpgSources,
    serializeEpgSources,
    saveEpgUrlsBeforePersist,
  );
  epgSourcesPersistenceRef.current = normalizeEpgSources(epgSources);
  const [savedEpgMappings, setSavedEpgMappings, savedEpgMappingsHydrated, savedEpgMappingsMetadata] =
    usePersistentState<SavedEpgMappingStore>(
      EPG_MANUAL_MATCHES_STORAGE_KEY,
      {},
      undefined,
      (mappings) => serializeEpgMappings(
        mappings,
        new Set(epgSourcesPersistenceRef.current.map((source) => source.id)),
      ),
      () => requireEpgMappingMigrationReady(epgMappingMigrationReadyRef.current),
    );
  const [playbackSession, setPlaybackSession, playbackSessionHydrated, playbackSessionMetadata] =
    usePersistentState<PlaybackSession>(PLAYER_RESUME_STORAGE_KEY, {
      sourceId: null,
      channelId: null,
      shouldResume: false,
      resumeSourceId: null,
      resumeChannelId: null,
      resumeInFullscreen: false,
    });
  const [savedVolume, setSavedVolume, savedVolumeHydrated] = usePersistentState<number>(
    PLAYER_VOLUME_STORAGE_KEY,
    DEFAULT_PLAYER_VOLUME,
  );
  const [autoResumeMode, setAutoResumeMode, autoResumeModeHydrated, autoResumeModeMetadata] =
    usePersistentState<AutoResumeMode>(
      AUTO_RESUME_MODE_STORAGE_KEY,
      // Existing installs with no stored choice keep today's fullscreen start;
      // a genuinely new profile is switched to "windowed" once hydration can
      // tell the two apart.
      "fullscreen",
      (value) =>
        value === "windowed"
          ? "windowed"
          : value === "mini-player"
          ? "mini-player"
          : "fullscreen",
    );
  const [autoResumeModeResolved, setAutoResumeModeResolved] = useState(false);
  const [hiddenVodCategoriesBySource, setHiddenVodCategoriesBySource] =
    usePersistentState<VodCategoryVisibilityStore>(
      VOD_CATEGORY_VISIBILITY_STORAGE_KEY,
      {},
      normalizeVodCategoryVisibilityStore,
    );
  const [
    playlistSnapshot,
    setPlaylistSnapshot,
    playlistSnapshotHydrated,
    playlistSnapshotMetadata,
    playlistSnapshotPersistenceFailed,
  ] =
    usePersistentState<PlaylistCacheSnapshot | LegacyPlaylistSnapshot | null>(
      PLAYLIST_SNAPSHOT_STORAGE_KEY,
      null,
      revivePlaylistCacheSnapshot,
      serializePlaylistCacheSnapshot,
    );
  const [
    playlistSelection,
    setPlaylistSelection,
    playlistSelectionHydrated,
    playlistSelectionMetadata,
    playlistSelectionPersistenceFailed,
  ] =
    usePersistentState<PlaylistSelectionState | null>(
      PLAYLIST_SELECTION_STORAGE_KEY,
      null,
      revivePlaylistSelectionState,
      serializePlaylistSelectionState,
    );
  const [playlist, setPlaylist] = useState<PlaylistImport | null>(null);
  const [activeSection, setActiveSection] = useState<"live" | "movies" | "series">("live");
  const [visitedVodSections, setVisitedVodSections] = useState({ movies: false, series: false });
  const [vodNavigationByKind, setVodNavigationByKind] = useState<Record<VodKind, VodNavigationState>>(() => ({
    movie: createEmptyVodNavigationState(),
    series: createEmptyVodNavigationState(),
  }));
  const [vodNavigationResetTick, setVodNavigationResetTick] = useState<Record<VodKind, number>>({
    movie: 0,
    series: 0,
  });
  const [activeVodPlayback, setActiveVodPlayback] = useState<VodPlaybackItem | null>(null);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [tunedChannelId, setTunedChannelId] = useState<string | null>(null);
  const [sourceBusy, setSourceBusy] = useState<SourceBusyState | null>(null);
  const [sourceProgress, setSourceProgress] = useState<SourceProgressState | null>(null);
  const [channelRenderLimit, setChannelRenderLimit] = useState(CHANNEL_RENDER_INITIAL_LIMIT);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [liveDisplay, setLiveDisplay] = useState<LiveDisplay>("guide");
  const [vodDisplay, setVodDisplay] = useState<VodDisplay>("fullscreen");
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isUserGuideOpen, setIsUserGuideOpen] = useState(false);
  const [startupRestoreToken, setStartupRestoreToken] = useState<SourceOperationToken | null>(null);
  const [hydratedPlaylistResolved, setHydratedPlaylistResolved] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [message, setMessage] = useState<string | null>(null);
  const [epgDirectoriesBySourceId, setEpgDirectoriesBySourceId] = useState<
    Record<string, EpgDirectoryResponse>
  >({});
  const [guideProgrammesByChannelKey, setGuideProgrammesByChannelKey] = useState<
    Record<string, EpgProgrammeSummary[]>
  >({});
  const [epgBusyBySourceId, setEpgBusyBySourceId] = useState<Record<string, EpgSourceBusyState>>({});
  const [hasLoadedEpgCacheDirectories, setHasLoadedEpgCacheDirectories] = useState(false);
  const [savedSourceSecretsHydrated, setSavedSourceSecretsHydrated] = useState(false);
  const [activeSourceSecretHydrated, setActiveSourceSecretHydrated] = useState(false);
  const [epgSecretsHydrated, setEpgSecretsHydrated] = useState(false);
  const [epgSecretHydrationFailed, setEpgSecretHydrationFailed] = useState(false);
  const [epgStatusMessage, setEpgStatusMessage] = useState<string | null>(null);
  const [matcherChannel, setMatcherChannel] = useState<Channel | null>(null);
  const [guideNowMs, setGuideNowMs] = useState(() => Date.now());
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const playerShellRef = useRef<HTMLDivElement>(null);
  const playerSurfaceRef = useRef<HTMLDivElement>(null);
  const channelGuideBodyRef = useRef<HTMLDivElement | null>(null);
  const channelScrollPositionRef = useRef({ key: "", top: 0 });
  const channelScrollPositionKeyRef = useRef("");
  const startupRestoreStateRef = useRef(createStartupSourceRestoreState());
  const startupPlaybackRestoreKeyRef = useRef<string | null>(null);
  const startupPlaybackRestoreCompletedRef = useRef(false);
  const startupPlaybackSessionRef = useRef<PlaybackSession | null>(null);
  const startupPlaybackRestoreGenerationRef = useRef(0);
  const fullscreenStateRevisionRef = useRef(0);
  const sectionSwitchGenerationRef = useRef(0);
  const activeSectionRef = useRef(activeSection);
  const vodPlaybackIntentRef = useRef(0);
  const liveDisplayRef = useRef<LiveDisplay>("guide");
  /** True while a native window call is in flight; reconcile must not fight it. */
  const liveViewTransitionRef = useRef(false);
  const liveWindowSnapshotRef = useRef<WindowSnapshot | null>(null);
  /** True once this player view left fullscreen, even if it came back. */
  const liveWasWindowedRef = useRef(false);
  /** The window the player opened into; a different current rect means the user moved it. */
  const livePlayerEntryRectRef = useRef<WindowReading | null>(null);
  const vodWindowSnapshotRef = useRef<WindowSnapshot | null>(null);
  /** True once this playback left fullscreen, even if it came back. */
  const vodWasWindowedRef = useRef(false);
  const vodPlayerEntryRectRef = useRef<WindowReading | null>(null);
  const vodPositionRef = useRef<number | null>(null);
  const vodDurationRef = useRef<number | null>(null);
  const activeVodPlaybackRef = useRef<VodPlaybackItem | null>(null);
  const vodCompletedForSessionRef = useRef(false);
  const fullscreenHostOperationsRef = useRef(new LatestPlaybackOperationCoordinator());

  const selectedChannelIdRef = useRef<string | null>(selectedChannelId);
  const hydratedPlaylistSnapshotAppliedRef = useRef(false);
  const selectionChangedBeforeHydrationRef = useRef(false);
  const hydratedVolumeAppliedRef = useRef(false);
  const savedSourcesRef = useRef(savedSources);
  const activeSourceIdRef = useRef(activeSourceId);
  const sourceOperationsRef = useRef(createSourceOperationCoordinator({
    cancelRemote: cancelPlaylistOperation,
  }));
  const sourceMutationsRef = useRef(createSourceMutationCoordinator<SavedPlaylistSource>());
  const sourceRevisionsRef = useRef(createSourceRevisionTracker());
  const persistenceNoticeShownRef = useRef(false);
  useEffect(() => () => {
    sourceOperationsRef.current.cancelCurrent();
  }, []);
  const startupSourceRefreshResultRef = useRef<"pending" | "succeeded" | "failed">("pending");
  const importedReferencesRef = useRef({
    favoriteIds,
    recentIds,
    selectedChannelId,
    playbackSession,
    sourceLibraryIndex,
    playlistSnapshot,
    savedEpgMappings,
  });
  const startupEpgRefreshAttemptedRef = useRef<Set<string>>(new Set());
  const epgSecretHydrationStartedRef = useRef(false);
  const epgSourcesRef = useRef(epgSources);
  const epgOperationsRef = useRef(createEpgOperationCoordinator());
  const epgDirectoryLoadRevisionRef = useRef(0);
  const hasHydratedPersistentState =
    favoriteIdsHydrated &&
    recentIdsHydrated &&
    vodPositionsHydrated &&
    vodFavoritesHydrated &&
    vodHistoryHydrated &&
    hiddenGroupsHydrated &&
    collapsedGroupsHydrated &&
    collapsedSourceIdsHydrated &&
    savedSourcesHydrated &&
    sourceLibraryIndexHydrated &&
    activeSourceIdHydrated &&
    savedSourceSecretsHydrated &&
    epgSourcesHydrated &&
    epgSecretsHydrated &&
    savedEpgMappingsHydrated &&
    playbackSessionHydrated &&
    savedVolumeHydrated &&
    autoResumeModeHydrated &&
    playlistSnapshotHydrated &&
    playlistSelectionHydrated;
  const hasHydratedPlaybackState =
    savedSourcesHydrated &&
    activeSourceIdHydrated &&
    activeSourceSecretHydrated &&
    playbackSessionHydrated &&
    savedVolumeHydrated &&
    autoResumeModeHydrated &&
    playlistSnapshotHydrated &&
    playlistSelectionHydrated;

  /**
   * A new profile gets the new Windowed default. An existing profile with no
   * stored choice (the hook never writes its default) must keep the fullscreen
   * start it has today, so the presence of any saved source or playback intent
   * is what tells the two apart. Writing the resolved value means a new user
   * who adds a source before the next launch keeps Windowed.
   */
  const hasStoredProfile =
    Object.keys(savedSources).length > 0 ||
    playbackSession.sourceId !== null ||
    playbackSession.channelId !== null ||
    playbackSession.resumeChannelId !== null ||
    // A locally imported M3U is not a saved source, but its cached playlist is
    // still evidence of an install that already had a library.
    playlistSnapshot !== null;

  useEffect(() => {
    if (autoResumeModeResolved) return;
    if (
      !autoResumeModeHydrated ||
      !savedSourcesHydrated ||
      !playbackSessionHydrated ||
      !playlistSnapshotHydrated
    ) {
      return;
    }
    if (!autoResumeModeMetadata.exists && !hasStoredProfile) {
      setAutoResumeMode("windowed");
    }
    setAutoResumeModeResolved(true);
  }, [
    autoResumeModeHydrated,
    autoResumeModeMetadata.exists,
    autoResumeModeResolved,
    hasStoredProfile,
    playbackSessionHydrated,
    playlistSnapshotHydrated,
    savedSourcesHydrated,
    setAutoResumeMode,
  ]);

  savedSourcesRef.current = savedSources;
  activeSourceIdRef.current = activeSourceId;
  activeSectionRef.current = activeSection;
  activeVodPlaybackRef.current = activeVodPlayback;
  epgSourcesRef.current = normalizeEpgSources(epgSources);
  importedReferencesRef.current = {
    favoriteIds,
    recentIds,
    selectedChannelId,
    playbackSession,
    sourceLibraryIndex,
    playlistSnapshot,
    savedEpgMappings,
  };
  const loadingSourceId = sourceBusy?.origin === "local" ? null : sourceBusy?.sourceId ?? null;
  const isImportingFile = sourceBusy?.origin === "local";
  const isRestoringStartupSource = startupRestoreToken !== null;
  const {
    player,
    prepareMedia,
    playChannel,
    playMedia,
    retryNow,
    setVolumeLevel,
    stopPlayback,
    reloadPlayback,
    toggleMute,
    togglePause,
    seekRelative,
    seekAbsolute,
    setSubtitleTrack,
  } = useMpvPlayer(playerSurfaceRef, isFullscreen ? "fullscreen" : "windowed", savedVolume, {
    onVodStarted: (mediaId) => {
      const currentItem = activeVodPlaybackRef.current;
      if (!currentItem || currentItem.id !== mediaId || !vodHistoryHydrated) return;
      vodCompletedForSessionRef.current = false;
      setVodHistory((currentStore) => recordVodHistory(currentStore, currentItem, Date.now()));
    },
    onVodCompleted: (mediaId) => {
      const currentItem = activeVodPlaybackRef.current;
      if (!currentItem || currentItem.id !== mediaId || !vodPositionsHydrated) return;
      vodCompletedForSessionRef.current = true;
      setVodPositions((currentStore) =>
        clearCompletedVodPlaybackPosition(currentStore, currentItem),
      );
    },
  });

  const diagnostics = useDiagnostics(player, diagnosticsOpen);

  useEffect(() => {
    if (player.position !== null) {
      vodPositionRef.current = player.position;
    }
    if (player.longestDuration !== null) {
      vodDurationRef.current = player.longestDuration;
    }
  }, [player.position, player.longestDuration]);

  function commitVodPosition(
    item: VodPlaybackItem,
    position: number | null,
    duration: number | null,
  ) {
    if (!vodPositionsHydrated || vodCompletedForSessionRef.current) return;
    setVodPositions((currentStore) =>
      commitVodPlaybackPosition(currentStore, item, position, duration, Date.now()),
    );
  }

  useEffect(() => {
    if (!activeVodPlayback) return undefined;

    const timer = window.setInterval(() => {
      commitVodPosition(activeVodPlayback, vodPositionRef.current, vodDurationRef.current);
    }, VOD_POSITION_FLUSH_MS);

    return () => window.clearInterval(timer);
  }, [activeVodPlayback]);

  useEffect(() => {
    selectedChannelIdRef.current = selectedChannelId;
    if (!hydratedPlaylistSnapshotAppliedRef.current && selectedChannelId !== null) {
      selectionChangedBeforeHydrationRef.current = true;
    }
  }, [selectedChannelId]);

  useEffect(() => {
    if (!playbackSessionHydrated || startupPlaybackSessionRef.current !== null) {
      return;
    }

    startupPlaybackSessionRef.current = playbackSession;
  }, [playbackSession, playbackSessionHydrated]);

  useEffect(() => {
    if (!hasHydratedPersistentState || persistenceNoticeShownRef.current || message !== null) {
      return;
    }

    const degradedMetadata = [
      favoriteIdsMetadata,
      recentIdsMetadata,
      vodPositionsMetadata,
      vodFavoritesMetadata,
      vodHistoryMetadata,
      savedSourcesMetadata,
      sourceLibraryIndexMetadata,
      savedEpgMappingsMetadata,
      playbackSessionMetadata,
      playlistSnapshotMetadata,
      playlistSelectionMetadata,
    ].filter((metadata) => metadata.degraded);
    if (degradedMetadata.length === 0) {
      persistenceNoticeShownRef.current = true;
      return;
    }

    persistenceNoticeShownRef.current = true;
    setMessage(
      degradedMetadata.some((metadata) => metadata.recovered)
        ? "Saved app data was recovered with reduced fidelity. Review sources before playback."
        : "Some saved app data was isolated or upgraded for safety. Review settings if anything is missing.",
    );
  }, [
    favoriteIdsMetadata,
    hasHydratedPersistentState,
    message,
    playbackSessionMetadata,
    playlistSelectionMetadata,
    playlistSnapshotMetadata,
    recentIdsMetadata,
    savedEpgMappingsMetadata,
    savedSourcesMetadata,
    sourceLibraryIndexMetadata,
    vodFavoritesMetadata,
    vodHistoryMetadata,
    vodPositionsMetadata,
  ]);

  useEffect(() => {
    if (savedSourcesPersistenceFailed) {
      setMessage((currentMessage) =>
        currentMessage ?? "Saved source changes could not be secured. Existing saved data was kept.",
      );
    }
  }, [savedSourcesPersistenceFailed]);

  useEffect(() => {
    if (epgSourcesPersistenceFailed) {
      setMessage((currentMessage) =>
        currentMessage ?? "EPG URL changes could not be secured. Existing saved data was kept.",
      );
    }
  }, [epgSourcesPersistenceFailed]);

  useEffect(() => {
    if (playlistSnapshotPersistenceFailed || playlistSelectionPersistenceFailed) {
      setMessage("Playlist changes could not be saved. They may be lost when the app closes.");
    }
  }, [playlistSelectionPersistenceFailed, playlistSnapshotPersistenceFailed]);

  useEffect(() => {
    if (sourceLibraryIndexPersistenceFailed) {
      setMessage((currentMessage) => currentMessage ??
        "The source library index could not be saved. Deleting this source later may leave some favorites behind.");
    }
  }, [sourceLibraryIndexPersistenceFailed]);

  useEffect(() => {
    if (vodPositionsPersistenceFailed || vodFavoritesPersistenceFailed || vodHistoryPersistenceFailed) {
      setMessage("On-demand library changes could not be saved. They may be lost when the app closes.");
    }
  }, [vodFavoritesPersistenceFailed, vodHistoryPersistenceFailed, vodPositionsPersistenceFailed]);

  const secretSourceIdsKey = useMemo(
    () => Object.values(savedSources)
      .map((source) => `${source.kind}:${source.id}`)
      .sort((left, right) => left.localeCompare(right))
      .join("\u0001"),
    [savedSources],
  );

  useEffect(() => {
    if (!savedSourcesHydrated) return;

    let cancelled = false;
    setSavedSourceSecretsHydrated(false);
    setActiveSourceSecretHydrated(false);
    const pendingReads = Object.values(savedSources).map((source) => ({
      sourceId: source.id,
      kind: source.kind,
      expectedFingerprint: getSourceSecretHydrationFingerprint(source),
      read: source.kind === "m3u_url" ? loadM3uUrl(source.id) : loadXtreamPassword(source.id),
    }));
    const activePending = pendingReads.find((pending) => pending.sourceId === activeSourceId) ?? null;
    const backgroundPending = pendingReads.filter((pending) => pending !== activePending);

    const applySettlements = (settlements: SourceSecretHydrationSettlement[]) => {
      if (settlements.length === 0) return;
      const hydration = hydrateSourceSecrets(savedSourcesRef.current, settlements);
      setSavedSources((currentSources) => hydrateSourceSecrets(currentSources, settlements).sources);
      if (hydration.message) setMessage((currentMessage) => currentMessage ?? hydration.message);
    };

    const settleReads = async (reads: typeof pendingReads) => {
      const results = await Promise.allSettled(reads.map((pending) => pending.read));
      return reads.map((pending, index): SourceSecretHydrationSettlement => ({
        sourceId: pending.sourceId,
        kind: pending.kind,
        expectedFingerprint: pending.expectedFingerprint,
        result: results[index],
      }));
    };
    const activeSettlementsPromise = settleReads(activePending ? [activePending] : []);
    const backgroundSettlementsPromise = settleReads(backgroundPending);

    void (async () => {
      try {
        if (activePending) {
          const activeSettlements = await activeSettlementsPromise;
          if (cancelled) return;
          applySettlements(activeSettlements);
        }
        if (cancelled) return;
        setActiveSourceSecretHydrated(true);

        const backgroundSettlements = await backgroundSettlementsPromise;
        if (cancelled) return;
        applySettlements(backgroundSettlements);
      } finally {
        if (!cancelled) {
          setActiveSourceSecretHydrated(true);
          setSavedSourceSecretsHydrated(true);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [activeSourceId, savedSourcesHydrated, setSavedSources, secretSourceIdsKey]);

  useEffect(() => {
    if (!epgSourcesHydrated || epgSecretHydrationStartedRef.current) return;
    epgSecretHydrationStartedRef.current = true;
    let cancelled = false;
    setEpgSecretsHydrated(false);
    const pendingReads = normalizeEpgSources(epgSources).map((source) => ({
      sourceId: source.id,
      expectedFingerprint: getEpgSecretHydrationFingerprint(source),
      read: loadEpgUrl(source.id),
    }));
    void Promise.allSettled(pendingReads.map((pending) => pending.read))
      .then((results) => {
        if (cancelled) return;
        const settlements = pendingReads.map((pending, index) => ({
          sourceId: pending.sourceId,
          expectedFingerprint: pending.expectedFingerprint,
          result: results[index],
        }));
        const hadFailures = settlements.some((settlement) => settlement.result.status === "rejected");
        setEpgSources((currentSources) => {
          const hydrated = hydrateEpgSecrets(normalizeEpgSources(currentSources), settlements);
          if (hydrated.message) setMessage((currentMessage) => currentMessage ?? hydrated.message);
          return hydrated.sources;
        });
        setEpgSecretHydrationFailed(hadFailures);
        setEpgSecretsHydrated(true);
      });
    return () => { cancelled = true; };
  }, [epgSources, epgSourcesHydrated, setEpgSources, setSavedEpgMappings]);

  useEffect(() => {
    if (
      epgMappingMigrationReadyRef.current ||
      !canRunEpgMappingMigration({
        epgSourcesHydrated,
        epgSecretsHydrated,
        savedEpgMappingsHydrated,
        epgSecretHydrationFailed,
      })
    ) {
      return;
    }
    setSavedEpgMappings((currentMappings) => {
      const migratedMappings = migrateSavedEpgMappings(currentMappings, epgSourcesRef.current);
      epgMappingMigrationReadyRef.current = true;
      return migratedMappings;
    });
  }, [
    epgSecretHydrationFailed,
    epgSecretsHydrated,
    epgSourcesHydrated,
    savedEpgMappingsHydrated,
    setSavedEpgMappings,
  ]);

  useEffect(() => {
    if (
      !hiddenGroupsHydrated ||
      !sourceLibraryIndexHydrated ||
      !activeSourceIdHydrated ||
      !playlistSnapshotHydrated
    ) {
      return;
    }

    const contextPlaylist = playlist ?? playlistSnapshot?.playlist ?? null;
    const contextSourceId =
      activeSourceId ??
      (contextPlaylist !== null && playlistSnapshot?.playlist === contextPlaylist
        ? playlistSnapshot.sourceId
        : null);
    const migrated = migrateHiddenGroupsStore(hiddenGroupsByLibrary, sourceLibraryIndex, {
      sourceId: contextSourceId,
      playlist: contextPlaylist,
    });

    if (migrated !== hiddenGroupsByLibrary) {
      setHiddenGroupsByLibrary(migrated);
    }
  }, [
    activeSourceId,
    activeSourceIdHydrated,
    hiddenGroupsByLibrary,
    hiddenGroupsHydrated,
    playlist,
    playlistSnapshot,
    playlistSnapshotHydrated,
    setHiddenGroupsByLibrary,
    sourceLibraryIndex,
    sourceLibraryIndexHydrated,
  ]);


  useEffect(() => {
    if (
      !playlistSnapshotHydrated ||
      !playlistSelectionHydrated ||
      hydratedPlaylistSnapshotAppliedRef.current
    ) {
      return;
    }

    hydratedPlaylistSnapshotAppliedRef.current = true;

    if (!playlistSnapshot) {
      if (playlistSelection !== null) setPlaylistSelection(null);
      setHydratedPlaylistResolved(true);
      return;
    }

    const resolvedSelection = resolvePlaylistSelectionHydration(
      playlistSnapshot,
      playlistSelection,
      selectionChangedBeforeHydrationRef.current,
      selectedChannelIdRef.current,
    );
    const sanitizedCache = sanitizePlaylistCacheSnapshot(playlistSnapshot);

    if ("legacySelectedChannelId" in playlistSnapshot) {
      setPlaylistSnapshot(sanitizedCache);
    }
    if (
      playlistSelection?.cacheId !== resolvedSelection.selectionState.cacheId ||
      playlistSelection.sourceId !== resolvedSelection.selectionState.sourceId ||
      playlistSelection.selectedChannelId !== resolvedSelection.selectionState.selectedChannelId
    ) {
      setPlaylistSelection(resolvedSelection.selectionState);
    }

    startTransition(() => {
      setPlaylist(sanitizedCache.playlist);
      setSelectedChannelId(resolvedSelection.selectedChannelId);
      setHydratedPlaylistResolved(true);
    });
  }, [
    playlistSelection,
    playlistSelectionHydrated,
    playlistSnapshot,
    playlistSnapshotHydrated,
    setPlaylistSelection,
    setPlaylistSnapshot,
  ]);

  useEffect(() => {
    let cancelled = false;
    const fullscreenRevision = fullscreenStateRevisionRef.current;

    if (isTauri()) {
      void readNativeFullscreen()
        .then((fullscreen) => {
          if (!cancelled && fullscreenStateRevisionRef.current === fullscreenRevision) {
            setIsFullscreen(fullscreen);
          }
        })
        .catch(() => {
          // Window fullscreen state is a convenience for the UI.
        });

      return () => {
        cancelled = true;
      };
    }

    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      cancelled = true;
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      return undefined;
    }
    if (!activeVodPlayback && liveDisplay === "guide" && !isFullscreen) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (activeVodPlayback) {
        // Fullscreen: Esc drops to the window. Windowed: Esc is Quit, the same
        // path as the button, so the position is saved and the window comes
        // back before the library does.
        if (vodDisplay === "fullscreen") {
          void setVodDisplayMode("escape");
        } else {
          void handleStopVod();
        }
        return;
      }
      if (isFullscreen) {
        void runLiveTransition("windowed");
        return;
      }
      if (liveDisplay === "windowed") {
        void runLiveTransition("guide");
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeVodPlayback, isFullscreen, liveDisplay, vodDisplay]);

  useEffect(() => {
    if (!activeVodPlayback || !isTauri()) {
      return undefined;
    }

    let cancelled = false;
    let timer: number | null = null;
    let unlistenFullscreen: (() => void) | null = null;
    const reconcile = (native: boolean) => {
      if (cancelled) return;
      if (native === (vodDisplay === "fullscreen")) return;
      const revision = ++fullscreenStateRevisionRef.current;
      if (cancelled || fullscreenStateRevisionRef.current !== revision) return;
      if (!native) {
        // A fullscreen exit the app did not start still needs the smaller
        // minimum, or the window cannot be snapped while playback goes on.
        vodWasWindowedRef.current = true;
        void setVodWindowedMinimum().catch(() => undefined);
      }
      setVodDisplay(native ? "fullscreen" : "windowed");
      setIsFullscreen(native);
      schedulePlayerLayoutSync();
    };
    const sync = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        timer = null;
        try {
          reconcile(await readNativeFullscreen());
        } catch {
          // Keep the last known state if the native window cannot be read.
        }
      }, 250);
    };

    void listenNativeFullscreen((native) => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      reconcile(native);
    })
      .then((unlisten) => {
        if (cancelled) {
          unlisten?.();
        } else {
          unlistenFullscreen = unlisten;
        }
      })
      .catch(() => undefined);

    window.addEventListener("focus", sync);
    window.addEventListener("resize", sync);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      unlistenFullscreen?.();
      window.removeEventListener("focus", sync);
      window.removeEventListener("resize", sync);
    };
  }, [activeVodPlayback, vodDisplay]);

  useEffect(() => {
    if (!isTauri() || activeVodPlayback) {
      return undefined;
    }
    if (!isFullscreen && liveDisplay === "guide") {
      return undefined;
    }

    let cancelled = false;
    let timer: number | null = null;
    let unlistenFullscreen: (() => void) | null = null;
    const reconcile = (native: boolean) => {
      if (cancelled || liveViewTransitionRef.current) return;
      const current: LiveDisplay = isFullscreen ? "fullscreen" : liveDisplay;
      const next: LiveDisplay = native ? "fullscreen" : "windowed";
      if (next === current) return;
      const revision = ++fullscreenStateRevisionRef.current;
      if (cancelled || fullscreenStateRevisionRef.current !== revision) return;
      if (!native) {
        // A fullscreen exit the app did not start drops to the windowed
        // player: the channel keeps playing, and Esc or Guide still
        // reaches the guide. Going straight to the guide would hide the
        // video without the user asking.
        liveWasWindowedRef.current = true;
        const snapshot = liveWindowSnapshotRef.current;
        if (snapshot) {
          void applyVodWindowedWindow(snapshot)
            .then(() => rememberPlayerEntry(livePlayerEntryRectRef))
            .catch(() => undefined);
        } else {
          void setVodWindowedMinimum()
            .then(() => rememberPlayerEntry(livePlayerEntryRectRef))
            .catch(() => undefined);
        }
      }
      commitLiveDisplay(next);
    };
    const sync = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        timer = null;
        if (liveViewTransitionRef.current) return;
        try {
          reconcile(await readNativeFullscreen());
        } catch {
          // Keep the last known state if the native window cannot be read.
        }
      }, 250);
    };

    void listenNativeFullscreen((native) => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      reconcile(native);
    })
      .then((unlisten) => {
        if (cancelled) {
          unlisten?.();
        } else {
          unlistenFullscreen = unlisten;
        }
      })
      .catch(() => undefined);

    window.addEventListener("focus", sync);
    window.addEventListener("resize", sync);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      unlistenFullscreen?.();
      window.removeEventListener("focus", sync);
      window.removeEventListener("resize", sync);
    };
  }, [activeVodPlayback, isFullscreen, liveDisplay]);


  useEffect(() => {
    const nextVolume = Math.max(0, Math.min(100, Math.round(player.volume)));

    setSavedVolume((currentValue) => (currentValue === nextVolume ? currentValue : nextVolume));
  }, [player.volume, setSavedVolume]);

  useEffect(() => {
    setGuideNowMs(Date.now());

    const timerId = window.setInterval(() => {
      setGuideNowMs(Date.now());
    }, GUIDE_CLOCK_REFRESH_MS);

    return () => {
      window.clearInterval(timerId);
    };
  }, []);

  useEffect(() => {
    if (
      hydratedVolumeAppliedRef.current ||
      !savedVolumeHydrated ||
      player.environment !== "tauri" ||
      !player.ready
    ) {
      return;
    }

    hydratedVolumeAppliedRef.current = true;
    void setVolumeLevel(savedVolume);
  }, [player.environment, player.ready, savedVolume, savedVolumeHydrated, setVolumeLevel]);


  function schedulePlayerLayoutSync() {
    const syncDelays = [0, 40, 140, 280, 520];

    syncDelays.forEach((delay) => {
      window.setTimeout(() => {
        window.dispatchEvent(new Event("resize"));
      }, delay);
    });
  }

  useEffect(() => {
    if (isFullscreen) {
      return;
    }

    schedulePlayerLayoutSync();
  }, [isFullscreen]);

  function canCommitSourceOperation(token: SourceOperationToken) {
    if (token.sourceId === null) {
      return sourceOperationsRef.current.isCurrent(token);
    }
    return sourceOperationsRef.current.canCommit(
      token,
      getSourceOperationCommitState(
        savedSourcesRef.current,
        token.sourceId,
        sourceRevisionsRef.current.current(token.sourceId),
      ),
    );
  }

  async function applyImportedPlaylist(
    importedPlaylist: PlaylistImport,
    token: SourceOperationToken,
    options?: {
      sourceId?: string | null;
      preferredChannelId?: string | null;
      preservePlaybackSession?: boolean;
      keepPlaybackRunning?: boolean;
    },
  ) {
    if (!canCommitSourceOperation(token)) return false;

    const nextSourceId = options?.sourceId ?? null;
    // Prepare before anything reads current state or changes playback. The
    // prepare yields for seconds on large libraries, and a favorite toggled or
    // a channel played during that window would be overwritten by the commit.
    const preparedSnapshot = await preparePlaylistSnapshotForStorageInChunks(
      createPlaylistCacheSnapshot(nextSourceId, importedPlaylist),
      {
        signal: token.signal,
        onProgress: (fraction) => {
          if (canCommitSourceOperation(token)) {
            setSourceProgress({
              phase: "Preparing library",
              percent: Math.round(fraction * 100),
            });
          }
        },
      },
    );
    if (!canCommitSourceOperation(token)) return false;

    if (!options?.keepPlaybackRunning) {
      await stopPlayback();
    }
    if (!canCommitSourceOperation(token)) return false;

    const currentReferences = importedReferencesRef.current;
    const migrated = migrateImportedChannelReferences(importedPlaylist.channels, {
      ...currentReferences,
      preferredChannelId: options?.preferredChannelId ?? currentReferences.selectedChannelId,
    });
    const nextSelectedChannelId =
      migrated.preferredChannelId &&
      importedPlaylist.channels.some((channel) => channel.id === migrated.preferredChannelId)
        ? migrated.preferredChannelId
        : importedPlaylist.channels[0]?.id ?? null;
    const nextPlaylistPreferenceKey = getGroupVisibilityKey(nextSourceId, importedPlaylist);
    const nextLibraryIndex = nextSourceId
      ? {
          ...migrated.sourceLibraryIndex,
          [nextSourceId]: mergeSourceLibraryIndexEntry(
            migrated.sourceLibraryIndex[nextSourceId],
            importedPlaylist.channels.map((channel) => channel.id),
            nextPlaylistPreferenceKey,
          ),
        }
      : migrated.sourceLibraryIndex;
    const nextPlaybackSession = options?.preservePlaybackSession
      ? migrated.playbackSession
      : {
          ...migrated.playbackSession,
          sourceId: nextSourceId,
          channelId: nextSelectedChannelId,
          shouldResume: false,
          resumeSourceId: null,
          resumeChannelId: null,
          resumeInFullscreen: false,
        };

    if (!canCommitSourceOperation(token)) return false;
    if (startupPlaybackSessionRef.current !== null) {
      startupPlaybackSessionRef.current = migrateStartupPlaybackSession(
        importedPlaylist.channels,
        startupPlaybackSessionRef.current,
      );
    }
    const notCachedNotice = preparedSnapshot.persisted
      ? null
      : buildSnapshotNotCachedNotice(
          nextSourceId,
          nextSourceId ? savedSourcesRef.current[nextSourceId]?.name ?? null : null,
        );
    startTransition(() => {
      setFavoriteIds(migrated.favoriteIds);
      setRecentIds(migrated.recentIds);
      setPlaybackSession(nextPlaybackSession);
      setSourceLibraryIndex(nextLibraryIndex);
      setSavedEpgMappings(migrated.savedEpgMappings);
      createPlaylistPersistenceCoordinator(setPlaylistSnapshot, setPlaylistSelection).replace(
        preparedSnapshot.snapshot,
        nextSelectedChannelId,
      );
      setActiveSourceId(nextSourceId);
      setPlaylist(importedPlaylist);
      setSelectedChannelId(nextSelectedChannelId);
      if (!options?.keepPlaybackRunning) {
        setTunedChannelId(null);
      }
      setActiveGroup(ALL_CHANNELS_GROUP_ID);
      setSearchQuery("");
      setMessage(notCachedNotice);
      setIsSettingsOpen(false);

      if (nextSourceId) {
        setSavedSources((currentSources) => {
          const currentSource = currentSources[nextSourceId];
          return currentSource
            ? { ...currentSources, [nextSourceId]: markSourceLoaded(currentSource) }
            : currentSources;
        });
      }
    });
    if (nextSourceId) {
      // This revision was just fetched by a manual load. Mark it handled so the
      // startup restore effect does not download the same source again.
      startupRestoreStateRef.current.markAttempted(
        sourceRevisionsRef.current.current(nextSourceId),
      );
    }
    return true;
  }

  function persistSelectedChannel(channelId: string | null) {
    if (!playlistSnapshot || !playlist) {
      return;
    }

    createPlaylistPersistenceCoordinator(setPlaylistSnapshot, setPlaylistSelection)
      .select(playlistSnapshot, channelId);
  }

  async function importFromSavedSource(
    source: SavedPlaylistSource,
    token: SourceOperationToken,
    options?: {
      preservePlaybackSession?: boolean;
      keepPlaybackRunning?: boolean;
    },
  ) {
    let importedPlaylist: PlaylistImport;

    if (source.kind === "m3u_url") {
      setSourceProgress({ phase: "Downloading playlist", percent: null });
      const { fileName, playlistText } = await downloadPlaylistFromUrl(
        source.url,
        token.operationId,
        token.signal,
      );
      if (!canCommitSourceOperation(token)) return false;
      setSourceProgress({ phase: "Reading playlist", percent: 0 });
      importedPlaylist = await parseM3uInChunks(
        playlistText,
        fileName,
        { sourceId: source.id, trust: "remote" },
        {
          signal: token.signal,
          onProgress: (fraction) => {
            if (canCommitSourceOperation(token)) {
              setSourceProgress({
                phase: "Reading playlist",
                percent: Math.round(fraction * 100),
              });
            }
          },
        },
      );
    } else {
      setSourceProgress({ phase: "Downloading channels", percent: null });
      importedPlaylist = await importXtreamPlaylist(
        source.domain,
        source.username,
        source.password,
        source.id,
        token.operationId,
      );
    }

    if (!canCommitSourceOperation(token)) return false;
    setSourceProgress({ phase: "Preparing library", percent: null });
    const currentSnapshot = importedReferencesRef.current.playlistSnapshot;
    return applyImportedPlaylist(importedPlaylist, token, {
      sourceId: source.id,
      preferredChannelId:
        currentSnapshot?.sourceId === source.id
          ? selectedChannelIdRef.current
          : null,
      preservePlaybackSession: options?.preservePlaybackSession,
      keepPlaybackRunning: options?.keepPlaybackRunning,
    });
  }

  const startupSourceToRestore =
    activeSourceId && savedSources[activeSourceId] && isSourceProfileReady(savedSources[activeSourceId])
      ? savedSources[activeSourceId]
      : null;
  const startupSourceRevision = startupSourceToRestore
    ? sourceRevisionsRef.current.current(startupSourceToRestore.id)
    : null;
  const cachedStartupSnapshot =
    startupSourceToRestore !== null && playlistSnapshot?.sourceId === startupSourceToRestore.id
      ? playlistSnapshot
      : null;
  const hasCachedStartupPlaylist = (cachedStartupSnapshot?.playlist.channels.length ?? 0) > 0;
  const cachedStartupPlaylistNeedsRefresh =
    cachedStartupSnapshot !== null && shouldRefreshPlaylistCache(cachedStartupSnapshot);
  const cachedStartupResumeChannel = playbackSession.resumeChannelId === null
    ? null
    : cachedStartupSnapshot?.playlist.channels.find(
        (channel) => channel.id === playbackSession.resumeChannelId,
      ) ?? null;
  const cachedStartupResumeChannelPlaybackReady =
    cachedStartupResumeChannel !== null && isChannelPlaybackReady(cachedStartupResumeChannel);
  const startupResumeReadiness = resolveStartupResumeReadiness(
    playbackSession.resumeSourceId,
    cachedStartupResumeChannelPlaybackReady,
    startupSourceRefreshResultRef.current,
  );
  const shouldDelayResumeForStartupRestore =
    playbackSession.shouldResume &&
    playbackSession.resumeSourceId === activeSourceId &&
    startupSourceToRestore !== null &&
    startupResumeReadiness === "wait-for-refresh";

  useEffect(() => {
    if (!hasHydratedPersistentState) {
      return;
    }

    if (!startupSourceToRestore || !startupSourceRevision) {
      startupSourceRefreshResultRef.current = "failed";
      return;
    }

    const restoreState = startupRestoreStateRef.current;
    if (!restoreState.plan(startupSourceRevision)) {
      return;
    }

    startupSourceRefreshResultRef.current = "pending";
    let timerId: number | null = null;
    let token: SourceOperationToken | null = null;

    const restoreStartupSource = async () => {
      if (!restoreState.begin(startupSourceRevision)) return;

      token = sourceOperationsRef.current.start({
        origin: "startup",
        sourceId: startupSourceToRestore.id,
        expectedFingerprint: startupSourceRevision,
      });
      const operationToken = token;
      setStartupRestoreToken(operationToken);
      setSourceBusy(beginSourceBusy(operationToken));

      try {
        if (!canCommitSourceOperation(operationToken)) return;
        const applied = await importFromSavedSource(startupSourceToRestore, operationToken, {
          preservePlaybackSession: true,
          keepPlaybackRunning: hasCachedStartupPlaylist,
        });
        if (operationToken.isCurrent()) {
          startupSourceRefreshResultRef.current = applied ? "succeeded" : "failed";
        }
      } catch (error) {
        if (operationToken.isCurrent()) {
          startupSourceRefreshResultRef.current = "failed";
          const safeError = getErrorMessage(error, "The saved source could not be refreshed.");
          setMessage(
            hasCachedStartupPlaylist
              ? `Using cached library metadata. ${safeError}`
              : safeError,
          );
        }
      } finally {
        if (operationToken.isCurrent()) setSourceProgress(null);
        setSourceBusy((currentBusy) => finishSourceBusy(currentBusy, operationToken));
        setStartupRestoreToken((currentToken) =>
          currentToken === operationToken ? null : currentToken,
        );
      }
    };

    if (hasCachedStartupPlaylist) {
      timerId = window.setTimeout(() => {
        timerId = null;
        void restoreStartupSource();
      }, 1500);
    } else {
      void restoreStartupSource();
    }

    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
        restoreState.cancelPending(startupSourceRevision);
        startupSourceRefreshResultRef.current = "failed";
      }
    };
  }, [hasHydratedPersistentState, startupSourceRevision, startupSourceToRestore?.id]);

  async function handleImportFile(file: File) {
    cancelStartupPlaybackRestore();
    const token = sourceOperationsRef.current.start({
      origin: "local",
      sourceId: null,
      expectedFingerprint: null,
    });
    setSourceBusy(beginSourceBusy(token));
    setSourceProgress({ phase: "Reading playlist", percent: null });

    try {
      const MAX_LOCAL_PLAYLIST_BYTES = 128 * 1024 * 1024;
      if (file.size > MAX_LOCAL_PLAYLIST_BYTES) {
        throw new Error("The playlist file is larger than the 128 MB import limit.");
      }
      const playlistText = await file.text();
      if (!canCommitSourceOperation(token)) return;
      setSourceProgress({ phase: "Identifying playlist", percent: null });
      const sourceId = await createLocalM3uSourceIdentityAsync(file.name, playlistText);
      if (!canCommitSourceOperation(token)) return;
      const importedPlaylist = await parseM3uInChunks(
        playlistText,
        file.name,
        { sourceId, trust: "trusted-local" },
        {
          signal: token.signal,
          onProgress: (fraction) => {
            if (canCommitSourceOperation(token)) {
              setSourceProgress({
                phase: "Reading playlist",
                percent: Math.round(fraction * 100),
              });
            }
          },
        },
      );
      await applyImportedPlaylist(importedPlaylist, token, { sourceId: null });
    } catch (error) {
      if (canCommitSourceOperation(token)) {
        setMessage(getErrorMessage(error, "The playlist could not be imported."));
      }
    } finally {
      if (token.isCurrent()) setSourceProgress(null);
      setSourceBusy((currentBusy) => finishSourceBusy(currentBusy, token));
    }
  }

  function handleToggleFavorite(channelId: string) {
    setFavoriteIds((currentIds) =>
      currentIds.includes(channelId)
        ? currentIds.filter((id) => id !== channelId)
        : [...currentIds, channelId],
    );
  }

  function showSelectedChannelGroup() {
    const selectedGroupIsAlreadyVisible =
      activeGroup === ALL_CHANNELS_GROUP_ID ||
      (activeGroup === FAVORITES_GROUP_ID && Boolean(selectedChannel && favoriteIdSet.has(selectedChannel.id))) ||
      (Boolean(selectedChannel?.group) && activeGroup === selectedChannel?.group);
    if (!selectedGroupIsAlreadyVisible) {
      setActiveGroup(
        selectedChannel && favoriteIdSet.has(selectedChannel.id)
          ? FAVORITES_GROUP_ID
          : selectedChannel?.group && enabledGroupSet.has(selectedChannel.group)
          ? selectedChannel.group
          : ALL_CHANNELS_GROUP_ID,
      );
    }
    setSearchQuery("");
  }

  async function playCanonicalChannel(channel: Channel, isCurrent?: () => boolean) {
    try {
      const currentSourceId = activeSourceIdRef.current;
      const currentSource = currentSourceId ? savedSourcesRef.current[currentSourceId] : null;
      if (currentSourceId && !currentSource) {
        throw new Error("The active saved source is unavailable. Load it again before playback.");
      }
      const materializedChannel = materializeChannelForPlayback(
        channel,
        currentSource ?? { id: "local", kind: "m3u_url" },
      );
      return await playChannel(materializedChannel, isCurrent);
    } catch (error) {
      setMessage(getErrorMessage(error, "The channel could not be prepared for playback."));
      return false;
    }
  }

  function cancelStartupPlaybackRestore() {
    startupPlaybackRestoreGenerationRef.current += 1;
    startupPlaybackRestoreCompletedRef.current = true;
  }

  async function applyHostFullscreenForRevision(nextFullscreen: boolean, fullscreenRevision: number) {
    const isCurrent = () => fullscreenStateRevisionRef.current === fullscreenRevision;
    const operation = fullscreenHostOperationsRef.current.begin(isCurrent);
    const result = await fullscreenHostOperationsRef.current.run(operation, async () => {
      if (isTauri()) {
        const appWindow = getCurrentWindow();
        if ((await isLinuxDesktopHost()) || (await readNativeFullscreen()) !== nextFullscreen) {
          await appWindow.setFullscreen(nextFullscreen);
        }
      } else if (!nextFullscreen && document.fullscreenElement) {
        await document.exitFullscreen();
      }
      return true;
    });
    return result === true;
  }

  /**
   * The Live view is committed before the native window call, so a slow or
   * animated window transition never shows the previous layout at the new
   * size. The transition itself lives in `views.ts`; this owns the window
   * minimum and the restore that the library needs when the player closes.
   */
  function commitLiveDisplay(next: LiveDisplay) {
    liveDisplayRef.current = next;
    setLiveDisplay(next);
    setIsFullscreen(next === "fullscreen");
    schedulePlayerLayoutSync();
  }

  async function rememberPlayerEntry(target: { current: WindowReading | null }) {
    if (target.current) return;
    try {
      target.current = await captureWindowSnapshot();
    } catch {
      target.current = null;
    }
  }

  async function restoreLibraryWindow(snapshot: WindowSnapshot | null, entry: WindowReading | null) {
    if (await isLinuxDesktopHost()) {
      await leaveVodWindow();
      return;
    }
    const current = await readWindowThenApplyMinimum({
      read: captureWindowSnapshot,
      applyMinimum: leaveVodWindow,
    });
    if (!current) return;
    const workArea =
      current.workArea ??
      (current.monitor ? { x: 0, y: 0, ...current.monitor } : null);
    const plan = planPlayerRestore({
      snapshot: snapshot ?? current,
      entry,
      current,
      workArea,
    });
    if (plan.kind === "maximize") {
      await maximizeWindow();
    } else if (plan.kind === "size") {
      await setWindowSize(plan.size);
      if (plan.position) await setWindowPosition(plan.position);
    }
  }

  async function runLiveTransition(to: LiveDisplay): Promise<boolean> {
    // The native window is the authority when the two disagree (a reload or a
    // window manager change can leave React behind).
    const from: LiveDisplay = isFullscreen ? "fullscreen" : liveDisplayRef.current;
    const plan = planLiveViewTransition(from, to);
    if (!plan || liveViewTransitionRef.current) return false;

    const fullscreenRevision = ++fullscreenStateRevisionRef.current;
    const isCurrent = () => fullscreenStateRevisionRef.current === fullscreenRevision;
    liveViewTransitionRef.current = true;
    try {
      if (from === "guide") {
        try {
          liveWindowSnapshotRef.current = await captureWindowSnapshot();
        } catch {
          liveWindowSnapshotRef.current = null;
        }
        liveWasWindowedRef.current = false;
      }
      const completed = await runLiveViewTransition(plan, {
        isFullscreen: async () =>
          isTauri()
            ? readNativeFullscreen()
            : Boolean(document.fullscreenElement),
        setFullscreen: async (value) => {
          const applied = await applyHostFullscreenForRevision(value, fullscreenRevision);
          if (!applied) throw new Error("The window change was superseded.");
        },
        applyWindowedMinimum: async () => {
          const snapshot = liveWindowSnapshotRef.current;
          if (snapshot) {
            await applyVodWindowedWindow(snapshot);
          } else {
            await setVodWindowedMinimum();
          }
          await rememberPlayerEntry(livePlayerEntryRectRef);
        },
        applyLibraryMinimum: async () => {
          // Intentionally left to `restoreWindow`: changing the minimum
          // un-maximizes a maximized window, which would erase the state the
          // restore plan needs to read. `restoreLibraryWindow` applies the
          // minimum after it has captured the current rect.
        },
        restoreWindow: async () => {
          if (liveWasWindowedRef.current) {
            await restoreLibraryWindow(liveWindowSnapshotRef.current, livePlayerEntryRectRef.current);
          }
        },
      }, (nextDisplay) => {
        if (isCurrent()) commitLiveDisplay(nextDisplay);
      });

      if (!isCurrent()) return false;
      if (completed) {
        if (plan.final === "fullscreen" && player.playbackMode !== "vod" && selectedChannel?.isPlayable) {
          setPlaybackSession((currentSession) => ({
            ...currentSession,
            sourceId: activeSourceId,
            channelId: selectedChannel.id,
            shouldResume: true,
            resumeSourceId: activeSourceId,
            resumeChannelId: selectedChannel.id,
            resumeInFullscreen: autoResumeMode === "fullscreen",
          }));
        }
        if (plan.final === "guide") {
          showSelectedChannelGroup();
          liveWasWindowedRef.current = false;
          liveWindowSnapshotRef.current = null;
          livePlayerEntryRectRef.current = null;
        } else if (plan.final === "windowed") {
          liveWasWindowedRef.current = true;
        }
      }
      return completed;
    } finally {
      if (isCurrent()) liveViewTransitionRef.current = false;
    }
  }

  /** Double-clicking the guide's mini player opens the windowed player. */
  async function handlePreviewWindowed() {
    cancelStartupPlaybackRestore();
    if (channelGuideBodyRef.current) {
      channelScrollPositionRef.current = {
        key: channelScrollPositionKeyRef.current,
        top: channelGuideBodyRef.current.scrollTop,
      };
    }
    try {
      await runLiveTransition("windowed");
    } catch (error) {
      setMessage(getErrorMessage(error, "The windowed player could not be opened."));
    }
  }

  async function handleSelectChannel(channel: Channel) {
    cancelStartupPlaybackRestore();
    vodPlaybackIntentRef.current += 1;
    setSelectedChannelId(channel.id);
    setTunedChannelId(channel.id);
    persistSelectedChannel(channel.id);
    setRecentIds((currentIds) => pushRecentId(currentIds, channel.id));

    if (!channel.isPlayable) {
      setPlaybackSession((currentSession) => ({
        ...currentSession,
        sourceId: activeSourceId,
        channelId: channel.id,
        shouldResume: false,
      }));
      await stopPlayback();
      return;
    }

    const didStartPlayback = await playCanonicalChannel(channel);

    setPlaybackSession((currentSession) => ({
      ...currentSession,
      sourceId: activeSourceId,
      channelId: channel.id,
      shouldResume: didStartPlayback,
      resumeSourceId: didStartPlayback ? activeSourceId : null,
      resumeChannelId: didStartPlayback ? channel.id : null,
      resumeInFullscreen: autoResumeMode === "fullscreen",
    }));
  }

  async function handleStopPlayback() {
    cancelStartupPlaybackRestore();
    setPlaybackSession((currentSession) => ({
      ...currentSession,
      sourceId: activeSourceId,
      channelId: selectedChannelId,
      shouldResume: false,
      resumeSourceId: null,
      resumeChannelId: null,
      resumeInFullscreen: false,
    }));

    await stopPlayback();
    setDiagnosticsOpen(false);
  }

  async function handleSelectSection(section: "live" | "movies" | "series") {
    if (section === activeSection) return;
    cancelStartupPlaybackRestore();
    setDiagnosticsOpen(false);
    activeSectionRef.current = section;
    vodPlaybackIntentRef.current += 1;
    const generation = ++sectionSwitchGenerationRef.current;

    // One connection: the Live stream (or the title being watched) is closed
    // before the next section can open anything.
    if (activeVodPlayback) {
      commitVodPosition(activeVodPlayback, vodPositionRef.current, vodDurationRef.current);
    }
    vodPositionRef.current = null;
    vodDurationRef.current = null;
    if (!player.idleActive) await stopPlayback();

    setActiveVodPlayback(null);
    setActiveSection(section);
    if (section !== "live") {
      setVisitedVodSections((current) => ({ ...current, [section]: true }));
      return;
    }

    // Coming back to Live resumes the channel that was playing when the user
    // left, using the same resume intent startup uses. A channel that is gone
    // after a refresh just leaves Live stopped, with no error.
    if (
      !playbackSession.shouldResume ||
      playbackSession.resumeSourceId !== activeSourceId ||
      playbackSession.resumeChannelId === null
    ) {
      return;
    }
    const channelToResume = channelsById.get(playbackSession.resumeChannelId) ?? null;
    if (!channelToResume || !channelToResume.isPlayable) return;

    const isCurrentSwitch = () => sectionSwitchGenerationRef.current === generation;
    setSelectedChannelId(channelToResume.id);
    setTunedChannelId(channelToResume.id);
    persistSelectedChannel(channelToResume.id);
    setRecentIds((currentIds) => pushRecentId(currentIds, channelToResume.id));

    // The guide's mini player has to exist before the player can lay out.
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    });
    if (!isCurrentSwitch()) return;
    await playCanonicalChannel(channelToResume, isCurrentSwitch);
  }

  async function applyVodDisplay(next: VodDisplay) {
    if (!activeVodPlayback || next === vodDisplay) return;
    const fullscreenRevision = ++fullscreenStateRevisionRef.current;
    const isCurrent = () => fullscreenStateRevisionRef.current === fullscreenRevision;

    if (next === "windowed") {
      const exited = await applyHostFullscreenForRevision(false, fullscreenRevision);
      if (!exited || !isCurrent()) return;
      try {
        const snapshot = vodWindowSnapshotRef.current;
        if (snapshot) {
          await applyVodWindowedWindow(snapshot);
        } else {
          await setLibraryWindowMinimum();
        }
        await rememberPlayerEntry(vodPlayerEntryRectRef);
      } catch {
        // The window keeps its size; the panel still fills it.
      }
      if (!isCurrent()) return;
      vodWasWindowedRef.current = true;
      setVodDisplay("windowed");
      setIsFullscreen(false);
      schedulePlayerLayoutSync();
      return;
    }

    const entered = await applyHostFullscreenForRevision(true, fullscreenRevision);
    if (!entered || !isCurrent()) return;
    setVodDisplay("fullscreen");
    setIsFullscreen(true);
    schedulePlayerLayoutSync();
  }

  async function setVodDisplayMode(action: "escape" | "double-click") {
    const next = nextVodDisplay(vodDisplay, action);
    if (next === null) {
      // Esc in a windowed player is Quit: the same path saves the position,
      // restores the window and shows the Resume row.
      await handleStopVod();
      return;
    }
    if (next === vodDisplay) return;
    await applyVodDisplay(next);
  }

  async function handlePlayVod(item: VodPlaybackItem, startAt: number | null = null) {
    if (
      !canStartVodPlaybackForSection({
        activeSection: activeSectionRef.current,
        itemKind: item.kind,
      })
    ) {
      return;
    }
    const playbackIntent = ++vodPlaybackIntentRef.current;
    cancelStartupPlaybackRestore();
    vodCompletedForSessionRef.current = false;
    vodPositionRef.current = startAt;
    vodDurationRef.current = item.durationSecs ?? null;
    setVodDisplay("windowed");
    // VOD owns the window for the duration; never let a stale Live view
    // reappear when the title closes.
    liveDisplayRef.current = "guide";
    setLiveDisplay("guide");
    // A title opens in the window now, so Quit must restore even when the
    // viewer never leaves it.
    vodWasWindowedRef.current = true;
    vodPlayerEntryRectRef.current = null;
    try {
      vodWindowSnapshotRef.current = await captureWindowSnapshot();
    } catch {
      vodWindowSnapshotRef.current = null;
    }
    if (vodPlaybackIntentRef.current !== playbackIntent) return;
    const fullscreenRevision = ++fullscreenStateRevisionRef.current;
    const isCurrentPlayback = () =>
      fullscreenStateRevisionRef.current === fullscreenRevision &&
      vodPlaybackIntentRef.current === playbackIntent &&
      canStartVodPlaybackForSection({
        activeSection: activeSectionRef.current,
        itemKind: item.kind,
      });
    prepareMedia(
      {
        id: item.id,
        kind: "vod",
        name: item.title,
        durationHint: item.durationSecs,
      },
      startAt,
    );
    setActiveVodPlayback(item);
    setIsFullscreen(false);

    try {
      // A title takes over a normal window. If the window is somehow still
      // fullscreen, leave it before the windowed minimum is applied.
      const nativeFullscreen = isTauri()
        ? await readNativeFullscreen().catch(() => false)
        : Boolean(document.fullscreenElement);
      if (nativeFullscreen) {
        if (!(await applyHostFullscreenForRevision(false, fullscreenRevision))) return;
      }

      const snapshot = vodWindowSnapshotRef.current;
      if (snapshot) {
        await applyVodWindowedWindow(snapshot);
      } else {
        await setVodWindowedMinimum();
      }
      await rememberPlayerEntry(vodPlayerEntryRectRef);

      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      });
      if (!isCurrentPlayback()) return;
      schedulePlayerLayoutSync();

      const started = await playMedia({
        id: item.id,
        kind: "vod",
        name: item.title,
        stream: item.stream,
        isPlayable: true,
        durationHint: item.durationSecs,
      }, isCurrentPlayback, { startAt });
      if (!isCurrentPlayback()) return;
      if (!started) await handleStopVod();
    } catch (error) {
      if (!isCurrentPlayback()) return;
      setMessage(getErrorMessage(error, "VOD playback could not be started."));
      await handleStopVod();
    }
  }

  async function handleStopVod() {
    vodPlaybackIntentRef.current += 1;
    setDiagnosticsOpen(false);
    // Capture the position before the player resets; a null or a 0 from this
    // point must not erase a good saved position.
    if (activeVodPlayback) {
      commitVodPosition(activeVodPlayback, vodPositionRef.current, vodDurationRef.current);
    }
    vodPositionRef.current = null;
    vodDurationRef.current = null;

    // The whole playback may have left fullscreen and come back; the window
    // still needs its minimum and size restored.
    const wasWindowed = vodWasWindowedRef.current;
    const snapshot = vodWindowSnapshotRef.current;
    const fullscreenRevision = ++fullscreenStateRevisionRef.current;
    const fullscreenExit = applyHostFullscreenForRevision(false, fullscreenRevision);
    await stopPlayback();
    try {
      await fullscreenExit;
    } catch {
      // Playback still stops even if the host refuses the fullscreen transition.
    }
    if (wasWindowed) {
      try {
        await restoreLibraryWindow(snapshot, vodPlayerEntryRectRef.current);
      } catch {
        // A window that cannot be restored is still usable; do not block Quit.
      }
    }
    vodWindowSnapshotRef.current = null;
    vodPlayerEntryRectRef.current = null;
    vodWasWindowedRef.current = false;
    setVodDisplay("fullscreen");
    commitIfCurrentPlaybackRevision(
      fullscreenRevision,
      () => fullscreenStateRevisionRef.current,
      () => {
        setIsFullscreen(false);
        setActiveVodPlayback(null);
        schedulePlayerLayoutSync();
      },
    );
  }

  async function handleReloadPlayback() {
    cancelStartupPlaybackRestore();
    const channel = selectedChannelIdRef.current
      ? channelsById.get(selectedChannelIdRef.current) ??
        importedReferencesRef.current.playlistSnapshot?.playlist.channels.find(
          (candidate) => candidate.id === selectedChannelIdRef.current,
        ) ??
        null
      : null;
    if (channel) {
      setTunedChannelId(channel.id);
      await playCanonicalChannel(channel);
    }
  }

  async function handleToggleFullscreen() {
    cancelStartupPlaybackRestore();
    if (activeVodPlayback) return;
    if (!isFullscreen && channelGuideBodyRef.current) {
      channelScrollPositionRef.current = {
        key: channelScrollPositionKeyRef.current,
        top: channelGuideBodyRef.current.scrollTop,
      };
    }
    try {
      // The view commits before the window call; the transition rolls back to
      // the native window when the host refuses the change.
      await runLiveTransition(isFullscreen ? "windowed" : "fullscreen");
    } catch (error) {
      setMessage(getErrorMessage(error, "Fullscreen mode could not be changed."));
    }
  }

  function handleCancelSourceOperation() {
    if (sourceBusy?.origin === "startup") {
      // The startup restore will not commit, so release the resume gate that
      // waits for its result instead of leaving a permanent "wait for refresh".
      startupSourceRefreshResultRef.current = "failed";
    }
    sourceOperationsRef.current.cancelCurrent();
    setSourceBusy(null);
    setSourceProgress(null);
    setMessage("Cancelled loading the source.");
  }

  async function handleLoadSavedSource(sourceId: string) {
    cancelStartupPlaybackRestore();
    const source = savedSourcesRef.current[sourceId];

    if (!source) return;
    if (!isSourceProfileReady(source)) {
      setMessage("Complete the saved source details and enable it before loading.");
      return;
    }

    const token = sourceOperationsRef.current.start({
      origin: "saved",
      sourceId,
      expectedFingerprint: sourceRevisionsRef.current.current(sourceId),
    });
    setSourceBusy(beginSourceBusy(token));

    try {
      await importFromSavedSource(source, token);
    } catch (error) {
      if (canCommitSourceOperation(token)) {
        setMessage(getErrorMessage(error, "The saved source could not be loaded."));
      }
    } finally {
      if (token.isCurrent()) setSourceProgress(null);
      setSourceBusy((currentBusy) => finishSourceBusy(currentBusy, token));
    }
  }

  function handleAddM3uProfile() {
    const newSource = createM3uUrlSource();
    sourceMutationsRef.current.begin(newSource.id, newSource);
    setSavedSources((currentSources) => ({
      ...currentSources,
      [newSource.id]: newSource,
    }));
  }

  function handleAddXtreamProfile() {
    const newSource = createXtreamSource();
    sourceMutationsRef.current.begin(newSource.id, newSource);
    setSavedSources((currentSources) => ({
      ...currentSources,
      [newSource.id]: newSource,
    }));
  }

  function handleToggleSourceEnabled(sourceId: string) {
    const source = savedSourcesRef.current[sourceId];
    if (!source) return;
    const mutation = sourceMutationsRef.current.begin(sourceId, source);
    sourceOperationsRef.current.invalidateSource(sourceId);
    sourceRevisionsRef.current.bump(sourceId);
    startupSourceRefreshResultRef.current = source.enabled
      ? "failed"
      : "pending";
    setStartupRestoreToken((currentToken) =>
      currentToken?.sourceId === sourceId ? null : currentToken,
    );
    setSourceBusy((currentBusy) => currentBusy?.sourceId === sourceId ? null : currentBusy);
    setSavedSources((currentSources) => {
      const currentSource = currentSources[sourceId];
      if (!sourceMutationsRef.current.canCommit(mutation, currentSource)) return currentSources;
      return {
        ...currentSources,
        [sourceId]: updateSourceProfile(currentSource, {
          enabled: !currentSource.enabled,
        }),
      };
    });
  }

  async function handleUpdateSource(sourceId: string, patch: Partial<SavedPlaylistSource>) {
    const source = savedSourcesRef.current[sourceId];
    if (!source) return;
    const mutation = sourceMutationsRef.current.begin(sourceId, source);
    sourceOperationsRef.current.invalidateSource(sourceId);

    const commitUpdate = () => {
      if (!sourceMutationsRef.current.canCommit(mutation, savedSourcesRef.current[sourceId])) {
        return;
      }
      sourceRevisionsRef.current.bump(sourceId);
      startupSourceRefreshResultRef.current = "pending";
      setStartupRestoreToken((currentToken) =>
        currentToken?.sourceId === sourceId ? null : currentToken,
      );
      setSourceBusy((currentBusy) => currentBusy?.sourceId === sourceId ? null : currentBusy);
      setSavedSources((currentSources) => {
        const currentSource = currentSources[sourceId];
        if (!sourceMutationsRef.current.canCommit(mutation, currentSource)) return currentSources;
        return {
          ...currentSources,
          [sourceId]: updateSourceProfile(currentSource, patch),
        };
      });
    };
    const clearsM3uUrl =
      source.kind === "m3u_url" &&
      "url" in patch &&
      typeof patch.url === "string" &&
      source.url.trim().length > 0 &&
      patch.url.trim().length === 0;
    const clearsXtreamPassword =
      source.kind === "xtream" &&
      "password" in patch &&
      typeof patch.password === "string" &&
      source.password.length > 0 &&
      patch.password.length === 0;

    if (clearsM3uUrl || clearsXtreamPassword) {
      try {
        await deleteSourceSecretBeforeCommit(source, commitUpdate);
      } catch (error) {
        if (sourceMutationsRef.current.canCommit(mutation, savedSourcesRef.current[sourceId])) {
          setMessage(
            getErrorMessage(
              error,
              "The saved source credential could not be removed. Existing saved data was kept.",
            ),
          );
        }
      }
      return;
    }

    const replacesXtreamPassword =
      source.kind === "xtream" &&
      "password" in patch &&
      typeof patch.password === "string" &&
      patch.password.length > 0 &&
      patch.password !== source.password;

    if (replacesXtreamPassword) {
      try {
        await saveXtreamPasswordBeforeCommit(source.id, patch.password as string, commitUpdate);
      } catch (error) {
        if (sourceMutationsRef.current.canCommit(mutation, savedSourcesRef.current[sourceId])) {
          setMessage(
            getErrorMessage(
              error,
              "Saved source changes could not be secured. Existing saved data was kept.",
            ),
          );
        }
      }
      return;
    }

    commitUpdate();
  }

  async function handleRemoveSource(sourceId: string) {
    const source = savedSourcesRef.current[sourceId];

    if (!source) {
      return;
    }

    const mutation = sourceMutationsRef.current.begin(sourceId, source);
    sourceOperationsRef.current.invalidateSource(sourceId);
    try {
      await deleteSourceSecretBeforeCommit(source, () => undefined);
    } catch (error) {
      if (sourceMutationsRef.current.canCommit(mutation, savedSourcesRef.current[sourceId])) {
        setMessage(
          getErrorMessage(
            error,
            "The saved source credential could not be removed. Existing saved data was kept.",
          ),
        );
      }
      return;
    }

    if (!sourceMutationsRef.current.canCommit(mutation, savedSourcesRef.current[sourceId])) {
      return;
    }

    const cleanupEntry = sourceLibraryIndex[sourceId];
    const trackedChannelIds = new Set(cleanupEntry?.channelIds ?? []);
    const trackedPlaylistPreferenceKeys = cleanupEntry?.playlistPreferenceKeys ?? [];
    const hasTrackedCollapsedGroups = trackedPlaylistPreferenceKeys.some((preferenceKey) =>
      Object.prototype.hasOwnProperty.call(collapsedGroupsByLibrary, preferenceKey),
    );
    const shouldClearLoadedPlaylist =
      activeSourceId === sourceId || playlistSnapshot?.sourceId === sourceId;
    const shouldStopActiveVod = activeVodPlaybackRef.current?.sourceId === sourceId;
    const sourceLabel = source.name.trim().length > 0 ? source.name.trim() : "Saved source";

    if (shouldClearLoadedPlaylist || shouldStopActiveVod) {
      setDiagnosticsOpen(false);
      await stopPlayback();
      if (shouldStopActiveVod) {
        setActiveVodPlayback(null);
      }
    }

    const removed = sourceMutationsRef.current.commit(
      mutation,
      savedSourcesRef.current[sourceId],
      () => {
        const nextSources = { ...savedSourcesRef.current };
        delete nextSources[sourceId];
        savedSourcesRef.current = nextSources;
        setSavedSources(nextSources);
      },
    );
    if (!removed) {
      return;
    }

    sourceRevisionsRef.current.bump(sourceId);
    startupSourceRefreshResultRef.current = "failed";
    setStartupRestoreToken((currentToken) =>
      currentToken?.sourceId === sourceId ? null : currentToken,
    );
    setSourceBusy((currentBusy) => currentBusy?.sourceId === sourceId ? null : currentBusy);

    setSourceLibraryIndex((currentIndex) => {
      const nextIndex = { ...currentIndex };
      delete nextIndex[sourceId];
      return nextIndex;
    });
    setHiddenVodCategoriesBySource((currentStore) =>
      removeVodCategoryVisibilitySource(currentStore, sourceId),
    );
    setVodPositions((currentStore) => removeSourcePositions(currentStore, sourceId));
    setVodFavorites((currentStore) => removeSourceVodFavorites(currentStore, sourceId));
    setVodHistory((currentStore) => removeSourceVodHistory(currentStore, sourceId));
    setCollapsedSourceIds((currentIds) =>
      currentIds.filter((currentId) => currentId !== sourceId),
    );
    setFavoriteIds((currentIds) =>
      currentIds.filter((channelId) => !trackedChannelIds.has(channelId)),
    );
    setRecentIds((currentIds) =>
      currentIds.filter((channelId) => !trackedChannelIds.has(channelId)),
    );
    setHiddenGroupsByLibrary((currentValue) =>
      removeHiddenGroupsForSource(currentValue, sourceId, trackedPlaylistPreferenceKeys),
    );
    setCollapsedGroupsByLibrary((currentValue) => {
      if (trackedPlaylistPreferenceKeys.length === 0 || !hasTrackedCollapsedGroups) {
        return currentValue;
      }

      const nextValue = { ...currentValue };

      for (const preferenceKey of trackedPlaylistPreferenceKeys) {
        delete nextValue[preferenceKey];
      }

      return nextValue;
    });
    setSavedEpgMappings((currentMappings) =>
      removeMappingsForSourceScope(currentMappings, sourceId),
    );
    setPlaybackSession((currentSession) =>
      currentSession.sourceId === sourceId || currentSession.resumeSourceId === sourceId
        ? {
            sourceId: null,
            channelId: null,
            shouldResume: false,
            resumeSourceId: null,
            resumeChannelId: null,
            resumeInFullscreen: false,
          }
        : currentSession,
    );

    if (shouldClearLoadedPlaylist) {
      setActiveSourceId(null);
      createPlaylistPersistenceCoordinator(setPlaylistSnapshot, setPlaylistSelection).clear();
      setGuideProgrammesByChannelKey({});
      setMatcherChannel(null);

      startTransition(() => {
        setPlaylist(null);
        setSelectedChannelId(null);
        setTunedChannelId(null);
        setActiveGroup(null);
        setSearchQuery("");
      });
    }

    setMessage(`Removed ${sourceLabel} and cleared its saved data.`);
  }

  function openSettings(tab: SettingsTab) {
    setIsUserGuideOpen(false);
    setSettingsTab(tab);
    setIsSettingsOpen(true);
  }

  function handleAddEpgSource() {
    setEpgSources((currentSources) => [...currentSources, createEpgSource()]);
  }

  function canCommitEpgOperation(token: EpgOperationToken) {
    return epgOperationsRef.current.canCommit(
      token,
      getEpgSourceCommitState(epgSourcesRef.current, token.sourceId, token.configRevision),
    );
  }

  function invalidateEpgSourceOperation(sourceId: string) {
    epgOperationsRef.current.invalidate(sourceId);
    epgDirectoryLoadRevisionRef.current += 1;
    setEpgBusyBySourceId((currentBusy) => {
      if (!currentBusy[sourceId]) return currentBusy;
      const nextBusy = { ...currentBusy };
      delete nextBusy[sourceId];
      return nextBusy;
    });
  }

  function handleToggleEpgSourceEnabled(sourceId: string) {
    invalidateEpgSourceOperation(sourceId);
    setEpgSources((currentSources) =>
      currentSources.map((source) =>
        source.id === sourceId
          ? updateEpgSource(source, {
              enabled: !source.enabled,
            })
          : source,
      ),
    );
  }

  function handleUpdateEpgSource(sourceId: string, patch: Partial<EpgSource>) {
    const previousSource = epgSourcesRef.current.find((source) => source.id === sourceId);
    if (!previousSource || patch.url !== undefined) return;

    invalidateEpgSourceOperation(sourceId);
    setEpgSources((currentSources) => currentSources.map((source) =>
      source.id === sourceId ? updateEpgSource(source, patch) : source,
    ));
  }

  async function handleApplyEpgSourceUrl(sourceId: string, draft: string) {
    if (!epgSourcesRef.current.some((source) => source.id === sourceId)) return false;
    try {
      return await applyEpgUrlDraft(sourceId, draft, (url) => {
        invalidateEpgSourceOperation(sourceId);
        setEpgSources((currentSources) => currentSources.map((source) =>
          source.id === sourceId ? updateEpgSource(source, { url }) : source,
        ));
        setEpgStatusMessage(null);
        setGuideProgrammesByChannelKey({});
        setEpgDirectoriesBySourceId((currentDirectories) => {
          const nextDirectories = { ...currentDirectories };
          delete nextDirectories[sourceId];
          return nextDirectories;
        });
        setSavedEpgMappings((mappings) => removeMappingsForGuideSource(mappings, sourceId));
        void deleteEpgCache(sourceId).catch(() => {
          // A URL rotation invalidates this source's previous cache on a best-effort basis.
        });
      });
    } catch (error) {
      setMessage(getErrorMessage(
        error,
        "EPG URL changes could not be secured. Existing saved data was kept.",
      ));
      return false;
    }
  }

  function handleRemoveEpgSource(sourceId: string) {
    const sourceToRemove = epgSourcesRef.current.find((source) => source.id === sourceId);
    if (!sourceToRemove) return;
    const sourceLabel = sanitizeEpgSourceLabel(getEpgSourceLabel(sourceToRemove));

    void deleteEpgUrlBeforeCommit(sourceId, () => {
      invalidateEpgSourceOperation(sourceId);
      setEpgSources((sources) => sources.filter((source) => source.id !== sourceId));
      setEpgDirectoriesBySourceId((currentDirectories) => {
        const nextDirectories = { ...currentDirectories };
        delete nextDirectories[sourceId];
        return nextDirectories;
      });
      setGuideProgrammesByChannelKey((currentProgrammes) => {
        const nextProgrammes = { ...currentProgrammes };
        for (const programmeKey of Object.keys(nextProgrammes)) {
          if (programmeKey.startsWith(`${sourceId}\u0001`)) delete nextProgrammes[programmeKey];
        }
        return nextProgrammes;
      });
      setSavedEpgMappings((mappings) => removeMappingsForGuideSource(mappings, sourceId));
      setEpgStatusMessage(`Removed ${sourceLabel}.`);
      void deleteEpgCache(sourceId).catch(() => {
        // A removed profile cannot commit subsequent cache mutations.
      });
    }).catch((error: unknown) => {
      setMessage(getErrorMessage(
        error,
        "The saved EPG URL could not be removed. Existing saved data was kept.",
      ));
    });
  }

  async function refreshEpgGuideForSource(
    source: EpgSource,
    reason: "manual" | "startup" | "auto",
  ) {
    const rawGuideUrl = source.url.trim();
    const sourceLabel = sanitizeEpgSourceLabel(getEpgSourceLabel(source));

    if (rawGuideUrl.length === 0) {
      const statusCopy = `Enter an EPG URL first for ${sourceLabel}.`;
      setEpgStatusMessage(statusCopy);

      if (reason === "manual") {
        setMessage(statusCopy);
      }

      return null;
    }

    epgDirectoryLoadRevisionRef.current += 1;
    const token = epgOperationsRef.current.start(source.id, source.updatedAt);
    setEpgBusyBySourceId((currentBusy) => ({
      ...currentBusy,
      [source.id]: beginEpgSourceOperation(token),
    }));

    const refreshPromise = refreshEpgCache(source.id, rawGuideUrl)
      .then((directory) => {
        if (!canCommitEpgOperation(token)) return null;
        const diagnosticStatus = formatEpgDirectoryDiagnostics(directory);

        const reconstructed = reconstructEpgCacheDirectories([directory], epgSourcesRef.current);
        setEpgDirectoriesBySourceId((currentDirectories) => ({
          ...currentDirectories,
          ...(reconstructed[source.id] ? { [source.id]: reconstructed[source.id] } : {}),
        }));
        setEpgStatusMessage(
          `${sourceLabel} updated ${new Date(directory.fetchedAt).toLocaleString()}.${
            diagnosticStatus ? ` ${diagnosticStatus}` : ""
          }`,
        );
        return directory;
      })
      .catch(() => {
        if (!canCommitEpgOperation(token)) return null;
        const statusCopy = formatEpgFailureStatus(sourceLabel);

        setEpgStatusMessage(statusCopy);

        if (reason === "manual") {
          setMessage(statusCopy);
        }

        return null;
      })
      .finally(() => {
        setEpgBusyBySourceId((currentBusy) => {
          const nextSourceBusy = finishEpgSourceOperation(currentBusy[source.id] ?? null, token);
          if (nextSourceBusy === currentBusy[source.id]) return currentBusy;
          const nextBusy = { ...currentBusy };
          if (nextSourceBusy) nextBusy[source.id] = nextSourceBusy;
          else delete nextBusy[source.id];
          return nextBusy;
        });
      });

    return refreshPromise;
  }

  const normalizedEpgSources = useMemo(() => normalizeEpgSources(epgSources), [epgSources]);
  const updatingEpgSourceIds = useMemo(() => Object.keys(epgBusyBySourceId), [epgBusyBySourceId]);
  const uniqueReadyEpgSources = useMemo(
    () => getUniqueReadyEpgSources(normalizedEpgSources),
    [normalizedEpgSources],
  );
  const enabledReadyEpgSources = useMemo(
    () => getUniqueReadyEpgSources(normalizedEpgSources, true),
    [normalizedEpgSources],
  );

  async function handleRefreshEpgSource(sourceId: string) {
    const source = normalizedEpgSources.find((currentSource) => currentSource.id === sourceId);

    if (!source) {
      return;
    }

    await refreshEpgGuideForSource(source, "manual");
  }

  async function handleRefreshEnabledEpgSources() {
    if (enabledReadyEpgSources.length === 0) {
      const statusCopy = "Add and enable at least one EPG URL first.";
      setEpgStatusMessage(statusCopy);
      setMessage(statusCopy);
      return;
    }

    await Promise.all(
      enabledReadyEpgSources.map((source) => refreshEpgGuideForSource(source, "manual")),
    );
  }


  const channels = playlist?.channels ?? [];
  const channelsById = useMemo(() => {
    const map = new Map<string, Channel>();
    for (const channel of channels) {
      map.set(channel.id, channel);
    }
    return map;
  }, [channels]);
  const allGroups = playlist?.groups ?? [];
  const activeSource = activeSourceId ? savedSources[activeSourceId] ?? null : null;
  const playlistEpgScope = getEpgPlaylistScope(activeSourceId, playlist);
  const savedMappingsForEnabledGuides = useMemo(
    () => playlistEpgScope
      ? enabledReadyEpgSources.map((source) => ({
          sourceId: source.id,
          mappings: savedEpgMappings[createEpgMappingScope(playlistEpgScope, source.id)] ?? {},
        }))
      : [],
    [enabledReadyEpgSources, playlistEpgScope, savedEpgMappings],
  );
  const enabledEpgDirectories = useMemo(
    () => enabledReadyEpgSources
      .map((source) => epgDirectoriesBySourceId[source.id] ?? null)
      .filter((directory): directory is EpgDirectoryResponse => directory !== null),
    [enabledReadyEpgSources, epgDirectoriesBySourceId],
  );
  const enabledEpgDirectoryKey = useMemo(
    () => enabledEpgDirectories
      .map((directory) => `${directory.sourceId}\u0001${directory.fetchedAt}`)
      .join("\u0001"),
    [enabledEpgDirectories],
  );
  const epgSourceLabelsById = useMemo(
    () => Object.fromEntries(normalizedEpgSources.map((source) => [
      source.id,
      sanitizeEpgSourceLabel(getEpgSourceLabel(source)),
    ])),
    [normalizedEpgSources],
  );
  const enabledEpgChannels = useMemo(
    () => enabledEpgDirectories.flatMap((directory) => directory.channels),
    [enabledEpgDirectories],
  );
  const epgChannelIndex = useMemo(
    () => createEpgChannelIndex(enabledEpgChannels),
    [enabledEpgChannels],
  );
  const playlistDisplayName =
    playlist !== null
      ? activeSource?.name.trim().length
        ? activeSource.name.trim()
        : playlist.name
      : null;
  const selectedChannel =
    (selectedChannelId !== null ? channelsById.get(selectedChannelId) : null) ?? channels[0] ?? null;
  const tunedChannel = tunedChannelId !== null ? channelsById.get(tunedChannelId) ?? null : null;
  const livePlayback = useMemo(
    () =>
      resolveLivePlaybackPresentation({
        player,
        tunedChannel,
        selectedChannel,
      }),
    [player, selectedChannel, tunedChannel],
  );
  const normalizedSearchQuery = deferredSearchQuery.trim().toLowerCase();
  const guideWindowStartMs = useMemo(() => {
    const slotDurationMs = GUIDE_SLOT_MINUTES * 60 * 1000;
    return Math.floor(guideNowMs / slotDurationMs) * slotDurationMs;
  }, [guideNowMs]);
  const guideWindowEndMs = guideWindowStartMs + GUIDE_VISIBLE_SLOT_COUNT * GUIDE_SLOT_MINUTES * 60 * 1000;
  const guideQueryEndMs = guideWindowEndMs + GUIDE_SLOT_MINUTES * 60 * 1000;
  const currentPlaylistSourceId =
    activeSourceId ??
    (playlist !== null && playlistSnapshot?.playlist === playlist
      ? playlistSnapshot.sourceId
      : null);
  const playlistPreferenceKey = getGroupVisibilityKey(currentPlaylistSourceId, playlist);
  const storedHiddenGroups = useMemo(
    () =>
      resolveHiddenGroups(
        hiddenGroupsByLibrary,
        currentPlaylistSourceId,
        playlist,
        sourceLibraryIndex,
      ),
    [currentPlaylistSourceId, hiddenGroupsByLibrary, playlist, sourceLibraryIndex],
  );
  const hiddenGroupSet = useMemo(() => new Set(storedHiddenGroups), [storedHiddenGroups]);
  const hiddenGroups = useMemo(
    () => allGroups.filter((group) => hiddenGroupSet.has(group)),
    [allGroups, hiddenGroupSet],
  );
  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const enabledGroups = useMemo(
    () => allGroups.filter((group) => !hiddenGroupSet.has(group)),
    [allGroups, hiddenGroupSet],
  );
  const enabledGroupSet = useMemo(() => new Set(enabledGroups), [enabledGroups]);
  const enabledChannels = useMemo(
    () => channels.filter((channel) => enabledGroupSet.has(channel.group)),
    [channels, enabledGroupSet],
  );
  const favoriteChannels = useMemo(
    () => channels.filter((channel) => favoriteIdSet.has(channel.id)),
    [channels, favoriteIdSet],
  );
  const resolvedEpgMatchesByChannelId = useMemo(() => {
    const nextMatches: Record<string, { epgChannel: EpgDirectoryChannel; matchSource: "manual" | "auto" }> = {};

    for (const channel of channels) {
      const resolvedMatch = resolveEpgChannelMatch(
        channel,
        savedMappingsForEnabledGuides,
        epgChannelIndex,
      );

      if (resolvedMatch) {
        nextMatches[channel.id] = resolvedMatch;
      }
    }

    return nextMatches;
  }, [channels, epgChannelIndex, savedMappingsForEnabledGuides]);
  const channelCountByGroup = useMemo(() => {
    const counts: Record<string, number> = {};

    for (const channel of channels) {
      counts[channel.group] = (counts[channel.group] ?? 0) + 1;
    }

    return counts;
  }, [channels]);
  const getGuideByChannelId = useCallback((channelId: string): EpgResolvedGuide | null => {
    const resolvedMatch = resolvedEpgMatchesByChannelId[channelId];

    if (!resolvedMatch) {
      return null;
    }

    const programmes = guideProgrammesByChannelKey[resolvedMatch.epgChannel.uniqueId] ?? [];
    const guideSnapshot = getProgrammeSnapshot(programmes, guideNowMs);

    return {
      ...resolvedMatch,
      current: guideSnapshot.current,
      next: guideSnapshot.next,
    };
  }, [guideNowMs, guideProgrammesByChannelKey, resolvedEpgMatchesByChannelId]);
  const getProgrammesByChannelId = useCallback(
    (channelId: string) => {
      const resolvedMatch = resolvedEpgMatchesByChannelId[channelId];

      if (!resolvedMatch) {
        return [];
      }

      return guideProgrammesByChannelKey[resolvedMatch.epgChannel.uniqueId] ?? [];
    },
    [guideProgrammesByChannelKey, resolvedEpgMatchesByChannelId],
  );
  const matchedEpgChannelCount = useMemo(
    () => Object.keys(resolvedEpgMatchesByChannelId).length,
    [resolvedEpgMatchesByChannelId],
  );
  const savedSourcesList = useMemo(() => Object.values(savedSources), [savedSources]);
  const readyXtreamSources = useMemo(
    () => savedSourcesList.filter(
      (source): source is SavedXtreamSource => source.kind === "xtream" && isSourceProfileReady(source),
    ),
    [savedSourcesList],
  );
  const preferredVodSourceId = readyXtreamSources.some((source) => source.id === activeSourceId)
    ? activeSourceId
    : readyXtreamSources[0]?.id ?? null;
  const updateVodNavigation = useCallback((kind: VodKind, patch: Partial<VodNavigationState>) => {
    setVodNavigationByKind((current) => ({
      ...current,
      [kind]: { ...current[kind], ...patch },
    }));
  }, []);
  const getConfiguredHiddenVodCategoryIds = useCallback(
    (sourceId: string, kind: VodKind) =>
      getHiddenVodCategoryIds(hiddenVodCategoriesBySource, sourceId, kind),
    [hiddenVodCategoriesBySource],
  );
  const handleChangeHiddenVodCategoryIds = useCallback(
    (sourceId: string, kind: VodKind, ids: string[]) => {
      setHiddenVodCategoriesBySource((currentStore) =>
        updateHiddenVodCategoryIds(currentStore, sourceId, kind, ids),
      );
    },
    [setHiddenVodCategoriesBySource],
  );
  const handleToggleVodFavorite = useCallback((input: VodFavoriteInput) => {
    setVodFavorites((currentStore) => toggleVodFavorite(currentStore, input, Date.now()));
  }, [setVodFavorites]);

  const handleClearVodHistory = useCallback((sourceId: string, kind: VodKind) => {
    setVodHistory((currentStore) => clearVodHistoryForSection(currentStore, sourceId, kind));
  }, [setVodHistory]);

  const handleClearVodPosition = useCallback((key: string) => {
    setVodPositions((currentStore) => clearVodPosition(currentStore, key));
  }, [setVodPositions]);

  const handleEnrichVodCatalog = useCallback(
    (sourceId: string, kind: VodKind, items: import("./domain/vod").VodCatalogItem[]) => {
      setVodPositions((current) => enrichVodPositionsFromCatalog(current, sourceId, kind, items));
      setVodFavorites((current) => enrichVodFavoritesFromCatalog(current, sourceId, kind, items));
      setVodHistory((current) => enrichVodHistoryFromCatalog(current, sourceId, kind, items));
    },
    [setVodFavorites, setVodHistory, setVodPositions],
  );

  const handleEnrichVodDetails = useCallback(
    (sourceId: string, details: import("./domain/vod").VodDetails, categoryId?: string | null) => {
      setVodPositions((current) => enrichVodPositionsFromDetails(current, sourceId, details, categoryId));
      setVodFavorites((current) => enrichVodFavoritesFromDetails(current, sourceId, details, categoryId));
      setVodHistory((current) => enrichVodHistoryFromDetails(current, sourceId, details, categoryId));
    },
    [setVodFavorites, setVodHistory, setVodPositions],
  );
  const movieHiddenCategoryIds = getHiddenVodCategoryIds(
    hiddenVodCategoriesBySource,
    vodNavigationByKind.movie.sourceId,
    "movie",
  );
  const seriesHiddenCategoryIds = getHiddenVodCategoryIds(
    hiddenVodCategoriesBySource,
    vodNavigationByKind.series.sourceId,
    "series",
  );
  const visibleMovieNavigation = useMemo(() => {
    const hidden = new Set(movieHiddenCategoryIds);
    return {
      ...vodNavigationByKind.movie,
      totalCategoryCount: vodNavigationByKind.movie.categories.length,
      categories: vodNavigationByKind.movie.categories.filter((category) => !hidden.has(category.id)),
    };
  }, [movieHiddenCategoryIds, vodNavigationByKind.movie]);
  const visibleSeriesNavigation = useMemo(() => {
    const hidden = new Set(seriesHiddenCategoryIds);
    return {
      ...vodNavigationByKind.series,
      totalCategoryCount: vodNavigationByKind.series.categories.length,
      categories: vodNavigationByKind.series.categories.filter((category) => !hidden.has(category.id)),
    };
  }, [seriesHiddenCategoryIds, vodNavigationByKind.series]);
  const activeVodNavigation = activeSection === "movies"
    ? visibleMovieNavigation
    : activeSection === "series"
      ? visibleSeriesNavigation
      : null;
  const activeVodSourceName = activeVodNavigation?.sourceId
    ? readyXtreamSources.find((source) => source.id === activeVodNavigation.sourceId)?.name ?? null
    : null;
  const activeVodKind: VodKind | null =
    activeSection === "movies" ? "movie" : activeSection === "series" ? "series" : null;
  const activeVodHiddenSet = useMemo(
    () =>
      new Set(
        activeSection === "movies"
          ? movieHiddenCategoryIds
          : activeSection === "series"
          ? seriesHiddenCategoryIds
          : [],
      ),
    [activeSection, movieHiddenCategoryIds, seriesHiddenCategoryIds],
  );
  const activeVodFavoritesCount = useMemo(
    () =>
      activeVodKind
        ? selectVodFavorites(
            vodFavorites,
            activeVodNavigation?.sourceId ?? null,
            activeVodKind,
            activeVodHiddenSet,
          ).length
        : 0,
    [activeVodHiddenSet, activeVodKind, activeVodNavigation?.sourceId, vodFavorites],
  );
  const activeVodContinueWatchingCount = useMemo(
    () =>
      activeVodKind
        ? selectVodContinueWatching(
            vodPositions,
            activeVodNavigation?.sourceId ?? null,
            activeVodKind,
            activeVodHiddenSet,
          ).length
        : 0,
    [activeVodHiddenSet, activeVodKind, activeVodNavigation?.sourceId, vodPositions],
  );
  const activeVodRecentlyWatchedCount = useMemo(
    () =>
      activeVodKind
        ? selectVodHistory(
            vodHistory,
            activeVodNavigation?.sourceId ?? null,
            activeVodKind,
            activeVodHiddenSet,
          ).length
        : 0,
    [activeVodHiddenSet, activeVodKind, activeVodNavigation?.sourceId, vodHistory],
  );
  const activeVodSearchScopeLabel = useMemo(() => {
    const activeCatId = activeVodNavigation?.activeCategoryId ?? null;
    if (!activeCatId) return null;
    if (activeCatId === VOD_FAVORITES_VIEW_ID) return "Favorites";
    if (activeCatId === VOD_CONTINUE_WATCHING_VIEW_ID) return "Continue Watching";
    if (activeCatId === VOD_RECENTLY_WATCHED_VIEW_ID) return "Recently Watched";
    return activeVodNavigation?.categories.find((cat) => cat.id === activeCatId)?.name ?? "Selected group";
  }, [activeVodNavigation?.activeCategoryId, activeVodNavigation?.categories]);

  function updateHiddenGroups(nextHiddenGroups: string[]) {
    if (!playlistPreferenceKey) {
      return;
    }

    const legacyKey = getLegacyPlaylistPreferenceKey(playlist);
    const obsoleteKeys = [
      ...(currentPlaylistSourceId
        ? sourceLibraryIndex[currentPlaylistSourceId]?.playlistPreferenceKeys ?? []
        : []),
      ...(legacyKey ? [legacyKey] : []),
    ];

    setHiddenGroupsByLibrary((currentValue) =>
      updateHiddenGroupsForKey(
        currentValue,
        playlistPreferenceKey,
        nextHiddenGroups,
        obsoleteKeys,
      ),
    );
  }

  function handleToggleGroup(group: string) {
    if (!playlistPreferenceKey) {
      return;
    }

    updateHiddenGroups(
      hiddenGroupSet.has(group)
        ? storedHiddenGroups.filter((hiddenGroup) => hiddenGroup !== group)
        : [...storedHiddenGroups, group],
    );
  }

  function handleEnableAllGroups() {
    updateHiddenGroups([]);
  }

  function handleDisableAllGroups() {
    updateHiddenGroups(allGroups);
    setActiveGroup(null);
  }

  function handleToggleSourceCollapsed(sourceId: string) {
    setCollapsedSourceIds((currentIds) =>
      currentIds.includes(sourceId)
        ? currentIds.filter((currentId) => currentId !== sourceId)
        : [...currentIds, sourceId],
    );
  }

  function handleSelectAllChannels() {
    setActiveGroup(ALL_CHANNELS_GROUP_ID);
  }

  function handleSelectGroup(group: string) {
    setActiveGroup(group);
  }

  function handleSelectFavoritesGroup() {
    setActiveGroup(FAVORITES_GROUP_ID);
  }

  const visibleChannels = useMemo(() => {
    const baseList = normalizedSearchQuery.length > 0
        ? enabledChannels
        : activeGroup === FAVORITES_GROUP_ID
        ? favoriteChannels
        : activeGroup === ALL_CHANNELS_GROUP_ID
        ? enabledChannels
        : activeGroup && enabledGroupSet.has(activeGroup)
        ? channels
        : [];

    if (baseList.length === 0) {
      return [];
    }

    const needsGroupFilter =
      normalizedSearchQuery.length === 0 &&
      activeGroup !== FAVORITES_GROUP_ID &&
      activeGroup !== ALL_CHANNELS_GROUP_ID;
    const needsSearchFilter = normalizedSearchQuery.length > 0;

    if (!needsGroupFilter && !needsSearchFilter) {
      return baseList;
    }

    const result: Channel[] = [];

    for (const channel of baseList) {
      if (needsGroupFilter && channel.group !== activeGroup) {
        continue;
      }

      if (needsSearchFilter && !channel.name.toLowerCase().includes(normalizedSearchQuery)) {
        continue;
      }

      result.push(channel);
    }

    return result;
  }, [
    activeGroup,
    favoriteChannels,
    enabledChannels,
    enabledGroupSet,
    channels,
    normalizedSearchQuery,
  ]);

  useEffect(() => {
    setChannelRenderLimit(CHANNEL_RENDER_INITIAL_LIMIT);
  }, [activeGroup, normalizedSearchQuery, playlist?.importedAt]);

  useEffect(() => {
    if (!selectedChannelId) {
      return;
    }

    const selectedIndex = visibleChannels.findIndex((channel) => channel.id === selectedChannelId);

    if (selectedIndex < channelRenderLimit) {
      return;
    }

    setChannelRenderLimit(
      Math.min(visibleChannels.length, selectedIndex + 1 + CHANNEL_RENDER_BATCH_SIZE),
    );
  }, [channelRenderLimit, selectedChannelId, visibleChannels]);

  const renderedChannels = useMemo(
    () => visibleChannels.slice(0, channelRenderLimit),
    [channelRenderLimit, visibleChannels],
  );
  const channelScrollPositionKey = `${playlist?.importedAt ?? ""}\u0001${
    activeGroup ?? ""
  }\u0001${normalizedSearchQuery}`;
  channelScrollPositionKeyRef.current = channelScrollPositionKey;
  const handleLoadMoreVisibleChannels = useCallback(() => {
    setChannelRenderLimit((currentLimit) =>
      Math.min(visibleChannels.length, currentLimit + CHANNEL_RENDER_BATCH_SIZE),
    );
  }, [visibleChannels.length]);

  const selectedGuide = selectedChannel ? getGuideByChannelId(selectedChannel.id) ?? null : null;
  const playbackGuide = livePlayback.channel ? getGuideByChannelId(livePlayback.channel.id) ?? null : null;
  const visibleEpgChannelKeys = useMemo(() => {
    const keys = new Set<string>();

    for (const channel of renderedChannels) {
      const uniqueId = resolvedEpgMatchesByChannelId[channel.id]?.epgChannel.uniqueId;
      if (uniqueId) {
        keys.add(uniqueId);
      }
    }

    if (selectedGuide?.epgChannel.uniqueId) {
      keys.add(selectedGuide.epgChannel.uniqueId);
    }

    return [...keys];
  }, [renderedChannels, resolvedEpgMatchesByChannelId, selectedGuide]);
  const visibleEpgChannelKeysKey = visibleEpgChannelKeys.join("\u0001");
  const favoritesCount = favoriteChannels.length;
  const selectedGroupLabel =
    activeGroup === FAVORITES_GROUP_ID
      ? "Favorites"
      : activeGroup === ALL_CHANNELS_GROUP_ID
      ? "All channels"
      : activeGroup;
  const isFavoritesGroupActive = activeGroup === FAVORITES_GROUP_ID;
  const isAllChannelsGroupActive = activeGroup === ALL_CHANNELS_GROUP_ID;

  function handleOpenEpgMatcher(channel: Channel) {
    if (enabledEpgChannels.length === 0) {
      setMessage(
        "Load and enable at least one EPG guide first, then you can match channels from the EPG button.",
      );
      openSettings("epg");
      return;
    }

    setMatcherChannel(channel);
  }

  function handleApplyManualEpgMatch(channel: Channel, epgChannel: EpgDirectoryChannel) {
    if (!playlistEpgScope) {
      setMessage("Load a source and configure an EPG guide before saving manual matches.");
      return;
    }

    const mappingKeys = getChannelManualMappingKeys(channel);
    const scopedSourceIds = new Set(uniqueReadyEpgSources.map((source) => source.id));
    scopedSourceIds.add(epgChannel.sourceId);

    setSavedEpgMappings((currentMappings) => {
      const nextMappings = { ...currentMappings };

      for (const guideSourceId of scopedSourceIds) {
        const mappingScope = createEpgMappingScope(playlistEpgScope, guideSourceId);
        const existingMappings = nextMappings[mappingScope];

        if (!existingMappings) {
          continue;
        }

        let hasChanges = false;
        let scopedMappings: Record<string, string> | undefined;

        for (const mappingKey of mappingKeys) {
          if (Object.prototype.hasOwnProperty.call(existingMappings, mappingKey)) {
            if (!scopedMappings) {
              scopedMappings = { ...existingMappings };
            }
            delete scopedMappings[mappingKey];
            hasChanges = true;
          }
        }

        const finalMappings = hasChanges && scopedMappings ? scopedMappings : existingMappings;

        if (Object.keys(finalMappings).length === 0) {
          delete nextMappings[mappingScope];
        } else if (hasChanges) {
          nextMappings[mappingScope] = finalMappings;
        }
      }

      const targetMappingScope = createEpgMappingScope(playlistEpgScope, epgChannel.sourceId);
      const targetMappings = {
        ...(nextMappings[targetMappingScope] ?? {}),
      };

      for (const mappingKey of mappingKeys) {
        targetMappings[mappingKey] = epgChannel.id;
      }

      nextMappings[targetMappingScope] = targetMappings;
      return nextMappings;
    });

    setMatcherChannel(null);
    setEpgStatusMessage(
      `Matched ${channel.name} to ${epgChannel.displayNames[0] ?? epgChannel.id} from ${epgSourceLabelsById[epgChannel.sourceId] ?? "EPG guide"}.`,
    );
  }

  function handleClearManualEpgMatch(channel: Channel) {
    if (!playlistEpgScope) {
      return;
    }

    const mappingKeys = getChannelManualMappingKeys(channel);
    const scopedSourceIds = new Set(uniqueReadyEpgSources.map((source) => source.id));

    setSavedEpgMappings((currentMappings) => {
      const nextMappings = { ...currentMappings };

      for (const guideSourceId of scopedSourceIds) {
        const mappingScope = createEpgMappingScope(playlistEpgScope, guideSourceId);
        const existingMappings = nextMappings[mappingScope];

        if (!existingMappings) {
          continue;
        }

        let hasChanges = false;
        let scopedMappings: Record<string, string> | undefined;

        for (const mappingKey of mappingKeys) {
          if (Object.prototype.hasOwnProperty.call(existingMappings, mappingKey)) {
            if (!scopedMappings) {
              scopedMappings = { ...existingMappings };
            }
            delete scopedMappings[mappingKey];
            hasChanges = true;
          }
        }

        const finalMappings = hasChanges && scopedMappings ? scopedMappings : existingMappings;

        if (Object.keys(finalMappings).length === 0) {
          delete nextMappings[mappingScope];
        } else if (hasChanges) {
          nextMappings[mappingScope] = finalMappings;
        }
      }

      return nextMappings;
    });

    setEpgStatusMessage(`Cleared the manual guide match for ${channel.name}.`);
  }

  useEffect(() => {
    let cancelled = false;
    if (!epgSecretsHydrated) return undefined;
    const loadRevision = epgDirectoryLoadRevisionRef.current;
    setHasLoadedEpgCacheDirectories(false);

    void Promise.allSettled([loadEpgCacheDirectories(), getEpgCacheDiagnostics()])
      .then(([directoryResult, diagnosticsResult]) => {
        if (cancelled) return;

        if (
          directoryResult.status === "fulfilled" &&
          epgDirectoryLoadRevisionRef.current === loadRevision
        ) {
          setEpgDirectoriesBySourceId(
            reconstructEpgCacheDirectories(directoryResult.value, epgSourcesRef.current),
          );
        }

        if (diagnosticsResult.status === "fulfilled") {
          const diagnosticStatus = formatEpgStoreDiagnostics(diagnosticsResult.value);
          if (diagnosticStatus) setEpgStatusMessage(diagnosticStatus);
        } else if (directoryResult.status === "rejected") {
          setEpgStatusMessage("The saved guide cache could not be loaded.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHasLoadedEpgCacheDirectories(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [epgSecretsHydrated]);

  useEffect(() => {
    if (!hasHydratedPersistentState || !hasLoadedEpgCacheDirectories) {
      return undefined;
    }

    const timerIds: number[] = [];

    for (const [index, source] of enabledReadyEpgSources.entries()) {
      const startupKey = getEpgStartupIdentity(source);

      if (startupEpgRefreshAttemptedRef.current.has(startupKey)) {
        continue;
      }

      if (!source.updateOnStartup) {
        startupEpgRefreshAttemptedRef.current.add(startupKey);
        continue;
      }

      const timerId = window.setTimeout(() => {
        if (startupEpgRefreshAttemptedRef.current.has(startupKey)) {
          return;
        }

        startupEpgRefreshAttemptedRef.current.add(startupKey);
        void refreshEpgGuideForSource(source, "startup");
      }, index * 1500);

      timerIds.push(timerId);
    }

    return () => {
      timerIds.forEach((timerId) => {
        window.clearTimeout(timerId);
      });
    };
  }, [enabledReadyEpgSources, hasHydratedPersistentState, hasLoadedEpgCacheDirectories]);

  const autoUpdatingGuideKey = useMemo(
    () =>
      enabledReadyEpgSources
        .map(getEpgAutoUpdateIdentity)
        .join("\u0001"),
    [enabledReadyEpgSources],
  );

  useEffect(() => {
    const timerIds = enabledReadyEpgSources
      .filter((source) => source.autoUpdateEnabled)
      .map((source) =>
        window.setInterval(() => {
          void refreshEpgGuideForSource(source, "auto");
        }, Math.max(1, source.updateIntervalHours) * 60 * 60 * 1000),
      );

    return () => {
      timerIds.forEach((timerId) => {
        window.clearInterval(timerId);
      });
    };
  }, [autoUpdatingGuideKey, enabledReadyEpgSources]);

  useEffect(() => {
    let cancelled = false;

    if (enabledEpgDirectories.length === 0 || visibleEpgChannelKeys.length === 0) {
      setGuideProgrammesByChannelKey({});
      return () => {
        cancelled = true;
      };
    }

    void getEpgProgrammeWindows(visibleEpgChannelKeys, guideWindowStartMs, guideQueryEndMs)
      .then((programmeWindows) => {
        if (cancelled) {
          return;
        }

        const nextProgrammes: Record<string, EpgProgrammeSummary[]> = {};

        for (const programmeWindow of programmeWindows) {
          nextProgrammes[programmeWindow.epgChannelKey] = programmeWindow.programmes;
        }

        setGuideProgrammesByChannelKey(nextProgrammes);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }

        setEpgStatusMessage(
          getErrorMessage(error, "The current guide schedule could not be loaded."),
        );
      });

    return () => {
      cancelled = true;
    };
  }, [enabledEpgDirectoryKey, guideQueryEndMs, guideWindowStartMs, visibleEpgChannelKeysKey]);

  useEffect(() => {
    if (!playlist) {
      if (activeGroup !== null) {
        setActiveGroup(null);
      }

      return;
    }

    const hasValidActiveGroup =
      activeGroup === FAVORITES_GROUP_ID ||
      activeGroup === ALL_CHANNELS_GROUP_ID ||
      (activeGroup !== null && enabledGroupSet.has(activeGroup));

    if (!hasValidActiveGroup) {
      setActiveGroup(ALL_CHANNELS_GROUP_ID);
    }
  }, [activeGroup, enabledGroupSet, enabledGroups, playlist]);

  useEffect(() => {
    if (startupPlaybackRestoreCompletedRef.current) return;
    if (!autoResumeModeResolved) return;

    const startupPlaybackSession = startupPlaybackSessionRef.current;
    const waitingForRequiredRefresh =
      shouldDelayResumeForStartupRestore ||
      (isRestoringStartupSource && !cachedStartupResumeChannelPlaybackReady);

    if (!hasHydratedPlaybackState || waitingForRequiredRefresh) return;
    if (!playlist || player.environment !== "tauri" || !player.ready) return;

    const resumeSourceId = startupPlaybackSession?.resumeSourceId ?? null;
    const resumeChannelId = startupPlaybackSession?.resumeChannelId ?? null;

    if (resumeChannelId === null || !startupPlaybackSession?.shouldResume || resumeSourceId !== activeSourceId) {
      startupPlaybackRestoreCompletedRef.current = true;
      return;
    }

    const resumeReadiness = resolveStartupResumeReadiness(
      resumeSourceId,
      cachedStartupResumeChannelPlaybackReady,
      startupSourceRefreshResultRef.current,
    );
    const channelToResume = channelsById.get(resumeChannelId) ?? null;
    const resumeOutcome = resolveStartupResumeOutcome({
      readiness: resumeReadiness,
      channelAvailable: Boolean(channelToResume?.isPlayable),
    });

    if (resumeOutcome === "keep-intent") {
      // A refresh that failed or was cancelled must never erase where the user
      // stopped: the next successful launch still resumes from it.
      setMessage((currentMessage) => currentMessage ??
        (hasCachedStartupPlaylist
          ? "Using the cached library. The startup refresh failed, so playback will resume next launch."
          : "The saved source could not be refreshed, so the guide is empty. Your resume point is kept for the next successful launch."));
      startupPlaybackRestoreCompletedRef.current = true;
      return;
    }

    if (resumeOutcome === "clear-intent" || channelToResume === null) {
      setPlaybackSession((currentSession) =>
        (currentSession.resumeSourceId ?? null) === activeSourceId
          ? {
              ...currentSession,
              shouldResume: false,
              resumeSourceId: null,
              resumeChannelId: null,
              resumeInFullscreen: false,
            }
          : currentSession,
      );
      startupPlaybackRestoreCompletedRef.current = true;
      return;
    }

    const restoreKey = `${activeSourceId ?? "local"}\u0001${playlist.importedAt}\u0001${resumeChannelId}`;
    if (startupPlaybackRestoreKeyRef.current === restoreKey) {
      startupPlaybackRestoreCompletedRef.current = true;
      return;
    }

    const restoreGeneration = ++startupPlaybackRestoreGenerationRef.current;
    startupPlaybackRestoreKeyRef.current = restoreKey;
    startupPlaybackRestoreCompletedRef.current = true;
    setSelectedChannelId(channelToResume.id);
    setTunedChannelId(channelToResume.id);
    persistSelectedChannel(channelToResume.id);
    setRecentIds((currentIds) => pushRecentId(currentIds, channelToResume.id));

    const resumePlayback = async () => {
      const isCurrentRestore = () =>
        startupPlaybackRestoreGenerationRef.current === restoreGeneration;
      const shouldUseFullscreen = autoResumeMode === "fullscreen";
      const shouldUseWindowed = autoResumeMode === "windowed";
      const fullscreenRevision = ++fullscreenStateRevisionRef.current;
      try {
        if (shouldUseWindowed) {
          // Windowed startup never touches fullscreen; the transition captures
          // the pre-player window so the first trip to the guide restores it.
          await runLiveTransition("windowed");
          if (!isCurrentRestore()) return;
        } else {
          const appWindow = getCurrentWindow();
          const currentFullscreen = await readNativeFullscreen();
          if (!isCurrentRestore()) return;
          if (shouldUseFullscreen) {
            // The first windowed session must be able to put the window back:
            // capture what it looked like before startup took it fullscreen.
            try {
              liveWindowSnapshotRef.current = await captureWindowSnapshot();
            } catch {
              liveWindowSnapshotRef.current = null;
            }
            liveWasWindowedRef.current = false;
            if (!isCurrentRestore()) return;
          }
          if (currentFullscreen !== shouldUseFullscreen) {
            await appWindow.setFullscreen(shouldUseFullscreen);
            if (!isCurrentRestore()) return;
          }
          if (fullscreenStateRevisionRef.current === fullscreenRevision) {
            liveDisplayRef.current = shouldUseFullscreen ? "fullscreen" : "guide";
            setLiveDisplay(shouldUseFullscreen ? "fullscreen" : "guide");
            setIsFullscreen(shouldUseFullscreen);
          }
        }
        schedulePlayerLayoutSync();
      } catch {
        if (isCurrentRestore()) {
          setMessage((currentMessage) => currentMessage ??
            "Playback resumed, but the saved startup player mode could not be applied.");
        }
      }

      if (!isCurrentRestore()) return;
      const didStartPlayback = await playCanonicalChannel(channelToResume, isCurrentRestore);
      if (!isCurrentRestore()) return;
      setPlaybackSession((currentSession) =>
        (currentSession.resumeSourceId ?? null) === activeSourceId &&
        (currentSession.resumeChannelId ?? null) === channelToResume.id
          ? {
              ...currentSession,
              shouldResume: didStartPlayback,
              resumeInFullscreen: autoResumeMode === "fullscreen",
            }
          : currentSession,
      );
    };

    void resumePlayback();
  }, [
    activeSourceId,
    autoResumeMode,
    autoResumeModeResolved,
    cachedStartupPlaylistNeedsRefresh,
    cachedStartupResumeChannelPlaybackReady,
    channelsById,
    hasHydratedPlaybackState,
    isRestoringStartupSource,
    player.environment,
    player.ready,
    playlist,
    setPlaybackSession,
    setRecentIds,
    shouldDelayResumeForStartupRestore,
  ]);

  const livePlayerOpen = activeVodPlayback === null && liveDisplay !== "guide";
  const windowedLive = livePlayerOpen && liveDisplay === "windowed";
  const windowedVod = activeVodPlayback !== null && vodDisplay === "windowed";
  const windowedPlayer = windowedVod || windowedLive;

  const livePlayerPanel = (
    <PlayerPanel
      player={player}
      selectedChannel={selectedChannel}
      guide={selectedGuide}
      isFullscreen={isFullscreen}
      layout={windowedLive ? "windowed" : "default"}
      playerShellRef={playerShellRef}
      playerSurfaceRef={playerSurfaceRef}
      onStop={() => {
        void handleStopPlayback();
      }}
      onReload={() => {
        void handleReloadPlayback();
      }}
      onRetryNow={retryNow}
      onToggleDiagnostics={() => setDiagnosticsOpen((open) => !open)}
      onToggleMute={() => {
        void toggleMute();
      }}
      onSetVolume={(volume) => {
        const nextVolume = Math.max(0, Math.min(100, Math.round(volume)));
        setSavedVolume(nextVolume);
        void setVolumeLevel(nextVolume);
      }}
      onToggleFullscreen={() => {
        void handleToggleFullscreen();
      }}
      onWindowed={() => { void runLiveTransition("windowed"); }}
      onFullscreen={() => { void runLiveTransition("fullscreen"); }}
      onShowGuide={() => { void runLiveTransition("guide"); }}
    />
  );

  const vodPlayerPanel = activeVodPlayback ? (
    <VodPlayerPanel
      player={player}
      media={activeVodPlayback}
      isFullscreen={isFullscreen}
      display={vodDisplay}
      playerShellRef={playerShellRef}
      playerSurfaceRef={playerSurfaceRef}
      onTogglePause={() => { void togglePause(); }}
      onSeekRelative={(seconds) => {
        vodCompletedForSessionRef.current = false;
        void seekRelative(seconds);
      }}
      onSeekAbsolute={(seconds) => {
        vodCompletedForSessionRef.current = false;
        void seekAbsolute(seconds);
      }}
      onSelectSubtitle={(trackId) => { void setSubtitleTrack(trackId); }}
      onToggleMute={() => { void toggleMute(); }}
      onSetVolume={(volume) => {
        const nextVolume = Math.max(0, Math.min(100, Math.round(volume)));
        setSavedVolume(nextVolume);
        void setVolumeLevel(nextVolume);
      }}
      onToggleDisplay={() => { void setVodDisplayMode("double-click"); }}
      onToggleDiagnostics={() => setDiagnosticsOpen((open) => !open)}
      onQuit={() => { void handleStopVod(); }}
      onReload={() => {
        vodCompletedForSessionRef.current = false;
        void reloadPlayback();
      }}
      onRetryNow={retryNow}
    />
  ) : null;

  if (!hasHydratedPlaybackState || !hydratedPlaylistResolved) {
    return (
      <main className={`app-shell app-shell--hydrating ${isFullscreen ? "app-shell--fullscreen" : ""}`}>
        <div className="panel empty-state">
          <strong>Loading library</strong>
          <span>Opening saved app data...</span>
        </div>
      </main>
    );
  }

  const isRestoringInitialSource =
    playlist === null &&
    (sourceBusy !== null ||
      (startupSourceToRestore !== null && startupSourceRefreshResultRef.current === "pending"));

  return (
    <main
      className={`app-shell ${isFullscreen ? "app-shell--fullscreen" : ""} ${
        windowedPlayer ? "app-shell--player-windowed" : ""
      }`}
    >
      {isFullscreen
        ? (activeVodPlayback ? vodPlayerPanel : livePlayerPanel)
        : (windowedVod ? vodPlayerPanel : (windowedLive ? livePlayerPanel : null))}
      {diagnosticsOpen ? (
        <DiagnosticsOverlay
          sample={diagnostics.sample}
          meta={diagnostics.meta}
          onClose={() => setDiagnosticsOpen(false)}
        />
      ) : null}
      {((!isFullscreen && !windowedLive) || activeVodPlayback) ? (
        <div
          className={`workspace workspace--persistent-sidebar ${
            isFullscreen ? "workspace--fullscreen-background" : ""
          } ${windowedVod ? "workspace--player-hidden" : ""}`}
          aria-hidden={isFullscreen || windowedVod}
        >
          <div className="workspace__sidebar workspace__sidebar--visible workspace__sidebar--persistent">
            <ChannelSidebar
              activeSection={activeSection}
              playlistName={playlistDisplayName}
              isLoadingSource={isRestoringInitialSource}
              enabledGroups={enabledGroups}
              isAllChannelsActive={isAllChannelsGroupActive}
              isFavoritesActive={isFavoritesGroupActive}
              activeGroup={activeGroup}
              favoritesCount={favoritesCount}
              allChannelCount={enabledChannels.length}
              channelCountByGroup={channelCountByGroup}
              searchQuery={searchQuery}
              message={message}
              vodNavigation={activeVodNavigation}
              vodSourceName={activeVodSourceName}
              vodFavoritesCount={activeVodFavoritesCount}
              vodContinueWatchingCount={activeVodContinueWatchingCount}
              vodRecentlyWatchedCount={activeVodRecentlyWatchedCount}
              vodSearchScopeLabel={activeVodSearchScopeLabel}
              onSearchChange={setSearchQuery}
              onSelectAllChannels={handleSelectAllChannels}
              onSelectFavorites={handleSelectFavoritesGroup}
              onSelectGroup={handleSelectGroup}
              onSelectSection={(section) => { void handleSelectSection(section); }}
              onVodSearchChange={(value) => {
                if (activeSection === "movies") updateVodNavigation("movie", { searchQuery: value });
                if (activeSection === "series") updateVodNavigation("series", { searchQuery: value });
              }}
              onSelectVodCategory={(categoryId) => {
                if (activeSection === "movies") {
                  updateVodNavigation("movie", { activeCategoryId: categoryId });
                  setVodNavigationResetTick((ticks) => ({ ...ticks, movie: ticks.movie + 1 }));
                }
                if (activeSection === "series") {
                  updateVodNavigation("series", { activeCategoryId: categoryId });
                  setVodNavigationResetTick((ticks) => ({ ...ticks, series: ticks.series + 1 }));
                }
              }}
              onOpenUserGuide={() => {
                setIsSettingsOpen(false);
                setIsUserGuideOpen(true);
              }}
              onOpenSettings={() => {
                openSettings("general");
              }}
            />
          </div>

          <div className="workspace__content">
            {activeSection === "live" ? (
              <ChannelShelf
              preview={
                <PlayerPanel
                  player={player}
                  selectedChannel={selectedChannel}
                  guide={selectedGuide}
                  isFullscreen={isFullscreen}
                  layout="preview"
                  playerShellRef={playerShellRef}
                  playerSurfaceRef={playerSurfaceRef}
                  onStop={() => {
                    void handleStopPlayback();
                  }}
                  onReload={() => {
                    void handleReloadPlayback();
                  }}
                  onRetryNow={retryNow}
                  onToggleMute={() => {
                    void toggleMute();
                  }}
                  onSetVolume={(volume) => {
                    const nextVolume = Math.max(0, Math.min(100, Math.round(volume)));

                    setSavedVolume(nextVolume);
                    void setVolumeLevel(nextVolume);
                  }}
                  onToggleFullscreen={() => {
                    void handlePreviewWindowed();
                  }}
                  onWindowed={() => { void handlePreviewWindowed(); }}
                  onFullscreen={() => { void runLiveTransition("fullscreen"); }}
                />
              }
              hasLoadedSource={playlist !== null}
              isLoadingSource={isRestoringInitialSource}
              enabledChannelCount={enabledChannels.length}
              isFavoritesView={isFavoritesGroupActive}
              selectedGroupLabel={selectedGroupLabel}
              playlistName={playlistDisplayName}
              channels={renderedChannels}
              totalChannelCount={visibleChannels.length}
              playback={livePlayback}
              playbackGuide={playbackGuide}
              selectedChannelId={selectedChannel?.id ?? null}
              favoriteIdSet={favoriteIdSet}
              getGuideByChannelId={getGuideByChannelId}
              getProgrammesByChannelId={getProgrammesByChannelId}
              canMatchEpg={enabledEpgChannels.length > 0}
              guideNowMs={guideNowMs}
              guideWindowStartMs={guideWindowStartMs}
              guideWindowEndMs={guideWindowEndMs}
              searchQuery={searchQuery}
              scrollPositionKey={channelScrollPositionKey}
              scrollPositionRef={channelScrollPositionRef}
              guideBodyRef={channelGuideBodyRef}
              onSelectChannel={(channel) => {
                void handleSelectChannel(channel);
              }}
              onToggleFavorite={handleToggleFavorite}
              onOpenEpgMatcher={handleOpenEpgMatcher}
              onClearSearch={() => setSearchQuery("")}
              onLoadMoreChannels={handleLoadMoreVisibleChannels}
            />
            ) : null}
            {visitedVodSections.movies ? (
              <VodBrowser
                kind="movie"
                sources={readyXtreamSources}
                preferredSourceId={preferredVodSourceId}
                isActive={activeSection === "movies"}
                navigation={vodNavigationByKind.movie}
                hiddenCategoryIds={movieHiddenCategoryIds}
                positions={vodPositions}
                favorites={vodFavorites}
                history={vodHistory}
                navigationResetTick={vodNavigationResetTick.movie}
                onNavigationChange={(patch) => updateVodNavigation("movie", patch)}
                onPlay={(item, startAt) => { void handlePlayVod(item, startAt ?? null); }}
                onToggleFavorite={handleToggleVodFavorite}
                onClearHistory={handleClearVodHistory}
                onClearPosition={handleClearVodPosition}
                onEnrichCatalog={handleEnrichVodCatalog}
                onEnrichDetails={handleEnrichVodDetails}
              />
            ) : null}
            {visitedVodSections.series ? (
              <VodBrowser
                kind="series"
                sources={readyXtreamSources}
                preferredSourceId={preferredVodSourceId}
                isActive={activeSection === "series"}
                navigation={vodNavigationByKind.series}
                hiddenCategoryIds={seriesHiddenCategoryIds}
                positions={vodPositions}
                favorites={vodFavorites}
                history={vodHistory}
                navigationResetTick={vodNavigationResetTick.series}
                onNavigationChange={(patch) => updateVodNavigation("series", patch)}
                onPlay={(item, startAt) => { void handlePlayVod(item, startAt ?? null); }}
                onToggleFavorite={handleToggleVodFavorite}
                onClearHistory={handleClearVodHistory}
                onClearPosition={handleClearVodPosition}
                onEnrichCatalog={handleEnrichVodCatalog}
                onEnrichDetails={handleEnrichVodDetails}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <SettingsDrawer
        isOpen={isSettingsOpen}
        activeTab={settingsTab}
        playlist={playlist}
        playlistDisplayName={playlistDisplayName}
        channelCountByGroup={channelCountByGroup}
        enabledGroups={enabledGroups}
        hiddenGroups={hiddenGroups}
        epgSources={normalizedEpgSources}
        epgDirectoriesBySourceId={epgDirectoriesBySourceId}
        matchedEpgChannelCount={matchedEpgChannelCount}
        updatingEpgSourceIds={updatingEpgSourceIds}
        epgStatusMessage={epgStatusMessage}
        savedSources={savedSourcesList}
        activeSourceId={activeSourceId}
        collapsedSourceIds={collapsedSourceIds}
        loadingSourceId={loadingSourceId}
        isImportingFile={isImportingFile}
        sourceProgress={sourceProgress}
        notice={message}
        autoResumeMode={autoResumeMode}
        vodSources={readyXtreamSources}
        preferredVodSourceId={preferredVodSourceId}
        onClose={() => setIsSettingsOpen(false)}
        onSelectTab={setSettingsTab}
        onAutoResumeModeChange={setAutoResumeMode}
        onEnableAllGroups={handleEnableAllGroups}
        onDisableAllGroups={handleDisableAllGroups}
        onToggleGroup={handleToggleGroup}
        getHiddenVodCategoryIds={getConfiguredHiddenVodCategoryIds}
        onChangeHiddenVodCategoryIds={handleChangeHiddenVodCategoryIds}
        onAddEpgSource={handleAddEpgSource}
        onToggleEpgSourceEnabled={handleToggleEpgSourceEnabled}
        onRemoveEpgSource={handleRemoveEpgSource}
        onUpdateEpgSource={handleUpdateEpgSource}
        onApplyEpgSourceUrl={handleApplyEpgSourceUrl}
        onRefreshEpgSource={(sourceId) => {
          void handleRefreshEpgSource(sourceId);
        }}
        onRefreshEnabledEpgSources={() => {
          void handleRefreshEnabledEpgSources();
        }}
        onAddM3uProfile={handleAddM3uProfile}
        onAddXtreamProfile={handleAddXtreamProfile}
        onImportFile={(file) => {
          void handleImportFile(file);
        }}
        onCancelSourceOperation={handleCancelSourceOperation}
        onToggleSourceCollapsed={handleToggleSourceCollapsed}
        onToggleSourceEnabled={handleToggleSourceEnabled}
        onLoadSource={(sourceId) => {
          void handleLoadSavedSource(sourceId);
        }}
        onRemoveSource={(sourceId) => {
          void handleRemoveSource(sourceId);
        }}
        onUpdateSource={handleUpdateSource}
      />

      <UserGuideDrawer
        isOpen={isUserGuideOpen}
        onClose={() => setIsUserGuideOpen(false)}
        onOpenSources={() => openSettings("sources")}
        onOpenEpg={() => openSettings("epg")}
      />

      <ChannelEpgMatchDialog
        isOpen={matcherChannel !== null}
        channel={matcherChannel}
        epgChannels={enabledEpgChannels}
        currentGuide={matcherChannel ? getGuideByChannelId(matcherChannel.id) ?? null : null}
        sourceLabelsById={epgSourceLabelsById}
        onClose={() => setMatcherChannel(null)}
        onApplyMatch={handleApplyManualEpgMatch}
        onClearMatch={handleClearManualEpgMatch}
      />
    </main>
  );
}

export default App;
