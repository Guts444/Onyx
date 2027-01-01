use std::{
    ffi::{c_char, c_double, c_int, c_ulong, c_void, CStr, CString},
    ptr,
    sync::OnceLock,
};

use gdk::prelude::*;
use serde_json::{json, Map, Value};

pub(super) const MPV_MIN_API_VERSION: c_ulong = (2 << 16) | 3; // mpv >= 0.38.0 (4-arg loadfile)

pub(super) const MPV_FORMAT_NONE: c_int = 0;
pub(super) const MPV_FORMAT_STRING: c_int = 1;
pub(super) const MPV_FORMAT_FLAG: c_int = 3;
pub(super) const MPV_FORMAT_INT64: c_int = 4;
pub(super) const MPV_FORMAT_DOUBLE: c_int = 5;
pub(super) const MPV_FORMAT_NODE: c_int = 6;
pub(super) const MPV_FORMAT_NODE_ARRAY: c_int = 7;
pub(super) const MPV_FORMAT_NODE_MAP: c_int = 8;

pub(super) const MPV_EVENT_NONE: c_int = 0;
pub(super) const MPV_EVENT_SHUTDOWN: c_int = 1;
pub(super) const MPV_EVENT_LOG_MESSAGE: c_int = 2;
pub(super) const MPV_EVENT_START_FILE: c_int = 6;
pub(super) const MPV_EVENT_END_FILE: c_int = 7;
pub(super) const MPV_EVENT_FILE_LOADED: c_int = 8;
pub(super) const MPV_EVENT_PLAYBACK_RESTART: c_int = 21;
pub(super) const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;
pub(super) const MPV_EVENT_QUEUE_OVERFLOW: c_int = 24;

pub(super) const MPV_END_FILE_REASON_EOF: c_int = 0;
pub(super) const MPV_END_FILE_REASON_STOP: c_int = 2;
pub(super) const MPV_END_FILE_REASON_QUIT: c_int = 3;
pub(super) const MPV_END_FILE_REASON_ERROR: c_int = 4;
pub(super) const MPV_END_FILE_REASON_REDIRECT: c_int = 5;

pub(super) const MPV_RENDER_PARAM_INVALID: c_int = 0;
pub(super) const MPV_RENDER_PARAM_API_TYPE: c_int = 1;
pub(super) const MPV_RENDER_PARAM_OPENGL_INIT_PARAMS: c_int = 2;
pub(super) const MPV_RENDER_PARAM_OPENGL_FBO: c_int = 3;
pub(super) const MPV_RENDER_PARAM_FLIP_Y: c_int = 4;
pub(super) const MPV_RENDER_PARAM_X11_DISPLAY: c_int = 8;
pub(super) const MPV_RENDER_PARAM_WL_DISPLAY: c_int = 9;
pub(super) const MPV_RENDER_PARAM_ADVANCED_CONTROL: c_int = 10;
pub(super) const MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME: c_int = 12;

pub(super) const GL_FRAMEBUFFER_BINDING: u32 = 0x8CA6;
pub(super) const GL_COLOR_BUFFER_BIT: u32 = 0x0000_4000;

const MAX_NODE_DEPTH: usize = 16;

#[repr(C)]
pub(super) struct MpvHandle {
    _private: [u8; 0],
}

#[repr(C)]
pub(super) struct MpvRenderContext {
    _private: [u8; 0],
}

#[repr(C)]
pub(super) union MpvNodeUnion {
    pub(super) string: *mut c_char,
    pub(super) flag: c_int,
    pub(super) int64: i64,
    pub(super) double_: c_double,
    pub(super) list: *mut MpvNodeList,
    pub(super) raw: *mut c_void,
}

#[repr(C)]
pub(super) struct MpvNode {
    pub(super) u: MpvNodeUnion,
    pub(super) format: c_int,
}

#[repr(C)]
pub(super) struct MpvNodeList {
    pub(super) num: c_int,
    pub(super) values: *mut MpvNode,
    pub(super) keys: *mut *mut c_char,
}

#[repr(C)]
pub(super) struct MpvEventProperty {
    pub(super) name: *const c_char,
    pub(super) format: c_int,
    pub(super) data: *mut c_void,
}

#[repr(C)]
pub(super) struct MpvEventLogMessage {
    pub(super) prefix: *const c_char,
    pub(super) level: *const c_char,
    pub(super) text: *const c_char,
    pub(super) log_level: c_int,
}

#[repr(C)]
pub(super) struct MpvEventEndFile {
    pub(super) reason: c_int,
    pub(super) error: c_int,
    pub(super) playlist_entry_id: i64,
    pub(super) playlist_insert_id: i64,
    pub(super) playlist_insert_num_entries: c_int,
}

#[repr(C)]
pub(super) struct MpvEvent {
    pub(super) event_id: c_int,
    pub(super) error: c_int,
    pub(super) reply_userdata: u64,
    pub(super) data: *mut c_void,
}

#[repr(C)]
pub(super) struct MpvRenderParam {
    pub(super) param_type: c_int,
    pub(super) data: *mut c_void,
}

#[repr(C)]
pub(super) struct MpvOpenglInitParams {
    pub(super) get_proc_address:
        Option<unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void>,
    pub(super) get_proc_address_ctx: *mut c_void,
}

#[repr(C)]
pub(super) struct MpvOpenglFbo {
    pub(super) fbo: c_int,
    pub(super) w: c_int,
    pub(super) h: c_int,
    pub(super) internal_format: c_int,
}

extern "C" {
    pub(super) fn mpv_client_api_version() -> c_ulong;
    pub(super) fn mpv_error_string(error: c_int) -> *const c_char;
    pub(super) fn mpv_free(data: *mut c_void);
    pub(super) fn mpv_free_node_contents(node: *mut MpvNode);
    pub(super) fn mpv_create() -> *mut MpvHandle;
    pub(super) fn mpv_initialize(ctx: *mut MpvHandle) -> c_int;
    pub(super) fn mpv_terminate_destroy(ctx: *mut MpvHandle);
    pub(super) fn mpv_set_option_string(
        ctx: *mut MpvHandle,
        name: *const c_char,
        data: *const c_char,
    ) -> c_int;
    pub(super) fn mpv_request_log_messages(ctx: *mut MpvHandle, min_level: *const c_char) -> c_int;
    pub(super) fn mpv_command(ctx: *mut MpvHandle, args: *const *const c_char) -> c_int;
    pub(super) fn mpv_set_property(
        ctx: *mut MpvHandle,
        name: *const c_char,
        format: c_int,
        data: *mut c_void,
    ) -> c_int;
    pub(super) fn mpv_get_property(
        ctx: *mut MpvHandle,
        name: *const c_char,
        format: c_int,
        data: *mut c_void,
    ) -> c_int;
    pub(super) fn mpv_observe_property(
        ctx: *mut MpvHandle,
        reply_userdata: u64,
        name: *const c_char,
        format: c_int,
    ) -> c_int;
    pub(super) fn mpv_wait_event(ctx: *mut MpvHandle, timeout: c_double) -> *mut MpvEvent;
    pub(super) fn mpv_wakeup(ctx: *mut MpvHandle);

    pub(super) fn mpv_render_context_create(
        res: *mut *mut MpvRenderContext,
        mpv: *mut MpvHandle,
        params: *mut MpvRenderParam,
    ) -> c_int;
    pub(super) fn mpv_render_context_set_update_callback(
        ctx: *mut MpvRenderContext,
        callback: Option<unsafe extern "C" fn(*mut c_void)>,
        callback_ctx: *mut c_void,
    );
    pub(super) fn mpv_render_context_render(
        ctx: *mut MpvRenderContext,
        params: *mut MpvRenderParam,
    ) -> c_int;
    pub(super) fn mpv_render_context_free(ctx: *mut MpvRenderContext);

    pub(super) fn glGetIntegerv(pname: u32, data: *mut c_int);
    pub(super) fn glClearColor(red: f32, green: f32, blue: f32, alpha: f32);
    pub(super) fn glClear(mask: u32);
}

#[derive(Clone, Copy)]
pub(super) struct MpvHandlePtr(pub(super) *mut MpvHandle);

// libmpv guarantees thread safety across concurrent client calls on a live
// handle; termination runs strictly after render-context teardown and joining
// both the command worker and event thread.
unsafe impl Send for MpvHandlePtr {}
unsafe impl Sync for MpvHandlePtr {}

pub(super) fn mpv_error_message(code: c_int) -> String {
    let text = unsafe {
        let raw = mpv_error_string(code);
        if raw.is_null() {
            "unknown mpv error".to_string()
        } else {
            CStr::from_ptr(raw).to_string_lossy().into_owned()
        }
    };
    format!("{text} ({code})")
}

pub(super) fn check_mpv(code: c_int, context: &str) -> Result<(), String> {
    if code < 0 {
        Err(format!("{context}: {}", mpv_error_message(code)))
    } else {
        Ok(())
    }
}

pub(super) fn set_option(handle: *mut MpvHandle, name: &str, value: &str) -> Result<(), String> {
    let c_name = CString::new(name).map_err(|_| format!("Invalid mpv option name '{name}'."))?;
    let c_val =
        CString::new(value).map_err(|_| format!("Invalid mpv option value for '{name}'."))?;
    let rc = unsafe { mpv_set_option_string(handle, c_name.as_ptr(), c_val.as_ptr()) };
    check_mpv(rc, &format!("Could not set mpv option '{name}'"))
}

pub(super) fn run_mpv_command(handle: *mut MpvHandle, args: &[&str]) -> Result<(), String> {
    let c_strings = args
        .iter()
        .map(|arg| CString::new(*arg).map_err(|_| "Invalid mpv command argument.".to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    let mut ptrs = c_strings
        .iter()
        .map(|item| item.as_ptr())
        .collect::<Vec<_>>();
    ptrs.push(ptr::null());
    let rc = unsafe { mpv_command(handle, ptrs.as_ptr()) };
    check_mpv(rc, "mpv command failed")
}

pub(super) fn set_property_double(
    handle: *mut MpvHandle,
    name: &str,
    value: f64,
) -> Result<(), String> {
    let c_name = CString::new(name).map_err(|_| format!("Invalid property '{name}'."))?;
    let mut raw = value as c_double;
    let rc = unsafe {
        mpv_set_property(
            handle,
            c_name.as_ptr(),
            MPV_FORMAT_DOUBLE,
            (&mut raw as *mut c_double).cast(),
        )
    };
    check_mpv(rc, &format!("Could not set '{name}'"))
}

pub(super) fn set_property_flag(
    handle: *mut MpvHandle,
    name: &str,
    value: bool,
) -> Result<(), String> {
    let c_name = CString::new(name).map_err(|_| format!("Invalid property '{name}'."))?;
    let mut raw: c_int = if value { 1 } else { 0 };
    let rc = unsafe {
        mpv_set_property(
            handle,
            c_name.as_ptr(),
            MPV_FORMAT_FLAG,
            (&mut raw as *mut c_int).cast(),
        )
    };
    check_mpv(rc, &format!("Could not set '{name}'"))
}

pub(super) fn set_property_int64(
    handle: *mut MpvHandle,
    name: &str,
    value: i64,
) -> Result<(), String> {
    let c_name = CString::new(name).map_err(|_| format!("Invalid property '{name}'."))?;
    let mut raw = value;
    let rc = unsafe {
        mpv_set_property(
            handle,
            c_name.as_ptr(),
            MPV_FORMAT_INT64,
            (&mut raw as *mut i64).cast(),
        )
    };
    check_mpv(rc, &format!("Could not set '{name}'"))
}

pub(super) fn set_property_string(
    handle: *mut MpvHandle,
    name: &str,
    value: &str,
) -> Result<(), String> {
    let c_name = CString::new(name).map_err(|_| format!("Invalid property '{name}'."))?;
    let c_val = CString::new(value).map_err(|_| format!("Invalid string value for '{name}'."))?;
    let mut raw_ptr = c_val.as_ptr();
    let rc = unsafe {
        mpv_set_property(
            handle,
            c_name.as_ptr(),
            MPV_FORMAT_STRING,
            (&mut raw_ptr as *mut *const c_char).cast(),
        )
    };
    check_mpv(rc, &format!("Could not set '{name}'"))
}

pub(super) unsafe fn mpv_node_to_json(node: &MpvNode, depth: usize) -> Value {
    if depth >= MAX_NODE_DEPTH {
        return Value::Null;
    }
    match node.format {
        MPV_FORMAT_NONE => Value::Null,
        MPV_FORMAT_STRING => {
            if node.u.string.is_null() {
                Value::Null
            } else {
                Value::String(CStr::from_ptr(node.u.string).to_string_lossy().into_owned())
            }
        }
        MPV_FORMAT_FLAG => Value::Bool(node.u.flag != 0),
        MPV_FORMAT_INT64 => json!(node.u.int64),
        MPV_FORMAT_DOUBLE => {
            let value = node.u.double_;
            if value.is_finite() {
                json!(value)
            } else {
                Value::Null
            }
        }
        MPV_FORMAT_NODE_ARRAY => {
            if node.u.list.is_null() {
                return Value::Array(Vec::new());
            }
            let list = &*node.u.list;
            if list.num <= 0 || list.values.is_null() {
                return Value::Array(Vec::new());
            }
            let count = usize::try_from(list.num).unwrap_or(0);
            let mut items = Vec::with_capacity(count);
            for index in 0..count {
                let item = &*list.values.add(index);
                items.push(mpv_node_to_json(item, depth + 1));
            }
            Value::Array(items)
        }
        MPV_FORMAT_NODE_MAP => {
            if node.u.list.is_null() {
                return Value::Object(Map::new());
            }
            let list = &*node.u.list;
            if list.num <= 0 || list.values.is_null() || list.keys.is_null() {
                return Value::Object(Map::new());
            }
            let count = usize::try_from(list.num).unwrap_or(0);
            let mut map = Map::with_capacity(count);
            for index in 0..count {
                let key_ptr = *list.keys.add(index);
                if key_ptr.is_null() {
                    continue;
                }
                let key = CStr::from_ptr(key_ptr).to_string_lossy().into_owned();
                let value = mpv_node_to_json(&*list.values.add(index), depth + 1);
                map.insert(key, value);
            }
            Value::Object(map)
        }
        _ => Value::Null,
    }
}

pub(super) unsafe fn mpv_property_data_to_json(format: c_int, data: *mut c_void) -> Value {
    if data.is_null() || format == MPV_FORMAT_NONE {
        return Value::Null;
    }
    match format {
        MPV_FORMAT_STRING => {
            let ptr = *(data as *const *const c_char);
            if ptr.is_null() {
                Value::Null
            } else {
                Value::String(CStr::from_ptr(ptr).to_string_lossy().into_owned())
            }
        }
        MPV_FORMAT_FLAG => Value::Bool(*(data as *const c_int) != 0),
        MPV_FORMAT_INT64 => json!(*(data as *const i64)),
        MPV_FORMAT_DOUBLE => {
            let value = *(data as *const c_double);
            if value.is_finite() {
                json!(value)
            } else {
                Value::Null
            }
        }
        MPV_FORMAT_NODE => mpv_node_to_json(&*(data as *const MpvNode), 0),
        _ => Value::Null,
    }
}

pub(super) fn read_property_json(
    handle: *mut MpvHandle,
    name: &str,
    format: c_int,
) -> Result<Value, String> {
    let c_name = CString::new(name).map_err(|_| format!("Invalid property '{name}'."))?;
    unsafe {
        match format {
            MPV_FORMAT_STRING => {
                let mut raw: *mut c_char = ptr::null_mut();
                let rc = mpv_get_property(
                    handle,
                    c_name.as_ptr(),
                    MPV_FORMAT_STRING,
                    (&mut raw as *mut *mut c_char).cast(),
                );
                if rc < 0 {
                    return Ok(Value::Null);
                }
                let value = if raw.is_null() {
                    Value::Null
                } else {
                    Value::String(CStr::from_ptr(raw).to_string_lossy().into_owned())
                };
                if !raw.is_null() {
                    mpv_free(raw.cast());
                }
                Ok(value)
            }
            MPV_FORMAT_FLAG => {
                let mut raw: c_int = 0;
                let rc = mpv_get_property(
                    handle,
                    c_name.as_ptr(),
                    MPV_FORMAT_FLAG,
                    (&mut raw as *mut c_int).cast(),
                );
                if rc < 0 {
                    Ok(Value::Null)
                } else {
                    Ok(Value::Bool(raw != 0))
                }
            }
            MPV_FORMAT_INT64 => {
                let mut raw: i64 = 0;
                let rc = mpv_get_property(
                    handle,
                    c_name.as_ptr(),
                    MPV_FORMAT_INT64,
                    (&mut raw as *mut i64).cast(),
                );
                if rc < 0 {
                    Ok(Value::Null)
                } else {
                    Ok(json!(raw))
                }
            }
            MPV_FORMAT_DOUBLE => {
                let mut raw: c_double = 0.0;
                let rc = mpv_get_property(
                    handle,
                    c_name.as_ptr(),
                    MPV_FORMAT_DOUBLE,
                    (&mut raw as *mut c_double).cast(),
                );
                if rc < 0 || !raw.is_finite() {
                    Ok(Value::Null)
                } else {
                    Ok(json!(raw))
                }
            }
            MPV_FORMAT_NODE => {
                let mut node = MpvNode {
                    u: MpvNodeUnion {
                        raw: ptr::null_mut(),
                    },
                    format: MPV_FORMAT_NONE,
                };
                let rc = mpv_get_property(
                    handle,
                    c_name.as_ptr(),
                    MPV_FORMAT_NODE,
                    (&mut node as *mut MpvNode).cast(),
                );
                if rc < 0 {
                    return Ok(Value::Null);
                }
                let value = mpv_node_to_json(&node, 0);
                mpv_free_node_contents(&mut node);
                Ok(value)
            }
            _ => Err("Unsupported property format.".to_string()),
        }
    }
}

pub(super) fn end_file_reason_name(reason: c_int) -> &'static str {
    match reason {
        MPV_END_FILE_REASON_EOF => "eof",
        MPV_END_FILE_REASON_STOP => "stop",
        MPV_END_FILE_REASON_QUIT => "quit",
        MPV_END_FILE_REASON_ERROR => "error",
        MPV_END_FILE_REASON_REDIRECT => "redirect",
        _ => "unknown",
    }
}

type GlGetProcAddressFn = unsafe extern "C" fn(*const c_char) -> *mut c_void;

#[derive(Clone, Copy)]
pub(super) enum GlLoaderPreference {
    EglFirst,
    GlxFirst,
}

static GLX_FIRST_TAG: u8 = 1;

pub(super) fn gl_loader_ctx(pref: GlLoaderPreference) -> *mut c_void {
    match pref {
        GlLoaderPreference::EglFirst => ptr::null_mut(),
        GlLoaderPreference::GlxFirst => (&raw const GLX_FIRST_TAG as *mut u8).cast(),
    }
}

fn resolve_gl_loaders() -> (Option<GlGetProcAddressFn>, Option<GlGetProcAddressFn>) {
    static LOADERS: OnceLock<(Option<GlGetProcAddressFn>, Option<GlGetProcAddressFn>)> =
        OnceLock::new();
    *LOADERS.get_or_init(|| unsafe {
        let egl_sym = libc::dlsym(libc::RTLD_DEFAULT, c"eglGetProcAddress".as_ptr());
        let glx_sym = libc::dlsym(libc::RTLD_DEFAULT, c"glXGetProcAddressARB".as_ptr());
        let egl = if egl_sym.is_null() {
            None
        } else {
            Some(std::mem::transmute::<*mut c_void, GlGetProcAddressFn>(
                egl_sym,
            ))
        };
        let glx = if glx_sym.is_null() {
            None
        } else {
            Some(std::mem::transmute::<*mut c_void, GlGetProcAddressFn>(
                glx_sym,
            ))
        };
        (egl, glx)
    })
}

pub(super) unsafe extern "C" fn get_gl_proc_address(
    ctx: *mut c_void,
    name: *const c_char,
) -> *mut c_void {
    if name.is_null() {
        return ptr::null_mut();
    }
    let prefer_glx = !ctx.is_null() && ptr::eq(ctx.cast::<u8>(), &raw const GLX_FIRST_TAG);
    let (egl, glx) = resolve_gl_loaders();
    let ordered = if prefer_glx { [glx, egl] } else { [egl, glx] };
    for loader in ordered.into_iter().flatten() {
        let sym = loader(name);
        if !sym.is_null() {
            return sym;
        }
    }
    libc::dlsym(libc::RTLD_DEFAULT, name)
}

pub(super) unsafe fn native_display_info(
    display: &gdk::Display,
) -> (GlLoaderPreference, Option<(c_int, *mut c_void)>) {
    let type_name = display.type_().name();
    let display_ptr = display.as_ptr() as *mut c_void;
    if type_name == "GdkWaylandDisplay" {
        let sym = libc::dlsym(
            libc::RTLD_DEFAULT,
            c"gdk_wayland_display_get_wl_display".as_ptr(),
        );
        let native = if !sym.is_null() {
            let getter: unsafe extern "C" fn(*mut c_void) -> *mut c_void = std::mem::transmute(sym);
            let wl = getter(display_ptr);
            (!wl.is_null()).then_some((MPV_RENDER_PARAM_WL_DISPLAY, wl))
        } else {
            None
        };
        return (GlLoaderPreference::EglFirst, native);
    }
    if type_name == "GdkX11Display" {
        let sym = libc::dlsym(libc::RTLD_DEFAULT, c"gdk_x11_display_get_xdisplay".as_ptr());
        let native = if !sym.is_null() {
            let getter: unsafe extern "C" fn(*mut c_void) -> *mut c_void = std::mem::transmute(sym);
            let x11 = getter(display_ptr);
            (!x11.is_null()).then_some((MPV_RENDER_PARAM_X11_DISPLAY, x11))
        } else {
            None
        };
        return (GlLoaderPreference::GlxFirst, native);
    }
    (GlLoaderPreference::EglFirst, None)
}
