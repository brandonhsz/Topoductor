import type {
  TopoUninstallFinishAction,
  TopoUninstallPlan,
  TopoUninstallRunStepArgs
} from '../../../shared/uninstall/topo-uninstall-types'

export type TopoUninstallApi = {
  /** Read-only: what the cleanup would change on this machine. */
  getPlan: () => Promise<TopoUninstallPlan>
  /** Runs one step and returns the whole plan with that step's entries updated. */
  runStep: (args: TopoUninstallRunStepArgs) => Promise<TopoUninstallPlan>
  finish: (action: TopoUninstallFinishAction) => Promise<void>
}
