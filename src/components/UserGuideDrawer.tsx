import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";

interface UserGuideDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSources: () => void;
  onOpenEpg: () => void;
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export function UserGuideDrawer({ isOpen, onClose, onOpenSources, onOpenEpg }: UserGuideDrawerProps) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const shouldRestoreFocusRef = useRef(true);

  useEffect(() => {
    if (!isOpen) return undefined;

    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    shouldRestoreFocusRef.current = true;
    const frameId = window.requestAnimationFrame(() => closeButtonRef.current?.focus());

    return () => {
      window.cancelAnimationFrame(frameId);
      if (shouldRestoreFocusRef.current) previousFocusRef.current?.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  function handleKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;

    const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? [])];
    if (focusable.length === 0) {
      event.preventDefault();
      dialogRef.current?.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function navigateToSettings(openSettings: () => void) {
    shouldRestoreFocusRef.current = false;
    openSettings();
  }

  return (
    <div className="settings-overlay" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        className="settings-drawer user-guide-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-guide-title"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="settings-drawer__header">
          <div>
            <span className="settings-drawer__eyebrow">Help</span>
            <h2 id="user-guide-title">User Guide</h2>
            <p>Load a source, browse Live TV and on-demand libraries, and add programme data.</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="settings-close"
            onClick={onClose}
            aria-label="Close user guide"
          >
            Close
          </button>
        </header>

        <div className="user-guide-content">
          <section className="guide-step-card">
            <span className="guide-step-card__number">1</span>
            <div>
              <h3>Add your source</h3>
              <p>
                Open <strong>Settings &gt; Sources</strong>. Import a local <code>.m3u</code> or <code>.m3u8</code>
                file, or add an M3U URL or Xtream profile. For a saved profile, keep it enabled and select
                <strong> Load Now</strong>.
              </p>
              <button
                type="button"
                className="control-button"
                onClick={() => navigateToSettings(onOpenSources)}
              >
                Open Sources
              </button>
            </div>
          </section>

          <section className="guide-step-card">
            <span className="guide-step-card__number">2</span>
            <div>
              <h3>Browse and play</h3>
              <p>
                Open <strong>Live TV</strong>, search across enabled channels or filter group names in the sidebar,
                select a group, then left-click a channel in the TV guide. The browsed group stays labeled above the
                guide while the mini-player panel keeps the active channel visible.
              </p>
              <p>
                Xtream sources also expose <strong>Movies</strong> and <strong>TV Shows</strong> with pinned
                <strong> Favorites</strong>, <strong>Continue Watching</strong>, and <strong>Recently Watched</strong>
                views above your provider groups. Filter group names locally in the sidebar, search within the active
                group or pinned view, star titles on posters or details, and resume directly from Continue Watching.
              </p>
            </div>
          </section>

          <section className="guide-step-card">
            <span className="guide-step-card__number">3</span>
            <div>
              <h3>Add programme data</h3>
              <p>
                Open <strong>Settings &gt; EPG</strong>, add an XMLTV URL, select <strong>Apply URL</strong>, then
                <strong> Update Now</strong>. Use a channel’s menu button (<strong>⋮</strong>) or right-click a channel
                in the guide to assign a listing manually.
              </p>
              <button
                type="button"
                className="control-button"
                onClick={() => navigateToSettings(onOpenEpg)}
              >
                Open EPG Settings
              </button>
            </div>
          </section>

          <section className="guide-reference-card">
            <h3>Useful controls</h3>
            <ul>
              <li>Double-click the mini player to open the resizable player window; use its Windowed button to do the same or Fullscreen to go straight to fullscreen. Double-click the player to switch between the window and fullscreen. Its mini-player controls fade in when playback starts, on hover, and on keyboard focus.</li>
              <li>Press <kbd>Esc</kbd> in fullscreen to drop into a resizable window; press <kbd>Esc</kbd> again to return to the guide, or use <strong>Guide</strong> in the controls.</li>
              <li>If a stream drops, the player counts down the next retry (3 s, 10 s, 30 s, 60 s) and offers <strong>Retry now</strong> to start it immediately. The card sits at the top of the video so the controls never cover it; a final failure also carries a <strong>Reload</strong> button there.</li>
              <li>Use a channel’s <strong>⋮</strong> action button or right-click a channel row to manage Favorites or assign an EPG listing.</li>
              <li>Use <strong>Filter groups</strong> in the Live TV, Movies, or TV Shows sidebar to narrow long group lists while keeping pinned views reachable.</li>
              <li>Star any movie or TV show on its poster card, right-click menu, or details page to keep it in <strong>Favorites</strong>; resume unfinished movies and series episodes directly from <strong>Continue Watching</strong>.</li>
              <li><strong>Recently Watched</strong> records titles once playback starts and includes a scoped <strong>Clear history</strong> button that preserves your Favorites and resume positions.</li>
              <li>Choose windowed, fullscreen, or mini-player automatic resume under <strong>Settings &gt; General</strong>.</li>
              <li>Movies and episodes open in the player window; move the pointer to reveal controls and single-click the video to pause or resume.</li>
              <li>Use 30-second skips, seek, detected resolution, subtitles, mute, volume, a <strong>Fullscreen</strong> switch, and one <strong>Quit</strong> action.</li>
              <li>Double-click the video to switch between the window and fullscreen; press <kbd>Esc</kbd> in fullscreen to drop to the window, and <kbd>Esc</kbd> once windowed (or <strong>Quit</strong>) stops and returns to the title.</li>
              <li>Manage visible Live TV, Movies, and TV Shows groups independently under <strong>Settings &gt; Library</strong>.</li>
              <li>Restarting Onyx still resumes the last playing Live TV channel, never VOD automatically.</li>
              <li>A stream that stalls or drops is retried a few times automatically; <strong>Reload</strong> reopens a playing title playing, keeps an intentionally paused mid-title stream paused, and restarts a completed title from the beginning.</li>
              <li><strong>Stats</strong> in the player shows codec, size, frame rate, hardware decoding, cache and recovery state, and copies a report that never includes your stream URL or credentials.</li>
              <li>Onyx remembers where a movie or episode stopped per provider: the action becomes <strong>Resume from m:ss</strong>, with <strong>Start over</strong> beside it.</li>
            </ul>
          </section>
        </div>
      </section>
    </div>
  );
}
