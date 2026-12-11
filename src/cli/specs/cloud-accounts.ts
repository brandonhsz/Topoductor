import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const CLOUD_ACCOUNT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['cloud-account'],
    aliases: [['cuenta']],
    summary: 'Show or switch the cloud profile (Vercel, Cloudflare) this project uses',
    usage:
      'topo cloud-account [<profile>] [--unpin] [--list] [--project <repo-id>] [--worktree <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'profile', 'unpin', 'list', 'project', 'worktree'],
    positionalArgs: ['profile'],
    booleanFlags: ['unpin', 'list'],
    notes: [
      'With no profile it prints the project’s profile, why it applies (pinned, rule or default) and the env new terminals get, tokens masked.',
      'A profile name pins it to the project; --unpin lets the rules decide again. Terminals opened after the change get the new tokens.',
      'Inside a workspace terminal the project is the current one; --project or --worktree name another.'
    ],
    examples: ['topo cloud-account', 'topo cuenta "Avena Health"', 'topo cuenta --unpin']
  }
]
