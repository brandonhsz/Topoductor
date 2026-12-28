//! `topo-desktop-agent`: Topo's built-in VNC server. See README.md for the stdio protocol.

mod controller;
mod desktop;
mod rfb;
#[cfg(windows)]
mod service;
mod typing;

use desktop::{DesktopHandle, FitBox, SasTrigger};
use std::io::{BufRead, Write};
use std::net::TcpListener;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

const ACCEPT_TIMEOUT: Duration = Duration::from_secs(30);
static ACCEPTED: AtomicBool = AtomicBool::new(false);

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let command = args.first().map(String::as_str).unwrap_or("open");
    let result = match command {
        "open" => open(args.iter().any(|a| a == "--no-service")),
        "serve" => serve_from_args(&args),
        "type" => typing::serve(),
        "controller" => controller::serve(),
        "version" => {
            println!("{}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        #[cfg(windows)]
        "service-run" => service::host::run(),
        #[cfg(windows)]
        "install-service" => service::install::install().map(|()| emit_ok()),
        #[cfg(windows)]
        "uninstall-service" => service::install::uninstall().map(|()| emit_ok()),
        #[cfg(windows)]
        "install-service-elevated" => {
            service::elevate::run_elevated("install-service").map(|()| emit_ok())
        }
        #[cfg(windows)]
        "uninstall-service-elevated" => {
            service::elevate::run_elevated("uninstall-service").map(|()| emit_ok())
        }
        #[cfg(windows)]
        "service-status" => service::install::status().map(|status| emit(&status)),
        other => Err(format!("unknown command: {other}")),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            emit(&serde_json::json!({ "type": "error", "message": message }));
            ExitCode::FAILURE
        }
    }
}

pub fn emit(value: &serde_json::Value) {
    let mut stdout = std::io::stdout().lock();
    let _ = writeln!(stdout, "{value}");
    let _ = stdout.flush();
}

#[cfg(windows)]
fn emit_ok() {
    emit(&serde_json::json!({ "ok": true }));
}

/// Prefer the SYSTEM service (lock screen and UAC reachable); otherwise serve as this user.
fn open(no_service: bool) -> Result<(), String> {
    #[cfg(windows)]
    if !no_service {
        if let Some(lease) = service::client::open()? {
            emit(&lease.listening);
            // The lease's pipe keeps the service-side agent alive; Topo's control lines ride it.
            let mut pipe = lease.pipe;
            for line in std::io::stdin().lock().lines() {
                let Ok(line) = line else { break };
                if writeln!(pipe, "{line}").is_err() {
                    break;
                }
            }
            std::process::exit(0);
        }
    }
    let _ = no_service;
    serve("user", None)
}

fn serve_from_args(args: &[String]) -> Result<(), String> {
    let mode = flag(args, "--mode").unwrap_or("user");
    #[cfg(windows)]
    let sas = flag(args, "--sas-event")
        .and_then(|value| value.parse::<usize>().ok())
        .map(service::sas::trigger_from_inherited_event);
    #[cfg(not(windows))]
    let sas = None;
    serve(mode, sas)
}

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .map(String::as_str)
}

/// Serve exactly one authenticated loopback client, then exit.
fn serve(mode: &str, sas: Option<SasTrigger>) -> Result<(), String> {
    let desktop = DesktopHandle::spawn(sas)?;
    // Surface missing capture permission now, as an error Topo can show, not as a dropped connection.
    desktop.capture()?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = rfb::session_token::generate_token()?;
    let monitors: Vec<serde_json::Value> = desktop
        .monitors()
        .iter()
        .map(|m| {
            serde_json::json!({
                "x": m.x, "y": m.y, "width": m.width, "height": m.height, "primary": m.primary,
            })
        })
        .collect();
    emit(&serde_json::json!({
        "type": "listening",
        "port": port,
        "token": token,
        "mode": mode,
        "monitors": monitors,
    }));
    follow_control_lines(desktop.clone());
    thread::spawn(|| {
        thread::sleep(ACCEPT_TIMEOUT);
        if !ACCEPTED.load(Ordering::SeqCst) {
            std::process::exit(0);
        }
    });
    let (stream, peer) = listener.accept().map_err(|e| e.to_string())?;
    ACCEPTED.store(true, Ordering::SeqCst);
    drop(listener);
    if !peer.ip().is_loopback() {
        return Err("refused a non-loopback client".into());
    }
    rfb::server::serve_client(stream, &token, desktop)
}

/// Topo owns our lifetime through stdin and steers the stream with control lines:
/// `view <index>` / `view all` and `fit <width> <height>` / `fit off`.
fn follow_control_lines(desktop: DesktopHandle) {
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            let mut words = line.split_whitespace();
            match (words.next(), words.next(), words.next()) {
                (Some("view"), Some("all"), None) => desktop.set_view(None),
                (Some("view"), Some(index), None) => {
                    if let Ok(index) = index.parse() {
                        desktop.set_view(Some(index));
                    }
                }
                (Some("fit"), Some("off"), None) => desktop.set_fit(None),
                (Some("fit"), Some(width), Some(height)) => {
                    if let (Ok(width), Ok(height)) = (width.parse(), height.parse()) {
                        desktop.set_fit(Some(FitBox { width, height }));
                    }
                }
                _ => {}
            }
        }
        std::process::exit(0);
    });
}
