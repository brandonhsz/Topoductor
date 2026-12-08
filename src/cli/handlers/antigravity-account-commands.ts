import {
  ANTIGRAVITY_ACCOUNT_ACTION_TIMEOUT_MS,
  type AntigravityAccountSelectResult,
  type AntigravityAccountState
} from '../../shared/antigravity-account-types'
import type { HandlerContext } from '../dispatch'
import { printResult } from '../format'
import { RuntimeClientError } from '../runtime-client'
import { formatAntigravityAccounts } from './account-list-format'
import { antigravityTarget, supportsAntigravityAccounts } from './antigravity-account-host'

function formatAntigravitySelection(state: AntigravityAccountSelectResult): string {
  const roster = formatAntigravityAccounts(state)
  if (!state.runningSessions) {
    return roster
  }
  const { notMoved, restarting, fresh = 0 } = state.runningSessions
  const lines = [roster]
  if (notMoved > 0) {
    lines.push(
      notMoved === 1
        ? '1 running terminal stayed on its previous account.'
        : `${notMoved} running terminals stayed on their previous account.`
    )
  }
  if (restarting > 0) {
    lines.push(
      restarting === 1
        ? '1 terminal restart was queued.'
        : `${restarting} terminal restarts were queued.`
    )
  }
  if (fresh > 0) {
    lines.push(
      fresh === 1
        ? '1 of the queued restarts is set to start a new conversation.'
        : `${fresh} of the queued restarts are set to start new conversations.`
    )
  }
  return lines.join('\n')
}

export function antigravityAccounts(ctx: HandlerContext) {
  const { client, cwd, json } = ctx
  const target = antigravityTarget(cwd)
  const read = async () => {
    if (!(await supportsAntigravityAccounts(ctx))) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'Update or restart this Topo host to manage Antigravity accounts.'
      )
    }
    return client.call<AntigravityAccountState>('accounts.antigravityList', target)
  }
  // Selecting or removing reads agy's login, which may wait on a macOS keychain dialog.
  const timeoutMs = ANTIGRAVITY_ACCOUNT_ACTION_TIMEOUT_MS
  return {
    label: 'Antigravity',
    // Why: the native `agy` login is always one of the saved accounts; there is no
    // separate system sign-in to fall back to.
    hasSystemDefault: false,
    choices: async () =>
      (await read()).result.accounts.map((account) => ({
        id: account.id,
        names: [account.email, account.displayName, account.subject]
      })),
    list: async () => printResult(await read(), json, formatAntigravityAccounts),
    select: async (accountId: string | null) => {
      if (accountId === null) {
        throw new RuntimeClientError('invalid_argument', 'Antigravity has no system default.')
      }
      printResult(
        await client.call<AntigravityAccountSelectResult>(
          'accounts.antigravitySelect',
          { target, accountId },
          { timeoutMs }
        ),
        json,
        formatAntigravitySelection
      )
    },
    remove: async (accountId: string) =>
      printResult(
        await client.call<AntigravityAccountState>(
          'accounts.antigravityRemove',
          { target, accountId },
          { timeoutMs }
        ),
        json,
        formatAntigravityAccounts
      )
  }
}
