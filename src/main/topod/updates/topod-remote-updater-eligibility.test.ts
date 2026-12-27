import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { topodPendingActivationPath } from '../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import { writePendingTopodActivationIntent } from './topod-remote-updater-eligibility'
import { resetRemoteServerUpdaterForTests } from '../../runtime/hosts/management/remote-server-updater'

const roots: string[] = []
beforeEach(resetRemoteServerUpdaterForTests)
afterEach(async () => {
  resetRemoteServerUpdaterForTests()
  while (roots.length > 0) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

async function basePackage(versionFile: string): Promise<{ installRoot: string; data: string }> {
  const root = await mkdtemp(join(tmpdir(), 'topod-eligibility-'))
  roots.push(root)
  await mkdir(join(root, 'topo-server', 'bin'), { recursive: true })
  await mkdir(join(root, 'topo-server', 'topod'))
  await writeFile(join(root, 'topo-server', 'bin', 'topo-ide'), '#!/bin/sh\n')
  await writeFile(join(root, 'topo-server', 'VERSION'), versionFile)
  return { installRoot: join(root, 'topo-server', 'topod'), data: join(root, 'data') }
}

describe('writePendingTopodActivationIntent', () => {
  const intent = {
    schemaVersion: 1,
    candidateVersion: '0.1.0+aaaaaaaaaaaa',
    candidateAppVersion: '1.4.301',
    buildHash: '0123456789abcdef',
    fromVersion: '1.4.300',
    requestedAt: '2026-01-01T00:00:00.000Z',
    incumbentPid: 4242
  } as const

  it('publishes nothing when the host stops while the request is being written', async () => {
    const { data } = await basePackage('topo 1.4.300\n')
    const stop = new AbortController()

    const writing = writePendingTopodActivationIntent(data, intent, stop.signal)
    stop.abort(new Error('This server is stopping.'))

    await expect(writing).rejects.toThrow(/stopping/)
    expect(existsSync(topodPendingActivationPath(data))).toBe(false)
    await expect(readdir(join(data, '.topo-remote'))).resolves.toEqual([])
  })

  it('withdraws the request when the stop lands after the publish check has answered', async () => {
    const { data } = await basePackage('topo 1.4.300\n')
    let reads = 0
    // Running at the publish check, stopped by the time the rename is done.
    const stop = {
      get aborted(): boolean {
        reads += 1
        return reads > 1
      },
      throwIfAborted(): void {
        if (reads > 1) {
          throw new Error('This server is stopping.')
        }
      }
    }

    await expect(writePendingTopodActivationIntent(data, intent, stop)).rejects.toThrow(/stopping/)

    await expect(readdir(join(data, '.topo-remote'))).resolves.toEqual([])
  })
})
