//! One-client RFB 3.8 server: check Topo's session token, then stream changed regions on request.

use super::adaptive_quality::AdaptiveQuality;
use super::framebuffer_update::{changed_rects, ClientEncodings, UpdateWriter};
use super::pixel_format::PixelFormat;
use super::session_token::{self, TOKEN_LEN};
use crate::desktop::{DesktopHandle, Frame, InputEvent};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

// Topo already authenticated the viewer (pairing + encrypted channel), so RFB itself needs none.
const SECURITY_NONE: u8 = 1;
const DESKTOP_NAME: &str = "Topo";
// Re-check for changes this often while the client waits on an incremental update.
const IDLE_POLL: Duration = Duration::from_millis(40);
const MAX_CUT_TEXT: usize = 1 << 20;

struct ClientState {
    format: PixelFormat,
    encodings: ClientEncodings,
    pending: Option<bool>,
    /// When the viewer asked for the update after the one in flight, to measure the round trip.
    requested_at: Option<Instant>,
    force_full: bool,
    closed: bool,
}

struct Shared {
    state: Mutex<ClientState>,
    changed: Condvar,
}

pub fn serve_client(
    mut stream: TcpStream,
    token: &str,
    desktop: DesktopHandle,
) -> Result<(), String> {
    stream.set_nodelay(true).map_err(io)?;
    authenticate(&mut stream, token)?;
    let mut shared_flag = [0u8; 1];
    stream.read_exact(&mut shared_flag).map_err(io)?;

    let first = desktop.capture()?;
    let mut init = Vec::new();
    init.extend_from_slice(&(first.width as u16).to_be_bytes());
    init.extend_from_slice(&(first.height as u16).to_be_bytes());
    init.extend_from_slice(&PixelFormat::NATIVE.to_bytes());
    init.extend_from_slice(&(DESKTOP_NAME.len() as u32).to_be_bytes());
    init.extend_from_slice(DESKTOP_NAME.as_bytes());
    stream.write_all(&init).map_err(io)?;

    let shared = Arc::new(Shared {
        state: Mutex::new(ClientState {
            format: PixelFormat::NATIVE,
            encodings: ClientEncodings::default(),
            pending: None,
            requested_at: None,
            force_full: true,
            closed: false,
        }),
        changed: Condvar::new(),
    });
    let reader_stream = stream.try_clone().map_err(io)?;
    let reader_shared = shared.clone();
    let reader_desktop = desktop.clone();
    let reader = thread::spawn(move || {
        let result = read_client(reader_stream, &reader_shared, &reader_desktop);
        let mut state = reader_shared
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        state.closed = true;
        reader_shared.changed.notify_all();
        result
    });

    let written = write_updates(&mut stream, &shared, &desktop, (first.width, first.height));
    let _ = stream.shutdown(Shutdown::Both);
    let read = reader
        .join()
        .unwrap_or_else(|_| Err("reader panicked".into()));
    written.and(read)
}

fn authenticate(stream: &mut TcpStream, token: &str) -> Result<(), String> {
    let mut received = [0u8; TOKEN_LEN];
    stream.read_exact(&mut received).map_err(io)?;
    if !session_token::tokens_match(token, &received) {
        return Err("refused a client without the session token".into());
    }
    stream.write_all(b"RFB 003.008\n").map_err(io)?;
    let mut version = [0u8; 12];
    stream.read_exact(&mut version).map_err(io)?;
    let minor = match &version {
        b"RFB 003.003\n" => 3,
        b"RFB 003.007\n" => 7,
        v if v.starts_with(b"RFB 003.") => 8,
        _ => return Err("not an RFB client".into()),
    };
    if minor == 3 {
        return stream
            .write_all(&(SECURITY_NONE as u32).to_be_bytes())
            .map_err(io);
    }
    stream.write_all(&[1, SECURITY_NONE]).map_err(io)?;
    let mut chosen = [0u8; 1];
    stream.read_exact(&mut chosen).map_err(io)?;
    if chosen[0] != SECURITY_NONE {
        return Err("client chose an unsupported security type".into());
    }
    // RFB 3.7 sends no SecurityResult for None.
    if minor == 8 {
        stream.write_all(&0u32.to_be_bytes()).map_err(io)?;
    }
    Ok(())
}

fn read_client(
    mut stream: TcpStream,
    shared: &Shared,
    desktop: &DesktopHandle,
) -> Result<(), String> {
    loop {
        let mut kind = [0u8; 1];
        if stream.read_exact(&mut kind).is_err() {
            return Ok(());
        }
        match kind[0] {
            0 => {
                let mut body = [0u8; 19];
                stream.read_exact(&mut body).map_err(io)?;
                let mut format = [0u8; 16];
                format.copy_from_slice(&body[3..]);
                let format = PixelFormat::from_bytes(&format)?;
                let mut state = lock(shared);
                state.format = format;
                state.force_full = true;
            }
            2 => {
                let mut header = [0u8; 3];
                stream.read_exact(&mut header).map_err(io)?;
                let count = u16::from_be_bytes([header[1], header[2]]) as usize;
                let mut raw = vec![0u8; count * 4];
                stream.read_exact(&mut raw).map_err(io)?;
                let list: Vec<i32> = raw
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|c| i32::from_be_bytes(*c))
                    .collect();
                lock(shared).encodings = ClientEncodings::from_list(&list);
            }
            3 => {
                let mut body = [0u8; 9];
                stream.read_exact(&mut body).map_err(io)?;
                let incremental = body[0] != 0;
                let mut state = lock(shared);
                if state.pending.is_none() {
                    state.requested_at = Some(Instant::now());
                }
                // A full request wins over any incremental one already queued.
                state.pending = Some(state.pending.unwrap_or(true) && incremental);
                if !incremental {
                    state.force_full = true;
                }
                shared.changed.notify_all();
            }
            4 => {
                let mut body = [0u8; 7];
                stream.read_exact(&mut body).map_err(io)?;
                desktop.input(InputEvent::Key {
                    keysym: u32::from_be_bytes([body[3], body[4], body[5], body[6]]),
                    down: body[0] != 0,
                });
            }
            5 => {
                let mut body = [0u8; 5];
                stream.read_exact(&mut body).map_err(io)?;
                desktop.input(InputEvent::Pointer {
                    buttons: body[0],
                    x: u16::from_be_bytes([body[1], body[2]]),
                    y: u16::from_be_bytes([body[3], body[4]]),
                });
            }
            6 => {
                let mut header = [0u8; 7];
                stream.read_exact(&mut header).map_err(io)?;
                let len = i32::from_be_bytes([header[3], header[4], header[5], header[6]])
                    .unsigned_abs() as usize;
                if len > MAX_CUT_TEXT {
                    return Err("clipboard message too large".into());
                }
                let mut text = vec![0u8; len];
                stream.read_exact(&mut text).map_err(io)?;
            }
            other => return Err(format!("unsupported client message {other}")),
        }
    }
}

fn write_updates(
    stream: &mut TcpStream,
    shared: &Shared,
    desktop: &DesktopHandle,
    initial_size: (u32, u32),
) -> Result<(), String> {
    let mut last: Option<Arc<Frame>> = None;
    let mut size = initial_size;
    let mut failing = false;
    let mut quality = AdaptiveQuality::new();
    let mut sent_at: Option<Instant> = None;
    loop {
        let (format, mut encodings, force_full, requested_at) = {
            let mut state = lock(shared);
            while state.pending.is_none() && !state.closed {
                state = shared
                    .changed
                    .wait(state)
                    .unwrap_or_else(|e| e.into_inner());
            }
            if state.closed {
                return Ok(());
            }
            (
                state.format,
                state.encodings,
                state.force_full,
                state.requested_at.take(),
            )
        };
        if let (Some(sent), Some(requested)) = (sent_at, requested_at) {
            if requested > sent {
                quality.observe(requested - sent);
                sent_at = None;
            }
        }
        encodings.quality_level = quality.level(encodings.quality_level);

        // Desktop switches (lock screen, UAC) fail a capture or two; keep the session and retry.
        let frame = match desktop.capture() {
            Ok(frame) => {
                failing = false;
                frame
            }
            Err(error) => {
                if !failing {
                    eprintln!("capture failed, retrying: {error}");
                    failing = true;
                }
                thread::sleep(IDLE_POLL);
                continue;
            }
        };
        let mut writer = UpdateWriter::new(format, encodings);
        let resized = (frame.width, frame.height) != size;
        if resized {
            if !encodings.desktop_size {
                return Err("screen size changed and the client cannot resize".into());
            }
            writer.desktop_size(frame.width, frame.height);
            size = (frame.width, frame.height);
        }
        let baseline = if force_full || resized {
            None
        } else {
            last.as_deref()
        };
        for rect in changed_rects(baseline, &frame) {
            writer.rect(&frame, rect)?;
        }
        if writer.is_empty() {
            thread::sleep(IDLE_POLL);
            continue;
        }
        {
            let mut state = lock(shared);
            state.pending = None;
            // A full request that arrived mid-encode keeps its flag for the next round.
            if force_full {
                state.force_full = false;
            }
        }
        sent_at = Some(Instant::now());
        stream.write_all(&writer.finish()).map_err(io)?;
        last = Some(frame);
    }
}

fn lock(shared: &Shared) -> std::sync::MutexGuard<'_, ClientState> {
    shared.state.lock().unwrap_or_else(|e| e.into_inner())
}

fn io(error: std::io::Error) -> String {
    error.to_string()
}
