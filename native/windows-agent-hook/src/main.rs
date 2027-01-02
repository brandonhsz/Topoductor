//! Topo's native Windows agent hook, registered as `topo-agent-hook.exe <agent>`: answers
//! the agent's reply, then posts the hook payload to Topo's loopback listener and waits for
//! the reply, so status events arrive in the order the agent emitted them.
//!
//! Why native: the `.cmd` form costs a cmd.exe start (plus the user's AutoRun) and
//! a curl.exe start on every event, and only an executable runs the same way under
//! Git Bash, PowerShell, and a direct CreateProcess (#20913). The `claude` contract
//! mirrors the managed Windows script in src/main/claude/hooks/hook-script.ts. The `antigravity`
//! contract replaces the Electron-as-Node reader that src/main/antigravity/hooks/hook-script.ts
//! falls back to; that script prints agy's reply and discards this program's stdout.
//!
//! A Claude PermissionRequest is the one event whose reply can wait: Topo may hold its request
//! open and answer it, and this process prints that answer to the very prompt that spawned it.
//! `claude-statusline <file>` only captures stdin for src/main/claude/hooks/statusline-script.ts.

mod agent_process;
mod bounded_stdin;
mod plugin_copy;

use agent_process::AgentImages;
use bounded_stdin::{read_json_payload, Limits};
use std::env;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::{Duration, Instant};

// Same caps as the curl form's `--connect-timeout 0.5 --max-time 1.5`.
const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
const TOTAL_TIMEOUT: Duration = Duration::from_millis(1500);
// Same as the POSIX script: past Topo's 122 s hold, inside the hook entry's 130 s timeout.
const PERMISSION_TIMEOUT: Duration = Duration::from_secs(126);
// Matches CLAUDE_PERMISSION_REQUEST_DECISION in src/main/agent-hooks/server/claude-permission-hook-hold.ts.
const PERMISSION_DECISION_HEADER: &str =
    "X-Topo-Hook-Decision: claude-permission-request-v1\r\n";
const PERMISSION_ANSWER_START: &[u8] =
    br#"{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":""#;
const ENDPOINT_FILE_BYTE_LIMIT: u64 = 64 * 1024;
// Same cap as src/shared/agent-hook-listener/request-body.ts HOOK_REQUEST_MAX_BYTES.
const REQUEST_BYTE_LIMIT: usize = 1280 * 1024;
// agy writes its payload at spawn and kills the hook at 10 s, so stdin plus the post must
// stay far below that even when a loaded host delays this process (#41298).
const HELD_OPEN_STDIN_LIMITS: Limits = Limits {
    first_byte: Duration::from_millis(2000),
    idle: Duration::from_millis(1000),
    total: Duration::from_millis(3000),
    max_bytes: REQUEST_BYTE_LIMIT,
};
// Claude kills the hook at 10 s (#37852). Only `total` cuts a read short: a lost Stop leaves the
// pane working. No byte cap, because an early exit fails Claude's write of a large payload.
const CLAUDE_STDIN_LIMITS: Limits = Limits {
    first_byte: Duration::from_secs(6),
    idle: Duration::from_secs(6),
    total: Duration::from_secs(6),
    max_bytes: usize::MAX,
};

// Tells a calling script this build owned stdin; older builds exit 0 for a command they don't
// know, so the script falls back to its own reader. Matches windows-native-hook-executable.ts.
const HANDLED_EXIT_CODE: i32 = 17;

/// What one agent's hooks report under, and which of its env vars veto reporting.
struct Agent {
    source: &'static str,
    /// Printed before any other work; empty when the calling script answers the agent.
    reply: &'static [u8],
    /// Holds `reply` back until the payload shows whether Topo may answer a permission request.
    answers_permission: bool,
    /// Set means the event is not this pane's to report: exit without owning stdin.
    exit_vars: &'static [&'static str],
    /// Same veto when the env var holds exactly this value.
    exit_values: &'static [(&'static str, &'static str)],
    /// The caller may hold stdin open after writing one JSON value.
    stdin_limits: &'static Limits,
    /// The env var naming the event, posted as `hook_event_name`.
    event_var: Option<&'static str>,
    /// Seen only by the calling script; agent hosts that run the exe directly get 0.
    exit_code: i32,
    /// How the agent's own process is recognized; anything else first above the shells yields no identity.
    images: AgentImages,
    /// Refill pane identity from the aliases, as the agent's managed script does (#33286).
    restores_scrubbed_identity: bool,
}

/// Canonical pane identity names and the aliases CLAUDE_CODE_SUBPROCESS_ENV_SCRUB keeps; see
/// src/shared/agent-hook-listener/transport/agent-hook-scrub-safe-env.ts.
const PANE_KEY: [&str; 2] = ["TOPO_PANE_KEY", "TOPO_AGENT_PANE"];
const LAUNCH_TOKEN: [&str; 2] = ["TOPO_AGENT_LAUNCH_TOKEN", "TOPO_AGENT_LAUNCH"];

// Why first: Claude-compatible permission hooks fail closed on empty stdout (#14818).
const CLAUDE_REPLY: &[u8] = b"{}\r\n";

fn agent(name: &str) -> Option<Agent> {
    match name {
        "claude" => Some(Agent {
            source: "claude",
            // Background sessions inherit pane env (#9236, #41084); Grok/Devin replay Claude hooks.
            // Exit before draining: callers may hold stdin open indefinitely (#24907).
            exit_vars: &[
                "CLAUDE_JOB_DIR",
                "CODEBUDDY_JOB_DIR",
                "GROK_HOOK_EVENT",
                "DEVIN_PROJECT_DIR",
            ],
            // A VS Code extension session can inherit the launching Topo pane's hook credentials.
            exit_values: &[
                ("CLAUDE_CODE_ENTRYPOINT", "claude-vscode"),
                ("CODEBUDDY_SESSION_KIND", "bg"),
            ],
            reply: CLAUDE_REPLY,
            answers_permission: true,
            stdin_limits: &CLAUDE_STDIN_LIMITS,
            event_var: None,
            exit_code: 0,
            // Native installs run claude.exe; npm and bun installs run Claude Code's package script.
            images: AgentImages {
                native: &["claude.exe"],
                runtimes: &["node.exe", "bun.exe"],
                entrypoints: &["\\@anthropic-ai\\claude-code"],
            },
            restores_scrubbed_identity: true,
        }),
        "antigravity" => Some(Agent {
            source: "antigravity",
            reply: b"",
            answers_permission: false,
            exit_vars: &[],
            exit_values: &[],
            stdin_limits: &HELD_OPEN_STDIN_LIMITS,
            event_var: Some("TOPO_ANTIGRAVITY_EVENT"),
            exit_code: HANDLED_EXIT_CODE,
            images: AgentImages {
                native: &["agy.exe"],
                runtimes: &[],
                entrypoints: &[],
            },
            // Like its script: a nested agy must not claim a scrubbed Claude pane.
            restores_scrubbed_identity: false,
        }),
        _ => None,
    }
}

fn main() {
    let mut args = env::args_os().skip(1);
    let command = args.next();
    if command.as_deref().is_some_and(|name| name == "claude-statusline") {
        capture_claude_statusline(args.next());
        std::process::exit(HANDLED_EXIT_CODE);
    }
    let agent = command.and_then(|name| agent(name.to_str()?));
    let mut reply = Reply(Some(agent.as_ref().map_or(CLAUDE_REPLY, |agent| agent.reply)));
    if !agent.as_ref().is_some_and(|agent| agent.answers_permission) {
        reply.send();
    }
    // Why no stdin for an unknown agent: a newer Topo may register one this copy predates.
    let exit_code = agent.as_ref().map_or(0, |agent| agent.exit_code);
    if let Some(agent) = agent {
        run(&agent, &mut reply);
    }
    // Every early exit still answers.
    reply.send();
    // Why never a failure code: a hook failure must never block or fail the agent's tool call.
    std::process::exit(exit_code);
}

/// Writes stdin to `file`, or nothing when a limit cut the payload short.
fn capture_claude_statusline(file: Option<OsString>) {
    if let (Some(file), Some(payload)) = (file, read_json_payload(&HELD_OPEN_STDIN_LIMITS)) {
        if payload.complete {
            let _ = fs::write(file, payload.bytes);
        }
    }
}

/// The agent's one reply: whatever is printed first is the only thing printed.
struct Reply(Option<&'static [u8]>);

impl Reply {
    fn send(&mut self) {
        if let Some(neutral) = self.0.take() {
            print(neutral);
        }
    }

    fn answer(&mut self, answer: &[u8]) {
        if self.0.take().is_some() {
            print(answer);
        }
    }
}

fn print(bytes: &[u8]) {
    if !bytes.is_empty() {
        let mut stdout = io::stdout();
        let _ = stdout.write_all(bytes);
        let _ = stdout.flush();
    }
}

fn run(agent: &Agent, reply: &mut Reply) {
    let Some((pane_key, endpoint, port, token)) =
        admit_and_load_coordinates(agent, var, read_endpoint_file)
    else {
        return;
    };
    let coordinate = |key: &str| endpoint_value(&endpoint, key).unwrap_or_else(|| var(key));
    let identity_var = |names| identity_value(names, agent.restores_scrubbed_identity, var);
    if vetoes_reporting(agent, var)
        || plugin_copy::stands_down(var, |path| fs::read(path).unwrap_or_default())
    {
        return;
    }
    // Without an event var only the payload names the event, so a cut-off one reports nothing.
    let has_event_var = agent.event_var.is_some();
    let payload = match read_json_payload(agent.stdin_limits) {
        // Events without stdin still report their status.
        Some(payload) if has_event_var && payload.bytes.iter().all(u8::is_ascii_whitespace) => {
            b"{}".to_vec()
        }
        Some(payload) if has_event_var || payload.complete => payload.bytes,
        _ => return,
    };
    let awaits_answer = agent.answers_permission && is_permission_request(&payload);
    if !awaits_answer {
        reply.send();
    }
    let mut form = vec![
        ("paneKey", pane_key),
        ("tabId", var("TOPO_TAB_ID")),
        ("launchToken", identity_var(LAUNCH_TOKEN)),
        ("worktreeId", var("TOPO_WORKTREE_ID")),
        ("env", coordinate("TOPO_AGENT_HOOK_ENV")),
        ("version", coordinate("TOPO_AGENT_HOOK_VERSION")),
    ];
    if let Some(event_var) = agent.event_var {
        form.push(("hook_event_name", var(event_var)));
    }
    // Lets the host tell this agent's exit, or a process that reused its PID, from a live owner.
    let identity = agent_process::capture(&agent.images);
    let answer = post(
        agent.source,
        &port,
        &token,
        &form,
        &payload,
        identity.as_deref(),
        awaits_answer,
    );
    if let Some(answer) = answer {
        reply.answer(&answer);
    }
}

/// Inside a JSON string these quotes would be escaped, so only the real key matches.
fn is_permission_request(payload: &[u8]) -> bool {
    [
        &br#""hook_event_name":"PermissionRequest""#[..],
        &br#""hook_event_name": "PermissionRequest""#[..],
    ]
    .iter()
    .any(|key| payload.windows(key.len()).any(|window| window == *key))
}

/// The decision in a 200 reply, or None for anything else, so Claude asks as usual.
fn permission_answer(response: &[u8]) -> Option<Vec<u8>> {
    let split = response.windows(4).position(|window| window == b"\r\n\r\n")?;
    let (head, body) = (&response[..split], response[split + 4..].trim_ascii());
    let ok = head.starts_with(b"HTTP/1.1 200 ") || head.starts_with(b"HTTP/1.0 200 ");
    (ok && body.starts_with(PERMISSION_ANSWER_START) && body.ends_with(b"}}}"))
        .then(|| [body, b"\r\n"].concat())
}

/// Admits only events with pane identity before opening any endpoint file or reading stdin.
fn admit_and_load_coordinates(
    agent: &Agent,
    lookup: impl Fn(&str) -> String,
    read_endpoint: impl FnOnce() -> String,
) -> Option<(String, String, String, String)> {
    let pane_key = identity_value(PANE_KEY, agent.restores_scrubbed_identity, &lookup);
    // Why (#11549): outside a Topo pane exit before opening any endpoint file or reading stdin.
    if pane_key.is_empty() {
        return None;
    }
    // Why: refresh the listener coordinates for terminals that survived a Topo restart.
    let endpoint = read_endpoint();
    let coordinate = |key: &str| endpoint_value(&endpoint, key).unwrap_or_else(|| lookup(key));
    let port = coordinate("TOPO_AGENT_HOOK_PORT");
    let token = coordinate("TOPO_AGENT_HOOK_TOKEN");
    if port.is_empty() || token.is_empty() {
        return None;
    }
    Some((pane_key, endpoint, port, token))
}

fn var(name: &str) -> String {
    env::var_os(name)
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn vetoes_reporting(agent: &Agent, lookup: impl Fn(&str) -> String) -> bool {
    agent.exit_vars.iter().any(|name| !lookup(name).is_empty())
        || agent.exit_values.iter().any(|(name, value)| lookup(name) == *value)
}

/// The canonical value, else (when restoring) its alias, as the script prologue does.
fn identity_value(
    [name, alias]: [&str; 2],
    restores_scrubbed: bool,
    lookup: impl Fn(&str) -> String,
) -> String {
    let value = lookup(name);
    if value.is_empty() && restores_scrubbed {
        lookup(alias)
    } else {
        value
    }
}

/// The file src/shared/agent-hook-listener/transport/endpoint-publication.ts writes, or "" if unreadable.
fn read_endpoint_file() -> String {
    let mut text = String::new();
    let read = File::open(var("TOPO_AGENT_HOOK_ENDPOINT")).and_then(|file| {
        file.take(ENDPOINT_FILE_BYTE_LIMIT)
            .read_to_string(&mut text)
    });
    if read.is_err() {
        text.clear();
    }
    text
}

/// The last `set KEY=VALUE` for `key`, as `call` would leave it; `lines` strips the CRLF.
fn endpoint_value(text: &str, key: &str) -> Option<String> {
    text.lines().rev().find_map(|line| {
        let assignment = line
            .get(..4)
            .filter(|prefix| prefix.eq_ignore_ascii_case("set "))
            .and(line.get(4..))?;
        let (name, value) = assignment.split_once('=')?;
        (name == key).then(|| value.to_string())
    })
}

// Accept only custom Claude routes; keep spaces and control bytes out of the HTTP request line.
fn hook_path(source: &str, custom_path: &str) -> String {
    if source == "claude"
        && custom_path
            .strip_prefix("/hook/custom/claude/")
            .is_some_and(|id| !id.is_empty())
        && custom_path.bytes().all(|b| b.is_ascii_graphic())
    {
        custom_path.to_string()
    } else {
        format!("/hook/{source}")
    }
}

fn post(
    source: &str,
    port: &str,
    token: &str,
    form: &[(&str, String)],
    payload: &[u8],
    identity: Option<&str>,
    awaits_answer: bool,
) -> Option<Vec<u8>> {
    let port = port.parse::<u16>().ok()?;
    // A header value cannot carry control characters; such a token never authenticates anyway.
    if port == 0 || token.bytes().any(|byte| byte < 0x20 || byte == 0x7f) {
        return None;
    }
    let mut body = Vec::with_capacity(payload.len() * 3 / 2 + 512);
    for (name, value) in form {
        append_form_field(&mut body, name, value.as_bytes());
        body.push(b'&');
    }
    append_form_field(&mut body, "payload", payload);
    // Not `agentProcess`: an older Topo that can't check a Windows identity must not record one.
    // Optional, so an event near the size cap still reports without it.
    if let Some(identity) = identity {
        let mut field = Vec::with_capacity(160);
        field.push(b'&');
        append_form_field(&mut field, "windowsAgentProcess", identity.as_bytes());
        if body.len() + field.len() <= REQUEST_BYTE_LIMIT {
            body.extend_from_slice(&field);
        }
    }
    // The listener rejects a larger body, so skip the connection and the wait.
    if body.len() > REQUEST_BYTE_LIMIT {
        return None;
    }
    // Why 1.0: the server then never chunks the body this reads back.
    let (version, decision_header) = if awaits_answer {
        ("1.0", PERMISSION_DECISION_HEADER)
    } else {
        ("1.1", "")
    };
    let path = hook_path(source, &var("TOPO_CUSTOM_HOOK_PATH"));
    let mut request = format!(
        "POST {path} HTTP/{version}\r\nHost: 127.0.0.1:{port}\r\n\
         Content-Type: application/x-www-form-urlencoded\r\n\
         X-Topo-Agent-Hook-Token: {token}\r\n{decision_header}Content-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )
    .into_bytes();
    request.extend_from_slice(&body);

    let total = if awaits_answer { PERMISSION_TIMEOUT } else { TOTAL_TIMEOUT };
    let deadline = Instant::now() + total;
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, CONNECT_TIMEOUT).ok()?;
    // Why wait for the reply: the listener applies the event before answering, and an exit
    // before that would let the agent's next event overtake this one.
    if !arm(&stream, deadline) || stream.write_all(&request).is_err() || !arm(&stream, deadline) {
        return None;
    }
    if !awaits_answer {
        let _ = io::copy(&mut stream, &mut io::sink());
        return None;
    }
    let mut response = Vec::new();
    stream
        .take(REQUEST_BYTE_LIMIT as u64)
        .read_to_end(&mut response)
        .ok()?;
    permission_answer(&response)
}

/// Bounds the next socket calls by what is left of the deadline; false once it has passed.
fn arm(stream: &TcpStream, deadline: Instant) -> bool {
    let remaining = deadline.saturating_duration_since(Instant::now());
    !remaining.is_zero()
        && stream.set_read_timeout(Some(remaining)).is_ok()
        && stream.set_write_timeout(Some(remaining)).is_ok()
}

/// `name=value` using `application/x-www-form-urlencoded` (`+` for space, matching `URLSearchParams`).
fn append_form_field(body: &mut Vec<u8>, name: &str, value: &[u8]) {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    body.extend_from_slice(name.as_bytes());
    body.push(b'=');
    for &byte in value {
        if byte == b' ' {
            body.push(b'+');
        } else if byte.is_ascii_alphanumeric() || matches!(byte, b'*' | b'-' | b'.' | b'_' | b'~') {
            body.push(byte);
        } else {
            body.extend_from_slice(&[
                b'%',
                HEX[usize::from(byte >> 4)],
                HEX[usize::from(byte & 15)],
            ]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        admit_and_load_coordinates, agent, append_form_field, hook_path, identity_value,
        is_permission_request, permission_answer, vetoes_reporting, CLAUDE_REPLY,
        HANDLED_EXIT_CODE, PANE_KEY,
        REQUEST_BYTE_LIMIT,
    };
    use std::cell::Cell;

    #[test]
    fn hook_path_uses_safe_custom_path_only_for_claude() {
        let custom = "/hook/custom/claude/work-claude";
        assert_eq!(hook_path("claude", custom), custom);
        assert_eq!(hook_path("claude", ""), "/hook/claude");
        assert_eq!(hook_path("claude", "/hook/custom/claude/"), "/hook/claude");
        assert_eq!(hook_path("claude", "/hook/custom/pi/my-pi"), "/hook/claude");
        assert_eq!(hook_path("claude", "/hook/custom/status/my-http"), "/hook/claude");
        assert_eq!(hook_path("claude", "/hook/custom/claude/a\r\nX-Injected: 1"), "/hook/claude");
        assert_eq!(hook_path("claude", "/hook/custom/claude/a b"), "/hook/claude");
        assert_eq!(hook_path("codex", custom), "/hook/codex");
    }

    #[test]
    fn only_claude_restores_a_scrubbed_pane_key_from_its_alias() {
        let scrubbed = |name: &str| if name == "TOPO_AGENT_PANE" { "pane" } else { "" }.into();
        let resolve = |name| {
            identity_value(PANE_KEY, agent(name).unwrap().restores_scrubbed_identity, scrubbed)
        };
        assert_eq!(resolve("claude"), "pane");
        assert_eq!(resolve("antigravity"), "");
        let both = |name: &str| if name == "TOPO_PANE_KEY" { "live" } else { "alias" }.into();
        assert_eq!(identity_value(PANE_KEY, true, both), "live");
    }

    #[test]
    fn outside_topo_skips_endpoint_read_while_preserving_agent_replies_and_exit_codes() {
        let claude = agent("claude").unwrap();
        let agy = agent("antigravity").unwrap();
        assert_eq!(claude.reply, CLAUDE_REPLY);
        assert_eq!(claude.exit_code, 0);
        assert_eq!(agy.reply, b"");
        assert_eq!(agy.exit_code, HANDLED_EXIT_CODE);

        // Endpoint-only env (no pane key) must never open the endpoint file for either agent.
        let endpoint_only = |name: &str| match name {
            "TOPO_AGENT_HOOK_PORT" => "4321".into(),
            "TOPO_AGENT_HOOK_TOKEN" => "tok".into(),
            "TOPO_AGENT_HOOK_ENDPOINT" => "/tmp/should-not-open".into(),
            _ => String::new(),
        };
        for current in [&claude, &agy] {
            let opened = Cell::new(false);
            let result = admit_and_load_coordinates(current, endpoint_only, || {
                opened.set(true);
                "set TOPO_AGENT_HOOK_PORT=9999\r\nset TOPO_AGENT_HOOK_TOKEN=fresh\r\n".into()
            });
            assert!(result.is_none());
            assert!(!opened.get(), "endpoint file opened outside Topo for {}", current.source);
        }

        // Scrub-safe alias alone must be rejected without opening endpoint for antigravity,
        // and admitted with rotated endpoint refresh for claude.
        let alias_only = |name: &str| match name {
            "TOPO_AGENT_PANE" => "pane-alias".into(),
            "TOPO_AGENT_HOOK_PORT" => "1111".into(),
            "TOPO_AGENT_HOOK_TOKEN" => "stale".into(),
            _ => String::new(),
        };
        let agy_opened = Cell::new(false);
        assert!(admit_and_load_coordinates(&agy, alias_only, || {
            agy_opened.set(true);
            String::new()
        })
        .is_none());
        assert!(!agy_opened.get());

        let claude_opened = Cell::new(false);
        let admitted = admit_and_load_coordinates(&claude, alias_only, || {
            claude_opened.set(true);
            "set TOPO_AGENT_HOOK_PORT=2222\r\nset TOPO_AGENT_HOOK_TOKEN=rotated\r\n".into()
        });
        assert!(claude_opened.get());
        let (pane_key, _, port, token) = admitted.expect("claude alias should admit");
        assert_eq!((pane_key.as_str(), port.as_str(), token.as_str()), ("pane-alias", "2222", "rotated"));
    }

    #[test]
    fn claude_vscode_entrypoint_vetoes_only_claude_reporting() {
        let entrypoint = |value: &'static str| {
            move |name: &str| -> String {
                if name == "CLAUDE_CODE_ENTRYPOINT" { value } else { "" }.into()
            }
        };
        let claude = agent("claude").unwrap();
        assert!(vetoes_reporting(&claude, entrypoint("claude-vscode")));
        assert!(!vetoes_reporting(&claude, entrypoint("cli")));
        assert!(!vetoes_reporting(&agent("antigravity").unwrap(), entrypoint("claude-vscode")));
        let job = |name: &str| if name == "CLAUDE_JOB_DIR" { "job" } else { "" }.into();
        assert!(vetoes_reporting(&claude, job));
    }

    #[test]
    fn only_a_permission_request_waits_for_an_answer() {
        assert!(is_permission_request(br#"{"hook_event_name":"PermissionRequest"}"#));
        assert!(is_permission_request(br#"{"hook_event_name": "PermissionRequest"}"#));
        assert!(!is_permission_request(br#"{"hook_event_name":"PreToolUse"}"#));
        assert!(!is_permission_request(
            br#"{"hook_event_name":"PreToolUse","command":"\"hook_event_name\":\"PermissionRequest\""}"#
        ));
    }

    #[test]
    fn prints_only_a_whole_permission_decision() {
        let allow = r#"{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}"#;
        let reply = |status: &str, body: &str| {
            permission_answer(format!("HTTP/1.1 {status}\r\nA: b\r\n\r\n{body}").as_bytes())
        };
        assert_eq!(reply("200 OK", allow).unwrap(), format!("{allow}\r\n").as_bytes());
        assert_eq!(reply("200 OK", "{}"), None);
        assert_eq!(reply("200 OK", &allow[..allow.len() - 1]), None);
        assert_eq!(reply("200 OK", &allow.replace("PermissionRequest", "PreToolUse")), None);
        assert_eq!(reply("204 No Content", ""), None);
        assert_eq!(reply("500 Error", allow), None);
    }

    #[test]
    fn encodes_spaces_as_plus_and_percent_encodes_plus() {
        let mut body = Vec::new();
        append_form_field(&mut body, "payload", b"{\"a\": \"hello world + *\"}");
        assert_eq!(
            String::from_utf8(body).unwrap(),
            "payload=%7B%22a%22%3A+%22hello+world+%2B+*%22%7D"
        );
    }

    #[test]
    fn spaced_large_payload_stays_within_request_limit() {
        let payload = "a ".repeat(400_000);
        let mut body = Vec::new();
        append_form_field(&mut body, "payload", payload.as_bytes());
        assert!(body.len() <= REQUEST_BYTE_LIMIT);
    }
}
