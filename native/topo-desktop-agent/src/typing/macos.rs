//! Posted `CGEvent` typing. Needs the Accessibility permission of the app that launches us.

use super::{Refusal, Typist};
use core_foundation::base::TCFType;
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::window::{
    copy_window_info, kCGNullWindowID, kCGWindowLayer, kCGWindowListExcludeDesktopElements,
    kCGWindowListOptionOnScreenOnly, kCGWindowNumber,
};
use std::thread::sleep;
use std::time::Duration;

// CGEventKeyboardSetUnicodeString keeps only the first 20 UTF-16 units of an event.
const UNITS_PER_EVENT: usize = 20;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    static kAXTrustedCheckOptionPrompt: CFStringRef;
    fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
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

impl Typist for MacTypist {
    /// The frontmost normal window; floating panels such as Topo's own pill sit on higher layers.
    fn focused(&mut self) -> Option<String> {
        let windows = copy_window_info(
            kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
            kCGNullWindowID,
        )?;
        for entry in windows.get_all_values() {
            // SAFETY: CGWindowListCopyWindowInfo returns an array of string-keyed dictionaries.
            let info: CFDictionary<CFString, CFNumber> =
                unsafe { CFDictionary::wrap_under_get_rule(entry.cast()) };
            // SAFETY: both keys are constant CFStrings, and both values are documented as CFNumbers.
            let (layer, number) = unsafe {
                (
                    info.find(CFString::wrap_under_get_rule(kCGWindowLayer)),
                    info.find(CFString::wrap_under_get_rule(kCGWindowNumber)),
                )
            };
            if layer.and_then(|value| value.to_i64()) == Some(0) {
                return number
                    .and_then(|value| value.to_i64())
                    .map(|id| id.to_string());
            }
        }
        None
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
