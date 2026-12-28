//! Pastes with a simulated Ctrl+V. Typing the text as `SendInput` Unicode keys is not reliable: Windows 11's
//! Notepad reads a burst of them as its last letter repeated.

use super::windows_paste::BorrowedClipboard;
use super::{Refusal, TargetApp, Typist};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
    PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
    KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_INSERT, VK_LWIN, VK_MENU,
    VK_RWIN, VK_SHIFT, VK_V,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
};

const MODIFIER_RELEASE_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Default)]
pub struct WindowsTypist {
    borrowed: Option<BorrowedClipboard>,
}

impl Typist for WindowsTypist {
    fn focused(&mut self) -> Option<String> {
        // SAFETY: GetForegroundWindow has no preconditions.
        let window = unsafe { GetForegroundWindow() };
        Some((window.0 as usize).to_string())
    }

    fn target_app(&mut self) -> TargetApp {
        TargetApp {
            name: foreground_program().unwrap_or_default(),
            title: foreground_title(),
        }
    }

    fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
        if foreground_is_shielded() {
            return Err(Refusal::Elevated);
        }
        wait_for_modifier_release();
        // Restores the previous paste's clipboard first, so it is never saved as the user's own.
        self.borrowed = None;
        let mut borrowed = BorrowedClipboard::put(text)?;
        let pasted = press_paste();
        borrowed.pasted();
        self.borrowed = Some(borrowed);
        pasted
    }

    fn shortcut_held(&mut self) -> Option<bool> {
        Some(modifiers_held())
    }
}

fn press_paste() -> Result<(), Refusal> {
    // Git Bash's terminal takes Ctrl+V as a control character.
    let (modifier, key, flags) = if foreground_class() == "mintty" {
        (VK_SHIFT, VK_INSERT, KEYEVENTF_EXTENDEDKEY)
    } else {
        (VK_CONTROL, VK_V, KEYBD_EVENT_FLAGS(0))
    };
    let inputs = [
        key_input(modifier, KEYBD_EVENT_FLAGS(0)),
        key_input(key, flags),
        key_input(key, flags | KEYEVENTF_KEYUP),
        key_input(modifier, KEYEVENTF_KEYUP),
    ];
    // SAFETY: `inputs` is a valid slice of fully initialized INPUT records.
    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    (sent as usize == inputs.len())
        .then_some(())
        .ok_or(Refusal::Failed)
}

fn foreground_title() -> String {
    let mut title = [0u16; 512];
    // SAFETY: the slice carries its own length; a null window yields an empty title.
    let length = unsafe { GetWindowTextW(GetForegroundWindow(), &mut title) };
    String::from_utf16_lossy(&title[..length.max(0) as usize])
}

/// The program's file name without `.exe`, such as `WhatsApp`.
fn foreground_program() -> Option<String> {
    let mut path = [0u16; 1024];
    let mut length = path.len() as u32;
    let mut pid = 0u32;
    // SAFETY: every out-pointer outlives its call, `length` is the buffer's size, and the handle is closed.
    unsafe {
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let read = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut length,
        );
        let _ = CloseHandle(process);
        read.ok()?;
    }
    let path = String::from_utf16_lossy(&path[..length as usize]);
    let name = std::path::Path::new(&path).file_stem()?;
    Some(name.to_string_lossy().into_owned())
}

fn foreground_class() -> String {
    let mut name = [0u16; 64];
    // SAFETY: the slice carries its own length; a null window yields an empty name.
    let length = unsafe { GetClassNameW(GetForegroundWindow(), &mut name) };
    String::from_utf16_lossy(&name[..length.max(0) as usize])
}

fn modifiers_held() -> bool {
    [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN]
        .iter()
        // SAFETY: GetAsyncKeyState has no preconditions.
        .any(|key| unsafe { GetAsyncKeyState(key.0 as i32) } < 0)
}

/// The dictation shortcut may still be held; pasting under Alt or Win would trigger commands.
fn wait_for_modifier_release() {
    let deadline = Instant::now() + MODIFIER_RELEASE_TIMEOUT;
    while Instant::now() < deadline && modifiers_held() {
        sleep(Duration::from_millis(15));
    }
}

/// UIPI drops input to a higher-integrity window while SendInput still reports success.
fn foreground_is_shielded() -> bool {
    // SAFETY: GetCurrentProcess returns a pseudo handle that needs no closing.
    if is_elevated(unsafe { GetCurrentProcess() }) == Some(true) {
        return false;
    }
    let mut pid = 0u32;
    // SAFETY: `pid` outlives the call; a null window leaves it zero.
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid)) };
    if pid == 0 {
        return false;
    }
    // SAFETY: the handle is closed below.
    let Ok(process) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) })
    else {
        return true;
    };
    // An unreadable token belongs to a process above our integrity level.
    let elevated = is_elevated(process).unwrap_or(true);
    // SAFETY: `process` came from OpenProcess and is not used again.
    let _ = unsafe { CloseHandle(process) };
    elevated
}

fn is_elevated(process: HANDLE) -> Option<bool> {
    let mut token = HANDLE::default();
    // SAFETY: `token` receives a handle closed below.
    unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) }.ok()?;
    let mut elevation = TOKEN_ELEVATION::default();
    let mut length = 0u32;
    // SAFETY: the buffer is a TOKEN_ELEVATION and its exact size is passed.
    let read = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            Some(std::ptr::from_mut(&mut elevation).cast()),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut length,
        )
    };
    // SAFETY: `token` came from OpenProcessToken and is not used again.
    let _ = unsafe { CloseHandle(token) };
    read.ok().map(|()| elevation.TokenIsElevated != 0)
}

fn key_input(key: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}
