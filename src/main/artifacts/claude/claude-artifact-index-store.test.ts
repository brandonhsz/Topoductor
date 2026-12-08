import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ClaudeArtifactRecord } from '../../../shared/artifacts/claude-artifacts'
import { getTopoProfileDirectory } from '../../topo-profiles/profile-storage-paths'
import { ClaudeArtifactIndexStore } from './claude-artifact-index-store'

let userDataPath: string

function record(
  id: string,
  updatedAt: string,
  worktreeId: string | null = null
): ClaudeArtifactRecord {
  return {
    id,
    artifactUrl: `https://claude.ai/artifact/${id}`,
    title: null,
    typeUrl: null,
    renderMode: 'topo-copy',
    origin: { surface: 'terminal', worktreeId, paneKey: null, agentSessionId: null },
    versions: [
      { versionId: 'v1', versionNumber: 1, publishedAt: updatedAt, snapshot: { status: 'pending' } }
    ],
    createdAt: updatedAt,
    updatedAt
  }
}

function at(minute: number): string {
  return new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString()
}

beforeEach(() => {
  userDataPath = mkdtempSync(join(tmpdir(), 'claude-artifact-index-'))
})

afterEach(() => {
  rmSync(userDataPath, { recursive: true, force: true })
})

describe('ClaudeArtifactIndexStore', async () => {
  it('persists records per Topo profile and reloads them', async () => {
    const store = new ClaudeArtifactIndexStore({ userDataPath })
    await store.save('profile-a', record('artifact-aaaa', at(1)), 'created')

    const reloaded = new ClaudeArtifactIndexStore({ userDataPath })
    expect((await reloaded.get('profile-a', 'artifact-aaaa'))?.id).toBe('artifact-aaaa')
    expect(await reloaded.get('profile-b', 'artifact-aaaa')).toBeNull()
    const file = join(getTopoProfileDirectory('profile-a', userDataPath), 'claude-artifacts.json')
    expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1)
  })

  it('lists newest first in pages, optionally for one worktree', async () => {
    const store = new ClaudeArtifactIndexStore({ userDataPath, pageSize: 2 })
    await store.save('p', record('artifact-0001', at(1), 'wt-1'), 'created')
    await store.save('p', record('artifact-0002', at(3), 'wt-2'), 'created')
    await store.save('p', record('artifact-0003', at(2), 'wt-1'), 'created')

    const first = await store.list('p', {})
    expect(first.records.map((entry) => entry.id)).toEqual(['artifact-0002', 'artifact-0003'])
    const second = await store.list('p', { cursor: first.nextCursor })
    expect(second.records.map((entry) => entry.id)).toEqual(['artifact-0001'])
    expect(second.nextCursor).toBeUndefined()
    expect(
      (await store.list('p', { worktreeId: 'wt-1' })).records.map((entry) => entry.id)
    ).toEqual(['artifact-0003', 'artifact-0001'])
  })

  it('evicts the oldest records past the cap and returns them', async () => {
    const store = new ClaudeArtifactIndexStore({ userDataPath, maxRecords: 2 })
    await store.save('p', record('artifact-0001', at(1)), 'created')
    await store.save('p', record('artifact-0002', at(2)), 'created')
    const { evicted } = await store.save('p', record('artifact-0003', at(3)), 'created')

    expect(evicted.map((entry) => entry.id)).toEqual(['artifact-0001'])
    expect(await store.get('p', 'artifact-0001')).toBeNull()
    expect(store.changes(0).changes.map((change) => change.kind)).toEqual([
      'created',
      'created',
      'created',
      'deleted'
    ])
  })

  it('logs changes with a rising seq and keeps only the latest entries', async () => {
    const store = new ClaudeArtifactIndexStore({ userDataPath, maxChanges: 3 })
    await store.save('p', record('artifact-0001', at(1)), 'created')
    await store.save('p', record('artifact-0001', at(2)), 'version-added')
    expect((await store.remove('p', 'artifact-0001'))?.id).toBe('artifact-0001')
    expect(await store.remove('p', 'artifact-0001')).toBeNull()
    await store.save('p', record('artifact-0002', at(3)), 'created')

    const page = store.changes(0)
    expect(page.seq).toBe(4)
    expect(page.changes).toEqual([
      { seq: 2, recordId: 'artifact-0001', kind: 'version-added' },
      { seq: 3, recordId: 'artifact-0001', kind: 'deleted' },
      { seq: 4, recordId: 'artifact-0002', kind: 'created' }
    ])
    expect(store.changes(3).changes.map((change) => change.seq)).toEqual([4])
  })

  it('updates a record in place and skips no-op updates', async () => {
    const store = new ClaudeArtifactIndexStore({ userDataPath })
    await store.save('p', record('artifact-0001', at(1)), 'created')
    const unchanged = await store.update(
      'p',
      'artifact-0001',
      (current) => current,
      'snapshot-updated'
    )
    expect(unchanged?.id).toBe('artifact-0001')
    expect(store.changes(0).changes).toHaveLength(1)

    await store.update(
      'p',
      'artifact-0001',
      (current) => ({ ...current, title: 'Renamed' }),
      'snapshot-updated'
    )
    expect((await store.get('p', 'artifact-0001'))?.title).toBe('Renamed')
    expect(store.changes(1).changes).toEqual([
      { seq: 2, recordId: 'artifact-0001', kind: 'snapshot-updated' }
    ])
    expect(
      await store.update('p', 'missing-record', (current) => current, 'snapshot-updated')
    ).toBeNull()
  })

  it('starts empty from an unreadable file and drops malformed records', async () => {
    const file = join(getTopoProfileDirectory('p', userDataPath), 'claude-artifacts.json')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, '{broken')
    expect((await new ClaudeArtifactIndexStore({ userDataPath }).list('p', {})).records).toEqual([])

    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        records: { good: record('artifact-good1', at(1)), bad: { id: 4 } }
      })
    )
    expect(
      (await new ClaudeArtifactIndexStore({ userDataPath }).list('p', {})).records.map(
        (entry) => entry.id
      )
    ).toEqual(['artifact-good1'])
  })
})
