// The RPCs the phone's Second Brain uses, on the computer the section shows.
import * as z from 'zod'
import type { RpcMethodName } from '../../../src/shared/rpc-contract/rpc-params-catalog.generated'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import {
  rpcResultVariant,
  type NamedRpcResultReader
} from '../transport/rpc/rpc-operation-result-reader'

const PageSchema = z.looseObject({
  id: z.string(),
  scope: z.string().catch(''),
  slug: z.string().catch(''),
  title: z.string().catch(''),
  body: z.string().catch(''),
  tags: z.array(z.string()).catch([]),
  verifiedAt: z.number().nullable().catch(null),
  updatedAt: z.number().catch(0)
})

export type PhoneBrainPage = z.output<typeof PageSchema>

const ProposalSchema = z.looseObject({
  id: z.string(),
  pageId: z.string().nullable().catch(null),
  scope: z.string().catch(''),
  title: z.string().catch(''),
  body: z.string().catch(''),
  reason: z.string().catch(''),
  proposedBy: z.string().catch('agent'),
  status: z.enum(['pending', 'approved', 'rejected']).catch('pending'),
  createdAt: z.number().catch(0)
})

export type PhoneBrainProposal = z.output<typeof ProposalSchema>

const SearchMissSchema = z.looseObject({ query: z.string(), at: z.number().catch(0) })

export type PhoneBrainSearchMiss = z.output<typeof SearchMissSchema>

function operation<Method extends RpcMethodName, Variant extends string, Value>(
  method: Method,
  read: NamedRpcResultReader<Variant, Value>
) {
  return bindDeferredRpcOperation(
    defineRpcOperation({
      name: method,
      method,
      acceptance: 'require-result-or-throw-message',
      barrier: 'after-caller-barrier',
      read
    })
  )
}

export const brainPagesRead = operation(
  'brain.pages',
  rpcResultVariant('brain-pages', z.array(PageSchema))
)
export const brainInboxRead = operation(
  'brain.inbox.list',
  rpcResultVariant('brain-inbox', z.array(ProposalSchema))
)
export const brainInboxDecide = operation(
  'brain.inbox.decide',
  rpcResultVariant('brain-decided', z.unknown())
)
export const brainPageVerify = operation(
  'brain.verify',
  rpcResultVariant('brain-verified', PageSchema)
)
export const brainPageForget = operation(
  'brain.forget',
  rpcResultVariant('brain-forgot', z.unknown())
)
export const brainSearchMissesRead = operation(
  'brain.searchMisses',
  rpcResultVariant('brain-search-misses', z.array(SearchMissSchema))
)
