//! Screen capture and input injection behind one thread, since Windows binds both to the calling thread's desktop.

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

// Windows maps every keysym; the other platforms only need some.
#[cfg_attr(not(windows), allow(dead_code))]
pub mod keysym;
#[cfg(target_os = "linux")]
mod linux_x11;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows_capture;
#[cfg(windows)]
mod windows_desktop_switch;
#[cfg(windows)]
mod windows_input;
#[cfg(windows)]
mod windows_native;

/// Top-down rows of B, G, R, X bytes; stride is `width * 4`.
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub bgrx: Vec<u8>,
}

#[derive(Clone, Copy, Debug)]
pub enum InputEvent {
    Pointer { x: u16, y: u16, buttons: u8 },
    Key { keysym: u32, down: bool },
}

/// A physical screen inside the captured frame, in frame pixels.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Monitor {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}

pub trait Desktop {
    fn capture(&mut self) -> Result<Frame, String>;
    fn input(&mut self, event: InputEvent);
    /// Empty when the frame is a single screen, so there is nothing to choose.
    fn monitors(&mut self) -> Vec<Monitor> {
        Vec::new()
    }
}

/// Signals a privileged helper to raise the Secure Attention Sequence (Ctrl+Alt+Del).
pub type SasTrigger = Box<dyn Fn() + Send>;

fn open_native(sas: Option<SasTrigger>) -> Result<Box<dyn Desktop>, String> {
    #[cfg(windows)]
    {
        windows_native::open(sas)
    }
    #[cfg(target_os = "linux")]
    {
        let _ = sas;
        linux_x11::open()
    }
    #[cfg(target_os = "macos")]
    {
        let _ = sas;
        macos::open()
    }
}

enum Command {
    Capture(Sender<Result<Arc<Frame>, String>>),
    Input(InputEvent),
    Monitors(Sender<Vec<Monitor>>),
    /// Show one monitor (index into `monitors()`) or, with None, the whole desktop.
    View(Option<usize>),
}

// Several update requests inside one interval share a capture; it also caps the frame rate.
const MIN_CAPTURE_INTERVAL: Duration = Duration::from_millis(33);

#[derive(Clone)]
pub struct DesktopHandle {
    commands: Sender<Command>,
}

impl DesktopHandle {
    pub fn spawn(sas: Option<SasTrigger>) -> Result<Self, String> {
        let (commands, receiver) = channel();
        let (ready_tx, ready_rx) = channel();
        thread::Builder::new()
            .name("desktop".into())
            .spawn(move || match open_native(sas) {
                Ok(desktop) => {
                    let _ = ready_tx.send(Ok(()));
                    run(desktop, receiver);
                }
                Err(error) => {
                    let _ = ready_tx.send(Err(error));
                }
            })
            .map_err(|error| error.to_string())?;
        ready_rx
            .recv()
            .map_err(|_| "desktop thread exited".to_string())??;
        Ok(Self { commands })
    }

    pub fn capture(&self) -> Result<Arc<Frame>, String> {
        let (reply, result) = channel();
        self.commands
            .send(Command::Capture(reply))
            .map_err(|_| "desktop thread exited".to_string())?;
        result
            .recv()
            .map_err(|_| "desktop thread exited".to_string())?
    }

    pub fn input(&self, event: InputEvent) {
        let _ = self.commands.send(Command::Input(event));
    }

    pub fn monitors(&self) -> Vec<Monitor> {
        let (reply, result) = channel();
        if self.commands.send(Command::Monitors(reply)).is_err() {
            return Vec::new();
        }
        result.recv().unwrap_or_default()
    }

    pub fn set_view(&self, monitor: Option<usize>) {
        let _ = self.commands.send(Command::View(monitor));
    }
}

fn run(mut desktop: Box<dyn Desktop>, receiver: Receiver<Command>) {
    let mut cached: Option<(Instant, Arc<Frame>)> = None;
    let mut view: Option<Monitor> = None;
    while let Ok(command) = receiver.recv() {
        match command {
            Command::Input(InputEvent::Pointer { x, y, buttons }) => {
                // The viewer sees only `view`; its pointer coordinates start at that monitor's corner.
                let (dx, dy) = view.map_or((0, 0), |m| (m.x, m.y));
                desktop.input(InputEvent::Pointer {
                    x: (u32::from(x) + dx).min(u32::from(u16::MAX)) as u16,
                    y: (u32::from(y) + dy).min(u32::from(u16::MAX)) as u16,
                    buttons,
                });
            }
            Command::Input(event) => desktop.input(event),
            Command::Monitors(reply) => {
                let _ = reply.send(desktop.monitors());
            }
            Command::View(index) => {
                view = index.and_then(|i| desktop.monitors().get(i).copied());
                cached = None;
            }
            Command::Capture(reply) => {
                if let Some((at, frame)) = &cached {
                    if at.elapsed() < MIN_CAPTURE_INTERVAL {
                        let _ = reply.send(Ok(frame.clone()));
                        continue;
                    }
                }
                let result = desktop
                    .capture()
                    .map(|frame| match view {
                        Some(monitor) => crop(&frame, monitor).unwrap_or(frame),
                        None => frame,
                    })
                    .map(Arc::new);
                if let Ok(frame) = &result {
                    cached = Some((Instant::now(), frame.clone()));
                }
                let _ = reply.send(result);
            }
        }
    }
}

/// None when the monitor no longer fits the frame (a display was unplugged), so the whole desktop shows.
fn crop(frame: &Frame, monitor: Monitor) -> Option<Frame> {
    if monitor.width == 0
        || monitor.height == 0
        || monitor.x + monitor.width > frame.width
        || monitor.y + monitor.height > frame.height
    {
        return None;
    }
    let stride = frame.width as usize * 4;
    let row = monitor.width as usize * 4;
    let mut bgrx = Vec::with_capacity(row * monitor.height as usize);
    for y in monitor.y..monitor.y + monitor.height {
        let start = y as usize * stride + monitor.x as usize * 4;
        bgrx.extend_from_slice(&frame.bgrx[start..start + row]);
    }
    Some(Frame {
        width: monitor.width,
        height: monitor.height,
        bgrx,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(width: u32, height: u32) -> Frame {
        let bgrx = (0..width * height)
            .flat_map(|i| [i as u8, (i >> 8) as u8, 0, 0])
            .collect();
        Frame {
            width,
            height,
            bgrx,
        }
    }

    #[test]
    fn crops_the_monitor_rows() {
        let full = frame(4, 3);
        let monitor = Monitor {
            x: 2,
            y: 1,
            width: 2,
            height: 2,
            primary: false,
        };
        let cropped = crop(&full, monitor).unwrap();
        assert_eq!((cropped.width, cropped.height), (2, 2));
        // Pixel (2,1) of the full frame is index 6; (2,2) is index 10.
        assert_eq!(cropped.bgrx[0], 6);
        assert_eq!(cropped.bgrx[8], 10);
    }

    #[test]
    fn refuses_a_monitor_outside_the_frame() {
        let monitor = Monitor {
            x: 3,
            y: 0,
            width: 2,
            height: 1,
            primary: false,
        };
        assert!(crop(&frame(4, 3), monitor).is_none());
    }
}
