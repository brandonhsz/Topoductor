import { createBotVersions, type BotVersions } from '../../../bots/bot-versions'
import { createBotVersionsStore } from '../../../bots/bot-versions-store'
import { localBotHomeFilesystem } from '../../../bots/workspaces/bot-home'
import { brainStoreFile, type BrainRemote } from '../../../brain/brain-ops'
import { getProfileUserDataPath } from '../../../topo-profiles/profile-storage-paths'
import type { RuntimeBotsDeps } from '../runtime-bots-contract'

/** Saved versions of each bot's home and automations, restorable by the owner. */
export function createRuntimeBotVersions({
  host,
  commands
}: Pick<RuntimeBotsDeps, 'host' | 'commands'>): BotVersions {
  return createBotVersions(createBotVersionsStore(), {
    fs: localBotHomeFilesystem,
    automations: () => host.store?.listAutomations?.() ?? [],
    updateAutomation: (id, updates) => commands().automations.updateAutomation(id, updates)
  })
}

/** The owner's second brain on this host, per profile; its SQL runs in the bots DB worker. */
export class RuntimeBrainStores {
  private readonly stores = new Map<string, BrainRemote>()

  constructor(private readonly open: (path: string) => BrainRemote) {}

  current(): BrainRemote {
    const path = brainStoreFile(getProfileUserDataPath())
    const store = this.stores.get(path) ?? this.open(path)
    this.stores.set(path, store)
    return store
  }
}
