use super::{buttons, legion_go_s};
use serde_json::json;
use std::fs::{File, OpenOptions};
use std::io::Read;
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;
use std::time::{Duration, Instant};
use windows::core::{GUID, PCWSTR};
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    CM_Get_Device_Interface_ListW, CM_Get_Device_Interface_List_SizeW,
    CM_GET_DEVICE_INTERFACE_LIST_PRESENT, CR_SUCCESS,
};
use windows::Win32::UI::Input::XboxController::{
    XInputGetState, XINPUT_GAMEPAD, XINPUT_GAMEPAD_A, XINPUT_GAMEPAD_B, XINPUT_GAMEPAD_BACK,
    XINPUT_GAMEPAD_DPAD_DOWN, XINPUT_GAMEPAD_DPAD_LEFT, XINPUT_GAMEPAD_DPAD_RIGHT,
    XINPUT_GAMEPAD_DPAD_UP, XINPUT_GAMEPAD_LEFT_SHOULDER, XINPUT_GAMEPAD_LEFT_THUMB,
    XINPUT_GAMEPAD_RIGHT_SHOULDER, XINPUT_GAMEPAD_RIGHT_THUMB, XINPUT_GAMEPAD_START,
    XINPUT_GAMEPAD_X, XINPUT_GAMEPAD_Y, XINPUT_STATE,
};

const POLL: Duration = Duration::from_millis(15);
// Asking about an empty slot, or listing devices, is slow.
const LOOK_AGAIN: Duration = Duration::from_secs(2);
const TRIGGER_PRESSED: u8 = 100;
const GUID_DEVINTERFACE_HID: GUID = GUID::from_u128(0x4d1e55b2_f16f_11cf_88cb_001111000030);

static LEGION_PRESSED: AtomicU32 = AtomicU32::new(0);

pub fn serve() -> Result<(), String> {
    thread::spawn(|| {
        let _ = std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink());
        std::process::exit(0);
    });
    thread::spawn(follow_legion_go_s);
    let mut pads = [Pad::default(); 4];
    let mut reported = None;
    loop {
        let mut pressed = LEGION_PRESSED.load(Ordering::Relaxed);
        for (slot, pad) in (0..).zip(&mut pads) {
            pressed |= pad.read(slot);
        }
        if reported != Some(pressed) {
            reported = Some(pressed);
            crate::emit(&json!({ "type": "buttons", "buttons": buttons::pressed(pressed) }));
        }
        thread::sleep(POLL);
    }
}

#[derive(Clone, Copy, Default)]
struct Pad {
    missing_since: Option<Instant>,
}

impl Pad {
    fn read(&mut self, slot: u32) -> u32 {
        if self
            .missing_since
            .is_some_and(|since| since.elapsed() < LOOK_AGAIN)
        {
            return 0;
        }
        let mut state = XINPUT_STATE::default();
        if unsafe { XInputGetState(slot, &mut state) } != 0 {
            self.missing_since = Some(Instant::now());
            return 0;
        }
        self.missing_since = None;
        xinput_mask(&state.Gamepad)
    }
}

fn xinput_mask(pad: &XINPUT_GAMEPAD) -> u32 {
    let mut pressed = [
        (XINPUT_GAMEPAD_A, "a"),
        (XINPUT_GAMEPAD_B, "b"),
        (XINPUT_GAMEPAD_X, "x"),
        (XINPUT_GAMEPAD_Y, "y"),
        (XINPUT_GAMEPAD_DPAD_UP, "up"),
        (XINPUT_GAMEPAD_DPAD_DOWN, "down"),
        (XINPUT_GAMEPAD_DPAD_LEFT, "left"),
        (XINPUT_GAMEPAD_DPAD_RIGHT, "right"),
        (XINPUT_GAMEPAD_LEFT_SHOULDER, "lb"),
        (XINPUT_GAMEPAD_RIGHT_SHOULDER, "rb"),
        (XINPUT_GAMEPAD_LEFT_THUMB, "ls"),
        (XINPUT_GAMEPAD_RIGHT_THUMB, "rs"),
        (XINPUT_GAMEPAD_BACK, "view"),
        (XINPUT_GAMEPAD_START, "menu"),
    ]
    .iter()
    .filter(|(flag, _)| pad.wButtons.contains(*flag))
    .fold(0, |pressed, (_, name)| pressed | buttons::mask(name));
    if pad.bLeftTrigger >= TRIGGER_PRESSED {
        pressed |= buttons::mask("lt");
    }
    if pad.bRightTrigger >= TRIGGER_PRESSED {
        pressed |= buttons::mask("rt");
    }
    pressed
}

/// Sleep and mode switches drop the device, so it is looked for again.
fn follow_legion_go_s() {
    loop {
        if let Some(mut channel) = open_legion_go_s() {
            let mut report = [0u8; 64];
            while let Ok(length) = channel.read(&mut report) {
                if length == 0 {
                    break;
                }
                LEGION_PRESSED.store(
                    legion_go_s::pressed_mask(&report[1..length]),
                    Ordering::Relaxed,
                );
            }
            LEGION_PRESSED.store(0, Ordering::Relaxed);
        }
        thread::sleep(LOOK_AGAIN);
    }
}

fn open_legion_go_s() -> Option<File> {
    let path = hid_device_paths()
        .into_iter()
        .find(|path| legion_go_s::is_button_channel(path))?;
    OpenOptions::new().read(true).open(path).ok()
}

fn hid_device_paths() -> Vec<String> {
    let mut length = 0;
    let flags = CM_GET_DEVICE_INTERFACE_LIST_PRESENT;
    let sized = unsafe {
        CM_Get_Device_Interface_List_SizeW(
            &mut length,
            &GUID_DEVINTERFACE_HID,
            PCWSTR::null(),
            flags,
        )
    };
    if sized != CR_SUCCESS {
        return Vec::new();
    }
    let mut list = vec![0u16; length as usize];
    let listed = unsafe {
        CM_Get_Device_Interface_ListW(&GUID_DEVINTERFACE_HID, PCWSTR::null(), &mut list, flags)
    };
    if listed != CR_SUCCESS {
        return Vec::new();
    }
    list.split(|unit| *unit == 0)
        .filter(|path| !path.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}
