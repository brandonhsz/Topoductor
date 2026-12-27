import { z } from 'zod'
import {
  getTopodSshDeployment,
  type KnownRuntimeEnvironment
} from '#shared/remote-runtime/host-catalog/runtime-environments'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { removeAutomationLeftDisabled } from './managed-server-notes-over-setup'
import { publishHostServerStatus } from './runtime-environment-managed-tunnel'

const TurnedOnSchema = lazyZodSchema(() =>
  z.object({ id: z.string(), updates: z.object({ enabled: z.literal(true) }) })
)
const DeletedSchema = lazyZodSchema(() => z.object({ id: z.string() }))

/** The user turned on or deleted an automation the move left off, so the note stops counting it. */
export function settleAutomationLeftDisabled(
  environment: Pick<KnownRuntimeEnvironment, 'id' | 'topodDeployment'>,
  method: 'automation.update' | 'automation.delete',
  params: unknown
): void {
  const targetId = getTopodSshDeployment(environment)?.sshTargetId
  if (!targetId) {
    return
  }
  const schema = method === 'automation.update' ? TurnedOnSchema : DeletedSchema
  const settled = schema.safeParse(params).data?.id
  if (settled === undefined) {
    return
  }
  const status = removeAutomationLeftDisabled(targetId, environment.id, settled)
  if (status) {
    publishHostServerStatus(targetId, status)
  }
}
