import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLAUDE_AI_SESSION_PARTITION,
  type ClaudeArtifactRecord,
  type ClaudeArtifactSnapshot
} from '../../../shared/artifacts/claude-artifacts'
import { ClaudeArtifactCatalog } from './claude-artifact-catalog'
import { ClaudeArtifactIndexStore } from './claude-artifact-index-store'
import type { ClaudeArtifactStoreResult } from './claude-artifact-store-client'

const KEY = '5BLZHbn4X7qqgDZVKeZrDi'
let userDataPath: string

function record(
  snapshots: ClaudeArtifactSnapshot[],
  renderMode: ClaudeArtifactRecord['renderMode'] = 'topo-copy'
): ClaudeArtifactRecord {
  return {
    id: KEY,
    artifactUrl: `https://claude.ai/artifact/${KEY}`,
    title: 'Page',
    typeUrl: null,
    renderMode,
    origin: { surface: 'terminal', worktreeId: 'wt', paneKey: 'tab:0', agentSessionId: null },
    versions: snapshots.map((snapshot, index) => ({
      versionId: `v-${snapshots.length - index}`,
      versionNumber: snapshots.length - index,
      publishedAt: '2026-12-07T10:00:00.000Z',
      snapshot
    })),
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z'
  }
}

const CAPTURED: ClaudeArtifactSnapshot = {
  status: 'captured',
  entryPath: 'index.html',
  files: [{ path: 'index.html', contentType: 'text/html', byteSize: 1 }]
}

function setup(
  view: () => Promise<
    ClaudeArtifactStoreResult<{ contentUrl: string; expiresAt: string }>
  > = async () => ({
    ok: true,
    value: {
      contentUrl: 'https://store.test/v/t/index.html',
      expiresAt: '2026-12-07T10:15:00.000Z'
    }
  })
) {
  const index = new ClaudeArtifactIndexStore({ userDataPath })
  const client = { view: vi.fn(view) }
  const queue = { enqueueDelete: vi.fn(), cancelArtifact: vi.fn() }
  const catalog = new ClaudeArtifactCatalog({
    index,
    client,
    queue,
    resolveProfileId: () => 'p',
    now: () => new Date('2026-12-07T10:00:00.000Z')
  })
  return { index, client, queue, catalog }
}

beforeEach(() => {
  userDataPath = mkdtempSync(join(tmpdir(), 'claude-artifact-catalog-'))
})

afterEach(() => {
  rmSync(userDataPath, { recursive: true, force: true })
})

describe('ClaudeArtifactCatalog', () => {
  it('lists, gets and reports not-found', async () => {
    const { index, catalog } = setup()
    await index.save('p', record([CAPTURED]), 'created')

    expect((await catalog.list({})).records.map((entry) => entry.id)).toEqual([KEY])
    expect(await catalog.get(KEY)).toMatchObject({ status: 'ok', value: { id: KEY } })
    expect(await catalog.get('nope-nope-nope')).toEqual({ status: 'not-found' })
  })

  it('views the newest captured copy through a signed store URL', async () => {
    const { index, client, catalog } = setup()
    await index.save('p', record([CAPTURED, CAPTURED]), 'created')

    await expect(catalog.view({ id: KEY })).resolves.toEqual({
      status: 'ok',
      value: {
        mode: 'topo-copy',
        versionId: 'v-2',
        contentUrl: 'https://store.test/v/t/index.html',
        expiresAt: '2026-12-07T10:15:00.000Z'
      }
    })
    await catalog.view({ id: KEY, versionId: 'v-1' })
    expect(client.view).toHaveBeenLastCalledWith(KEY, 'v-1', 'index.html')
    await expect(catalog.view({ id: KEY, versionId: 'v-9' })).resolves.toEqual({
      status: 'not-found'
    })
  })

  it('views claude-viewer records on claude.ai and pending or missing copies as unavailable', async () => {
    const { index, catalog } = setup()
    await index.save('p', record([{ status: 'not-applicable' }], 'claude-viewer'), 'created')
    await expect(catalog.view({ id: KEY })).resolves.toEqual({
      status: 'ok',
      value: {
        mode: 'claude-viewer',
        versionId: 'v-1',
        url: `https://claude.ai/artifact/${KEY}`,
        partition: CLAUDE_AI_SESSION_PARTITION
      }
    })

    await index.save(
      'p',
      record([{ status: 'pending' }, { status: 'missing', reason: 'too-large' }]),
      'version-added'
    )
    await expect(catalog.view({ id: KEY })).resolves.toMatchObject({
      value: { mode: 'unavailable', reason: 'pending', versionId: 'v-2' }
    })
    await expect(catalog.view({ id: KEY, versionId: 'v-1' })).resolves.toMatchObject({
      value: { mode: 'unavailable', reason: 'too-large' }
    })
  })

  it('falls back to unavailable when the store cannot sign a view', async () => {
    const { index, catalog } = setup(async () => ({
      ok: false,
      reason: 'store-unavailable',
      retryable: true
    }))
    await index.save('p', record([CAPTURED]), 'created')

    await expect(catalog.view({ id: KEY })).resolves.toMatchObject({
      value: { mode: 'unavailable', reason: 'store-unavailable', versionId: 'v-1' }
    })
  })

  it('registers a pasted claude.ai link as a claude-viewer record', async () => {
    const { catalog } = setup()
    const pasted = await catalog.registerPasted({
      url: ` https://claude.ai/artifact/${KEY} `,
      worktreeId: 'wt',
      agentSessionId: 'sess'
    })

    expect(pasted).toMatchObject({
      id: KEY,
      renderMode: 'claude-viewer',
      origin: { surface: 'pasted', worktreeId: 'wt', paneKey: null, agentSessionId: 'sess' },
      versions: [{ versionId: 'seq-1', snapshot: { status: 'not-applicable' } }]
    })
    expect(await catalog.registerPasted({ url: `https://claude.ai/artifact/${KEY}` })).toEqual(
      pasted
    )
    await expect(
      catalog.registerPasted({ url: 'https://example.com/artifact/abc' })
    ).rejects.toThrow()
  })

  it('deletes a record and its stored copies', async () => {
    const { index, catalog, queue } = setup()
    await index.save('p', record([CAPTURED]), 'created')

    expect(await catalog.delete({ id: KEY })).toEqual({ status: 'ok', value: undefined })
    expect(queue.cancelArtifact).toHaveBeenCalledWith(KEY)
    expect(queue.enqueueDelete).toHaveBeenCalledWith(KEY, null)
    expect(await catalog.delete({ id: KEY })).toEqual({ status: 'not-found' })
    expect(catalog.changes({ afterSeq: 0 }).changes.at(-1)).toMatchObject({ kind: 'deleted' })
  })
})
