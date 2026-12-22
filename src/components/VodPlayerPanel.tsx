import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import type { VodPlaybackItem } from "../domain/vod";
import type { VodDisplay } from "../features/player/display";
import type { MpvPlayerState } from "../features/player/mpv";
import { RecoveryNotice } from "./RecoveryNotice";

interface VodPlayerPanelProps {
  player: MpvPlayerState;
  media: VodPlaybackItem;
  isFullscreen: boolean;
  display: VodDisplay;
  playerShellRef: RefObject<HTMLDivElement | null>;
  playerSurfaceRef: RefObject<HTMLDivElement | null>;
  onTogglePause: () => void;
  onSeekRelative: (seconds: number) => void;
  onSeekAbsolute: (seconds: number) => void;
  onSelectSubtitle: (trackId: number | null) => void;
  onToggleMute: () => void;
  onSetVolume: (volume: number) => void;
  onToggleDisplay: () => void;
  onQuit: () => void;
  onReload: () => void;
  /** Skip the current recovery wait and start that attempt. */
  onRetryNow?: () => void;
  onToggleDiagnostics: () => void;
}

function formatTime(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "--:--";
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
    : `${minutes}:${String(remaining).padStart(2, "0")}`;
}

export function VodPlayerPanel({
  player,
  media,
  isFullscreen,
  display,
  playerShellRef,
  playerSurfaceRef,
  onTogglePause,
  onSeekRelative,
  onSeekAbsolute,
  onSelectSubtitle,
  onToggleMute,
  onSetVolume,
  onToggleDisplay,
  onQuit,
  onReload,
  onRetryNow,
  onToggleDiagnostics,
}: VodPlayerPanelProps) {
  const [chromeVisible, setChromeVisible] = useState(true);
  const [compact, setCompact] = useState(false);
  const hideTimerRef = useRef<number | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const isAwaitingCurrentMedia = player.mediaId !== media.id;
  const effectivePosition = isAwaitingCurrentMedia ? null : player.position;
  const position = effectivePosition ?? 0;
  // The longest duration seen, not the raw value: a truncated read would make
  // the bar jump to the end and the slider clamp inside the file.
  const duration = isAwaitingCurrentMedia
    ? (media.durationSecs ?? 0)
    : (player.longestDuration ?? player.duration ?? media.durationSecs ?? 0);
  const effectiveError = isAwaitingCurrentMedia ? null : player.error;
  const effectiveStatus = isAwaitingCurrentMedia ? `Loading ${media.title}...` : player.status;
  const effectivePaused = isAwaitingCurrentMedia ? false : player.paused;
  const effectiveRecovery = isAwaitingCurrentMedia
    ? { ...player.recovery, phase: "loading" as const, retryAt: null, message: null, lastError: null }
    : player.recovery;
  const selectedSubtitle = isAwaitingCurrentMedia
    ? "off"
    : (player.subtitleTracks.find((track) => track.selected)?.id ?? "off");
  const showStatus = isAwaitingCurrentMedia || player.loading || player.buffering || effectiveError !== null
    || player.idleActive || effectiveRecovery.phase === "waiting" || effectiveRecovery.phase === "failed";
  // Chrome that disappears while the user is reading an error or a paused frame
  // is a way to hide the controls exactly when they are needed.
  const stickyChrome = effectivePaused || showStatus || effectiveRecovery.phase === "waiting"
    || effectiveRecovery.phase === "failed";
  const resolution = !isAwaitingCurrentMedia && player.videoWidth && player.videoHeight
    ? `${player.videoWidth} × ${player.videoHeight}`
    : null;

  function clearHideTimer() {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  }

  function revealChrome(scheduleHide = true) {
    clearHideTimer();
    setChromeVisible(true);
    if (scheduleHide && !stickyChrome) {
      hideTimerRef.current = window.setTimeout(() => setChromeVisible(false), 3000);
    }
  }

  useEffect(() => {
    if (!stickyChrome) return;
    clearHideTimer();
    setChromeVisible(true);
  }, [stickyChrome]);

  useEffect(() => {
    revealChrome();
    return () => {
      clearHideTimer();
      if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
    };
  }, [media.id]);

  useEffect(() => {
    const element = shellRef.current;
    if (!element || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setCompact(rect.width < 720 || rect.height < 420);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function cancelPendingSurfaceClick() {
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  }

  function handleSurfaceClick(event: MouseEvent<HTMLDivElement>) {
    if (event.detail > 1) return;
    revealChrome();
    cancelPendingSurfaceClick();
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      onTogglePause();
    }, 220);
  }

  function handleSurfaceDoubleClick(event: MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    cancelPendingSurfaceClick();
    onToggleDisplay();
  }

  return (
    <section
      ref={(node) => {
        const element = node as HTMLDivElement | null;
        shellRef.current = element;
        playerShellRef.current = element;
      }}
      className={`panel player-shell vod-player vod-player--${display} ${
        isFullscreen ? "player-shell--fullscreen" : ""
      } ${compact ? "vod-player--compact" : ""}`}
    >
      <div
        ref={playerSurfaceRef}
        className={`player-surface ${chromeVisible ? "" : "player-surface--chrome-hidden"}`}
        onMouseMove={() => revealChrome()}
        onClick={handleSurfaceClick}
        onDoubleClick={handleSurfaceDoubleClick}
      >
        {showStatus ? (
          <div
            className="player-status-card player-status-card--preview"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <span className={`status-pill ${effectiveError ? "status-pill--error" : "status-pill--info"}`}>
              {effectiveStatus}
            </span>
            <div className="player-status-card__copy">
              <h2>{media.title}</h2>
              {effectiveRecovery.phase === "waiting" && effectiveRecovery.retryAt !== null ? (
                <RecoveryNotice
                  recovery={effectiveRecovery}
                  onRetryNow={
                    onRetryNow
                      ? () => {
                          cancelPendingSurfaceClick();
                          onRetryNow();
                        }
                      : undefined
                  }
                />
              ) : effectiveRecovery.phase === "failed" ? (
                <div className="recovery-notice">
                  <span>{effectiveRecovery.message ?? effectiveError ?? "The stream stopped and could not be reconnected."}</span>
                  <button
                    type="button"
                    className="control-button recovery-notice__action"
                    onClick={() => {
                      cancelPendingSurfaceClick();
                      onReload();
                    }}
                  >
                    Reload
                  </button>
                </div>
              ) : (
                <p>{effectiveError ?? media.plot ?? "Preparing video playback."}</p>
              )}
            </div>
          </div>
        ) : null}

        <div
          className="vod-player__chrome"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onFocusCapture={() => revealChrome(false)}
          onBlurCapture={() => revealChrome()}
        >
          <div className="vod-player__title">
            <strong>{media.title}</strong>
            {media.season !== null && media.episode !== null ? (
              <span>Season {media.season}, Episode {media.episode}</span>
            ) : null}
            {resolution ? <span className="vod-player__resolution">{resolution}</span> : null}
          </div>

          <div className="vod-player__timeline">
            <span>{formatTime(effectivePosition)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              step={1}
              value={Math.min(position, Math.max(1, duration))}
              onChange={(event) => onSeekAbsolute(Number(event.currentTarget.value))}
              disabled={duration <= 0}
              aria-label="Playback position"
            />
            <span>{formatTime(duration)}</span>
          </div>

          <div className="vod-player__controls">
            <button type="button" className="control-button" onClick={() => onSeekRelative(-30)}>
              −30s
            </button>
            <button type="button" className="control-button control-button--primary" onClick={onTogglePause}>
              {effectivePaused ? "Resume" : "Pause"}
            </button>
            <button type="button" className="control-button" onClick={() => onSeekRelative(30)}>
              +30s
            </button>
            <button type="button" className="control-button" onClick={onToggleMute}>
              {player.muted ? "Unmute" : "Mute"}
            </button>
            <label className="vod-player__subtitle-control">
              <span>Subtitles</span>
              <select
                value={selectedSubtitle}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  onSelectSubtitle(value === "off" ? null : Number(value));
                }}
              >
                <option value="off">Off</option>
                {player.subtitleTracks.map((track) => (
                  <option key={track.id} value={track.id}>{track.label}</option>
                ))}
              </select>
            </label>
            <label className="volume-control vod-player__volume">
              <span>Volume</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(player.volume)}
                onChange={(event) => onSetVolume(Number(event.currentTarget.value))}
              />
            </label>
            <button
              type="button"
              className="control-button"
              onClick={() => {
                cancelPendingSurfaceClick();
                onReload();
              }}
            >
              Reload
            </button>
            <button type="button" className="control-button" onClick={onToggleDiagnostics}>
              Stats
            </button>
            <button type="button" className="control-button" onClick={onToggleDisplay}>
              {display === "fullscreen" ? "Windowed" : "Fullscreen"}
            </button>
            <button type="button" className="control-button" onClick={onQuit}>Quit</button>
          </div>
        </div>
      </div>
    </section>
  );
}
