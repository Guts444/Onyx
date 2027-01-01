import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow, LogicalPosition, LogicalSize } from "@tauri-apps/api/window";
import { getRuntimeCapabilities } from "../player/backend";
import {
  logicalWindowReading,
  LIBRARY_WINDOW_MIN,
  VOD_WINDOWED_MIN,
  type WindowReading,
  type WindowSize,
  type WindowSnapshot,
  type WindowPoint,
} from "../player/display";

export type WindowReality = WindowReading;

/** Tile-friendly guide minimum on Linux/Hyprland so half-screen tiles stay usable. */
export const LINUX_LIBRARY_WINDOW_MIN: WindowSize = { width: 720, height: 520 };

export async function isLinuxDesktopHost(): Promise<boolean> {
  if (!isTauri()) return false;
  const caps = await getRuntimeCapabilities();
  return caps.os === "linux";
}

export async function readNativeFullscreen(): Promise<boolean> {
  if (!isTauri()) return Boolean(document.fullscreenElement);
  try {
    return await invoke<boolean>("get_native_fullscreen");
  } catch {
    return getCurrentWindow().isFullscreen();
  }
}

export async function listenNativeFullscreen(
  handler: (fullscreen: boolean) => void,
): Promise<UnlistenFn | null> {
  if (!(await isLinuxDesktopHost())) return null;
  return listen<{ fullscreen: boolean }>("onyx-window-fullscreen", (event) => {
    handler(Boolean(event.payload?.fullscreen));
  });
}

async function readCurrentWindow(): Promise<WindowReality> {
  if (!isTauri()) {
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
      x: window.screenX,
      y: window.screenY,
      maximized: false,
      monitor: { width: window.screen.width, height: window.screen.height },
      workArea: null,
    };
  }
  const appWindow = getCurrentWindow();
  const [inner, outer, position, maximized, monitor, scale] = await Promise.all([
    appWindow.innerSize(),
    appWindow.outerSize(),
    appWindow.outerPosition().catch(() => ({ x: 0, y: 0 })),
    appWindow.isMaximized().catch(() => false),
    currentMonitor().catch(() => null),
    appWindow.scaleFactor().catch(() => 1),
  ]);
  // Every window API here is physical pixels; the window code compares and
  // sets logical sizes and positions. Convert once, here.
  return logicalWindowReading({
    inner: { width: inner.width, height: inner.height },
    outer: { width: outer.width, height: outer.height },
    position: { x: position.x, y: position.y },
    monitor: monitor ? { width: monitor.size.width, height: monitor.size.height } : null,
    workArea: monitor
      ? {
          x: monitor.workArea.position.x,
          y: monitor.workArea.position.y,
          width: monitor.workArea.size.width,
          height: monitor.workArea.size.height,
        }
      : null,
    reportedMaximized: maximized,
    scaleFactor: scale,
  });
}

/** The window as it is now, after `enterWindowed` has applied its minimum. */
export async function captureWindowSnapshot(): Promise<WindowReality> {
  return readCurrentWindow();
}

export async function setVodWindowedMinimum(): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().setMinSize(
    new LogicalSize(VOD_WINDOWED_MIN.width, VOD_WINDOWED_MIN.height),
  );
}

export async function setLibraryWindowMinimum(): Promise<void> {
  if (!isTauri()) return;
  const min = (await isLinuxDesktopHost()) ? LINUX_LIBRARY_WINDOW_MIN : LIBRARY_WINDOW_MIN;
  await getCurrentWindow().setMinSize(new LogicalSize(min.width, min.height));
}

export async function maximizeWindow(): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().maximize();
}

export async function setWindowSize(size: WindowSize): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().setSize(new LogicalSize(size.width, size.height));
}

export async function setWindowPosition(position: WindowPoint): Promise<void> {
  if (!isTauri()) return;
  if (await isLinuxDesktopHost()) return;
  await getCurrentWindow().setPosition(new LogicalPosition(position.x, position.y));
}

/**
 * Entering windowed mode must not leave the window un-maximized: changing the
 * minimum does that on Windows (measured), so restore the maximized state when
 * the window had it. On Linux/Hyprland, calling maximize toggles compositor
 * monocle mode unexpectedly, so skip the Windows workaround there.
 */
export async function applyVodWindowedWindow(snapshot: WindowSnapshot): Promise<void> {
  await setVodWindowedMinimum();
  if (snapshot.maximized && !(await isLinuxDesktopHost())) {
    await maximizeWindow();
  }
}

export async function leaveVodWindow(): Promise<void> {
  await setLibraryWindowMinimum();
}
