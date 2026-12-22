import type { AutomationService } from '../../../automations/automation-service'

export function requireScheduler(service: AutomationService | null): AutomationService {
  if (!service) {
    throw new Error('runtime_unavailable')
  }
  return service
}

/** A desktop scheduler made with the bot subsystems; it holds the IPC's probe lease until then. */
export type DeferredAutomationScheduler = Pick<AutomationService, 'externalProbePriority'> & {
  load(): Promise<unknown>
}
