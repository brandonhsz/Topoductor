//! Reports which game controller buttons are down, whichever app has focus. See README.md for the stdio protocol.

#[cfg(any(windows, test))]
mod buttons;
#[cfg(any(windows, test))]
mod legion_go_s;
#[cfg(windows)]
mod windows;

/// One line per change until Topo closes stdin.
pub fn serve() -> Result<(), String> {
    #[cfg(windows)]
    {
        windows::serve()
    }
    #[cfg(not(windows))]
    {
        Err("controllers are only read on Windows".into())
    }
}
