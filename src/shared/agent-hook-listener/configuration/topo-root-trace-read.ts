import { existsSync, statSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import { isDefinitiveAbsence } from '../../errors/definitive-filesystem-absence'
import { openDirectorySync } from '../../open-directory'

export type TopoRootTrace = 'absent' | 'present' | 'unknown'

// Check saved markers first (1 stat); Windows treats any existing Topo folder as a trace.
export function readTopoRootTrace(
  roots: readonly string[],
  savedProfileMarkers: readonly string[] = [],
  listFolders = process.platform !== 'win32'
): TopoRootTrace {
  if (savedProfileMarkers.some((marker) => existsSync(marker))) {
    return 'present'
  }
  let result: TopoRootTrace = 'absent'
  for (const root of new Set(roots)) {
    try {
      if (!listFolders) {
        statSync(root)
        return 'present'
      }
      const directory = openDirectorySync(root)
      try {
        if (directory.readSync() !== null) {
          return 'present'
        }
      } finally {
        directory.closeSync()
      }
    } catch (error) {
      if (!isDefinitiveAbsence(error)) {
        result = 'unknown'
      }
    }
  }
  return result
}

export const savedTopoProfileMarkers = (userDataPath: string): string[] =>
  ['topo-profile-index.json', 'topo-profile-index.json.bak', 'topo-data.json'].map((name) =>
    join(userDataPath, name)
  )

export const TOPO_FOLDER_NAMES = ['topo', 'Topo', 'topo-dev', 'topo-dev-wt']
export const TOPO_FOLDER_PARENTS = ['.config', '.local/share', 'Library/Application Support']

export function knownTopoAccountRoots(
  home: string,
  env: NodeJS.ProcessEnv,
  extraParents: readonly string[] = [],
  platform: NodeJS.Platform = process.platform
): string[] {
  const windowsRoamingParents =
    platform === 'win32'
      ? [home, env.USERPROFILE?.trim()]
          .filter((dir): dir is string => Boolean(dir))
          .map((dir) => join(dir, 'AppData', 'Roaming'))
      : []
  const parents = [
    ...TOPO_FOLDER_PARENTS.map((parent) => join(home, parent)),
    ...windowsRoamingParents,
    ...[env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.APPDATA, ...extraParents]
      .map((dir) => dir?.trim())
      .filter((dir): dir is string => Boolean(dir))
  ]
  const isAbsolutePath = platform === 'win32' ? win32.isAbsolute : posix.isAbsolute
  const inheritedRoots = [env.TOPO_USER_DATA_PATH, env.TOPO_USER_DATA].filter(
    (dir): dir is string => typeof dir === 'string' && isAbsolutePath(dir)
  )
  return [
    ...new Set([
      ...inheritedRoots,
      join(home, '.topo'),
      join(home, '.topo-remote'),
      ...parents.flatMap((parent) => TOPO_FOLDER_NAMES.map((name) => join(parent, name)))
    ])
  ]
}
