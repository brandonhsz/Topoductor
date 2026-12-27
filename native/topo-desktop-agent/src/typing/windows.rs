//! `SendInput` Unicode typing, so any keyboard layout types any character.

use super::{Refusal, Typist};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE, VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN,
};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

const MODIFIER_RELEASE_TIMEOUT: Duration = Duration::from_secs(3);
const UNITS_PER_BATCH: usize = 64;

pub struct WindowsTypist;

impl Typist for WindowsTypist {
    fn focused(&mut self) -> Option<String> {
        // SAFETY: GetForegroundWindow has no preconditions.
        let window = unsafe { GetForegroundWindow() };
        Some((window.0 as usize).to_string())
    }

    fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
        if foreground_is_shielded() {
            return Err(Refusal::Elevated);
        }
        wait_for_modifier_release();
        let units: Vec<u16> = text.encode_utf16().collect();
        for batch in units.chunks(UNITS_PER_BATCH) {
            let inputs: Vec<INPUT> = batch
                .iter()
                .flat_map(|unit| [unicode_key(*unit, true), unicode_key(*unit, false)])
                .collect();
            // SAFETY: `inputs` is a valid slice of fully initialized INPUT records.
            let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
            if sent as usize != inputs.len() {
                return Err(Refusal::Failed);
            }
        }
        Ok(())
    }
}

/// The dictation shortcut may still be held; typing under Ctrl, Alt or Win would trigger commands.
fn wait_for_modifier_release() {
    let deadline = Instant::now() + MODIFIER_RELEASE_TIMEOUT;
    while Instant::now() < deadline
        && [VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN]
            .iter()
            // SAFETY: GetAsyncKeyState has no preconditions.
            .any(|key| unsafe { GetAsyncKeyState(key.0 as i32) } < 0)
    {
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

fn unicode_key(unit: u16, down: bool) -> INPUT {
    let mut flags = KEYEVENTF_UNICODE;
    if !down {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(0),
                wScan: unit,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}
