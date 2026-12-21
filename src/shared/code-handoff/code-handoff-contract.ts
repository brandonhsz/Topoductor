import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const CODE_HANDOFF_METHODS = {
  begin: 'codeHandoff.begin',
  chunk: 'codeHandoff.chunk',
  commit: 'codeHandoff.commit'
} as const

export const CODE_HANDOFF_RUNTIME_CAPABILITY = 'code-handoff.v1' as const

// Raw bytes per chunk; base64 makes 512 KiB, inside every transport's frame limit.
export const CODE_HANDOFF_CHUNK_BYTES = 384 * 1024
export const CODE_HANDOFF_MAX_BUNDLE_BYTES = 512 * 1024 * 1024
export const CODE_HANDOFF_MAX_KNOWN_CANDIDATES = 1000

/** `known`: the newest candidate commit the host already has, so the bundle carries only the rest. */
export const CodeHandoffBegunSchema = lazyZodSchema(() =>
  z.object({ uploadId: z.string(), known: z.string().nullable() })
)
export type CodeHandoffBegun = z.infer<typeof CodeHandoffBegunSchema>
export const CodeHandoffReceivedSchema = lazyZodSchema(() =>
  z.object({ commit: z.string(), ref: z.string() })
)
export type CodeHandoffReceived = z.infer<typeof CodeHandoffReceivedSchema>
