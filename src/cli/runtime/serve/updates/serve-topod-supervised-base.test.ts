import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readSupervisedTopodBase } from './serve-topod-supervised-base'

let parent: string
beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), 'topo-server-base-'))
})
afterEach(() => rm(parent, { recursive: true, force: true }))

it('finds a server unpacked into a folder that is itself named topod', async () => {
  const root = join(parent, 'topod')
  await mkdir(join(root, 'bin'), { recursive: true })
  await writeFile(join(root, 'bin', 'topo-ide'), '')
  await writeFile(
    join(root, 'VERSION'),
    'topo 1.4.290\ntopod 0.1.0+111111111111\ntarget linux-x64-glibc\nnode 24.1.0\n'
  )

  const base = await readSupervisedTopodBase(root, join(parent, 'profile'))

  expect(base).toMatchObject({ kind: 'tarball', appVersion: '1.4.290', runtime: 'node' })
  expect(await base?.build()).toEqual({
    topodVersion: '0.1.0+111111111111',
    dir: join(root, 'topod')
  })
})
