# `topo-desktop-agent`

Topo's built-in VNC server, so remote desktop works without installing TigerVNC or turning on a system screen-sharing service. It serves RFB 3.8, Tight (fill + JPEG) and Raw encodings, and DesktopSize. That is what noVNC on the phone and in the desktop viewer needs.

## Platforms

| Platform    | Capture                             | Input             |
| ----------- | ----------------------------------- | ----------------- |
| Windows     | GDI (all monitors, cursor drawn in) | `SendInput`       |
| macOS       | CoreGraphics, main display          | posted `CGEvent`s |
| Linux (X11) | `GetImage` + XFixes cursor          | XTEST             |

Wayland is refused with a clear error. Topo then falls back to a system VNC server on port 5900, if there is one.

On macOS, Topo needs **Screen Recording** and **Accessibility** permission.

## Stdio protocol

`topo-desktop-agent open` prints one JSON line and then serves exactly one loopback client:

```json
{ "type": "listening", "port": 53001, "token": "9f2c…(32 hex chars)", "mode": "user" }
```

- The client must send the 32 `token` characters before any RFB byte; anything else ends the agent. RFB then uses security type None, because Topo already authenticated the viewer through pairing and its encrypted channel. Agents before 0.2.0 printed a VNC `password` instead.
- The agent exits when its stdin closes, or after 30 s if no client connects.
- Failures print `{"type":"error","message":"..."}` and exit non-zero.

## Typing dictated text (`type`)

`topo-desktop-agent type` types into whichever app has the keyboard focus, for Topo's system-wide dictation. It reads one JSON request per line, answers each with one line, and exits when its stdin closes:

| Request                              | Reply                                                    |
| ------------------------------------ | -------------------------------------------------------- |
| `{"op":"begin","restoreToken":null}` | `{"type":"began","restoreToken":null}`, or `refused`     |
| `{"op":"held"}`                      | `{"type":"held","held":true}`                            |
| `{"op":"type","text":"hola"}`        | `{"type":"typed"}`, or `{"type":"refused","reason":"…"}` |

- `begin` remembers the focused window. Once another one has focus, `type` answers `focus-changed`.
- `began` also names the focused app: `"app":{"name":"chrome","title":"Inbox - Gmail"}`. macOS gives no title, and Wayland neither.
- `held` tells whether Ctrl, Shift, Alt or the Windows/Command key is down, so Topo knows when a held shortcut is let go. It is `null` on Wayland.
- Line breaks and tabs are typed as spaces, so dictation can never submit a message or run a command.
- Other reasons: `elevated` (a Windows app running as administrator), `permission`, `unsupported` and `failed`.

| Platform      | How it types                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Windows       | Ctrl+V, then puts the clipboard back. Windows 11's Notepad garbles bursts of Unicode key events.       |
| macOS         | `CGEvent` Unicode strings; needs **Accessibility**                                                     |
| Linux X11     | XTEST; characters the layout lacks borrow an unused keycode                                            |
| Linux Wayland | The RemoteDesktop portal (GNOME, KDE), else `wtype` if installed. It can't see which window has focus. |

## Controller buttons (`controller`)

`topo-desktop-agent controller` prints which game controller buttons are down, first at once and then on every change, whichever app has focus. It ends when stdin closes.

```json
{ "type": "buttons", "buttons": ["lb", "y1"] }
```

- Windows only. Every XInput controller counts, and presses from several are merged.
- On the Legion Go S it also reads the device's own HID channel, the only one with the back (`y1`, `y2`) and Legion (`legion-left`, `legion-right`) buttons.
- It only listens: games and other apps still get every press.

## Windows lock screen and UAC (`mode: "system"`)

A normal process cannot see or drive the Winlogon (lock screen) and UAC secure desktops. The optional **Topo Desktop Agent** service makes that possible:

1. The service binary is copied under `%ProgramFiles%\Topo Desktop Agent`, so a non-admin cannot replace what runs as SYSTEM.
2. `open` connects to `\\.\pipe\topo-desktop-agent` and checks that the server process lives in session 0, which only services do.
   - The service only accepts callers from the active console session.
   - For each caller it launches `serve --mode system` as SYSTEM inside that session.
3. The agent follows the input desktop (`OpenInputDesktop` + `SetThreadDesktop`) before every capture and input event.
4. Ctrl+Alt+Del signals an inherited event. The service answers with `SendSAS`, enabled through the `SoftwareSASGeneration` policy, which the installer sets only if it was off and restores on uninstall.

Commands:

- `install-service-elevated` / `uninstall-service-elevated`: shows one UAC prompt.
- `service-status`: prints JSON with `installed`, `running`, `installedVersion` and `version`.

Without the service, `open` serves as the current user. Everything works except the secure desktops.

## Build & test

```bash
cargo clippy --manifest-path native/topo-desktop-agent/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path native/topo-desktop-agent/Cargo.toml
node config/scripts/native-build/build-topo-desktop-agent.mjs
```
