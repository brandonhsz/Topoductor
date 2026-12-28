//! Pastes text through the clipboard, then puts back what the user had copied.

use super::Refusal;
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData,
    GetClipboardFormatNameW, GetClipboardSequenceNumber, OpenClipboard, RegisterClipboardFormatW,
    SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};

const CF_UNICODETEXT: u32 = 13;
const OPEN_TIMEOUT: Duration = Duration::from_secs(1);
// A busy app reads the clipboard late; restoring sooner would paste the old contents instead.
const READ_GRACE: Duration = Duration::from_millis(1200);

/// The user's own clipboard, held while the dictated text borrows it.
pub struct BorrowedClipboard {
    saved: Vec<(u32, Vec<u8>)>,
    sequence: u32,
    pasted_at: Instant,
}

impl BorrowedClipboard {
    pub fn put(text: &str) -> Result<Self, Refusal> {
        let _open = OpenedClipboard::open()?;
        let saved = read_all();
        let units: Vec<u8> = text
            .encode_utf16()
            .chain([0])
            .flat_map(u16::to_le_bytes)
            .collect();
        // SAFETY: this thread holds the clipboard open.
        unsafe { EmptyClipboard() }.map_err(|_| Refusal::Failed)?;
        if !write(CF_UNICODETEXT, &units) {
            write_all(&saved);
            return Err(Refusal::Failed);
        }
        // Dictation stays out of clipboard history (Win+V), cloud sync and clipboard managers.
        for name in [
            w!("ExcludeClipboardContentFromMonitorProcessing"),
            w!("CanIncludeInClipboardHistory"),
            w!("CanUploadToCloudClipboard"),
        ] {
            write(register(name), &0u32.to_le_bytes());
        }
        drop(_open);
        Ok(Self {
            saved,
            // SAFETY: GetClipboardSequenceNumber has no preconditions.
            sequence: unsafe { GetClipboardSequenceNumber() },
            pasted_at: Instant::now(),
        })
    }

    pub fn pasted(&mut self) {
        self.pasted_at = Instant::now();
    }
}

impl Drop for BorrowedClipboard {
    fn drop(&mut self) {
        sleep(READ_GRACE.saturating_sub(self.pasted_at.elapsed()));
        let Ok(_open) = OpenedClipboard::open() else {
            return;
        };
        // Anything copied since then is newer than what we saved.
        // SAFETY: GetClipboardSequenceNumber has no preconditions; the clipboard is open for the rest.
        if unsafe { GetClipboardSequenceNumber() } == self.sequence
            && unsafe { EmptyClipboard() }.is_ok()
        {
            write_all(&self.saved);
        }
    }
}

struct OpenedClipboard;

impl OpenedClipboard {
    /// Another app may hold it for a moment.
    fn open() -> Result<Self, Refusal> {
        let deadline = Instant::now() + OPEN_TIMEOUT;
        loop {
            // SAFETY: a null owner is allowed; Drop closes what this opens.
            if unsafe { OpenClipboard(None) }.is_ok() {
                return Ok(Self);
            }
            if Instant::now() >= deadline {
                return Err(Refusal::Failed);
            }
            sleep(Duration::from_millis(15));
        }
    }
}

impl Drop for OpenedClipboard {
    fn drop(&mut self) {
        // SAFETY: only built once OpenClipboard succeeded on this thread.
        let _ = unsafe { CloseClipboard() };
    }
}

fn register(name: PCWSTR) -> u32 {
    // SAFETY: `name` is a null-terminated literal.
    unsafe { RegisterClipboardFormatW(name) }
}

fn read_all() -> Vec<(u32, Vec<u8>)> {
    let mut saved = Vec::new();
    let mut format = 0;
    loop {
        // SAFETY: the clipboard is open.
        format = unsafe { EnumClipboardFormats(format) };
        if format == 0 {
            return saved;
        }
        if !is_plain_memory(format) {
            continue;
        }
        if let Some(bytes) = read(format) {
            saved.push((format, bytes));
        }
    }
}

/// Only global memory can be copied; Windows rebuilds bitmaps from the DIB beside them, and OLE's
/// own formats point into the app that copied them.
fn is_plain_memory(format: u32) -> bool {
    match format {
        // CF_BITMAP, CF_METAFILEPICT, CF_PALETTE, CF_ENHMETAFILE.
        2 | 3 | 9 | 14 => false,
        // Owner display, their display twins, private and GDI-object ranges.
        0x80..=0x8e | 0x200..=0x3ff => false,
        0xc000.. => !matches!(
            format_name(format).as_str(),
            "DataObject"
                | "Ole Private Data"
                | "Embed Source"
                | "Embedded Object"
                | "Link Source"
                | "ObjectLink"
                | "OwnerLink"
                | "Native"
        ),
        _ => true,
    }
}

fn format_name(format: u32) -> String {
    let mut name = [0u16; 128];
    // SAFETY: the slice carries its own length.
    let length = unsafe { GetClipboardFormatNameW(format, &mut name) };
    String::from_utf16_lossy(&name[..length.max(0) as usize])
}

fn read(format: u32) -> Option<Vec<u8>> {
    // SAFETY: the clipboard is open and owns the handle, which is only read while locked.
    unsafe {
        let memory = HGLOBAL(GetClipboardData(format).ok()?.0);
        let start = GlobalLock(memory);
        if start.is_null() {
            return None;
        }
        let bytes = std::slice::from_raw_parts(start.cast::<u8>(), GlobalSize(memory)).to_vec();
        let _ = GlobalUnlock(memory);
        Some(bytes)
    }
}

fn write_all(saved: &[(u32, Vec<u8>)]) {
    for (format, bytes) in saved {
        write(*format, bytes);
    }
}

fn write(format: u32, bytes: &[u8]) -> bool {
    // SAFETY: the block is at least `bytes` long; the clipboard owns it once SetClipboardData succeeds.
    unsafe {
        let Ok(memory) = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1)) else {
            return false;
        };
        let start = GlobalLock(memory);
        if !start.is_null() {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), start.cast::<u8>(), bytes.len());
            let _ = GlobalUnlock(memory);
            if SetClipboardData(format, Some(HANDLE(memory.0))).is_ok() {
                return true;
            }
        }
        let _ = GlobalFree(Some(memory));
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn copied_text() -> Option<String> {
        let _open = OpenedClipboard::open().ok()?;
        let units: Vec<u16> = read(CF_UNICODETEXT)?
            .as_chunks()
            .0
            .iter()
            .map(|pair| u16::from_le_bytes(*pair))
            .take_while(|unit| *unit != 0)
            .collect();
        Some(String::from_utf16_lossy(&units))
    }

    // Borrows twice so that running it leaves the developer's own clipboard alone.
    #[test]
    fn gives_back_what_was_copied_unless_something_newer_was() {
        let outer = BorrowedClipboard::put("lo que copié").unwrap();
        let inner = BorrowedClipboard::put("¿Qué tal, señor? 👍").unwrap();
        assert_eq!(copied_text().as_deref(), Some("¿Qué tal, señor? 👍"));
        drop(inner);
        assert_eq!(copied_text().as_deref(), Some("lo que copié"));

        let mut stale = BorrowedClipboard::put("dictado").unwrap();
        stale.sequence = stale.sequence.wrapping_sub(1);
        drop(stale);
        assert_eq!(copied_text().as_deref(), Some("dictado"));

        // The checks above changed the clipboard after `outer`, so point it at the latest change.
        let mut outer = outer;
        // SAFETY: GetClipboardSequenceNumber has no preconditions.
        outer.sequence = unsafe { GetClipboardSequenceNumber() };
    }
}
