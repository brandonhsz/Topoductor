import { win32 } from 'node:path'

export function isTopoDevProfile(env: NodeJS.ProcessEnv): boolean {
  const path = env.TOPO_USER_DATA_PATH
  if (!path) {
    return false
  }
  if (path === env.TOPO_DEV_USER_DATA_PATH) {
    return true
  }

  // Match the shared and per-worktree profiles from dev-instance-isolation on either separator.
  const name = win32.basename(path)
  return (
    name === 'topo-dev' ||
    (win32.basename(win32.dirname(path)) === 'topo-dev-wt' && /^[\da-f]{10}$/.test(name))
  )
}
