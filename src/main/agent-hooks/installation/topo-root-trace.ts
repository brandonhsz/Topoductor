import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  knownTopoAccountRoots,
  readTopoRootTrace,
  savedTopoProfileMarkers,
  type TopoRootTrace
} from '../../../shared/agent-hook-listener/configuration/topo-root-trace-read'

let traceAtEntry: TopoRootTrace = 'unknown'

export { knownTopoAccountRoots, readTopoRootTrace, savedTopoProfileMarkers, type TopoRootTrace }

export function captureTopoRootTraceAtEntry(
  roots: readonly string[],
  savedProfileMarkers: readonly string[]
): void {
  traceAtEntry = readTopoRootTrace(roots, savedProfileMarkers)
}

export function desktopTopoEntryTraceInput(
  desktopApp: { getPath(name: 'appData'): string; getName(): string },
  userDataPath: string,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env
): [roots: string[], savedProfileMarkers: string[]] {
  const appDataPath = desktopApp.getPath('appData')
  const trimmedName = desktopApp.getName().trim()
  return [
    [
      userDataPath,
      ...(trimmedName ? [join(appDataPath, trimmedName)] : []),
      ...knownTopoAccountRoots(home, env, [appDataPath])
    ],
    savedTopoProfileMarkers(userDataPath)
  ]
}

export const topoRootTraceAtEntry = (): TopoRootTrace => traceAtEntry
