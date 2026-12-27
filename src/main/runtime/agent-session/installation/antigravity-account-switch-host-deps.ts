import { hostAntigravityChatCanSwitchAccount } from '../../../antigravity/chat/antigravity-chat-can-switch-account'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { StructuredAgentSessionRuntimeDeps } from './structured-agent-session-runtime-contract'

/** Whether a usage-limited Antigravity chat may move to another saved account, read on ask. */
export function antigravityAccountSwitchHostDeps(
  settings: () => Pick<GlobalSettings, 'antigravityChatAuth'>
): Pick<StructuredAgentSessionRuntimeDeps, 'canSwitchAntigravityAccount'> {
  return {
    canSwitchAntigravityAccount: (record) =>
      hostAntigravityChatCanSwitchAccount(record, settings().antigravityChatAuth)
  }
}
