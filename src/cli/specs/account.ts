import { LOCAL_COMMAND_FLAGS } from '../arguments/args'
import type { CommandSpec } from '../discovery/command-spec'

// Terminal login lets headless hosts manage accounts without the desktop login UI.
export const ACCOUNT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['account', 'add'],
    summary: 'Add a managed agent account by signing in on this Topo host',
    rootHelp: { section: 'Accounts', summary: 'Add a managed agent account on this Topo host' },
    usage:
      'topo account add [--agent claude|codex|opencode|devin|muse] [--label <name>] [--integration <id>] [--method <id>] [--answer <key=value>]... [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'agent', 'label', 'integration', 'method', 'answer'],
    repeatableFlags: ['answer'],
    notes: [
      'Runs the agent login (`claude login` / `codex login`) in this terminal, then registers the account with the local Topo runtime.',
      'Codex uses device authorization so the browser can complete sign-in from a different machine.',
      'OpenCode 2 uses `opencode auth login --standalone` in private XDG directories. Devin uses `devin auth login --force-manual-token-flow`.',
      'Use --integration <id> to skip the OpenCode integration picker; --label names the saved OpenCode, Devin, or Muse profile.',
      'Use --method <id> and repeated --answer <key=value> to pass OpenCode its login method and form answers, so sign-in can finish without an interactive terminal.',
      'Antigravity accounts are saved from the current `agy` login in Topo Settings > AI Provider Accounts.',
      'OpenCode, Devin, and Muse profiles apply to new explicit host agent launches. Direct SSH relay and Windows-hosted WSL selection are not supported; run the command on a headless Topo runtime on that host.',
      'Sign in with the account you want to add (e.g. use a private/incognito browser window for a second account).',
      '--agent defaults to claude. Requires the Topo runtime to be running on this machine.'
    ],
    examples: [
      'topo account add',
      'topo account add --agent codex',
      'topo account add --agent opencode --integration github-copilot --method <id> --answer <key=value>'
    ]
  },
  {
    path: ['account', 'list'],
    summary: 'List managed agent accounts on this Topo host',
    rootHelp: { section: 'Accounts' },
    usage: 'topo account list [--agent claude|codex|opencode|devin|muse|antigravity] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'agent'],
    notes: [
      "Lists the accounts on this machine with the ids `topo account select` and `topo account rm` accept. `system` is the provider's own sign-in outside Topo.",
      '`--environment` / `--pairing-code` are rejected rather than ignored; run it on the host whose accounts you want to see.'
    ],
    examples: ['topo account list', 'topo account list --agent claude']
  },
  {
    path: ['account', 'select'],
    summary: 'Select the account new agent launches use on this Topo host',
    rootHelp: { section: 'Accounts', summary: 'Select the account new agent launches use' },
    usage:
      'topo account select --agent claude|codex|opencode|devin|muse|antigravity --account <id|email|label|system> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'agent', 'account'],
    notes: [
      "--account takes an id, email or label from `topo account list`, or `system` for the provider's own sign-in. An email shared by several accounts is refused; pass the id.",
      'The selection applies to agents launched on this host after it, like the status-bar account switcher. Antigravity has no `system` default.'
    ],
    examples: [
      'topo account select --agent claude --account me@work.example',
      'topo account select --agent codex --account system',
      'topo account select --agent antigravity --account me@gmail.example'
    ]
  },
  {
    path: ['account', 'rm'],
    aliases: [['account', 'remove']],
    destructive: true,
    summary: 'Remove a managed agent account and its private data',
    rootHelp: { section: 'Accounts' },
    usage:
      'topo account rm --agent claude|codex|opencode|devin|muse|antigravity --account <id|email|label> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'agent', 'account'],
    notes: [
      'Deletes the credentials Topo saved for that account. Close its OpenCode terminals and stop other agents first. System credentials are never removed.',
      'Conversations from OpenCode terminals on this account are deleted.',
      'For Devin and Muse, this also deletes the conversation data in its profile.',
      'OpenCode chats stop automatically and continue on another login.',
      "If only this computer's own login is left, OpenCode then saves them in this computer's own history.",
      'The Antigravity account agy is signed in to cannot be removed. Removing the selected account clears the selection, so agy launches with its own login.'
    ]
  }
]
