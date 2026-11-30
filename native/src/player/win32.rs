use super::VideoBounds;
use crate::net;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use std::{io, ptr};
use windows_sys::Win32::{
    Foundation::{GetLastError, HWND, LPARAM, SetLastError},
    UI::WindowsAndMessaging::{
        EnumWindows, GWL_EXSTYLE, GWL_STYLE, GetWindowLongPtrW, GetWindowTextW,
        GetWindowThreadProcessId, HWND_TOP, IsWindow, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        SWP_SHOWWINDOW, SetParent, SetWindowLongPtrW, SetWindowPos, WS_CAPTION, WS_CHILD,
        WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_DISABLED, WS_EX_APPWINDOW, WS_EX_TOPMOST, WS_POPUP,
        WS_THICKFRAME,
    },
};

pub struct Surface {
    title: Vec<u16>,
    window: HWND,
    bounds: Option<VideoBounds>,
}

impl Surface {
    pub fn new(title: &str) -> Self {
        Self {
            title: title.encode_utf16().collect(),
            window: ptr::null_mut(),
            bounds: None,
        }
    }

    pub fn attached(&self) -> bool {
        !self.window.is_null()
    }

    pub fn place(
        &mut self,
        process: u32,
        parent: &impl HasWindowHandle,
        bounds: VideoBounds,
    ) -> net::Result<bool> {
        let handle = parent.window_handle().map_err(|error| error.to_string())?;
        let RawWindowHandle::Win32(raw) = handle.as_raw() else {
            return Err("La ventana principal no ofrece un panel Win32".into());
        };
        let parent = raw.hwnd.get() as HWND;
        unsafe {
            if self.window.is_null() || IsWindow(self.window) == 0 {
                let mut lookup = Lookup {
                    process,
                    title: &self.title,
                    found: ptr::null_mut(),
                };
                EnumWindows(Some(find_window), &mut lookup as *mut Lookup<'_> as LPARAM);
                if lookup.found.is_null() {
                    return Ok(false);
                }
                let style = GetWindowLongPtrW(lookup.found, GWL_STYLE) as u32;
                let style = (style & !(WS_POPUP | WS_CAPTION | WS_THICKFRAME))
                    | WS_CHILD
                    | WS_CLIPSIBLINGS
                    | WS_DISABLED;
                let extended = GetWindowLongPtrW(lookup.found, GWL_EXSTYLE) as u32;
                SetWindowLongPtrW(lookup.found, GWL_STYLE, style as isize);
                SetWindowLongPtrW(
                    lookup.found,
                    GWL_EXSTYLE,
                    (extended & !(WS_EX_APPWINDOW | WS_EX_TOPMOST)) as isize,
                );
                let parent_style = GetWindowLongPtrW(parent, GWL_STYLE) as u32;
                SetWindowLongPtrW(parent, GWL_STYLE, (parent_style | WS_CLIPCHILDREN) as isize);
                SetLastError(0);
                if SetParent(lookup.found, parent).is_null() && GetLastError() != 0 {
                    return Err(format!(
                        "No se pudo integrar FFplay. {}",
                        io::Error::last_os_error()
                    ));
                }
                self.window = lookup.found;
                self.bounds = None;
            }
            if self.bounds != Some(bounds) {
                if SetWindowPos(
                    self.window,
                    HWND_TOP,
                    bounds.x,
                    bounds.y,
                    bounds.width,
                    bounds.height,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                ) == 0
                {
                    return Err(format!(
                        "No se pudo ajustar el video. {}",
                        io::Error::last_os_error()
                    ));
                }
                self.bounds = Some(bounds);
            }
        }
        Ok(true)
    }
}

struct Lookup<'a> {
    process: u32,
    title: &'a [u16],
    found: HWND,
}

unsafe extern "system" fn find_window(hwnd: HWND, data: LPARAM) -> i32 {
    let lookup = unsafe { &mut *(data as *mut Lookup<'_>) };
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    if pid != lookup.process {
        return 1;
    }
    let mut title = [0u16; 512];
    let count = unsafe { GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32) };
    if count > 0 && &title[..count as usize] == lookup.title {
        lookup.found = hwnd;
        return 0;
    }
    1
}
