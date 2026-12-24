import { activityMarkRegistryForStore } from './activity-marks/activity-mark-registry'
import { publishEveryonesActivityMarkChanges } from './activity-marks/teammate-activity-marks'
import {
  getCommittedStoreTrustedTopoHooks,
  mutateStoreTrustedTopoHooks,
  updateStoreUIWithHookTrust
} from './mutate-trusted-topo-hooks'
import { TopoRuntimeWithPtyForegroundProcessReads } from './runtime-client-state'
import type { ActivityMarks } from '../../../shared/agent-status/activity-marks/activity-mark-patch'
import type { PersistedUIState } from '../../../shared/topo-profiles/persisted-ui-state-types'
import type { PersistedTrustedTopoHooks } from '../../../shared/workspace-setup/topo-yaml-hook-types'
import type { UiMutateTopoHookTrustParams } from '../../../shared/rpc-contract/client-ui/client-ui-hook-trust-params'

/** While no desktop window publishes Agents-list verdicts, topod answers read state from its own activity marks. */
export abstract class TopoRuntimeWithWindowlessReadMarks extends TopoRuntimeWithPtyForegroundProcessReads {
  /** The host's activity marks while no window owns verdicts (not even withheld during reload); null otherwise. */
  readWindowlessMarks(): ActivityMarks | null {
    if (this.agentList.hasPublication()) {
      return null
    }
    return activityMarkRegistryForStore(this.store)?.marks() ?? null
  }

  getCommittedTrustedTopoHooks(): PersistedTrustedTopoHooks {
    return getCommittedStoreTrustedTopoHooks(this.store)
  }

  async mutateTopoHookTrust(params: UiMutateTopoHookTrustParams): Promise<PersistedUIState> {
    if (!this.store) {
      throw new Error('runtime_unavailable')
    }
    await mutateStoreTrustedTopoHooks(this.store, params)
    return this.getUIState()
  }

  async updateUIStateWithHookTrust(updates: Partial<PersistedUIState>): Promise<PersistedUIState> {
    if (!this.store) {
      throw new Error('runtime_unavailable')
    }
    await updateStoreUIWithHookTrust(this.store, updates)
    return this.getUIState()
  }

  protected emitAgentListChanged(paneKeys: ReadonlySet<string> | null): void {
    const botIds = this.agentListChangedBotIds(paneKeys)
    this.emitClientEvent(
      botIds ? { type: 'agentListChanged', botIds } : { type: 'agentListChanged' }
    )
  }

  /** Bots whose chats' unread marks these panes may move; undefined when any bot's may have moved. */
  protected agentListChangedBotIds(_paneKeys: ReadonlySet<string> | null): string[] | undefined {
    return undefined
  }

  protected wireActivityMarkChanges(): void {
    publishEveryonesActivityMarkChanges(this.store, (event, paneKeys) => {
      this.emitClientEvent(event)
      if (!event.accountId) {
        this.agentList.noteMarksChanged(paneKeys ?? null)
      }
    })
  }
}
