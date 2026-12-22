import { resumeStartPosition, type PlaybackKind } from "./recovery.ts";

export interface MediaReloadInput {
  kind: PlaybackKind;
  position: number | null;
  duration: number | null;
  userPaused: boolean;
  completed: boolean;
  failed: boolean;
  waitingForRetry: boolean;
  idleActive: boolean;
}

export interface MediaReloadPlan {
  startAt: number | null;
  paused: boolean;
}

/**
 * Preserves the last valid playback position for the current session across
 * transient `time-pos: null` reports (such as mid-stream errors or idle
 * transitions) while still honoring every finite position, including seeks
 * back toward the start of the title.
 */
export function nextSessionPosition(
  previous: number | null,
  observed: number | null,
): number | null {
  if (typeof observed === "number" && Number.isFinite(observed)) {
    return Math.max(0, observed);
  }
  return previous;
}

/**
 * Computes the player status label when mpv's `paused-for-cache` flag toggles.
 * Ending cache wait alone never proves playback has started or unpaused.
 */
export function resolveStatusForCacheState(params: {
  buffering: boolean;
  kind: PlaybackKind | null;
  loading: boolean;
  idleActive: boolean;
  paused: boolean;
  hasError: boolean;
  currentStatus: string;
}): string {
  const { buffering, kind, loading, idleActive, paused, hasError, currentStatus } = params;
  if (buffering) {
    return hasError || idleActive ? currentStatus : "Buffering...";
  }
  if (hasError || loading || idleActive) {
    return currentStatus;
  }
  if (kind === "vod") {
    return paused ? "Paused" : "Playing";
  }
  return "Playing live stream";
}

/**
 * Decides how Reload should reopen the current Live or VOD stream:
 * - Live always reloads unpaused from the live edge.
 * - Completed VOD titles restart from the beginning and play.
 * - Failed, retrying, or idle VOD titles play again, preserving any valid resume position.
 * - Mid-title VOD reloads keep playing titles playing and intentionally paused titles paused.
 */
export function planMediaReload(input: MediaReloadInput): MediaReloadPlan {
  if (input.kind === "live") {
    return { startAt: null, paused: false };
  }
  if (input.completed) {
    return { startAt: null, paused: false };
  }
  const startAt = resumeStartPosition("vod", input.position, input.duration);
  if (input.failed || input.waitingForRetry || input.idleActive) {
    return { startAt, paused: false };
  }
  return {
    startAt,
    paused: input.userPaused,
  };
}

/**
 * Builds the `loadfile` argument list with explicit per-file pause (and optional
 * start offset) options so `keep-open=yes` EOF pauses cannot leak into a new load.
 */
export function buildLoadfileArgs(
  stream: string,
  options: { startAt: number | null; paused: boolean },
): (string | number)[] {
  const fileOptions: string[] = [];
  if (
    typeof options.startAt === "number" &&
    Number.isFinite(options.startAt) &&
    options.startAt >= 10
  ) {
    fileOptions.push(`start=${Math.floor(options.startAt)}`);
  }
  fileOptions.push(options.paused ? "pause=yes" : "pause=no");
  return [stream, "replace", -1, fileOptions.join(",")];
}
