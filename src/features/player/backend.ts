import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  command as pluginCommand,
  destroy as pluginDestroy,
  getProperty as pluginGetProperty,
  init as pluginInit,
  listenEvents as pluginListenEvents,
  observeProperties as pluginObserveProperties,
  setProperty as pluginSetProperty,
  setVideoMarginRatio as pluginSetVideoMarginRatio,
  type MpvObservableProperty,
} from "tauri-plugin-libmpv-api";
import type { VideoMarginRatio } from "./layout";
import { buildLoadfileArgs } from "./reload";

export interface RuntimeCapabilities {
  os: string;
  playerBackend: "linux-glarea" | "libmpv-plugin";
  isWayland: boolean;
}

export interface PlayerPropertyEvent {
  name: string;
  data: unknown;
}

export type PlayerLifecycleEvent =
  | { event: "start-file" }
  | { event: "file-loaded" }
  | { event: "playback-restart" }
  | { event: "end-file"; reason: string; error: number }
  | { event: "log-message"; level: string; text: string }
  | { event: "render-error"; text: string; error?: number };

export const OBSERVED_PLAYER_PROPERTIES = [
  ["volume", "double"],
  ["mute", "flag"],
  ["width", "int64", "none"],
  ["height", "int64", "none"],
  ["estimated-vf-fps", "double", "none"],
  ["container-fps", "double", "none"],
  ["paused-for-cache", "flag"],
  ["idle-active", "flag"],
  ["eof-reached", "flag"],
  ["duration", "double", "none"],
  ["time-pos", "double", "none"],
  ["pause", "flag"],
  ["track-list", "node"],
] as const satisfies ReadonlyArray<MpvObservableProperty>;

const BROWSER_CAPABILITIES: RuntimeCapabilities = {
  os: "browser",
  playerBackend: "libmpv-plugin",
  isWayland: false,
};

let runtimeCapabilitiesPromise: Promise<RuntimeCapabilities> | null = null;

export function getRuntimeCapabilities(): Promise<RuntimeCapabilities> {
  if (!isTauri()) {
    return Promise.resolve(BROWSER_CAPABILITIES);
  }
  if (!runtimeCapabilitiesPromise) {
    runtimeCapabilitiesPromise = invoke<RuntimeCapabilities>("get_runtime_capabilities").catch(
      (error) => {
        // Clear failed discovery so subsequent calls can retry instead of
        // permanently pinning a native Linux session to the Windows plugin.
        runtimeCapabilitiesPromise = null;
        throw error;
      },
    );
  }
  return runtimeCapabilitiesPromise;
}

function normalizeLifecycleEvent(raw: Record<string, unknown>): PlayerLifecycleEvent | null {
  const event = typeof raw.event === "string" ? raw.event : "";
  switch (event) {
    case "start-file":
      return { event: "start-file" };
    case "file-loaded":
      return { event: "file-loaded" };
    case "playback-restart":
      return { event: "playback-restart" };
    case "end-file":
      return {
        event: "end-file",
        reason: typeof raw.reason === "string" ? raw.reason : "unknown",
        error: typeof raw.error === "number" ? raw.error : 0,
      };
    case "log-message":
      return {
        event: "log-message",
        level: typeof raw.level === "string" ? raw.level : "",
        text: typeof raw.text === "string" ? raw.text : "",
      };
    case "render-error":
      return {
        event: "render-error",
        text: typeof raw.text === "string" ? raw.text : "OpenGL video surface failed to initialize.",
        error: typeof raw.error === "number" ? raw.error : undefined,
      };
    default:
      return null;
  }
}

async function isLinuxGlAreaBackend(): Promise<boolean> {
  const caps = await getRuntimeCapabilities();
  return caps.playerBackend === "linux-glarea";
}

export async function initPlayerBackend(initialVolume: number): Promise<RuntimeCapabilities> {
  const caps = await getRuntimeCapabilities();
  if (caps.playerBackend === "linux-glarea") {
    await invoke("linux_mpv_init", { initialVolume });
    return caps;
  }

  await pluginInit({
    initialOptions: {
      vo: "gpu-next",
      hwdec: "auto-safe",
      "keep-open": "yes",
      "force-window": "yes",
      idle: "yes",
      osc: "no",
      ytdl: "no",
      "load-scripts": "no",
      config: "no",
      "save-position-on-quit": "no",
    },
    observedProperties: OBSERVED_PLAYER_PROPERTIES,
  });
  await pluginSetProperty("volume", initialVolume);
  return caps;
}

export async function destroyPlayerBackend(): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_destroy");
    return;
  }
  await pluginDestroy();
}

export async function observePlayerProperties(
  handler: (event: PlayerPropertyEvent) => void,
): Promise<UnlistenFn> {
  if (await isLinuxGlAreaBackend()) {
    return listen<PlayerPropertyEvent>("onyx-mpv-property", (event) => {
      handler(event.payload);
    });
  }
  return pluginObserveProperties(OBSERVED_PLAYER_PROPERTIES, (event) => {
    handler({ name: event.name, data: event.data });
  });
}

export async function listenPlayerEvents(
  handler: (event: PlayerLifecycleEvent) => void,
): Promise<UnlistenFn> {
  if (await isLinuxGlAreaBackend()) {
    return listen<Record<string, unknown>>("onyx-mpv-event", (event) => {
      const normalized = normalizeLifecycleEvent(event.payload ?? {});
      if (normalized) handler(normalized);
    });
  }
  return pluginListenEvents((event) => {
    const normalized = normalizeLifecycleEvent(event as unknown as Record<string, unknown>);
    if (normalized) handler(normalized);
  });
}

export async function loadPlayerMedia(
  stream: string,
  options: { startAt: number | null; paused: boolean },
): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_load_file", {
      stream,
      startAt: options.startAt,
      paused: options.paused,
    });
    return;
  }
  await pluginCommand("loadfile", buildLoadfileArgs(stream, options));
}

export async function stopPlayerMedia(): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_stop");
    return;
  }
  await pluginCommand("stop");
}

export async function seekPlayerMedia(
  seconds: number,
  mode: "relative+exact" | "absolute+exact",
): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_seek", { seconds, mode });
    return;
  }
  await pluginCommand("seek", [seconds, mode]);
}

export async function setPlayerVolume(volume: number): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_set_volume", { volume });
    return;
  }
  await pluginSetProperty("volume", volume);
}

export async function setPlayerMute(muted: boolean): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_set_mute", { muted });
    return;
  }
  await pluginSetProperty("mute", muted);
}

export async function setPlayerPause(paused: boolean): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_set_pause", { paused });
    return;
  }
  await pluginSetProperty("pause", paused);
}

export async function setPlayerSubtitle(trackId: number | null): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_set_subtitle", { trackId });
    return;
  }
  await pluginSetProperty("sid", trackId ?? "no");
}

export async function setPlayerVideoMarginRatio(margin: VideoMarginRatio): Promise<void> {
  if (await isLinuxGlAreaBackend()) {
    await invoke("linux_mpv_set_video_margin_ratio", {
      left: margin.left,
      right: margin.right,
      top: margin.top,
      bottom: margin.bottom,
    });
    return;
  }
  await pluginSetVideoMarginRatio(margin);
}

export async function getPlayerDiagnosticProperty(
  property: string,
  format: "string" | "int64" | "double",
): Promise<unknown> {
  if (await isLinuxGlAreaBackend()) {
    return invoke<unknown>("linux_mpv_get_diagnostic_property", { property });
  }
  return pluginGetProperty(property, format as "string");
}
