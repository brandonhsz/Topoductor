import { useAppStore } from '@/store/index'
import type { CodexAccountSelectionTarget } from '../../../../shared/codex-selection-lane'
import type { ClaudeAccountSwitchRunningSessions } from '../../../../shared/claude-account-switch-settings'
import type { RuntimeClientTarget } from '../../../../shared/runtime-client-target'
import {
  announceRestart,
  warnSharedSessions,
  warnUncheckedSessions
} from './claude-account-switch-toasts'
import { getClaudeAccountLabel } from './claude-account-label'
import {
  createAccountSwitchPromptStore,
  currentPtyIds,
  pickedSwitchSessions,
  type AccountSwitchPrompt,
  type AccountSwitchPromptAnswer
} from './account-switch-prompt'
import type { ClaudeHostFolders } from '../agent-session/accounts/claude/claude-pane-account-folder'
import {
  claudeLaunchAccountId,
  findClaudeSwitchSessions,
  findQueuedClaudeRestartsOnAccount,
  type ClaudeSessionMoveCandidate,
  type ClaudeSwitchSessions
} from '../agent-session/accounts/claude/claude-session-account-move'

export type ClaudeAccountSwitchPromptSessions = {
  onAccount: ClaudeSessionMoveCandidate[]
  elsewhere: (ClaudeSessionMoveCandidate & { accountLabel: string })[]
  cantMove: ClaudeSwitchSessions['cantMove']
}

export type ClaudeAccountSwitchPrompt = Omit<AccountSwitchPrompt, 'sessions'> & {
  sessions: ClaudeAccountSwitchPromptSessions
}

let switchGeneration = 0
const promptStore = createAccountSwitchPromptStore<ClaudeAccountSwitchPrompt>()
const setPrompt = promptStore.set
export const getClaudeAccountSwitchPrompt = promptStore.get
export const subscribeClaudeAccountSwitchPrompt = promptStore.subscribe

function queueClaudeRestarts(ptyIds: string[]): void {
  useAppStore.getState().queuePaneAccountRestarts(ptyIds, 'claude')
}

/** Answers the open dialog. "Don't ask again" only turns restarts on, as native chat's resume prompt does. */
export const answerClaudeAccountSwitchPrompt: AccountSwitchPromptAnswer = (
  answer,
  options = {}
) => {
  const request = promptStore.get()
  if (!request) {
    return
  }
  setPrompt(null)
  if (answer === 'restart') {
    queueClaudeRestarts(currentPtyIds(pickedSwitchSessions(request.sessions, options.ptyIds)))
  }
  if (options.dontAskAgain) {
    void useAppStore.getState().updateSettings({ claudeAccountSwitchRunningSessions: 'restart' })
  }
}

export type ClaudeAccountSnapshot = {
  state: ClaudeHostFolders
  accountId: string | null
}

/** After account selection applies, ask/restart/retain sessions on the outgoing account; show-confirmation leaves the caller’s toast. */
export async function handleRunningClaudeSessionsAfterSwitch(args: {
  owner: RuntimeClientTarget
  target: CodexAccountSelectionTarget
  before: ClaudeAccountSnapshot
  after: ClaudeAccountSnapshot
}): Promise<'show-confirmation' | 'handled'> {
  const fromAccountId = claudeLaunchAccountId(args.before.state, args.before.accountId)
  const toAccountId = claudeLaunchAccountId(args.after.state, args.after.accountId)
  // Why: a server's switch, or one between coinciding launch folders, moves nothing here.
  if (args.owner.kind !== 'local' || fromAccountId === toAccountId) {
    return 'show-confirmation'
  }
  const generation = ++switchGeneration
  setPrompt(null)
  // Why the new list: main read its folders and logins as it applied the switch.
  const host = args.after.state
  // Why: an accepted restart relaunches on whatever is selected when it runs, so it outlives switches.
  const store = useAppStore.getState()
  for (const ptyId of findQueuedClaudeRestartsOnAccount({
    owner: args.owner,
    target: args.target,
    accountId: toAccountId,
    host
  })) {
    store.consumePendingPaneAccountRestart(ptyId)
  }
  if (readPolicy() === 'keep') {
    return 'show-confirmation'
  }
  let uncheckedCount = 0
  let sharedCount = 0
  const found = await findClaudeSwitchSessions({
    owner: args.owner,
    target: args.target,
    fromAccountId,
    toAccountId,
    host,
    onUnchecked: (sessions) => {
      uncheckedCount = sessions.length
      console.warn(
        '[claude-account-switch] could not read the foreground of',
        sessions.map((session) => session.ptyId)
      )
    },
    onShared: (sessions) => {
      sharedCount = sessions.length
    }
  }).catch((error: unknown) => {
    console.warn('[claude-account-switch] session scan failed:', error)
    return null
  })
  if (generation !== switchGeneration) {
    return 'handled'
  }
  // Why re-read: the setting may change while the scan runs.
  const policy = readPolicy()
  if (policy === 'keep') {
    return 'show-confirmation'
  }
  if (uncheckedCount > 0) {
    warnUncheckedSessions(
      uncheckedCount,
      getClaudeAccountLabel(args.before.state, args.before.accountId)
    )
  }
  // Why: other sessions are listed only alongside a move, so parallel-account users get no prompt.
  if (!found || found.onAccount.length === 0) {
    if (sharedCount > 0) {
      warnSharedSessions(
        sharedCount,
        getClaudeAccountLabel(args.before.state, args.before.accountId)
      )
    }
    return 'show-confirmation'
  }
  const nextAccountLabel = getClaudeAccountLabel(args.after.state, args.after.accountId)
  const sessions: ClaudeAccountSwitchPromptSessions = {
    ...found,
    elsewhere: found.elsewhere.map((session) => ({
      ...session,
      accountLabel: getClaudeAccountLabel(args.after.state, session.accountId)
    }))
  }
  const labels = {
    previousAccountLabel: getClaudeAccountLabel(args.before.state, args.before.accountId),
    nextAccountLabel
  }
  if (policy === 'restart') {
    queueClaudeRestarts(found.onAccount.map((candidate) => candidate.ptyId))
    const others = found.elsewhere.length + found.cantMove.length
    announceRestart(found.onAccount.length, nextAccountLabel, others, () => {
      if (generation === switchGeneration) {
        setPrompt({
          id: generation,
          review: true,
          sessions: { ...sessions, onAccount: [] },
          ...labels
        })
      }
    })
    return 'handled'
  }
  setPrompt({ id: generation, sessions, ...labels })
  return 'handled'
}

function readPolicy(): ClaudeAccountSwitchRunningSessions {
  return useAppStore.getState().settings?.claudeAccountSwitchRunningSessions ?? 'ask'
}

export function resetClaudeAccountSwitchSessionsForTests(): void {
  switchGeneration = 0
  setPrompt(null)
}
