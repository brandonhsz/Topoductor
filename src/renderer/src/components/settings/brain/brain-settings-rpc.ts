import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { BrainPage, BrainProposal } from '../../../../../shared/brain/brain-types'

export type BrainOverview = { pages: BrainPage[]; inbox: BrainProposal[] }

/** Settings shows the brain of the host it is scoped to; each host keeps its own copy. */
export async function readBrainOverview(target: RuntimeClientTarget): Promise<BrainOverview> {
  const [pages, inbox] = await Promise.all([
    callRuntimeRpc<BrainPage[]>(target, 'brain.pages', {}),
    callRuntimeRpc<BrainProposal[]>(target, 'brain.inbox.list', {})
  ])
  return { pages, inbox }
}

export function decideBrainProposal(
  target: RuntimeClientTarget,
  proposalId: string,
  decision: 'approve' | 'reject'
): Promise<BrainPage | null> {
  return callRuntimeRpc(target, 'brain.inbox.decide', { proposalId, decision })
}

export function verifyBrainPage(target: RuntimeClientTarget, pageId: string): Promise<BrainPage> {
  return callRuntimeRpc(target, 'brain.verify', { pageId })
}

export async function forgetBrainPage(target: RuntimeClientTarget, pageId: string): Promise<void> {
  await callRuntimeRpc(target, 'brain.forget', { pageId })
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
