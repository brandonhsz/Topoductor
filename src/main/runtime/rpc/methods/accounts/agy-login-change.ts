// What a change of agy's own login on this host invalidates: the model lists taken with it and
// the checks that vouched for it.

import { agentModelCatalogStore } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { noteAgyLoginChanged } from '../../../../antigravity/antigravity-chat-route'
import { forgetAntigravityHostAcpChecks } from '../../../../antigravity/antigravity-host-acp'

/** What agy's own login served: the model lists taken with it, the chats running on it, and the
 *  checks that vouched for it. Every Antigravity catalog lists again, since each may share it. */
export function forgetAgyLogin(): void {
  noteAgyLoginChanged()
  agentModelCatalogStore.expireAgent('antigravity')
  agentModelCatalogStore.clearAgentUnavailable('antigravity', 'notSignedIn')
  // The cached answer vouched for the previous login.
  forgetAntigravityHostAcpChecks()
}
