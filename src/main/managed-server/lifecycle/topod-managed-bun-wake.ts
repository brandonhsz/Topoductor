/** A Bun server that keeps failing moves to its Node partner one failure before the brake stops all starts. */
import { isTopodLaunchFailure } from '../activation/topod-launch-failure'
import type { TopodSlotOptions } from '../activation/topod-recovery-slot'
import type { ManagedTopodCrashLoopBrake } from './topod-managed-crash-loop'

const FAILED_RUNS_BEFORE_LEAVING_BUN = 2

type FailingWake = {
  environmentId: string
  epoch: number
  hostLabel: string
  slot: TopodSlotOptions
}

export async function wakeLeavingFailedBun<T>(
  brake: ManagedTopodCrashLoopBrake,
  input: FailingWake,
  wake: (epoch: number) => Promise<T>
): Promise<T> {
  const { environmentId } = input
  const left = await leftFailingBunServer(brake, input)
  try {
    return await wake(left ? brake.resetEpoch(environmentId) : input.epoch)
  } catch (error) {
    if (isTopodLaunchFailure(error) && (await leftFailingBunServer(brake, input))) {
      return wake(brake.resetEpoch(environmentId))
    }
    throw error
  }
}

/** The failures were Bun's, so the Node server starts with a fresh budget. */
async function leftFailingBunServer(
  brake: ManagedTopodCrashLoopBrake,
  { environmentId, hostLabel, slot }: FailingWake
): Promise<boolean> {
  const failures = brake.recentFailures(environmentId)
  if (slot.host.os !== 'linux' || failures < FAILED_RUNS_BEFORE_LEAVING_BUN) {
    return false
  }
  const reason =
    brake.lastFailedStartOf(environmentId) ??
    `It exited unexpectedly ${failures} times within minutes.`
  try {
    const { leaveFailedBunServer } = await import('./topod-bun-departure')
    if (!(await leaveFailedBunServer(slot, { reason, silent: false }))) {
      return false
    }
  } catch (error) {
    console.warn(`[topod] Could not move ${hostLabel} to its Node server:`, error)
    return false
  }
  console.warn(
    `[topod] The Bun server on ${hostLabel} kept failing; running the Node server. ${reason}`
  )
  brake.forgetBunFailures(environmentId)
  return true
}
