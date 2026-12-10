import { getHarnessRunService } from './harness-run-registry'

/** The Harness flow a terminal agent in this workspace drives, as system instructions. */
export function harnessTerminalInstructions(
  worktreeId: string,
  paneKey: string | null
): string | null {
  return (
    getHarnessRunService()?.chatInstructions(worktreeId, `terminal:${paneKey ?? worktreeId}`) ??
    null
  )
}
