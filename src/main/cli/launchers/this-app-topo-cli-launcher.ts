// This app's `orca` CLI by absolute path, as its own terminals get it (topo-cli-child-path.ts), for
// the MCP config entries that run it. Resolved once per data folder: a run's launcher doesn't move.
import { dirname, join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { isTopoCliPath } from '#shared/cli/topo-cli-display-command'
import { prependTopoCliDirToChildPath } from './topo-cli-child-path'

const resolved = new Map<string, string | null>()

export function thisAppTopoCliLauncher(userDataPath: string): string | null {
  if (!resolved.has(userDataPath)) {
    resolved.set(
      userDataPath,
      prependTopoCliDirToChildPath(
        {},
        {
          isPackaged: getAppEnvironment().isPackaged(),
          userDataPath,
          resourcesPath: process.resourcesPath ?? null
        }
      )
    )
  }
  return resolved.get(userDataPath) ?? null
}

/** The launcher, or its `alias` beside it, when a POSIX shell takes the path as one plain word. */
export function thisAppPlainTopoCliLauncher(alias?: 'topo-ide'): string | null {
  if (process.platform === 'win32' || !hasAppEnvironment()) {
    return null
  }
  const launcher = thisAppTopoCliLauncher(getAppEnvironment().getPath('userData'))
  const path = launcher && alias ? join(dirname(launcher), alias) : launcher
  return path && isTopoCliPath(path) ? path : null
}
