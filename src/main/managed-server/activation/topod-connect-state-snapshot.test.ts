import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runProcess } from '@topo/process-host'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { serializeTopodActivationTransaction } from './topod-activation-transaction'
import { createTopodActivationTransaction } from './topod-activation-transaction-transitions'
import { emptyTopodActivationRecord } from './topod-activation-record'
import { topodConnectStateCommand, parseTopodConnectState } from './topod-connect-state-snapshot'

const host = getRemoteHostPlatform('linux-x64')
let home: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'topo-connect-state-'))
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

async function snapshot() {
  const result = await runProcess({
    program: '/bin/sh',
    args: ['-c', topodConnectStateCommand(host, home)]
  })
  return parseTopodConnectState(result.stdout)
}

describe.skipIf(process.platform === 'win32')('the SSH connect state snapshot', () => {
  it('reads an untouched host as idle', async () => {
    expect(await snapshot()).toEqual({
      activation: { state: 'absent' },
      transactionAbsent: true,
      fenceOpen: true
    })
  })

  // Idle hints skip recovery's own reads, so a journal or a held fence must never read as idle.
  it('reports an interrupted activation and a held fence', async () => {
    const remoteDir = join(home, '.topo-remote')
    mkdirSync(join(remoteDir, '.topod-activation-transaction', '.install-lock'), {
      recursive: true
    })
    writeFileSync(
      join(remoteDir, '.topod-activation-transaction', 'transaction.json'),
      serializeTopodActivationTransaction(
        createTopodActivationTransaction({
          transactionId: '00000000-0000-4000-8000-000000000001',
          candidateVersion: '0.2.0+bb01',
          recordBefore: emptyTopodActivationRecord(),
          snapshotDirName: 'pre-1',
          now: new Date(0)
        })
      )
    )
    expect(await snapshot()).toMatchObject({ transactionAbsent: false, fenceOpen: false })
  })

  it('never reads zero-filled files, as a power cut leaves them, as absent', async () => {
    const remoteDir = join(home, '.topo-remote')
    const transactionDir = join(remoteDir, '.topod-activation-transaction')
    mkdirSync(transactionDir, { recursive: true })
    writeFileSync(join(remoteDir, 'topod-active.json'), Buffer.alloc(64))
    writeFileSync(join(transactionDir, 'transaction.json'), Buffer.alloc(64))
    expect(await snapshot()).toMatchObject({
      activation: { state: 'unreadable' },
      transactionAbsent: false
    })
  })

  // A shell variable drops NULs, which would turn this damaged record back into valid JSON.
  it('never reads a zero-padded record as valid', async () => {
    const remoteDir = join(home, '.topo-remote')
    mkdirSync(remoteDir, { recursive: true })
    const record = Buffer.from(JSON.stringify(emptyTopodActivationRecord()))
    writeFileSync(join(remoteDir, 'topod-active.json'), Buffer.concat([record, Buffer.alloc(64)]))
    expect((await snapshot())?.activation.state).toBe('unreadable')
  })
})
