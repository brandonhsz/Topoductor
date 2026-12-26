import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  BrainPage,
  BrainProposal,
  BrainSearchMiss
} from '../../../../../shared/brain/brain-types'

export type BrainOverview = {
  pages: BrainPage[]
  inbox: BrainProposal[]
  misses: BrainSearchMiss[]
}

/** Settings shows the brain of the host it is scoped to; each host keeps its own copy. */
export async function readBrainOverview(target: RuntimeClientTarget): Promise<BrainOverview> {
  const [pages, inbox, misses] = await Promise.all([
    callRuntimeRpc<BrainPage[]>(target, 'brain.pages', {}),
    callRuntimeRpc<BrainProposal[]>(target, 'brain.inbox.list', {}),
    // A host on an older Topo has no miss log; the panel works without it.
    callRuntimeRpc<BrainSearchMiss[]>(target, 'brain.searchMisses', { limit: 20 }).catch(
      (): BrainSearchMiss[] => []
    )
  ])
  return { pages, inbox, misses }
}

export function decideBrainProposal(
  target: RuntimeClientTarget,
  proposalId: string,
  decision: 'approve' | 'reject'
): Promise<BrainPage | null> {
  return callRuntimeRpc<BrainPage | null>(target, 'brain.inbox.decide', { proposalId, decision })
}

export function verifyBrainPage(target: RuntimeClientTarget, pageId: string): Promise<BrainPage> {
  return callRuntimeRpc<BrainPage>(target, 'brain.verify', { pageId })
}

export async function forgetBrainPage(target: RuntimeClientTarget, pageId: string): Promise<void> {
  await callRuntimeRpc(target, 'brain.forget', { pageId })
}

export async function restoreBrainPage(target: RuntimeClientTarget, pageId: string): Promise<void> {
  await callRuntimeRpc(target, 'brain.restore', { pageId })
}

/** What the owner types in Settings is theirs: proposed and approved in one go. */
export async function rememberInBrain(
  target: RuntimeClientTarget,
  title: string,
  body: string
): Promise<void> {
  const proposal = await callRuntimeRpc<BrainProposal>(target, 'brain.propose', {
    scope: 'global',
    title,
    body
  })
  await decideBrainProposal(target, proposal.id, 'approve')
}
