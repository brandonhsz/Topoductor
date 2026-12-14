import { ipcRenderer } from 'electron'
import type {
  TopoUninstallFinishAction,
  TopoUninstallPlan,
  TopoUninstallRunStepArgs
} from '../../../shared/uninstall/topo-uninstall-types'
import type { PreloadApi } from '../../api-types'

export const topoUninstallApi = {
  getPlan: (): Promise<TopoUninstallPlan> => ipcRenderer.invoke('topoUninstall:getPlan'),
  runStep: (args: TopoUninstallRunStepArgs): Promise<TopoUninstallPlan> =>
    ipcRenderer.invoke('topoUninstall:runStep', args),
  finish: (action: TopoUninstallFinishAction): Promise<void> =>
    ipcRenderer.invoke('topoUninstall:finish', action)
} satisfies PreloadApi['topoUninstall']
