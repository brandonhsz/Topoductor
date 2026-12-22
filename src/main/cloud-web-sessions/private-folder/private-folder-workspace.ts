// The folder workspace a guest works in: one per private folder, in a "Private folders" group the
// owner sees in their own sidebar. Its terminals and agents start in the guest's folder.
import { resolve } from 'node:path'
import { privateFoldersRoot } from './private-folder-location'

// The runtime's project-group and folder-workspace calls this needs (TopoRuntimeService has them).
type WorkspaceRuntime = {
  listProjectGroups(): readonly { id: string; parentPath?: string | null }[]
  createProjectGroup(input: { name: string; parentPath?: string | null }): Promise<{ id: string }>
  listFolderWorkspaces(): readonly { id: string; folderPath: string }[]
  createFolderWorkspace(input: {
    projectGroupId: string
    name?: string
    folderPath?: string | null
    setupDecision?: 'skip'
  }): Promise<{ folderWorkspace: { id: string } }>
}

const samePath = (a: string | null | undefined, b: string) =>
  typeof a === 'string' &&
  (process.platform === 'win32'
    ? resolve(a).toLowerCase() === resolve(b).toLowerCase()
    : resolve(a) === resolve(b))

// Two links minted at once for one session must not make two workspaces.
const pending = new Map<string, Promise<string>>()

export function ensurePrivateFolderWorkspace(
  runtime: WorkspaceRuntime,
  folder: { root: string; name: string },
  parent = privateFoldersRoot()
): Promise<string> {
  const key = resolve(folder.root)
  const running = pending.get(key)
  if (running) {
    return running
  }
  const made = makeWorkspace(runtime, folder, parent).finally(() => pending.delete(key))
  pending.set(key, made)
  return made
}

async function makeWorkspace(
  runtime: WorkspaceRuntime,
  folder: { root: string; name: string },
  parent: string
): Promise<string> {
  const existing = runtime
    .listFolderWorkspaces()
    .find((row) => samePath(row.folderPath, folder.root))
  if (existing) {
    return existing.id
  }
  const group =
    runtime.listProjectGroups().find((row) => samePath(row.parentPath, parent)) ??
    (await runtime.createProjectGroup({ name: 'Private folders', parentPath: parent }))
  const created = await runtime.createFolderWorkspace({
    projectGroupId: group.id,
    name: folder.name,
    folderPath: folder.root,
    setupDecision: 'skip'
  })
  return created.folderWorkspace.id
}
