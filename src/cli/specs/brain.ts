import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

const SCOPE_NOTE =
  'Run inside a workspace chat or terminal, it sees the owner’s global memory plus this repo’s (or folder workspace’s); --worktree overrides the workspace.'

export const BRAIN_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['brain', 'search'],
    summary: 'Search the owner’s second brain',
    usage: 'topo brain search --query <text> [--limit <n>] [--worktree <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'query', 'limit'],
    notes: [
      SCOPE_NOTE,
      'Search before asking the owner something they may have told an agent already. Read a hit with `topo brain read`.'
    ],
    examples: ['topo brain search --query "deploy backend"']
  },
  {
    path: ['brain', 'read'],
    summary: 'Read one page of the second brain by id or slug',
    usage: 'topo brain read --page <id|slug> [--worktree <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'page'],
    notes: [SCOPE_NOTE],
    examples: ['topo brain read --page deploy-al-mergear']
  },
  {
    path: ['brain', 'list'],
    summary: 'List the second brain pages this workspace sees',
    usage: 'topo brain list [--worktree <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree'],
    notes: [SCOPE_NOTE],
    examples: ['topo brain list --json']
  },
  {
    path: ['brain', 'index'],
    summary: 'Print the second brain index an agent loads at start',
    usage: 'topo brain index [--worktree <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree'],
    notes: [SCOPE_NOTE],
    examples: ['topo brain index']
  },
  {
    path: ['brain', 'propose'],
    summary: 'Propose a fact for the second brain; the owner approves it',
    usage:
      'topo brain propose --title <text> (--body <text> | --body-file <path>) [--reason <text>] [--tag <tag>]... [--source <session-id>]... [--page <id>] [--scope global|here] [--worktree <selector>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'worktree',
      'title',
      'body',
      'body-file',
      'reason',
      'tag',
      'source',
      'page',
      'scope'
    ],
    repeatableFlags: ['tag', 'source'],
    notes: [
      SCOPE_NOTE,
      'Nothing is saved until the owner approves it. Propose durable facts only: decisions and why, gotchas, preferences, how something is done. Never secrets or personal data.',
      'One fact per page. --page rewrites an existing page (search first so you don’t duplicate one). --scope defaults to this repo or workspace; use global for facts that hold everywhere.'
    ],
    examples: [
      'topo brain propose --title "Deploy del backend" --body "Se hace con release-local, no con la Action." --reason "lo explicó el dueño"',
      'topo brain propose --title "Responder en español" --body "El dueño quiere respuestas en español." --scope global'
    ]
  },
  {
    path: ['brain', 'inbox'],
    summary: 'List proposals waiting for the owner',
    usage: 'topo brain inbox [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['topo brain inbox']
  },
  {
    path: ['brain', 'approve'],
    summary: 'Approve a proposal into the second brain (owner only)',
    usage: 'topo brain approve --proposal <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'proposal'],
    notes: [
      'Agents: run this only when the owner explicitly approves this proposal in this conversation.'
    ],
    examples: ['topo brain approve --proposal 3f2a…']
  },
  {
    path: ['brain', 'reject'],
    summary: 'Reject a proposal (owner only)',
    usage: 'topo brain reject --proposal <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'proposal'],
    examples: ['topo brain reject --proposal 3f2a…']
  },
  {
    path: ['brain', 'verify'],
    summary: 'Mark a page as still true today',
    usage: 'topo brain verify --page <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'page'],
    examples: ['topo brain verify --page 3f2a…']
  },
  {
    path: ['brain', 'forget'],
    summary: 'Remove a page from the second brain (owner only)',
    usage: 'topo brain forget --page <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'page'],
    notes: ['Agents: run this only when the owner explicitly asks to forget the page.'],
    examples: ['topo brain forget --page 3f2a…']
  }
]
