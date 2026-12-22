// Where a guest's private folder lives on this host, beside Topo's workspaces: one folder per
// session, so two guests whose names read alike never share one. It is their folder workspace's
// folder, kept when the session ends; only the owner deletes it.
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { privateFolderSlug } from '../../../shared/cloud-web-sessions/private-folder-contract'

export function privateFoldersRoot(home = homedir()): string {
  return join(home, 'topo', 'private-folders')
}

/** The folder's directory name: the name's slug plus a short id of the session. The suffix also
 *  keeps it off Windows device names (`con`, `nul`, `com1`), which match only whole names. */
export function privateFolderDirectoryName(name: string, sessionId: string): string | null {
  const slug = privateFolderSlug(name)
  if (!slug || sessionId.length === 0) {
    return null
  }
  return `${slug}-${createHash('sha256').update(sessionId).digest('hex').slice(0, 10)}`
}

/** Makes (or finds) the session's folder; null for a name with nothing usable in it. */
export async function ensurePrivateFolder(
  name: string,
  sessionId: string,
  parent = privateFoldersRoot()
): Promise<{ root: string; name: string } | null> {
  const directory = privateFolderDirectoryName(name, sessionId)
  if (!directory) {
    return null
  }
  const root = join(parent, directory)
  await mkdir(root, { recursive: true })
  return { root, name: name.trim() }
}
