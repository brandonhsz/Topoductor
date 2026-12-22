import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensurePrivateFolder, privateFolderDirectoryName } from './private-folder-location'
import { ensurePrivateFolderWorkspace } from './private-folder-workspace'

let base: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'topo-private-folder-'))
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('private folder location', () => {
  it('gives each session its own folder, and none for a name with nothing usable', async () => {
    const ana = (await ensurePrivateFolder('Ana', 'wss_ana', base))!.root
    expect((await ensurePrivateFolder('  Ana  ', 'wss_ana', base))!.root).toBe(ana)
    // Names that read alike, in different sessions, never share a folder.
    const names = ['Ana María', 'ana-maria', 'José', 'jose']
    const roots = await Promise.all(
      names.map(
        async (name, index) => (await ensurePrivateFolder(name, `wss_${index}`, base))!.root
      )
    )
    expect(new Set([ana, ...roots]).size).toBe(names.length + 1)
    expect(await ensurePrivateFolder('../..', 'wss_x', base)).toBeNull()
    expect(await ensurePrivateFolder('', 'wss_x', base)).toBeNull()
    expect(await ensurePrivateFolder('Ana', '', base)).toBeNull()
  })

  it('never names a folder after a Windows device', () => {
    for (const name of ['CON', 'nul', 'Aux', 'COM1', 'lpt9', 'PRN']) {
      const directory = privateFolderDirectoryName(name, 'wss_device')!
      expect(directory).toMatch(new RegExp(`^${name.toLowerCase()}-[0-9a-f]{10}$`))
      expect(directory).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/)
    }
  })
})

describe('private folder workspace', () => {
  function fakeRuntime() {
    const groups: { id: string; parentPath: string | null }[] = [
      { id: 'g-projects', parentPath: join(base, 'src') }
    ]
    const folders: { id: string; folderPath: string; projectGroupId: string; name?: string }[] = []
    return {
      groups,
      folders,
      listProjectGroups: () => groups,
      createProjectGroup: async (input: { name: string; parentPath?: string | null }) => {
        const group = { id: `g-${groups.length}`, parentPath: input.parentPath ?? null }
        groups.push(group)
        return group
      },
      listFolderWorkspaces: () => folders,
      createFolderWorkspace: async (input: {
        projectGroupId: string
        name?: string
        folderPath?: string | null
      }) => {
        const folderWorkspace = {
          id: `ws-${folders.length}`,
          folderPath: input.folderPath ?? '',
          projectGroupId: input.projectGroupId,
          name: input.name
        }
        folders.push(folderWorkspace)
        return { folderWorkspace }
      }
    }
  }

  it('makes one workspace per folder, in one "Private folders" group, and reuses it', async () => {
    const runtime = fakeRuntime()
    const parent = join(base, 'private-folders')
    const ana = { root: join(parent, 'ana-1'), name: 'Ana' }
    const bob = { root: join(parent, 'bob-2'), name: 'Bob' }
    const [first, again] = await Promise.all([
      ensurePrivateFolderWorkspace(runtime, ana, parent),
      ensurePrivateFolderWorkspace(runtime, ana, parent)
    ])
    expect(again).toBe(first)
    expect(await ensurePrivateFolderWorkspace(runtime, ana, parent)).toBe(first)
    const second = await ensurePrivateFolderWorkspace(runtime, bob, parent)
    expect(second).not.toBe(first)
    expect(runtime.groups.filter((group) => group.parentPath === parent)).toHaveLength(1)
    expect(runtime.folders.map((row) => [row.name, row.folderPath])).toEqual([
      ['Ana', ana.root],
      ['Bob', bob.root]
    ])
  })
})
