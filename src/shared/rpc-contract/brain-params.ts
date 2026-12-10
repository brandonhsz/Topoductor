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

export const BrainSearchMissesParams = lazyZodSchema(() =>
  z.object({ limit: z.number().int().min(1).max(500).optional() }).strict()
)

export const BRAIN_SYNC_BATCH_MAX = 1000

const VersionVector = lazyZodSchema(() =>
  z.record(z.string().min(1).max(256), z.number().int().min(0))
)

const PagePayload = lazyZodSchema(() =>
  z
    .object({
      scope: z.string().min(1).max(1024),
      slug: z.string().min(1).max(256),
      title: z.string().max(BRAIN_TITLE_MAX),
      body: z.string().max(BRAIN_BODY_MAX),
      tags: z.array(z.string().max(64)).max(20),
      sources: z.array(z.string().max(256)).max(50),
      localOnly: z.boolean(),
      verifiedAt: z.number().int().nullable(),
      createdAt: z.number().int(),
      updatedAt: z.number().int()
    })
    .strict()
)

const SyncOp = lazyZodSchema(() =>
  z
    .object({
      hostId: z.string().min(1).max(256),
      seq: z.number().int().min(1),
      hlc: z.number().int().min(0),
      pageId: Id,
      kind: z.enum(['put', 'delete']),
      baseRev: z.string().max(64).nullable(),
      payload: PagePayload.nullable(),
      author: z.enum(['person', 'agent'])
    })
    .strict()
)

export const BrainSyncPullParams = lazyZodSchema(() =>
  z
    .object({
      vector: VersionVector,
      limit: z.number().int().min(1).max(BRAIN_SYNC_BATCH_MAX).optional()
    })
    .strict()
)

export const BrainSyncPushParams = lazyZodSchema(() =>
  z.object({ ops: z.array(SyncOp).max(BRAIN_SYNC_BATCH_MAX) }).strict()
)

/** What `brain.sync.pull` answers, checked by the host that asked. */
export const BrainSyncBatchResult = lazyZodSchema(() =>
  z.object({
    hostId: z.string(),
    vector: VersionVector,
    ops: z.array(SyncOp).max(BRAIN_SYNC_BATCH_MAX),
    more: z.boolean()
  })
)
