import { finishAnsweringTopodUpdate } from '../../activation/topod-answering-update-finish'
import { withManagedTopodLifecycle } from '../topod-managed-lifecycle'
import { managedTopodSlot, resolveLinkedTopodContext } from '../topod-managed-runtime-context'

/** Best effort: whatever it leaves undone, the update check after it reports. */
export async function finishAnsweringManagedTopodUpdate(
  userDataPath: string,
  environmentId: string
): Promise<void> {
  try {
    await withManagedTopodLifecycle(
      userDataPath,
      environmentId,
      async ({ environment, deployment }) => {
        const context = await resolveLinkedTopodContext(environment, deployment)
        await finishAnsweringTopodUpdate(managedTopodSlot(context, deployment.remotePort))
      }
    )
  } catch (error) {
    console.warn('[ssh] Could not finish an interrupted Topo server update:', error)
  }
}
