import type { CommandSpec } from '../args'
import { GLOBAL_FLAGS } from '../args'

export const PAIR_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['pair'],
    summary:
      'Pair a phone or another Topo with the Topo already running here, without restarting it',
    usage:
      'topo pair [--mobile [--relay]] [--address <host>] [--grant-desktop-control] [--access full|limited] [--rotate] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'mobile',
      'relay',
      'address',
      'grant-desktop-control',
      'access',
      'rotate'
    ],
    notes: [
      'Asks the Topo running for this profile (desktop app, `topo serve`, or its service) for a pairing offer. Nothing restarts and existing clients stay connected.',
      'Without --mobile it prints an access link for another Topo (Settings → Remote Topo Servers → Add Server). --mobile prints a QR code and link for Topo Mobile.',
      '--address is the host or IP the client should dial, such as a Tailscale address. Without it Topo picks this machine’s default LAN address.',
      'The first network pairing makes a loopback-only Topo listen on every interface, as pairing from the desktop app does.',
      'Mobile pairing is LAN-only (same network or tailnet) unless --relay is given; Relay needs a signed-in desktop app.',
      'An unused offer is reused until --rotate replaces it. Clients that already paired keep their access.',
      "--grant-desktop-control lets the paired Topo drive this machine's desktop (topo computer). It applies only to an access link, not to a phone.",
      '--access limited lets the paired Topo create workspaces, terminals and agent sessions here and use only those it created (orchestration workers included). It cannot touch this machine’s own workspaces, projects, settings, accounts or skills, and never runs project setup scripts. Default is full. Change it later in Settings.',
      'Only this machine’s own user can run it: paired clients and phones cannot create pairing offers.'
    ],
    examples: [
      'topo pair --mobile',
      'topo pair --mobile --address 100.64.1.20',
      'topo pair --address 100.64.1.20',
      'topo pair --access limited',
      'topo pair --mobile --rotate --json'
    ]
  },
  {
    path: ['pair', 'requests'],
    summary: 'List devices waiting for approval to use this Topo',
    usage: 'topo pair requests [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Only appears when approval is required (topo pair require-approval on). A device that redeems a pairing link then waits here, showing a code, until it is approved or denied.',
      'Requests expire after 10 minutes; the device then needs a new pairing link.'
    ],
    examples: ['topo pair requests', 'topo pair requests --json']
  },
  {
    path: ['pair', 'approve'],
    summary: 'Approve a device waiting to use this Topo',
    usage: 'topo pair approve <code> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'code'],
    positionalArgs: ['code'],
    notes: ['Check that the code matches the one the waiting device shows before approving.'],
    examples: ['topo pair approve K7QM-2XFD']
  },
  {
    path: ['pair', 'deny'],
    summary: 'Deny a device waiting to use this Topo',
    usage: 'topo pair deny <code> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'code'],
    positionalArgs: ['code'],
    destructive: true,
    notes: ['A denied device stays out until it pairs again with a new link.'],
    examples: ['topo pair deny K7QM-2XFD']
  },
  {
    path: ['pair', 'require-approval'],
    summary: 'Show or set whether newly paired devices need approval on this host',
    usage: 'topo pair require-approval [on|off] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'state'],
    positionalArgs: ['state'],
    notes: [
      'Off by default. When on, a device that redeems a pairing link gets no access until someone approves it here (topo pair approve) or in Settings.',
      'Devices that already paired keep their access.'
    ],
    examples: ['topo pair require-approval', 'topo pair require-approval on']
  }
]
