//! Posted `CGEvent` typing. Needs the Accessibility permission of the app that launches us.

use super::{Refusal, TargetApp, Typist};
use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::window::{
    copy_window_info, kCGNullWindowID, kCGWindowLayer, kCGWindowListExcludeDesktopElements,
    kCGWindowListOptionOnScreenOnly, kCGWindowNumber, kCGWindowOwnerName,
};
use std::thread::sleep;
use std::time::Duration;

// CGEventKeyboardSetUnicodeString keeps only the first 20 UTF-16 units of an event.
const UNITS_PER_EVENT: usize = 20;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    static kAXTrustedCheckOptionPrompt: CFStringRef;
    fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
    fn CGEventSourceFlagsState(state: CGEventSourceStateID) -> u64;
}

struct MacTypist {
    source: CGEventSource,
}

pub fn open() -> Result<Box<dyn Typist>, Refusal> {
    if !accessibility_allowed() {
        return Err(Refusal::Permission);
    }
    let source = CGEventSource::new(CGEventSourceStateID::Private).map_err(|_| Refusal::Failed)?;
    Ok(Box::new(MacTypist { source }))
}

/// Asks once through the system prompt, which opens the right Settings pane.
fn accessibility_allowed() -> bool {
    // SAFETY: the key is a constant CFString owned by ApplicationServices.
    let key = unsafe { CFString::wrap_under_get_rule(kAXTrustedCheckOptionPrompt) };
    let options = CFDictionary::from_CFType_pairs(&[(key, CFBoolean::true_value())]);
    // SAFETY: `options` outlives the call.
    unsafe { AXIsProcessTrustedWithOptions(options.as_concrete_TypeRef()) }
}

struct FrontWindow {
    id: i64,
    owner: String,
}

/// The frontmost normal window; floating panels such as Topo's own pill sit on higher layers.
fn frontmost_window() -> Option<FrontWindow> {
    let windows = copy_window_info(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID,
    )?;
    for entry in windows.get_all_values() {
        // SAFETY: CGWindowListCopyWindowInfo returns an array of string-keyed dictionaries.
        let info: CFDictionary<CFString, CFType> =
            unsafe { CFDictionary::wrap_under_get_rule(entry.cast()) };
        let number = |key: CFStringRef| {
            // SAFETY: the keys passed below are constant CFStrings.
            info.find(unsafe { CFString::wrap_under_get_rule(key) })
                .and_then(|value| value.downcast::<CFNumber>())
                .and_then(|value| value.to_i64())
        };
        // SAFETY: the constants are CFStrings owned by CoreGraphics.
        let (layer, id, owner_key) =
            unsafe { (kCGWindowLayer, kCGWindowNumber, kCGWindowOwnerName) };
        if number(layer) == Some(0) {
            let owner = info
                // SAFETY: as above.
                .find(unsafe { CFString::wrap_under_get_rule(owner_key) })
                .and_then(|value| value.downcast::<CFString>())
                .map(|value| value.to_string())
                .unwrap_or_default();
            return number(id).map(|id| FrontWindow { id, owner });
        }
    }
    None
}

impl Typist for MacTypist {
    fn focused(&mut self) -> Option<String> {
        frontmost_window().map(|window| window.id.to_string())
    }

    /// No title: macOS gives it only to apps with the Screen Recording permission.
    fn target_app(&mut self) -> TargetApp {
        TargetApp {
            name: frontmost_window().map(|it| it.owner).unwrap_or_default(),
            title: String::new(),
        }
    }

    fn shortcut_held(&mut self) -> Option<bool> {
        // SAFETY: CGEventSourceFlagsState has no preconditions.
        let flags = unsafe { CGEventSourceFlagsState(CGEventSourceStateID::HIDSystemState) };
        let modifiers = CGEventFlags::CGEventFlagShift
            | CGEventFlags::CGEventFlagControl
            | CGEventFlags::CGEventFlagAlternate
            | CGEventFlags::CGEventFlagCommand;
        Some(flags & modifiers.bits() != 0)
    }

    fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
        for chunk in unit_chunks(text, UNITS_PER_EVENT) {
            for down in [true, false] {
                let event = CGEvent::new_keyboard_event(self.source.clone(), 0, down)
                    .map_err(|()| Refusal::Failed)?;
                event.set_string(chunk);
                // The shortcut's modifiers may still be held; without this they would apply here.
                event.set_flags(CGEventFlags::CGEventFlagNull);
                event.post(CGEventTapLocation::HID);
            }
            // Some apps drop events posted back to back.
            sleep(Duration::from_millis(4));
        }
        Ok(())
    }
}

/// Splits on character boundaries so no surrogate pair is cut in two.
fn unit_chunks(text: &str, max_units: usize) -> Vec<&str> {
    let mut chunks = Vec::new();
    let (mut start, mut units) = (0, 0);
    for (index, ch) in text.char_indices() {
        if units + ch.len_utf16() > max_units {
            chunks.push(&text[start..index]);
            (start, units) = (index, 0);
        }
        units += ch.len_utf16();
    }
    if start < text.len() {
        chunks.push(&text[start..]);
    }
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunks_keep_surrogate_pairs_whole() {
        assert_eq!(unit_chunks("abc👍d", 4), ["abc", "👍d"]);
        assert!(unit_chunks("", 4).is_empty());
    }
}
