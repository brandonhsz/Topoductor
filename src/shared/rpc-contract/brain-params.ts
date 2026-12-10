import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { HarnessCaller } from './harness-params'

export const BRAIN_TITLE_MAX = 200
export const BRAIN_BODY_MAX = 16 * 1024
export const BRAIN_SEARCH_LIMIT_MAX = 50

const Id = lazyZodSchema(() => z.string().min(1).max(256))
const Tags = lazyZodSchema(() => z.array(z.string().trim().min(1).max(64)).max(20))
const Sources = lazyZodSchema(() => z.array(z.string().min(1).max(256)).max(20))
/** `global` names the owner's global memory; omitted means the caller's own repo or workspace. */
const ScopeChoice = lazyZodSchema(() => z.enum(['global', 'here']))

export const BrainSearchParams = lazyZodSchema(() =>
  HarnessCaller.extend({
    query: z.string().trim().min(1).max(1000),
    limit: z.number().int().min(1).max(BRAIN_SEARCH_LIMIT_MAX).optional()
  }).strict()
)

export const BrainReadParams = lazyZodSchema(() =>
  HarnessCaller.extend({ page: z.string().trim().min(1).max(256) }).strict()
)

export const BrainListParams = lazyZodSchema(() => HarnessCaller.strict())

export const BrainIndexParams = lazyZodSchema(() => HarnessCaller.strict())

export const BrainProposeParams = lazyZodSchema(() =>
  HarnessCaller.extend({
    pageId: Id.optional(),
    scope: ScopeChoice.optional(),
    title: z.string().trim().min(1).max(BRAIN_TITLE_MAX),
    body: z.string().trim().min(1).max(BRAIN_BODY_MAX),
    tags: Tags.optional(),
    sources: Sources.optional(),
    reason: z.string().trim().max(1000).optional()
  }).strict()
)

export const BrainPagesParams = lazyZodSchema(() => z.object({}).strict())

export const BrainInboxListParams = lazyZodSchema(() => z.object({}).strict())

export const BrainInboxDecideParams = lazyZodSchema(() =>
  z.object({ proposalId: Id, decision: z.enum(['approve', 'reject']) }).strict()
)

export const BrainPageActionParams = lazyZodSchema(() => z.object({ pageId: Id }).strict())
