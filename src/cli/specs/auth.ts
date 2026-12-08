import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

// Separate from `topo account` (agent accounts): this is the host's own Topo account.
export const AUTH_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['auth', 'login'],
    summary: "Sign this host's Topo in to your Topo account",
    usage: 'topo auth login [--org <id|name>] [--switch] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'org', 'switch'],
    notes: [
      'Prints a link to open in any browser, and a code. Sign in there, check the page shows the same code, and approve; nothing is pasted back.',
      'The running Topo on this host keeps the sign-in; this command never writes it. Start Topo on this host first.',
      '--switch replaces an account that is already signed in. --org picks the organization when you belong to more than one.'
    ],
    examples: ['topo auth login', 'topo auth login --org Acme', 'topo auth login --switch']
  },
  {
    path: ['auth', 'status'],
    summary: "Show which Topo account this host's Topo is signed in to",
    usage: 'topo auth status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Exits 0 when signed in and 1 otherwise.'],
    examples: ['topo auth status']
  },
  {
    path: ['auth', 'logout'],
    summary: "Sign this host's Topo out of its Topo account",
    usage: 'topo auth logout [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['topo auth logout']
  }
]
