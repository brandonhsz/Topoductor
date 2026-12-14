import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** The servers a host has paired with (and dials for orchestration); older hosts lack the method. */
export const HOST_PAIRED_ENVIRONMENTS_METHOD = 'host.pairedEnvironments'

export const HostPairedEnvironmentSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    name: z.string(),
    runtimeId: z.string().min(1).nullable(),
    hostKeyFingerprint: z.string().min(1).optional()
  })
)

export const HostPairedEnvironmentsResultSchema = lazyZodSchema(() =>
  z.object({
    environments: z.array(HostPairedEnvironmentSchema)
  })
)

export type HostPairedEnvironment = z.infer<typeof HostPairedEnvironmentSchema>
export type HostPairedEnvironmentsResult = z.infer<typeof HostPairedEnvironmentsResultSchema>
