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

/// The largest frame the viewer wants; the desktop shrinks to fit it but never grows.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct FitBox {
    pub width: u32,
    pub height: u32,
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
    /// Shrink frames to fit the viewer's screen, or with None send them at full size.
    Fit(Option<FitBox>),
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

    pub fn set_fit(&self, fit: Option<FitBox>) {
        let _ = self.commands.send(Command::Fit(fit));
    }
}

fn run(mut desktop: Box<dyn Desktop>, receiver: Receiver<Command>) {
    let mut cached: Option<(Instant, Arc<Frame>)> = None;
    let mut view: Option<Monitor> = None;
    let mut fit: Option<FitBox> = None;
    // (source, sent) sizes of the last frame, to map viewer pixels back onto the screen.
    let mut shown: Option<((u32, u32), (u32, u32))> = None;
    while let Ok(command) = receiver.recv() {
        match command {
            Command::Input(InputEvent::Pointer { x, y, buttons }) => {
                let (x, y) = shown.map_or((u32::from(x), u32::from(y)), |(source, sent)| {
                    (unscale(x, source.0, sent.0), unscale(y, source.1, sent.1))
                });
                // The viewer sees only `view`; its pointer coordinates start at that monitor's corner.
                let (dx, dy) = view.map_or((0, 0), |m| (m.x, m.y));
                desktop.input(InputEvent::Pointer {
                    x: (x + dx).min(u32::from(u16::MAX)) as u16,
                    y: (y + dy).min(u32::from(u16::MAX)) as u16,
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
            Command::Fit(next) => {
                fit = next;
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
                    .map(|frame| {
                        let source = (frame.width, frame.height);
                        let frame = fit.and_then(|f| shrink(&frame, f)).unwrap_or(frame);
                        shown = Some((source, (frame.width, frame.height)));
                        frame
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

/// Maps a pixel of the shrunk frame to the centre of the screen pixels it covers.
fn unscale(value: u16, source: u32, sent: u32) -> u32 {
    if sent == 0 || sent == source {
        return u32::from(value);
    }
    let scaled = (u64::from(value) * 2 + 1) * u64::from(source) / (u64::from(sent) * 2);
    (scaled as u32).min(source.saturating_sub(1))
}

/// Area-averaged shrink that keeps the aspect ratio; None when the frame already fits.
fn shrink(frame: &Frame, fit: FitBox) -> Option<Frame> {
    if fit.width == 0 || fit.height == 0 || (frame.width <= fit.width && frame.height <= fit.height)
    {
        return None;
    }
    let scale = f64::min(
        f64::from(fit.width) / f64::from(frame.width),
        f64::from(fit.height) / f64::from(frame.height),
    );
    let width = ((f64::from(frame.width) * scale).round() as u32).clamp(1, frame.width);
    let height = ((f64::from(frame.height) * scale).round() as u32).clamp(1, frame.height);
    let span = |i: u32, out: u32, len: u32| {
        let start = (u64::from(i) * u64::from(len) / u64::from(out)) as usize;
        let end = (u64::from(i + 1) * u64::from(len) / u64::from(out)) as usize;
        (start, end.max(start + 1))
    };
    let columns: Vec<(usize, usize)> = (0..width).map(|x| span(x, width, frame.width)).collect();
    let stride = frame.width as usize * 4;
    let mut bgrx = Vec::with_capacity(width as usize * height as usize * 4);
    let mut sums = vec![[0u32; 3]; width as usize];
    for y in 0..height {
        let (top, bottom) = span(y, height, frame.height);
        sums.iter_mut().for_each(|sum| *sum = [0; 3]);
        for row in top..bottom {
            let line = &frame.bgrx[row * stride..(row + 1) * stride];
            for (sum, &(left, right)) in sums.iter_mut().zip(&columns) {
                for px in line[left * 4..right * 4].as_chunks::<4>().0 {
                    sum[0] += u32::from(px[0]);
                    sum[1] += u32::from(px[1]);
                    sum[2] += u32::from(px[2]);
                }
            }
        }
        for (sum, &(left, right)) in sums.iter().zip(&columns) {
            let count = ((right - left) * (bottom - top)) as u32;
            bgrx.extend_from_slice(&[
                (sum[0] / count) as u8,
                (sum[1] / count) as u8,
                (sum[2] / count) as u8,
                0,
            ]);
        }
    }
    Some(Frame {
        width,
        height,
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
    fn shrinks_to_fit_keeping_the_aspect_ratio() {
        let full = Frame {
            width: 4,
            height: 2,
            bgrx: [10, 20, 30, 50]
                .iter()
                .cycle()
                .take(8)
                .flat_map(|&v| [v, v, v, 0])
                .collect(),
        };
        let shrunk = shrink(
            &full,
            FitBox {
                width: 2,
                height: 2,
            },
        )
        .unwrap();
        assert_eq!((shrunk.width, shrunk.height), (2, 1));
        // Each output pixel averages a 2x2 block: (10+20+10+20)/4 and (30+50+30+50)/4.
        assert_eq!(shrunk.bgrx, vec![15, 15, 15, 0, 40, 40, 40, 0]);
        assert!(shrink(
            &full,
            FitBox {
                width: 8,
                height: 8
            }
        )
        .is_none());
    }

    #[test]
    fn maps_shrunk_pointer_pixels_back_to_the_screen() {
        assert_eq!(unscale(0, 3840, 1920), 1);
        assert_eq!(unscale(1919, 3840, 1920), 3839);
        assert_eq!(unscale(500, 1920, 1920), 500);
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
