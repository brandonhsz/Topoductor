//! Wayland typing through the desktop's RemoteDesktop portal (GNOME, KDE), else `wtype` (Sway, Hyprland).

use super::linux_x11::keysym_of;
use super::{Refusal, Typist};
use std::collections::HashMap;
use std::process::{Command, Stdio};
use zbus::blocking::{Connection, Proxy};
use zbus::zvariant::{ObjectPath, OwnedObjectPath, OwnedValue, Value};

const PORTAL: &str = "org.freedesktop.portal.Desktop";
const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
const REMOTE_DESKTOP: &str = "org.freedesktop.portal.RemoteDesktop";
const KEYBOARD: u32 = 1;
const PERSIST_UNTIL_REVOKED: u32 = 2;

type Options<'a> = HashMap<&'a str, Value<'a>>;

pub fn is_session() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|name| !name.is_empty())
        || std::env::var("XDG_SESSION_TYPE").is_ok_and(|kind| kind == "wayland")
}

pub fn open(restore_token: Option<&str>) -> Result<Box<dyn Typist>, Refusal> {
    match PortalTypist::open(restore_token) {
        Ok(typist) => Ok(Box::new(typist)),
        Err(Refusal::Permission) => Err(Refusal::Permission),
        Err(_) if wtype_installed() => Ok(Box::new(WtypeTypist)),
        Err(refusal) => Err(refusal),
    }
}

struct PortalTypist {
    portal: Proxy<'static>,
    session: OwnedObjectPath,
    restore_token: Option<String>,
}

impl PortalTypist {
    fn open(restore_token: Option<&str>) -> Result<Self, Refusal> {
        let conn = Connection::session().map_err(|_| Refusal::Unsupported)?;
        let portal = Proxy::new(&conn, PORTAL, PORTAL_PATH, REMOTE_DESKTOP)
            .map_err(|_| Refusal::Unsupported)?;
        let created = request(&conn, "topo_create", |mut options| {
            options.insert("session_handle_token", "topo_dictation".into());
            portal.call_method("CreateSession", &(options,))
        })?;
        let session = created
            .get("session_handle")
            .and_then(|value| <&str>::try_from(value).ok())
            .and_then(|path| ObjectPath::try_from(path).ok())
            .map(OwnedObjectPath::from)
            .ok_or(Refusal::Unsupported)?;
        request(&conn, "topo_devices", |mut options| {
            options.insert("types", KEYBOARD.into());
            options.insert("persist_mode", PERSIST_UNTIL_REVOKED.into());
            if let Some(token) = restore_token {
                options.insert("restore_token", token.into());
            }
            portal.call_method("SelectDevices", &(&session, options))
        })?;
        let started = request(&conn, "topo_start", |options| {
            portal.call_method("Start", &(&session, "", options))
        })?;
        let restore_token = started
            .get("restore_token")
            .and_then(|value| <&str>::try_from(value).ok())
            .map(str::to_string);
        Ok(Self {
            portal,
            session,
            restore_token,
        })
    }
}

/// Portal methods answer through a Response signal on a request object named by our handle token.
fn request<'a>(
    conn: &Connection,
    token: &'a str,
    call: impl FnOnce(Options<'a>) -> zbus::Result<zbus::Message>,
) -> Result<HashMap<String, OwnedValue>, Refusal> {
    let sender = conn
        .unique_name()
        .ok_or(Refusal::Unsupported)?
        .trim_start_matches(':')
        .replace('.', "_");
    let path = format!("{PORTAL_PATH}/request/{sender}/{token}");
    let pending = Proxy::new(conn, PORTAL, path, "org.freedesktop.portal.Request")
        .map_err(|_| Refusal::Unsupported)?;
    // Subscribed before the call, so a portal that answers at once is still heard.
    let mut responses = pending
        .receive_signal("Response")
        .map_err(|_| Refusal::Unsupported)?;
    call(HashMap::from([("handle_token", token.into())])).map_err(|_| Refusal::Unsupported)?;
    let message = responses.next().ok_or(Refusal::Unsupported)?;
    let (code, results): (u32, HashMap<String, OwnedValue>) = message
        .body()
        .deserialize()
        .map_err(|_| Refusal::Unsupported)?;
    match code {
        0 => Ok(results),
        1 => Err(Refusal::Permission),
        _ => Err(Refusal::Unsupported),
    }
}

impl Typist for PortalTypist {
    fn focused(&mut self) -> Option<String> {
        None
    }

    fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
        for ch in text.chars() {
            for state in [1u32, 0] {
                let options: Options = HashMap::new();
                self.portal
                    .call_method(
                        "NotifyKeyboardKeysym",
                        &(&self.session, options, keysym_of(ch) as i32, state),
                    )
                    .map_err(|_| Refusal::Failed)?;
            }
        }
        Ok(())
    }

    fn restore_token(&self) -> Option<String> {
        self.restore_token.clone()
    }
}

struct WtypeTypist;

fn wtype_installed() -> bool {
    std::env::var_os("PATH")
        .is_some_and(|path| std::env::split_paths(&path).any(|dir| dir.join("wtype").is_file()))
}

impl Typist for WtypeTypist {
    fn focused(&mut self) -> Option<String> {
        None
    }

    fn type_text(&mut self, text: &str) -> Result<(), Refusal> {
        // stdout carries our replies, so the child must not write to it.
        let status = Command::new("wtype")
            .args(["--", text])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|_| Refusal::Unsupported)?;
        status.success().then_some(()).ok_or(Refusal::Failed)
    }
}
