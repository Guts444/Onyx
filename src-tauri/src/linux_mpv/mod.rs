mod ffi;

use std::{
    cell::RefCell,
    ffi::{c_int, c_void, CStr, CString},
    path::Path,
    ptr,
    rc::Rc,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
};

use gdk::prelude::*;
use gtk::prelude::*;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::sync::oneshot;

use ffi::{
    check_mpv, end_file_reason_name, get_gl_proc_address, glClear, glClearColor, glGetIntegerv,
    gl_loader_ctx, mpv_client_api_version, mpv_create, mpv_error_message, mpv_initialize,
    mpv_observe_property, mpv_property_data_to_json, mpv_render_context_create,
    mpv_render_context_free, mpv_render_context_render, mpv_render_context_set_update_callback,
    mpv_request_log_messages, mpv_terminate_destroy, mpv_wait_event, mpv_wakeup,
    native_display_info, read_property_json, run_mpv_command, set_option, set_property_double,
    set_property_flag, set_property_int64, set_property_string, MpvEventEndFile,
    MpvEventLogMessage, MpvEventProperty, MpvHandle, MpvHandlePtr, MpvOpenglFbo,
    MpvOpenglInitParams, MpvRenderContext, MpvRenderParam, GL_COLOR_BUFFER_BIT,
    GL_FRAMEBUFFER_BINDING, MPV_EVENT_END_FILE, MPV_EVENT_FILE_LOADED, MPV_EVENT_LOG_MESSAGE,
    MPV_EVENT_NONE, MPV_EVENT_PLAYBACK_RESTART, MPV_EVENT_PROPERTY_CHANGE,
    MPV_EVENT_QUEUE_OVERFLOW, MPV_EVENT_SHUTDOWN, MPV_EVENT_START_FILE, MPV_FORMAT_DOUBLE,
    MPV_FORMAT_FLAG, MPV_FORMAT_INT64, MPV_FORMAT_NODE, MPV_FORMAT_STRING, MPV_MIN_API_VERSION,
    MPV_RENDER_PARAM_ADVANCED_CONTROL, MPV_RENDER_PARAM_API_TYPE,
    MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, MPV_RENDER_PARAM_FLIP_Y, MPV_RENDER_PARAM_INVALID,
    MPV_RENDER_PARAM_OPENGL_FBO, MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,
};

const MAX_STREAM_TARGET_BYTES: usize = 8192;
const DEFAULT_VOLUME: f64 = 72.0;

const OBSERVED_PROPERTIES: &[(&str, c_int)] = &[
    ("volume", MPV_FORMAT_DOUBLE),
    ("mute", MPV_FORMAT_FLAG),
    ("width", MPV_FORMAT_INT64),
    ("height", MPV_FORMAT_INT64),
    ("estimated-vf-fps", MPV_FORMAT_DOUBLE),
    ("container-fps", MPV_FORMAT_DOUBLE),
    ("paused-for-cache", MPV_FORMAT_FLAG),
    ("idle-active", MPV_FORMAT_FLAG),
    ("eof-reached", MPV_FORMAT_FLAG),
    ("duration", MPV_FORMAT_DOUBLE),
    ("time-pos", MPV_FORMAT_DOUBLE),
    ("pause", MPV_FORMAT_FLAG),
    ("track-list", MPV_FORMAT_NODE),
];

const OVERFLOW_RESYNC_PROPERTIES: &[(&str, c_int)] = &[
    ("idle-active", MPV_FORMAT_FLAG),
    ("pause", MPV_FORMAT_FLAG),
    ("eof-reached", MPV_FORMAT_FLAG),
    ("paused-for-cache", MPV_FORMAT_FLAG),
    ("time-pos", MPV_FORMAT_DOUBLE),
    ("duration", MPV_FORMAT_DOUBLE),
    ("track-list", MPV_FORMAT_NODE),
];

struct RenderContextPtr(*mut MpvRenderContext);

struct RenderWakeContext {
    area: glib::SendWeakRef<gtk::GLArea>,
    redraw_pending: Arc<AtomicBool>,
    shutting_down: Arc<AtomicBool>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MpvPropertyPayload {
    name: String,
    data: Value,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MpvEventPayload {
    event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    level: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FullscreenEventPayload {
    fullscreen: bool,
}

#[derive(Clone, Debug)]
enum BackendStatus {
    Pending,
    Ready,
    Failed(String),
    ShuttingDown,
}

enum WorkerCommand {
    Init {
        initial_volume: f64,
        app: AppHandle,
        reply: oneshot::Sender<Result<(), String>>,
    },
    Destroy {
        reply: oneshot::Sender<Result<(), String>>,
    },
    LoadFile {
        stream: String,
        start_at: Option<f64>,
        paused: bool,
        reply: oneshot::Sender<Result<(), String>>,
    },
    Stop {
        reply: oneshot::Sender<Result<(), String>>,
    },
    Seek {
        seconds: f64,
        mode: String,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetVolume {
        volume: f64,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetMute {
        muted: bool,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetPause {
        paused: bool,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetSubtitle {
        track_id: Option<i64>,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetVideoMarginRatio {
        left: f64,
        right: f64,
        top: f64,
        bottom: f64,
        reply: oneshot::Sender<Result<(), String>>,
    },
    GetDiagnosticProperty {
        property: String,
        reply: oneshot::Sender<Result<Value, String>>,
    },
    Shutdown,
}

struct LinuxMpvInner {
    handle: Mutex<Option<MpvHandlePtr>>,
    command_tx: Mutex<Option<mpsc::Sender<WorkerCommand>>>,
    command_thread: Mutex<Option<JoinHandle<()>>>,
    event_thread: Mutex<Option<JoinHandle<()>>>,
    gl_area: Mutex<Option<glib::SendWeakRef<gtk::GLArea>>>,
    status: Mutex<BackendStatus>,
    shutting_down: Arc<AtomicBool>,
    redraw_pending: Arc<AtomicBool>,
    video_active: Arc<AtomicBool>,
    fullscreen: Arc<AtomicBool>,
}

#[derive(Clone)]
pub struct LinuxMpvState {
    inner: Arc<LinuxMpvInner>,
}

impl Default for LinuxMpvState {
    fn default() -> Self {
        Self {
            inner: Arc::new(LinuxMpvInner {
                handle: Mutex::new(None),
                command_tx: Mutex::new(None),
                command_thread: Mutex::new(None),
                event_thread: Mutex::new(None),
                gl_area: Mutex::new(None),
                status: Mutex::new(BackendStatus::Pending),
                shutting_down: Arc::new(AtomicBool::new(false)),
                redraw_pending: Arc::new(AtomicBool::new(false)),
                video_active: Arc::new(AtomicBool::new(false)),
                fullscreen: Arc::new(AtomicBool::new(false)),
            }),
        }
    }
}

impl LinuxMpvState {
    pub fn is_fullscreen(&self) -> bool {
        self.inner.fullscreen.load(Ordering::SeqCst)
    }

    fn request_redraw(&self) {
        if self.inner.shutting_down.load(Ordering::Acquire) {
            return;
        }
        let area_weak = self
            .inner
            .gl_area
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();
        let Some(area_weak) = area_weak else {
            return;
        };
        if self
            .inner
            .redraw_pending
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
        {
            let redraw_pending = self.inner.redraw_pending.clone();
            let shutting_down = self.inner.shutting_down.clone();
            glib::idle_add_once(move || {
                redraw_pending.store(false, Ordering::Release);
                if shutting_down.load(Ordering::Acquire) {
                    return;
                }
                if let Some(area) = area_weak.upgrade() {
                    if area.is_realized() {
                        area.queue_render();
                    }
                }
            });
        }
    }

    fn set_video_active(&self, active: bool) {
        self.inner.video_active.store(active, Ordering::Release);
        self.request_redraw();
    }

    fn set_status(&self, next: BackendStatus) {
        let mut guard = self
            .inner
            .status
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = next;
    }

    fn check_operational(&self) -> Result<(), String> {
        let guard = self
            .inner
            .status
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        match &*guard {
            BackendStatus::Ready | BackendStatus::Pending => Ok(()),
            BackendStatus::Failed(reason) => Err(reason.clone()),
            BackendStatus::ShuttingDown => {
                Err("Native libmpv player is shutting down.".to_string())
            }
        }
    }

    async fn send_command<T>(
        &self,
        make: impl FnOnce(oneshot::Sender<Result<T, String>>) -> WorkerCommand,
    ) -> Result<T, String> {
        self.check_operational()?;
        let sender = {
            let guard = self
                .inner
                .command_tx
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.clone()
        }
        .ok_or_else(|| "Native libmpv player is not initialized.".to_string())?;

        let (tx, rx) = oneshot::channel();
        sender
            .send(make(tx))
            .map_err(|_| "Native libmpv command worker stopped.".to_string())?;
        rx.await
            .map_err(|_| "Native libmpv command worker dropped the response.".to_string())?
    }
}

fn diagnostic_property_format(property: &str) -> Option<c_int> {
    match property {
        "mpv-version" | "video-codec" | "audio-codec" | "hwdec-current" => Some(MPV_FORMAT_STRING),
        "video-params/w"
        | "video-params/h"
        | "cache-speed"
        | "cache-buffering-state"
        | "frame-drop-count"
        | "decoder-frame-drop-count" => Some(MPV_FORMAT_INT64),
        "estimated-vf-fps" | "demuxer-cache-time" => Some(MPV_FORMAT_DOUBLE),
        _ => None,
    }
}

pub(crate) fn validate_stream_target(stream: &str) -> Result<String, String> {
    let trimmed = stream.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_STREAM_TARGET_BYTES {
        return Err("The stream target is not valid.".to_string());
    }
    if trimmed.bytes().any(|byte| byte < 0x20 || byte == 0x7f) {
        return Err("The stream target contains unsupported characters.".to_string());
    }

    if let Ok(parsed) = reqwest::Url::parse(trimmed) {
        return match parsed.scheme() {
            "http" | "https" | "rtsp" | "rtmp" | "rtmps" | "udp" | "tcp" | "rtp" | "mms"
            | "mmsh" | "srt" => Ok(trimmed.to_string()),
            "file" => {
                let path = parsed
                    .to_file_path()
                    .map_err(|_| "The local file URL is not valid.".to_string())?;
                if path.is_absolute() && path.is_file() {
                    Ok(path.to_string_lossy().into_owned())
                } else {
                    Err("The local file URL does not point to an existing file.".to_string())
                }
            }
            _ => Err("Unsupported stream protocol.".to_string()),
        };
    }

    let path = Path::new(trimmed);
    if path.is_absolute() && path.is_file() {
        return Ok(trimmed.to_string());
    }

    Err("The stream URL or local file path is not valid.".to_string())
}

fn build_loadfile_options(start_at: Option<f64>, paused: bool) -> String {
    let mut parts = Vec::with_capacity(2);
    if let Some(seconds) = start_at {
        if seconds.is_finite() && seconds >= 10.0 {
            parts.push(format!("start={}", seconds.floor() as i64));
        }
    }
    parts.push(if paused {
        "pause=yes".to_string()
    } else {
        "pause=no".to_string()
    });
    parts.join(",")
}

unsafe extern "C" fn on_mpv_render_update(cb_ctx: *mut c_void) {
    if cb_ctx.is_null() {
        return;
    }
    let wake = &*(cb_ctx as *const RenderWakeContext);
    if wake.shutting_down.load(Ordering::Acquire) {
        return;
    }
    if wake
        .redraw_pending
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_ok()
    {
        let area_weak = wake.area.clone();
        let redraw_pending = wake.redraw_pending.clone();
        let shutting_down = wake.shutting_down.clone();
        glib::idle_add_once(move || {
            redraw_pending.store(false, Ordering::Release);
            if shutting_down.load(Ordering::Acquire) {
                return;
            }
            if let Some(area) = area_weak.upgrade() {
                if area.is_realized() {
                    area.queue_render();
                }
            }
        });
    }
}

fn run_command_worker(
    handle: MpvHandlePtr,
    state: LinuxMpvState,
    rx: mpsc::Receiver<WorkerCommand>,
) {
    while let Ok(command) = rx.recv() {
        match command {
            WorkerCommand::Init {
                initial_volume,
                app,
                reply,
            } => {
                let volume = if initial_volume.is_finite() {
                    initial_volume.clamp(0.0, 100.0).round()
                } else {
                    DEFAULT_VOLUME
                };
                let result = set_property_double(handle.0, "volume", volume).map(|()| {
                    for (name, format) in OBSERVED_PROPERTIES {
                        if let Ok(data) = read_property_json(handle.0, name, *format) {
                            let _ = app.emit_to(
                                "main",
                                "onyx-mpv-property",
                                MpvPropertyPayload {
                                    name: (*name).to_string(),
                                    data,
                                },
                            );
                        }
                    }
                });
                let _ = reply.send(result);
            }
            WorkerCommand::Destroy { reply } => {
                state.set_video_active(false);
                let _ = run_mpv_command(handle.0, &["stop"]);
                let _ = reply.send(Ok(()));
            }
            WorkerCommand::LoadFile {
                stream,
                start_at,
                paused,
                reply,
            } => {
                state.set_video_active(false);
                let result = validate_stream_target(&stream).and_then(|validated| {
                    let options = build_loadfile_options(start_at, paused);
                    run_mpv_command(
                        handle.0,
                        &["loadfile", &validated, "replace", "-1", &options],
                    )
                });
                let _ = reply.send(result);
            }
            WorkerCommand::Stop { reply } => {
                state.set_video_active(false);
                let _ = reply.send(run_mpv_command(handle.0, &["stop"]));
            }
            WorkerCommand::Seek {
                seconds,
                mode,
                reply,
            } => {
                let result = if !seconds.is_finite() {
                    Err("Seek position must be finite.".to_string())
                } else {
                    match mode.as_str() {
                        "relative+exact" | "absolute+exact" => {
                            let target = format!("{seconds:.3}");
                            run_mpv_command(handle.0, &["seek", &target, mode.as_str()])
                        }
                        _ => Err("Unsupported seek mode.".to_string()),
                    }
                };
                let _ = reply.send(result);
            }
            WorkerCommand::SetVolume { volume, reply } => {
                let result = if !volume.is_finite() {
                    Err("Volume must be finite.".to_string())
                } else {
                    set_property_double(handle.0, "volume", volume.clamp(0.0, 100.0).round())
                };
                let _ = reply.send(result);
            }
            WorkerCommand::SetMute { muted, reply } => {
                let _ = reply.send(set_property_flag(handle.0, "mute", muted));
            }
            WorkerCommand::SetPause { paused, reply } => {
                let _ = reply.send(set_property_flag(handle.0, "pause", paused));
            }
            WorkerCommand::SetSubtitle { track_id, reply } => {
                let result = match track_id {
                    Some(id) if id >= 0 => set_property_int64(handle.0, "sid", id),
                    Some(_) => Err("Subtitle track id must be non-negative.".to_string()),
                    None => set_property_string(handle.0, "sid", "no"),
                };
                let _ = reply.send(result);
            }
            WorkerCommand::SetVideoMarginRatio {
                left,
                right,
                top,
                bottom,
                reply,
            } => {
                let result = if !left.is_finite()
                    || !right.is_finite()
                    || !top.is_finite()
                    || !bottom.is_finite()
                {
                    Err("Video margin ratios must be finite.".to_string())
                } else {
                    set_property_double(handle.0, "video-margin-ratio-left", left.clamp(0.0, 1.0))
                        .and_then(|()| {
                            set_property_double(
                                handle.0,
                                "video-margin-ratio-right",
                                right.clamp(0.0, 1.0),
                            )
                        })
                        .and_then(|()| {
                            set_property_double(
                                handle.0,
                                "video-margin-ratio-top",
                                top.clamp(0.0, 1.0),
                            )
                        })
                        .and_then(|()| {
                            set_property_double(
                                handle.0,
                                "video-margin-ratio-bottom",
                                bottom.clamp(0.0, 1.0),
                            )
                        })
                };
                if result.is_ok() && state.inner.video_active.load(Ordering::Acquire) {
                    state.request_redraw();
                }
                let _ = reply.send(result);
            }
            WorkerCommand::GetDiagnosticProperty { property, reply } => {
                let result = match diagnostic_property_format(&property) {
                    Some(format) => read_property_json(handle.0, &property, format),
                    None => Err("Unsupported diagnostic property.".to_string()),
                };
                let _ = reply.send(result);
            }
            WorkerCommand::Shutdown => break,
        }
    }
}

fn run_event_loop(handle: MpvHandlePtr, app: AppHandle, state: LinuxMpvState) {
    let shutting_down = state.inner.shutting_down.clone();
    loop {
        if shutting_down.load(Ordering::Acquire) {
            break;
        }
        let event_ptr = unsafe { mpv_wait_event(handle.0, -1.0) };
        if event_ptr.is_null() {
            continue;
        }
        if shutting_down.load(Ordering::Acquire) {
            break;
        }
        let event = unsafe { &*event_ptr };
        match event.event_id {
            MPV_EVENT_NONE => {}
            MPV_EVENT_SHUTDOWN => break,
            MPV_EVENT_LOG_MESSAGE => {
                if event.data.is_null() {
                    continue;
                }
                let msg = unsafe { &*(event.data as *const MpvEventLogMessage) };
                if msg.level.is_null() || msg.text.is_null() {
                    continue;
                }
                let level = unsafe { CStr::from_ptr(msg.level).to_string_lossy().into_owned() };
                let text = unsafe { CStr::from_ptr(msg.text).to_string_lossy().into_owned() };
                let _ = app.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "log-message".to_string(),
                        reason: None,
                        error: None,
                        level: Some(level),
                        text: Some(text),
                    },
                );
            }
            MPV_EVENT_PROPERTY_CHANGE => {
                if event.data.is_null() {
                    continue;
                }
                let prop = unsafe { &*(event.data as *const MpvEventProperty) };
                if prop.name.is_null() {
                    continue;
                }
                let name = unsafe { CStr::from_ptr(prop.name).to_string_lossy().into_owned() };
                let data = unsafe { mpv_property_data_to_json(prop.format, prop.data) };
                if name == "idle-active" && data == Value::Bool(true) {
                    state.set_video_active(false);
                }
                let _ = app.emit_to(
                    "main",
                    "onyx-mpv-property",
                    MpvPropertyPayload { name, data },
                );
            }
            MPV_EVENT_START_FILE => {
                let _ = app.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "start-file".to_string(),
                        reason: None,
                        error: None,
                        level: None,
                        text: None,
                    },
                );
            }
            MPV_EVENT_FILE_LOADED => {
                let _ = app.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "file-loaded".to_string(),
                        reason: None,
                        error: None,
                        level: None,
                        text: None,
                    },
                );
            }
            MPV_EVENT_PLAYBACK_RESTART => {
                state.set_video_active(true);
                let _ = app.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "playback-restart".to_string(),
                        reason: None,
                        error: None,
                        level: None,
                        text: None,
                    },
                );
            }
            MPV_EVENT_END_FILE => {
                let (reason, error_code) = if event.data.is_null() {
                    ("unknown".to_string(), 0)
                } else {
                    let end_file = unsafe { &*(event.data as *const MpvEventEndFile) };
                    (
                        end_file_reason_name(end_file.reason).to_string(),
                        end_file.error,
                    )
                };
                let _ = app.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "end-file".to_string(),
                        reason: Some(reason),
                        error: Some(error_code),
                        level: None,
                        text: None,
                    },
                );
            }
            MPV_EVENT_QUEUE_OVERFLOW => {
                for (name, format) in OVERFLOW_RESYNC_PROPERTIES {
                    if let Ok(data) = read_property_json(handle.0, name, *format) {
                        let _ = app.emit_to(
                            "main",
                            "onyx-mpv-property",
                            MpvPropertyPayload {
                                name: (*name).to_string(),
                                data,
                            },
                        );
                    }
                }
            }
            _ => {}
        }
    }
}

struct OwnedMpvInit {
    handle: Option<*mut MpvHandle>,
}

impl Drop for OwnedMpvInit {
    fn drop(&mut self) {
        if let Some(handle) = self.handle.take() {
            unsafe { mpv_terminate_destroy(handle) };
        }
    }
}

fn initialize_mpv_instance(app: &AppHandle, state: &LinuxMpvState) -> Result<MpvHandlePtr, String> {
    // GTK initializes LC_NUMERIC from the user's environment (for example
    // pt_BR.UTF-8 or de_DE.UTF-8), which makes mpv_initialize fail unless
    // LC_NUMERIC is reset to "C" before libmpv starts.
    unsafe {
        libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
    }

    let api_version = unsafe { mpv_client_api_version() };
    if api_version < MPV_MIN_API_VERSION {
        let major = api_version >> 16;
        let minor = api_version & 0xFFFF;
        return Err(format!(
            "System libmpv API {major}.{minor} is too old; mpv 0.38.0 (libmpv 2.3) or newer is required."
        ));
    }

    let raw_handle = unsafe { mpv_create() };
    if raw_handle.is_null() {
        return Err("Could not create libmpv instance.".to_string());
    }
    let mut guard = OwnedMpvInit {
        handle: Some(raw_handle),
    };

    set_option(raw_handle, "vo", "libmpv")?;
    set_option(raw_handle, "hwdec", "auto-safe")?;
    set_option(raw_handle, "keep-open", "yes")?;
    set_option(raw_handle, "idle", "yes")?;
    set_option(raw_handle, "osc", "no")?;
    set_option(raw_handle, "ytdl", "no")?;
    set_option(raw_handle, "load-scripts", "no")?;
    set_option(raw_handle, "config", "no")?;
    set_option(raw_handle, "save-position-on-quit", "no")?;

    let rc = unsafe { mpv_initialize(raw_handle) };
    check_mpv(rc, "Could not initialize libmpv")?;

    let _ = unsafe { mpv_request_log_messages(raw_handle, c"error".as_ptr()) };

    for (index, (name, format)) in OBSERVED_PROPERTIES.iter().enumerate() {
        let c_name = CString::new(*name).map_err(|_| format!("Invalid property '{name}'."))?;
        let rc = unsafe {
            mpv_observe_property(raw_handle, (index + 1) as u64, c_name.as_ptr(), *format)
        };
        check_mpv(rc, &format!("Could not observe '{name}'"))?;
    }

    let handle_ptr = MpvHandlePtr(raw_handle);
    let (cmd_tx, cmd_rx) = mpsc::channel::<WorkerCommand>();
    let state_for_worker = state.clone();
    let command_thread = thread::Builder::new()
        .name("onyx-mpv-worker".to_string())
        .spawn(move || run_command_worker(handle_ptr, state_for_worker, cmd_rx))
        .map_err(|error| format!("Could not start the libmpv command worker: {error}"))?;

    let app_handle = app.clone();
    let state_for_events = state.clone();
    let event_thread = match thread::Builder::new()
        .name("onyx-mpv-events".to_string())
        .spawn(move || run_event_loop(handle_ptr, app_handle, state_for_events))
    {
        Ok(thread) => thread,
        Err(error) => {
            let _ = cmd_tx.send(WorkerCommand::Shutdown);
            let _ = command_thread.join();
            return Err(format!("Could not start the libmpv event thread: {error}"));
        }
    };

    // Publish only after every initialization step has succeeded.
    guard.handle.take();
    *state
        .inner
        .handle
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(handle_ptr);
    *state
        .inner
        .command_tx
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(cmd_tx);
    *state
        .inner
        .command_thread
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(command_thread);
    *state
        .inner
        .event_thread
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(event_thread);

    Ok(handle_ptr)
}

fn teardown_mpv_instance(state: &LinuxMpvState) {
    state.inner.shutting_down.store(true, Ordering::SeqCst);
    state.set_status(BackendStatus::ShuttingDown);

    if let Some(tx) = state
        .inner
        .command_tx
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take()
    {
        let _ = tx.send(WorkerCommand::Shutdown);
    }
    if let Some(join_handle) = state
        .inner
        .command_thread
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take()
    {
        let _ = join_handle.join();
    }

    let handle = state
        .inner
        .handle
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take();
    if let Some(handle_ptr) = handle {
        unsafe { mpv_wakeup(handle_ptr.0) };
        if let Some(join_handle) = state
            .inner
            .event_thread
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take()
        {
            let _ = join_handle.join();
        }
        unsafe { mpv_terminate_destroy(handle_ptr.0) };
    }
}

/// Replaces Tauri's `default_vbox` inside `gtk_window` with a top-level
/// `GtkOverlay(GtkGLArea, WebKitWebView)` so `webview.parent().parent()` stays
/// `GtkApplicationWindow` (preserving `tauri-runtime-wry`'s resize/click
/// handler invariant), keeps keyboard focus on the WebView, owns
/// `mpv_render_context` strictly on the GTK main thread, and tracks real
/// compositor fullscreen state via GTK's `window-state-event`.
pub fn attach_to_main_window(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let state = app.state::<LinuxMpvState>().inner().clone();

    let gtk_window = window
        .gtk_window()
        .map_err(|error| format!("Could not access the Linux GTK window: {error}"))?;
    let vbox = window
        .default_vbox()
        .map_err(|error| format!("Could not access the Linux GTK container: {error}"))?;

    // Validate the WebKitWebView exists before allocating any libmpv resources.
    let webview_widget = vbox
        .children()
        .into_iter()
        .find(|child| child.type_().name() == "WebKitWebView")
        .ok_or_else(|| "Could not locate the WebKitGTK webview widget.".to_string())?;

    let fullscreen_flag = state.inner.fullscreen.clone();
    let app_for_fs = app.clone();
    gtk_window.connect_window_state_event(move |_, event| {
        let is_fs = event
            .new_window_state()
            .contains(gdk::WindowState::FULLSCREEN);
        let previous = fullscreen_flag.swap(is_fs, Ordering::SeqCst);
        if previous != is_fs {
            let _ = app_for_fs.emit_to(
                "main",
                "onyx-window-fullscreen",
                FullscreenEventPayload { fullscreen: is_fs },
            );
        }
        glib::Propagation::Proceed
    });

    if let Err(error) = initialize_mpv_instance(app, &state) {
        state.set_status(BackendStatus::Failed(error.clone()));
        return Err(error);
    }

    let gl_area = gtk::GLArea::new();
    gl_area.set_hexpand(true);
    gl_area.set_vexpand(true);
    gl_area.set_can_focus(false);
    gl_area.set_auto_render(false);
    gl_area.set_has_alpha(false);
    gl_area.set_has_depth_buffer(false);
    gl_area.set_has_stencil_buffer(false);
    *state
        .inner
        .gl_area
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(gl_area.downgrade().into());

    let render_ctx: Rc<RefCell<Option<RenderContextPtr>>> = Rc::new(RefCell::new(None));
    let wake_ctx: Rc<RefCell<Option<Box<RenderWakeContext>>>> = Rc::new(RefCell::new(None));

    // Realize: GTK main thread owns the GL context and creates mpv_render_context.
    {
        let state = state.clone();
        let app_for_realize = app.clone();
        let render_ctx = render_ctx.clone();
        let wake_ctx = wake_ctx.clone();
        gl_area.connect_realize(move |area| {
            area.make_current();
            if let Some(error) = area.error() {
                let message = format!("OpenGL surface error: {error}");
                state.set_status(BackendStatus::Failed(message.clone()));
                let _ = app_for_realize.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "render-error".to_string(),
                        reason: None,
                        error: None,
                        level: Some("error".to_string()),
                        text: Some(message),
                    },
                );
                return;
            }
            if render_ctx.borrow().is_some() {
                return;
            }
            let handle_opt = *state
                .inner
                .handle
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let Some(handle) = handle_opt else {
                return;
            };

            let display = area.display();
            let (loader_pref, native_display) = unsafe { native_display_info(&display) };
            let loader_ctx = gl_loader_ctx(loader_pref);

            let mut gl_init = MpvOpenglInitParams {
                get_proc_address: Some(get_gl_proc_address),
                get_proc_address_ctx: loader_ctx,
            };
            let mut adv: c_int = 0;
            let api_type = c"opengl";

            let mut params = Vec::with_capacity(5);
            params.push(MpvRenderParam {
                param_type: MPV_RENDER_PARAM_API_TYPE,
                data: api_type.as_ptr() as *mut c_void,
            });
            params.push(MpvRenderParam {
                param_type: MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,
                data: (&mut gl_init as *mut MpvOpenglInitParams).cast(),
            });
            params.push(MpvRenderParam {
                param_type: MPV_RENDER_PARAM_ADVANCED_CONTROL,
                data: (&mut adv as *mut c_int).cast(),
            });
            if let Some((param_type, native_ptr)) = native_display {
                params.push(MpvRenderParam {
                    param_type,
                    data: native_ptr,
                });
            }
            params.push(MpvRenderParam {
                param_type: MPV_RENDER_PARAM_INVALID,
                data: ptr::null_mut(),
            });

            let mut ctx_ptr: *mut MpvRenderContext = ptr::null_mut();
            let rc =
                unsafe { mpv_render_context_create(&mut ctx_ptr, handle.0, params.as_mut_ptr()) };
            if rc < 0 || ctx_ptr.is_null() {
                let message = format!(
                    "Could not create libmpv OpenGL render context: {}",
                    mpv_error_message(rc)
                );
                state.set_status(BackendStatus::Failed(message.clone()));
                let _ = app_for_realize.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "render-error".to_string(),
                        reason: None,
                        error: None,
                        level: Some("error".to_string()),
                        text: Some(message),
                    },
                );
                return;
            }

            let mut boxed_wake = Box::new(RenderWakeContext {
                area: area.downgrade().into(),
                redraw_pending: state.inner.redraw_pending.clone(),
                shutting_down: state.inner.shutting_down.clone(),
            });
            let wake_raw: *mut c_void = (&mut *boxed_wake as *mut RenderWakeContext).cast();
            unsafe {
                mpv_render_context_set_update_callback(
                    ctx_ptr,
                    Some(on_mpv_render_update),
                    wake_raw,
                );
            }
            *wake_ctx.borrow_mut() = Some(boxed_wake);
            *render_ctx.borrow_mut() = Some(RenderContextPtr(ctx_ptr));
            state.set_status(BackendStatus::Ready);
            area.queue_render();
        });
    }

    // Render: draw into GtkGLArea's active FBO at physical pixels without
    // blocking GTK's main loop on mpv's video-timing-offset.
    {
        let render_ctx = render_ctx.clone();
        let state = state.clone();
        let app_for_render = app.clone();
        let reported_render_error = Rc::new(RefCell::new(false));
        gl_area.connect_render(move |area, _gl_context| {
            let borrowed = render_ctx.borrow();
            let Some(ctx) = borrowed.as_ref() else {
                unsafe {
                    glClearColor(0.0, 0.0, 0.0, 1.0);
                    glClear(GL_COLOR_BUFFER_BIT);
                }
                return glib::Propagation::Stop;
            };
            if !state.inner.video_active.load(Ordering::Acquire) {
                unsafe {
                    glClearColor(0.0, 0.0, 0.0, 1.0);
                    glClear(GL_COLOR_BUFFER_BIT);
                }
                return glib::Propagation::Stop;
            }

            let mut fbo: c_int = 0;
            unsafe { glGetIntegerv(GL_FRAMEBUFFER_BINDING, &mut fbo) };
            let scale = area.scale_factor().max(1);
            let width = (area.allocated_width() * scale).max(1);
            let height = (area.allocated_height() * scale).max(1);

            let mut mpv_fbo = MpvOpenglFbo {
                fbo,
                w: width,
                h: height,
                internal_format: 0,
            };
            let mut flip_y: c_int = 1;
            let mut block_for_target_time: c_int = 0;
            let mut params = [
                MpvRenderParam {
                    param_type: MPV_RENDER_PARAM_OPENGL_FBO,
                    data: (&mut mpv_fbo as *mut MpvOpenglFbo).cast(),
                },
                MpvRenderParam {
                    param_type: MPV_RENDER_PARAM_FLIP_Y,
                    data: (&mut flip_y as *mut c_int).cast(),
                },
                MpvRenderParam {
                    param_type: MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME,
                    data: (&mut block_for_target_time as *mut c_int).cast(),
                },
                MpvRenderParam {
                    param_type: MPV_RENDER_PARAM_INVALID,
                    data: ptr::null_mut(),
                },
            ];
            let rc = unsafe { mpv_render_context_render(ctx.0, params.as_mut_ptr()) };
            if rc < 0 && !*reported_render_error.borrow() {
                *reported_render_error.borrow_mut() = true;
                let message = format!("libmpv render error: {}", mpv_error_message(rc));
                state.set_status(BackendStatus::Failed(message.clone()));
                let _ = app_for_render.emit_to(
                    "main",
                    "onyx-mpv-event",
                    MpvEventPayload {
                        event: "render-error".to_string(),
                        reason: None,
                        error: Some(rc),
                        level: Some("error".to_string()),
                        text: Some(message),
                    },
                );
            }
            glib::Propagation::Stop
        });
    }

    // Unrealize: free mpv_render_context while the GL context is still current.
    {
        let render_ctx = render_ctx.clone();
        let wake_ctx = wake_ctx.clone();
        gl_area.connect_unrealize(move |area| {
            area.make_current();
            if let Some(ctx) = render_ctx.borrow_mut().take() {
                unsafe {
                    mpv_render_context_set_update_callback(ctx.0, None, ptr::null_mut());
                    mpv_render_context_free(ctx.0);
                }
            }
            wake_ctx.borrow_mut().take();
        });
    }

    // Destroy: ensure render context is freed before stopping workers and libmpv.
    {
        let state = state.clone();
        let render_ctx = render_ctx.clone();
        let wake_ctx = wake_ctx.clone();
        let gl_area_weak = gl_area.downgrade();
        gtk_window.connect_destroy(move |_| {
            state.inner.shutting_down.store(true, Ordering::SeqCst);
            if let Some(ctx) = render_ctx.borrow_mut().take() {
                if let Some(area) = gl_area_weak.upgrade() {
                    if area.is_realized() {
                        area.make_current();
                    }
                }
                unsafe {
                    mpv_render_context_set_update_callback(ctx.0, None, ptr::null_mut());
                    mpv_render_context_free(ctx.0);
                }
            }
            wake_ctx.borrow_mut().take();
            teardown_mpv_instance(&state);
        });
    }

    // Mount GtkOverlay directly inside gtk_window (replacing default_vbox) so
    // webview.parent().parent() remains GtkApplicationWindow as expected by
    // tauri-runtime-wry's undecorated_resizing click/touch handlers.
    let overlay = gtk::Overlay::new();
    overlay.set_hexpand(true);
    overlay.set_vexpand(true);

    vbox.remove(&webview_widget);
    gtk_window.remove(&vbox);
    overlay.add(&gl_area);
    overlay.add_overlay(&webview_widget);
    overlay.set_overlay_pass_through(&webview_widget, false);
    gtk_window.add(&overlay);

    gl_area.show();
    overlay.show();
    webview_widget.show();
    webview_widget.grab_focus();

    Ok(())
}

#[tauri::command]
pub async fn linux_mpv_init(
    app: AppHandle,
    state: tauri::State<'_, LinuxMpvState>,
    initial_volume: f64,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::Init {
            initial_volume,
            app,
            reply,
        })
        .await
}

#[tauri::command]
pub async fn linux_mpv_destroy(state: tauri::State<'_, LinuxMpvState>) -> Result<(), String> {
    // Keep the native GtkGLArea + mpv_handle alive across HMR reloads; stop active playback.
    let _ = state
        .send_command(|reply| WorkerCommand::Destroy { reply })
        .await;
    Ok(())
}

#[tauri::command]
pub async fn linux_mpv_load_file(
    state: tauri::State<'_, LinuxMpvState>,
    stream: String,
    start_at: Option<f64>,
    paused: bool,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::LoadFile {
            stream,
            start_at,
            paused,
            reply,
        })
        .await
}

#[tauri::command]
pub async fn linux_mpv_stop(state: tauri::State<'_, LinuxMpvState>) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::Stop { reply })
        .await
}

#[tauri::command]
pub async fn linux_mpv_seek(
    state: tauri::State<'_, LinuxMpvState>,
    seconds: f64,
    mode: String,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::Seek {
            seconds,
            mode,
            reply,
        })
        .await
}

#[tauri::command]
pub async fn linux_mpv_set_volume(
    state: tauri::State<'_, LinuxMpvState>,
    volume: f64,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::SetVolume { volume, reply })
        .await
}

#[tauri::command]
pub async fn linux_mpv_set_mute(
    state: tauri::State<'_, LinuxMpvState>,
    muted: bool,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::SetMute { muted, reply })
        .await
}

#[tauri::command]
pub async fn linux_mpv_set_pause(
    state: tauri::State<'_, LinuxMpvState>,
    paused: bool,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::SetPause { paused, reply })
        .await
}

#[tauri::command]
pub async fn linux_mpv_set_subtitle(
    state: tauri::State<'_, LinuxMpvState>,
    track_id: Option<i64>,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::SetSubtitle { track_id, reply })
        .await
}

#[tauri::command]
pub async fn linux_mpv_set_video_margin_ratio(
    state: tauri::State<'_, LinuxMpvState>,
    left: f64,
    right: f64,
    top: f64,
    bottom: f64,
) -> Result<(), String> {
    state
        .send_command(|reply| WorkerCommand::SetVideoMarginRatio {
            left,
            right,
            top,
            bottom,
            reply,
        })
        .await
}

#[tauri::command]
pub async fn linux_mpv_get_diagnostic_property(
    state: tauri::State<'_, LinuxMpvState>,
    property: String,
) -> Result<Value, String> {
    state
        .send_command(|reply| WorkerCommand::GetDiagnosticProperty { property, reply })
        .await
}

#[cfg(test)]
mod tests {
    use super::{
        build_loadfile_options, diagnostic_property_format, validate_stream_target,
        MPV_FORMAT_DOUBLE, MPV_FORMAT_INT64, MPV_FORMAT_STRING,
    };

    #[test]
    fn stream_target_validation_allows_supported_protocols_and_rejects_dangerous_ones() {
        for valid in [
            "https://example.invalid/live/stream.m3u8",
            "http://example.invalid:8080/live/123.ts",
            "rtsp://example.invalid/channel",
            "rtmp://example.invalid/live/key",
            "srt://example.invalid:9000",
        ] {
            assert!(
                validate_stream_target(valid).is_ok(),
                "should allow {valid}"
            );
        }

        for rejected in [
            "",
            "lavfi://testsrc",
            "edl://http://example.invalid/a.ts",
            "fd://0",
            "memory://hello",
            "http://example.invalid/bad\nline",
            "/nonexistent/path/video.ts",
            "file:///nonexistent/path/video.ts",
            "file:///",
        ] {
            assert!(
                validate_stream_target(rejected).is_err(),
                "should reject {rejected}"
            );
        }
    }

    #[test]
    fn diagnostic_allowlist_never_exposes_url_or_credential_properties() {
        assert_eq!(
            diagnostic_property_format("mpv-version"),
            Some(MPV_FORMAT_STRING)
        );
        assert_eq!(
            diagnostic_property_format("hwdec-current"),
            Some(MPV_FORMAT_STRING)
        );
        assert_eq!(
            diagnostic_property_format("video-params/w"),
            Some(MPV_FORMAT_INT64)
        );
        assert_eq!(
            diagnostic_property_format("demuxer-cache-time"),
            Some(MPV_FORMAT_DOUBLE)
        );

        for forbidden in [
            "path",
            "stream-open-filename",
            "media-title",
            "playlist",
            "options/ytdl",
            "working-directory",
        ] {
            assert_eq!(
                diagnostic_property_format(forbidden),
                None,
                "must reject {forbidden}"
            );
        }
    }

    #[test]
    fn loadfile_options_encode_resume_offset_and_pause_state() {
        assert_eq!(build_loadfile_options(None, false), "pause=no");
        assert_eq!(build_loadfile_options(Some(5.0), true), "pause=yes");
        assert_eq!(
            build_loadfile_options(Some(42.8), false),
            "start=42,pause=no"
        );
        assert_eq!(
            build_loadfile_options(Some(120.2), true),
            "start=120,pause=yes"
        );
    }

    #[test]
    fn system_libmpv_initializes_cleanly_under_c_numeric_locale_with_ytdl_disabled() {
        unsafe {
            libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
            let api = super::ffi::mpv_client_api_version();
            assert!(api >= super::ffi::MPV_MIN_API_VERSION);
            let handle = super::ffi::mpv_create();
            assert!(!handle.is_null());
            super::ffi::set_option(handle, "vo", "libmpv").expect("vo=libmpv");
            super::ffi::set_option(handle, "ytdl", "no").expect("ytdl=no");
            super::ffi::set_option(handle, "load-scripts", "no").expect("load-scripts=no");
            super::ffi::set_option(handle, "config", "no").expect("config=no");
            let rc = super::ffi::mpv_initialize(handle);
            assert_eq!(rc, 0, "mpv_initialize should succeed");
            let ytdl = super::ffi::read_property_json(handle, "ytdl", super::ffi::MPV_FORMAT_FLAG)
                .expect("read ytdl");
            assert_eq!(ytdl, serde_json::Value::Bool(false));
            super::ffi::mpv_terminate_destroy(handle);
        }
    }
}
