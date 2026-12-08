// What a change of agy's own login on this host invalidates: the model lists taken with it and
// the checks that vouched for it.

import { agentModelCatalogStore } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import {
  noteAgyLoginChanged,
  noteAntigravityAgySignedIn,
  savedChatAuthUsesAgyLogin
} from '../../../../antigravity/antigravity-chat-route'
import { forgetAntigravityHostAcpChecks } from '../../../../antigravity/antigravity-host-acp'

type AgyLoginSettingsRuntime = {
  requireStore: () => { getSettings: () => { antigravityChatAuth?: unknown } }
}

/** What agy's own login served: the model lists taken with it, the chats running on it, and the
 *  checks that vouched for it. Every Antigravity catalog lists again, since each may share it. */
export function forgetAgyLogin(
  runtime?: AgyLoginSettingsRuntime,
  options?: { signedIn?: boolean }
): void {
  noteAgyLoginChanged()
  if (runtime && options?.signedIn) {
    const antigravityChatAuth = runtime.requireStore().getSettings().antigravityChatAuth
    if (savedChatAuthUsesAgyLogin(antigravityChatAuth)) {
      noteAntigravityAgySignedIn({ antigravityChatAuth }, { publish: false })
    }
  }
  agentModelCatalogStore.expireAgent('antigravity')
  agentModelCatalogStore.clearAgentUnavailable('antigravity', 'notSignedIn')
  // The cached answer vouched for the previous login.
  forgetAntigravityHostAcpChecks()
}
