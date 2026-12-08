import type { AntigravityChatAuthConfig } from '../../../../../shared/antigravity-chat-auth-config'
import {
  ANTIGRAVITY_ACCOUNT_ACTION_TIMEOUT_MS,
  type AntigravityAccountRenameResult,
  type AntigravityAccountSelectResult,
  type AntigravityAccountState,
  type AntigravityChatSignInIntent,
  type AntigravityAccountTarget
} from '../../../../../shared/antigravity-account-types'
import type { ClaudeAccountSwitchRunningSessions } from '../../../../../shared/claude-account-switch-settings'
import { isWebClientLocation } from '@/lib/web-client-location'
import {
  ANTIGRAVITY_ACCOUNTS_RUNTIME_CAPABILITY,
  ANTIGRAVITY_RUNNING_TERMINALS_RUNTIME_CAPABILITY,
  ANTIGRAVITY_CHAT_SIGN_IN_INTENT_RUNTIME_CAPABILITY,
  ANTIGRAVITY_CHAT_AUTH_CONFIG_RUNTIME_CAPABILITY,
  ANTIGRAVITY_CHAT_AUTH_DETECT_RUNTIME_CAPABILITY,
  ANTIGRAVITY_CHAT_KEY_AND_ADC_AUTH_RUNTIME_CAPABILITY,
  ANTIGRAVITY_CHAT_SIGN_IN_RUNTIME_CAPABILITY,
  ANTIGRAVITY_LOGIN_CHANGES_RUNTIME_CAPABILITY
} from '../../../../../shared/account-runtime-capabilities'
import type { RuntimeRpcSuccess } from '../../../../../shared/runtime-rpc-envelope'
import type {
  AntigravityChatApiKeyStatus,
  AntigravityChatAuthDetection
} from '../../../../../shared/rpc-contract/antigravity-accounts-params'
import type { RuntimeClientTarget } from '../../../../../shared/runtime-client-target'
import {
  assertRuntimeEnvironmentCapability,
  runtimeEnvironmentSupportsCapability
} from '../../rpc/compatibility/runtime-capability-proof'
import { callRuntimeRpc, callRuntimeRpcResponse } from '../../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../rpc/calls/runtime-rpc-result'
import { translate } from '@/i18n/i18n'
import {
  subscribeRuntimeRpc,
  type RuntimeRpcSubscriptionHandlers
} from '../../rpc/subscriptions/runtime-rpc-subscribe'

export async function callAntigravityAccounts(
  owner: RuntimeClientTarget,
  target: AntigravityAccountTarget,
  /** `ReadCurrent` only where a List answered `currentAccount.unread`, so the host has it. */
  action: 'List' | 'ReadCurrent' | 'AddCurrent' | 'Select' | 'Remove',
  accountId?: string
): Promise<AntigravityAccountState> {
  if (owner.kind === 'environment') {
    await assertRuntimeEnvironmentCapability(
      owner.environmentId,
      ANTIGRAVITY_ACCOUNTS_RUNTIME_CAPABILITY,
      'This execution host does not support native Antigravity Accounts yet. Update Topo on that host.'
    )
  }
  return callRuntimeRpc(
    owner,
    `accounts.antigravity${action}`,
    action === 'Select' || action === 'Remove' ? { target, accountId } : target,
    // Every action but List may wait on the keychain dialog that reading agy's login can raise.
    { timeoutMs: action === 'List' ? 20_000 : ANTIGRAVITY_ACCOUNT_ACTION_TIMEOUT_MS }
  )
}

/** Hosts older than account names lack the rename method; say what to do instead of the raw RPC error. */
function renameUnsupportedOnOldHost(error: unknown, hostLabel: string): unknown {
  return error instanceof RuntimeRpcCallError && error.code === 'method_not_found'
    ? new Error(
        translate(
          'accounts.rename.unsupportedHost',
          'Update Topo on {{host}} to change this setting there.',
          { host: hostLabel }
        )
      )
    : error
}

export async function renameAntigravityAccount(
  owner: RuntimeClientTarget,
  target: AntigravityAccountTarget,
  accountId: string,
  displayName: string | null,
  hostLabel: string
): Promise<AntigravityAccountRenameResult> {
  try {
    return await callRuntimeRpc<AntigravityAccountRenameResult>(
      owner,
      'accounts.antigravityRename',
      { target, accountId, displayName },
      { timeoutMs: 20_000 }
    )
  } catch (error) {
    throw owner.kind === 'environment' ? renameUnsupportedOnOldHost(error, hostLabel) : error
  }
}

/** Selects a saved account. This desktop window restarts its own agy terminals, so its host only
 *  lists them; any other client hands the host its own choice for the host's terminals. */
export async function selectAntigravityAccount(
  owner: RuntimeClientTarget,
  target: AntigravityAccountTarget,
  accountId: string,
  runningSessions: ClaudeAccountSwitchRunningSessions
): Promise<AntigravityAccountSelectResult> {
  if (owner.kind === 'environment') {
    await assertRuntimeEnvironmentCapability(
      owner.environmentId,
      ANTIGRAVITY_ACCOUNTS_RUNTIME_CAPABILITY,
      'This execution host does not support native Antigravity Accounts yet. Update Topo on that host.'
    )
  }
  const terminals =
    owner.kind === 'local' && !isWebClientLocation()
      ? { movesRunningSessions: true as const }
      : { runningSessions }
  return callRuntimeRpc(
    owner,
    'accounts.antigravitySelect',
    { target, accountId, ...terminals },
    {
      timeoutMs: ANTIGRAVITY_ACCOUNT_ACTION_TIMEOUT_MS,
      // Older hosts reject a switch that says what to do with running terminals.
      paramsForStatus: (status) =>
        owner.kind === 'local' ||
        status?.capabilities?.includes(ANTIGRAVITY_RUNNING_TERMINALS_RUNTIME_CAPABILITY)
          ? { target, accountId, ...terminals }
          : { target, accountId }
    }
  )
}

async function assertChatSignInHost(owner: RuntimeClientTarget): Promise<void> {
  if (owner.kind === 'environment') {
    await assertRuntimeEnvironmentCapability(
      owner.environmentId,
      ANTIGRAVITY_CHAT_SIGN_IN_RUNTIME_CAPABILITY,
      'This execution host does not support Antigravity chat sign-in yet. Update Topo on that host.'
    )
  }
}

export async function callAntigravityChatSignIn<TResult>(
  owner: RuntimeClientTarget,
  action: 'Start' | 'Cancel' | 'Complete',
  params?: { flowId: string; callbackUrl?: string } | { intent: AntigravityChatSignInIntent }
): Promise<RuntimeRpcSuccess<TResult>> {
  await assertChatSignInHost(owner)
  return callRuntimeRpcResponse(owner, `accounts.antigravityChatSignIn${action}`, params, {
    // Adding an account first saves agy's current login, which may wait on a keychain dialog.
    timeoutMs: action === 'Start' ? ANTIGRAVITY_ACCOUNT_ACTION_TIMEOUT_MS : 20_000,
    ...(action === 'Start'
      ? {
          paramsForStatus: (status) =>
            owner.kind === 'local' ||
            status?.capabilities?.includes(ANTIGRAVITY_CHAT_SIGN_IN_INTENT_RUNTIME_CAPABILITY)
              ? params
              : undefined
        }
      : {})
  })
}

/** The host's sign-in status: a snapshot, then one frame per newer revision. */
export async function subscribeAntigravityChatSignIn(
  owner: RuntimeClientTarget,
  handlers: RuntimeRpcSubscriptionHandlers
): Promise<{ unsubscribe: () => void }> {
  await assertChatSignInHost(owner)
  return subscribeRuntimeRpc(owner, 'accounts.antigravityChatSignInSubscribe', null, {
    ...handlers,
    onEvent: (result, runtimeId) => handlers.onEvent(Object.assign({}, result, { runtimeId }))
  })
}

/** The host's count of changes to agy's stored login, then each new count. An older host has no
 *  such stream: it answers once with a count that never moves, so its rows read once per open. */
export async function subscribeAntigravityLoginChanges(
  owner: RuntimeClientTarget,
  handlers: RuntimeRpcSubscriptionHandlers
): Promise<{ unsubscribe: () => void }> {
  if (
    owner.kind === 'environment' &&
    !(await runtimeEnvironmentSupportsCapability(
      owner.environmentId,
      ANTIGRAVITY_LOGIN_CHANGES_RUNTIME_CAPABILITY
    ))
  ) {
    handlers.onEvent({ loginRevision: 0 })
    return { unsubscribe: () => {} }
  }
  return subscribeRuntimeRpc(owner, 'accounts.antigravityLoginSubscribe', null, handlers)
}

export async function callAntigravityChatAuthConfig(
  owner: RuntimeClientTarget,
  config?: AntigravityChatAuthConfig
): Promise<AntigravityChatAuthConfig | null> {
  if (owner.kind === 'environment') {
    await assertRuntimeEnvironmentCapability(
      owner.environmentId,
      ANTIGRAVITY_CHAT_AUTH_CONFIG_RUNTIME_CAPABILITY,
      'Update Topo on this host to configure Gemini Enterprise for Antigravity chats.'
    )
  }
  return callRuntimeRpc(
    owner,
    config ? 'accounts.antigravityChatAuthApply' : 'accounts.antigravityChatAuthGet',
    config,
    { timeoutMs: 20_000 }
  )
}

/** Reads, saves or clears the Gemini API key the host's Antigravity chat uses; never returns the key. */
export async function callAntigravityChatApiKey(
  owner: RuntimeClientTarget,
  action: { kind: 'status' } | { kind: 'save'; apiKey: string } | { kind: 'clear' }
): Promise<AntigravityChatApiKeyStatus> {
  if (owner.kind === 'environment') {
    await assertRuntimeEnvironmentCapability(
      owner.environmentId,
      ANTIGRAVITY_CHAT_KEY_AND_ADC_AUTH_RUNTIME_CAPABILITY,
      'Update Topo on this host to sign Antigravity chats in with a Gemini API key.'
    )
  }
  return action.kind === 'save'
    ? callRuntimeRpc(
        owner,
        'accounts.antigravityChatApiKeySave',
        { apiKey: action.apiKey },
        {
          timeoutMs: 20_000
        }
      )
    : callRuntimeRpc(
        owner,
        action.kind === 'clear'
          ? 'accounts.antigravityChatApiKeyClear'
          : 'accounts.antigravityChatApiKeyStatus',
        undefined,
        { timeoutMs: 20_000 }
      )
}

/** The credentials the host's chat could use; null from a host too old to say. */
export async function callAntigravityChatAuthDetect(
  owner: RuntimeClientTarget
): Promise<AntigravityChatAuthDetection | null> {
  if (
    owner.kind === 'environment' &&
    !(await runtimeEnvironmentSupportsCapability(
      owner.environmentId,
      ANTIGRAVITY_CHAT_AUTH_DETECT_RUNTIME_CAPABILITY
    ))
  ) {
    return null
  }
  return callRuntimeRpc(owner, 'accounts.antigravityChatAuthDetect', undefined, {
    timeoutMs: 10_000
  })
}
