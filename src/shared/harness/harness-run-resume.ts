import type { HarnessRun } from './harness-run-types'

/** A run Topo's quit interrupted that still knows the steps it had in flight. */
export function isHarnessRunResumable(
  run: Pick<HarnessRun, 'status' | 'interruptedNodeIds'>
): boolean {
  return run.status === 'stopped' && (run.interruptedNodeIds?.length ?? 0) > 0
}

/** A resumed run gets fresh task and decision ids, so a reply from before the quit never answers a new one. */
export function harnessRunIdPrefix(run: Pick<HarnessRun, 'id' | 'resumeCount'>): string {
  return run.resumeCount ? `${run.id}-r${run.resumeCount}` : run.id
}
