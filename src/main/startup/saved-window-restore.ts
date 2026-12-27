import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { appWindowList } from '../window/window-list/app-window-list-coordinator'
import { withMovedProjectsInSavedWindows } from './wsl-move-saved-windows'

/** Reopens the profile's saved windows on what they held, also where a WSL move took it since. */
export function beginSavedWindowRestore(
  runtime: Pick<TopoRuntimeService, 'windowOwnership'>,
  profileDirectory: string,
  userDataPath: string
): void {
  void runtime.windowOwnership.beginRestore(
    appWindowList
      .initialize(profileDirectory)
      .then((records) => withMovedProjectsInSavedWindows(records, userDataPath))
  )
}
