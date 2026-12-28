//! Types dictated text into whichever app has the keyboard focus. See README.md for the stdio protocol.

#[cfg(target_os = "linux")]
mod linux_wayland;
#[cfg(target_os = "linux")]
mod linux_x11;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
mod windows_paste;

use serde_json::{json, Value};
use std::io::BufRead;

/// Why text was not typed; Topo keeps it on the clipboard instead.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refusal {
    FocusChanged,
    /// The focused app runs as administrator, which Windows shields from our input.
    #[cfg_attr(not(windows), allow(dead_code))]
    Elevated,
    #[cfg_attr(windows, allow(dead_code))]
    Permission,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    Unsupported,
    Failed,
}

impl Refusal {
    fn code(self) -> &'static str {
        match self {
            Self::FocusChanged => "focus-changed",
            Self::Elevated => "elevated",
            Self::Permission => "permission",
            Self::Unsupported => "unsupported",
            Self::Failed => "failed",
        }
    }
}

/// The focused app, so Topo can match a tone to it. Empty where the platform hides it.
#[derive(Default)]
pub struct TargetApp {
    pub name: String,
    pub title: String,
}

pub trait Typist {
    /// Identifies the focused window, or None where the platform hides it (Wayland).
    fn focused(&mut self) -> Option<String>;
    fn target_app(&mut self) -> TargetApp {
        TargetApp::default()
    }
    fn type_text(&mut self, text: &str) -> Result<(), Refusal>;
    /// Whether the shortcut that started this is still down, or None where the platform hides it.
    fn shortcut_held(&mut self) -> Option<bool> {
        None
    }
    /// Lets the next run skip the desktop's consent prompt.
    fn restore_token(&self) -> Option<String> {
        None
    }
}

fn open_native(restore_token: Option<&str>) -> Result<Box<dyn Typist>, Refusal> {
    #[cfg(windows)]
    {
        let _ = restore_token;
        Ok(Box::new(windows::WindowsTypist::default()))
    }
    #[cfg(target_os = "macos")]
    {
        let _ = restore_token;
        macos::open()
    }
    #[cfg(target_os = "linux")]
    {
        if linux_wayland::is_session() {
            linux_wayland::open(restore_token)
        } else {
            linux_x11::open()
        }
    }
}

struct Session {
    typist: Box<dyn Typist>,
    target: Option<String>,
}

/// One JSON request per line, one JSON reply each; ends when Topo closes stdin.
pub fn serve() -> Result<(), String> {
    let mut session: Option<Session> = None;
    for line in std::io::stdin().lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        let request: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
        let reply = match request["op"].as_str() {
            Some("begin") => match begin(request["restoreToken"].as_str()) {
                Ok(mut began) => {
                    let app = began.typist.target_app();
                    let token = began.typist.restore_token();
                    session = Some(began);
                    json!({
                        "type": "began",
                        "restoreToken": token,
                        "app": { "name": app.name, "title": app.title }
                    })
                }
                Err(refusal) => refused(refusal),
            },
            Some("type") => match session.as_mut() {
                Some(session) => match session.type_text(request["text"].as_str().unwrap_or("")) {
                    Ok(()) => json!({ "type": "typed" }),
                    Err(refusal) => refused(refusal),
                },
                None => refused(Refusal::Failed),
            },
            Some("held") => {
                let held = session.as_mut().and_then(|it| it.typist.shortcut_held());
                json!({ "type": "held", "held": held })
            }
            _ => return Err("unknown typing request".into()),
        };
        crate::emit(&reply);
    }
    Ok(())
}

fn begin(restore_token: Option<&str>) -> Result<Session, Refusal> {
    let mut typist = open_native(restore_token)?;
    let target = typist.focused();
    Ok(Session { typist, target })
}

fn refused(refusal: Refusal) -> Value {
    json!({ "type": "refused", "reason": refusal.code() })
}

impl Session {
    fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
        if self.typist.focused() != self.target {
            return Err(Refusal::FocusChanged);
        }
        let text = typeable(text);
        if text.is_empty() {
            return Ok(());
        }
        self.typist.type_text(&text)
    }
}

/// Dictation never presses Enter or Tab: in a chat or a terminal that would submit or run something.
fn typeable(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| !c.is_control())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    struct FakeTypist {
        focus: Rc<RefCell<Option<String>>>,
        typed: Rc<RefCell<String>>,
    }

    impl Typist for FakeTypist {
        fn focused(&mut self) -> Option<String> {
            self.focus.borrow().clone()
        }
        fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
            self.typed.borrow_mut().push_str(text);
            Ok(())
        }
    }

    #[test]
    fn never_types_enter_tab_or_control_characters() {
        assert_eq!(typeable("rm -rf\n\tx\u{1b}[A"), "rm -rf  x[A");
        assert_eq!(typeable("¿Qué tal, señor? 👍"), "¿Qué tal, señor? 👍");
    }

    #[test]
    fn stops_typing_once_focus_moves_to_another_window() {
        let focus = Rc::new(RefCell::new(Some("a".to_string())));
        let typed = Rc::new(RefCell::new(String::new()));
        let mut session = Session {
            typist: Box::new(FakeTypist {
                focus: focus.clone(),
                typed: typed.clone(),
            }),
            target: Some("a".into()),
        };
        assert_eq!(session.type_text("hola"), Ok(()));
        *focus.borrow_mut() = Some("b".into());
        assert_eq!(session.type_text(" mundo"), Err(Refusal::FocusChanged));
        assert_eq!(*typed.borrow(), "hola");
    }
}
