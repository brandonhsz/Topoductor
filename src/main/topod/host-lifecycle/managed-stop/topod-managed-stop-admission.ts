import type { TopodManagedStopRequest } from '../../../../shared/remote-runtime/topod-lifecycle/topod-stop-request'
import { errorMessage } from '../../../../shared/errors/error-message'
import { persistTopodDaemonRetirementRecord } from './topod-completed-stop-receipt'
import type { TopodDaemonRetirement } from '../../daemon/topod-daemon-retirement'
import { stopTopodAutomationScheduler } from '../../host-runtime/topod-automations'
import { holdTopodTerminalAdmissionUntilExit } from './topod-stop-terminal-admission'
import { markHostShuttingDown } from '../../../startup/quit/host-shutdown-state'

// Keep daemon imports lazy so entry loading cannot initialize native code.
async function retireLazily(signal?: AbortSignal): Promise<TopodDaemonRetirement> {
  const { retireTopodDaemonIfIdle } = await import('../../daemon/topod-daemon-retirement')
  return retireTopodDaemonIfIdle(signal ? { signal } : {})
}

/** Record managed-stop outcomes without vetoing the stop. */
export async function prepareTopodManagedStop(
  request: TopodManagedStopRequest,
  retire: (signal?: AbortSignal) => Promise<TopodDaemonRetirement> = retireLazily,
  stopAutomations: () => void = stopTopodAutomationScheduler,
  holdTerminalAdmission: () => void = holdTopodTerminalAdmissionUntilExit,
  signal?: AbortSignal
): Promise<void> {
  // Shutting down from here, before the drain, so nothing gated on it starts during retirement.
  markHostShuttingDown()
  // Fence spawns before potentially slow daemon retirement.
  holdTerminalAdmission()
  // Stop dispatch before census so new runs cannot race shutdown.
  stopAutomations()
  if (!request.retireIdleDaemon || signal?.aborted) {
    return
  }
  const outcome = await retire(signal).catch((error: unknown): TopodDaemonRetirement => ({
    retirement: 'unverifiable',
    liveSessions: null,
    reason: `Retirement failed: ${errorMessage(error)}`
  }))
  // Late completion after the bounded prepare budget elapsed must not write stale receipts.
  if (signal?.aborted) {
    return
  }
  try {
    persistTopodDaemonRetirementRecord(request, outcome)
  } catch (error) {
    // Missing retirement records remain unverifiable to the completion reader.
    console.error('[topod] could not record daemon retirement:', error)
  }
}
