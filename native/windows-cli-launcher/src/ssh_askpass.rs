//! Lets OpenSSH use this binary as `SSH_ASKPASS`. The prompt is controlled by the
//! server, so it must reach Topo's askpass client as argv, never through cmd.exe.

use std::env;
use std::path::PathBuf;

pub fn run_if_requested() {
    // ssh passes exactly one argument; a ProxyCommand that runs `topo` inherits these variables too.
    if env::args_os().len() != 2 {
        return;
    }
    let (Some(runtime), Some(script)) = (
        env::var_os("TOPO_SSH_ASKPASS_EXEC"),
        env::var_os("TOPO_SSH_ASKPASS_SCRIPT"),
    ) else {
        return;
    };
    for name in ["BUN_BE_BUN", "BUN_OPTIONS", "NODE_OPTIONS"] {
        env::remove_var(name);
    }
    env::set_var("ELECTRON_RUN_AS_NODE", "1");
    crate::run_cli(&PathBuf::from(runtime), &PathBuf::from(script))
}
