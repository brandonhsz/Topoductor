import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type {
  CloudAccountsOverview,
  CloudProjectView
} from '../../shared/cloud-accounts/cloud-account-types'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'

function projectParams(
  flags: Map<string, string | boolean>,
  isRemote: boolean
): { repoId?: string; worktreeId?: string; sessionId?: string } {
  const repoId = getOptionalStringFlag(flags, 'project')
  if (repoId) {
    return { repoId }
  }
  const worktreeId = getOptionalStringFlag(flags, 'worktree') ?? process.env.TOPO_WORKTREE_ID
  const sessionId = isRemote ? undefined : readInjectedAgentSessionId()
  return {
    ...(worktreeId ? { worktreeId } : {}),
    ...(sessionId ? { sessionId } : {})
  }
}

function sourceText(view: CloudProjectView): string {
  switch (view.source.kind) {
    case 'pinned':
      return 'pinned to this project'
    case 'rule':
      return `rule ${view.source.ruleKind} ${view.source.pattern}`
    case 'default':
      return 'default profile'
    case 'none':
      return 'no profile yet: add one in Settings › Cloud accounts'
  }
}

export function formatCloudProject(view: CloudProjectView): string {
  const lines = [
    `${view.repoName}: ${view.profile?.name ?? 'no profile'} (${sourceText(view)})`,
    ...view.providers.map((entry) => {
      const account = entry.account
        ? `${entry.account.scopeName} · ${entry.account.profileName}${entry.source === 'override' ? ' (chosen here)' : ''} · ${entry.account.status}`
        : 'none'
      const warning = entry.mismatch
        ? `\n    ! ${entry.mismatch.file} points at ${entry.mismatch.found}, not ${entry.mismatch.expected}`
        : ''
      return `  ${entry.label.padEnd(11)} ${account}${warning}`
    })
  ]
  if (view.env.length > 0) {
    lines.push(
      '',
      'New terminals get:',
      ...view.env.map((entry) => `  ${entry.name}=${entry.preview}`)
    )
  }
  if (view.profiles.length > 0) {
    lines.push('', `Profiles: ${view.profiles.map((profile) => profile.name).join(', ')}`)
  }
  return lines.join('\n')
}

function formatOverview(overview: CloudAccountsOverview): string {
  if (overview.profiles.length === 0) {
    return 'No cloud profiles yet. Add one in Settings › Cloud accounts.'
  }
  return overview.profiles
    .map((profile) =>
      [
        `${profile.name}${profile.isDefault ? ' (default)' : ''}`,
        ...profile.accounts.map(
          (account) => `  ${account.provider.padEnd(11)} ${account.scopeName} · ${account.status}`
        )
      ].join('\n')
    )
    .join('\n')
}

export const CLOUD_ACCOUNT_HANDLERS: Record<string, CommandHandler> = {
  'cloud-account': async ({ flags, client, json }) => {
    const profile = getOptionalStringFlag(flags, 'profile')
    const unpin = flags.get('unpin') === true
    if (flags.get('list') === true) {
      printResult(
        await client.call<CloudAccountsOverview>('cloudAccounts.overview', {}),
        json,
        formatOverview
      )
      return
    }
    if (profile && unpin) {
      throw new RuntimeClientError('invalid_argument', 'Pass a profile or --unpin, not both.')
    }
    const target = projectParams(flags, client.isRemote)
    const view =
      profile || unpin
        ? await client.call<CloudProjectView>('cloudAccounts.project.pin', {
            ...target,
            profile: unpin ? null : profile
          })
        : await client.call<CloudProjectView>('cloudAccounts.project.get', target)
    printResult(view, json, formatCloudProject)
  }
}
