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
export type CodeHandoffBegun = { uploadId: string; known: string | null }
export type CodeHandoffReceived = { commit: string; ref: string }
