import { z } from 'zod'

/** The servers a host has paired with (and dials for orchestration); older hosts lack the method. */
export const HOST_PAIRED_ENVIRONMENTS_METHOD = 'host.pairedEnvironments'

export const HostPairedEnvironmentSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  runtimeId: z.string().min(1).nullable(),
  hostKeyFingerprint: z.string().min(1).optional()
})

export const HostPairedEnvironmentsResultSchema = z.object({
  environments: z.array(HostPairedEnvironmentSchema)
})

export type HostPairedEnvironment = z.infer<typeof HostPairedEnvironmentSchema>
export type HostPairedEnvironmentsResult = z.infer<typeof HostPairedEnvironmentsResultSchema>
