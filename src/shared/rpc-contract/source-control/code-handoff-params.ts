import * as z from 'zod'
import {
  CODE_HANDOFF_CHUNK_BYTES,
  CODE_HANDOFF_MAX_KNOWN_CANDIDATES
} from '../../code-handoff/code-handoff-contract'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const CommitOid = lazyZodSchema(() => z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/))

export const CodeHandoffBegin = lazyZodSchema(() =>
  z.object({
    repo: z.string().min(1).max(4096),
    candidates: z.array(CommitOid).min(1).max(CODE_HANDOFF_MAX_KNOWN_CANDIDATES)
  })
)

export const CodeHandoffChunk = lazyZodSchema(() =>
  z.object({
    uploadId: z.uuid(),
    offset: z.number().int().nonnegative(),
    contentBase64: z.base64().max(Math.ceil(CODE_HANDOFF_CHUNK_BYTES / 3) * 4)
  })
)

export const CodeHandoffCommit = lazyZodSchema(() =>
  z.object({
    uploadId: z.uuid(),
    commit: CommitOid,
    /** Names the kept ref, so sending the same branch again replaces the last copy. */
    label: z.string().min(1).max(200)
  })
)
