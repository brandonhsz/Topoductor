import { z } from 'zod'

const RecordId = z.string().min(1).max(128)

export const ClaudeArtifactsListParams = z.object({
  cursor: z.string().min(1).max(2_048).optional(),
  worktreeId: z.string().min(1).max(1_024).optional()
})

export const ClaudeArtifactsGetParams = z.object({ id: RecordId })

export const ClaudeArtifactsViewParams = z.object({
  id: RecordId,
  versionId: z.string().min(1).max(128).optional()
})

export const ClaudeArtifactsChangesParams = z.object({
  afterSeq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
})

export const ClaudeArtifactsRegisterPastedParams = z.object({
  url: z.string().min(1).max(2_048),
  worktreeId: z.string().min(1).max(1_024).optional(),
  agentSessionId: z.string().min(1).max(256).optional()
})

export const ClaudeArtifactsDeleteParams = z.object({ id: RecordId })
