//! XTEST typing. Characters the layout lacks borrow an unused keycode for as long as they are needed.

use super::{Refusal, TargetApp, Typist};
use std::collections::HashMap;
use std::thread::sleep;
use std::time::{Duration, Instant};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{AtomEnum, ConnectionExt as _, KeyButMask, Window};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;

const KEY_PRESS: u8 = 2;
const KEY_RELEASE: u8 = 3;
const SHIFT_L: u32 = 0xffe1;
const MODIFIER_RELEASE_TIMEOUT: Duration = Duration::from_secs(3);
// Apps re-read the keymap when told it changed; typing sooner gives them the old character.
const KEYMAP_SETTLE: Duration = Duration::from_millis(40);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Key {
    code: u8,
    shift: bool,
}

struct Keymap {
    keys: HashMap<u32, Key>,
    unused: Vec<u8>,
    shift: Option<u8>,
}

struct X11Typist {
    conn: RustConnection,
    root: Window,
    active_window: u32,
    borrowed: Vec<u8>,
}

pub fn open() -> Result<Box<dyn Typist>, Refusal> {
    let (conn, screen) = x11rb::connect(None).map_err(|_| Refusal::Unsupported)?;
    let root = conn.setup().roots[screen].root;
    conn.xtest_get_version(2, 2)
        .ok()
        .and_then(|cookie| cookie.reply().ok())
        .ok_or(Refusal::Unsupported)?;
    let active_window = conn
        .intern_atom(false, b"_NET_ACTIVE_WINDOW")
        .ok()
        .and_then(|cookie| cookie.reply().ok())
        .ok_or(Refusal::Failed)?
        .atom;
    Ok(Box::new(X11Typist {
        conn,
        root,
        active_window,
        borrowed: Vec::new(),
    }))
}

impl Typist for X11Typist {
    fn focused(&mut self) -> Option<String> {
        let active = self
            .conn
            .get_property(false, self.root, self.active_window, AtomEnum::WINDOW, 0, 1)
            .ok()?
            .reply()
            .ok()?
            .value32()
            .and_then(|mut ids| ids.next())
            .filter(|id| *id != 0);
        // Bare window managers publish no active window.
        let window = match active {
            Some(id) => id,
            None => self.conn.get_input_focus().ok()?.reply().ok()?.focus,
        };
        Some(window.to_string())
    }

    fn shortcut_held(&mut self) -> Option<bool> {
        self.modifiers().map(|mask| mask & held_modifiers() != 0)
    }

    fn target_app(&mut self) -> TargetApp {
        let window = self.focused().and_then(|id| id.parse().ok()).unwrap_or(0);
        // WM_CLASS is "instance\0Class\0".
        let class = self.text_property(window, AtomEnum::WM_CLASS.into());
        let title = self
            .conn
            .intern_atom(false, b"_NET_WM_NAME")
            .ok()
            .and_then(|cookie| cookie.reply().ok())
            .map(|reply| self.text_property(window, reply.atom));
        TargetApp {
            name: class.split('\0').nth(1).unwrap_or_default().to_string(),
            title: title.unwrap_or_default(),
        }
    }

    fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
        self.wait_for_modifier_release();
        self.type_with_keymap(text).ok_or(Refusal::Failed)
    }
}

fn held_modifiers() -> u16 {
    u16::from(KeyButMask::SHIFT | KeyButMask::CONTROL | KeyButMask::MOD1 | KeyButMask::MOD4)
}

impl X11Typist {
    fn text_property(&self, window: Window, property: u32) -> String {
        self.conn
            .get_property(false, window, property, AtomEnum::ANY, 0, 128)
            .ok()
            .and_then(|cookie| cookie.reply().ok())
            .map(|reply| String::from_utf8_lossy(&reply.value).into_owned())
            .unwrap_or_default()
    }

    fn modifiers(&self) -> Option<u16> {
        let reply = self.conn.query_pointer(self.root).ok()?.reply().ok()?;
        Some(u16::from(reply.mask))
    }

    fn wait_for_modifier_release(&self) {
        let deadline = Instant::now() + MODIFIER_RELEASE_TIMEOUT;
        while Instant::now() < deadline
            && self
                .modifiers()
                .is_some_and(|mask| mask & held_modifiers() != 0)
        {
            sleep(Duration::from_millis(15));
        }
    }

    fn keymap(&self) -> Option<Keymap> {
        let (min, max) = (self.conn.setup().min_keycode, self.conn.setup().max_keycode);
        let mapping = self
            .conn
            .get_keyboard_mapping(min, max - min + 1)
            .ok()?
            .reply()
            .ok()?;
        Some(read_keymap(
            min,
            mapping.keysyms_per_keycode as usize,
            &mapping.keysyms,
        ))
    }

    fn type_with_keymap(&mut self, text: &str) -> Option<()> {
        let keymap = self.keymap()?;
        let mask = self.modifiers()?;
        // Caps Lock or a second layout group changes what the layout's own keys type.
        let layout_usable = mask & u16::from(KeyButMask::LOCK) == 0 && (mask >> 13) & 0b11 == 0;
        for batch in plan(text, &keymap, layout_usable)? {
            for (code, keysym) in &batch.borrow {
                self.conn
                    .change_keyboard_mapping(1, *code, 4, &[*keysym; 4])
                    .ok()?;
                self.borrowed.push(*code);
            }
            if !batch.borrow.is_empty() {
                self.conn.sync().ok()?;
                sleep(KEYMAP_SETTLE);
            }
            for key in &batch.keys {
                self.press(*key, keymap.shift)?;
            }
            self.conn.sync().ok()?;
            if !batch.borrow.is_empty() {
                sleep(KEYMAP_SETTLE);
                self.return_borrowed();
            }
        }
        Some(())
    }

    fn press(&self, key: Key, shift: Option<u8>) -> Option<()> {
        let fake = |kind: u8, code: u8| {
            self.conn
                .xtest_fake_input(kind, code, 0, self.root, 0, 0, 0)
                .ok()
                .map(|_| ())
        };
        let shift = if key.shift { Some(shift?) } else { None };
        if let Some(code) = shift {
            fake(KEY_PRESS, code)?;
        }
        fake(KEY_PRESS, key.code)?;
        fake(KEY_RELEASE, key.code)?;
        if let Some(code) = shift {
            fake(KEY_RELEASE, code)?;
        }
        Some(())
    }

    fn return_borrowed(&mut self) {
        for code in self.borrowed.drain(..) {
            let _ = self.conn.change_keyboard_mapping(1, code, 1, &[0]);
        }
        let _ = self.conn.sync();
    }
}

impl Drop for X11Typist {
    fn drop(&mut self) {
        self.return_borrowed();
    }
}

fn read_keymap(min: u8, per_code: usize, keysyms: &[u32]) -> Keymap {
    let mut keymap = Keymap {
        keys: HashMap::new(),
        unused: Vec::new(),
        shift: None,
    };
    for (index, levels) in keysyms.chunks(per_code.max(1)).enumerate() {
        let code = min + index as u8;
        if levels.iter().all(|keysym| *keysym == 0) {
            keymap.unused.push(code);
            continue;
        }
        if levels.contains(&SHIFT_L) && keymap.shift.is_none() {
            keymap.shift = Some(code);
        }
        for (level, keysym) in levels.iter().take(2).enumerate().filter(|(_, k)| **k != 0) {
            keymap.keys.entry(*keysym).or_insert(Key {
                code,
                shift: level == 1,
            });
        }
    }
    keymap
}

#[derive(Default, Debug)]
struct Batch {
    borrow: Vec<(u8, u32)>,
    keys: Vec<Key>,
}

/// Groups the text so each batch borrows no more keycodes than the keyboard leaves unused.
fn plan(text: &str, keymap: &Keymap, layout_usable: bool) -> Option<Vec<Batch>> {
    let mut batches = vec![Batch::default()];
    for ch in text.chars() {
        let keysym = keysym_of(ch);
        if let Some(key) = keymap.keys.get(&keysym).filter(|_| layout_usable) {
            batches.last_mut()?.keys.push(*key);
            continue;
        }
        let known = batches.last()?.borrow.iter().find(|(_, k)| *k == keysym);
        let code = match known {
            Some((code, _)) => *code,
            None => {
                if batches.last()?.borrow.len() == keymap.unused.len() {
                    batches.push(Batch::default());
                }
                let batch = batches.last_mut()?;
                let code = *keymap.unused.get(batch.borrow.len())?;
                batch.borrow.push((code, keysym));
                code
            }
        };
        batches.last_mut()?.keys.push(Key { code, shift: false });
    }
    Some(batches)
}

/// Latin-1 keysyms equal their code point; every other character has a Unicode keysym.
pub fn keysym_of(ch: char) -> u32 {
    match ch as u32 {
        code @ (0x20..=0x7e | 0xa0..=0xff) => code,
        code => 0x0100_0000 + code,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keymap(unused: &[u8]) -> Keymap {
        Keymap {
            keys: HashMap::from([
                (
                    0x61,
                    Key {
                        code: 38,
                        shift: false,
                    },
                ),
                (
                    0x41,
                    Key {
                        code: 38,
                        shift: true,
                    },
                ),
            ]),
            unused: unused.to_vec(),
            shift: Some(50),
        }
    }

    #[test]
    fn reads_levels_shift_and_unused_keycodes() {
        let map = read_keymap(8, 2, &[0x61, 0x41, 0, 0, SHIFT_L, 0]);
        assert_eq!(
            map.keys[&0x41],
            Key {
                code: 8,
                shift: true
            }
        );
        assert_eq!((map.unused, map.shift), (vec![9], Some(10)));
    }

    #[test]
    fn borrows_a_keycode_only_for_characters_the_layout_lacks() {
        let batches = plan("añAñ", &keymap(&[200, 201]), true).unwrap();
        assert_eq!(batches.len(), 1);
        assert_eq!(batches[0].borrow, [(200, 0xf1)]);
        assert_eq!(batches[0].keys.len(), 4);
    }

    #[test]
    fn starts_a_new_batch_when_unused_keycodes_run_out() {
        let batches = plan("ñé¿", &keymap(&[200, 201]), true).unwrap();
        assert_eq!(batches.len(), 2);
        assert_eq!(batches[1].borrow, [(200, 0xbf)]);
        assert!(plan("ñ", &keymap(&[]), true).is_none());
    }

    #[test]
    fn caps_lock_borrows_every_character() {
        let batches = plan("a", &keymap(&[200]), false).unwrap();
        assert_eq!(batches[0].borrow, [(200, 0x61)]);
    }
}
