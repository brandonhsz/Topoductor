import { describe, expect, it } from 'vitest'
import { mergeClaudeArtifactVersion, withClaudeArtifactSnapshot } from './claude-artifact-record'
import {
  CLAUDE_ARTIFACT_MAX_VERSIONS,
  type ClaudeArtifactOrigin,
  type ClaudeArtifactPublishEvent,
  type ClaudeArtifactSnapshot
} from './claude-artifacts'

const ORIGIN: ClaudeArtifactOrigin = {
  surface: 'chat',
  worktreeId: 'repo::/w',
  paneKey: 'tab:1',
  agentSessionId: 's1'
}
const PENDING: ClaudeArtifactSnapshot = { status: 'pending' }
const CAPTURED: ClaudeArtifactSnapshot = {
  status: 'captured',
  entryPath: 'index.html',
  files: [{ path: 'index.html', contentType: 'text/html', byteSize: 10 }]
}

function event(
  n: number,
  overrides: Partial<ClaudeArtifactPublishEvent> = {}
): ClaudeArtifactPublishEvent {
  return {
    artifactUrl: 'https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv',
    artifactKey: 'AbCdEfGhIjKlMnOpQrStUv',
    versionId: `v-${n}`,
    versionNumber: n,
    title: `Title ${n}`,
    typeUrl: null,
    renderMode: 'topo-copy',
    sourceFiles: [],
    ...overrides
  }
}

const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 7, 12, minute))

describe('mergeClaudeArtifactVersion', () => {
  it('starts a record from the first publish', () => {
    const { record, dropped } = mergeClaudeArtifactVersion(null, event(1), ORIGIN, PENDING, at(0))
    expect(dropped).toEqual([])
    expect(record).toEqual({
      id: 'AbCdEfGhIjKlMnOpQrStUv',
      artifactUrl: 'https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv',
      title: 'Title 1',
      typeUrl: null,
      renderMode: 'topo-copy',
      origin: ORIGIN,
      versions: [
        { versionId: 'v-1', versionNumber: 1, publishedAt: at(0).toISOString(), snapshot: PENDING }
      ],
      createdAt: at(0).toISOString(),
      updatedAt: at(0).toISOString()
    })
  })

  it('puts newer versions first and keeps the first origin and createdAt', () => {
    const first = mergeClaudeArtifactVersion(null, event(1), ORIGIN, PENDING, at(0)).record
    const other: ClaudeArtifactOrigin = { ...ORIGIN, surface: 'terminal' }
    const { record } = mergeClaudeArtifactVersion(first, event(2), other, PENDING, at(5))
    expect(record.versions.map((v) => v.versionId)).toEqual(['v-2', 'v-1'])
    expect(record.title).toBe('Title 2')
    expect(record.origin).toEqual(ORIGIN)
    expect(record.createdAt).toBe(at(0).toISOString())
    expect(record.updatedAt).toBe(at(5).toISOString())
  })

  it('keeps the old title when a republish carries none', () => {
    const first = mergeClaudeArtifactVersion(null, event(1), ORIGIN, PENDING, at(0)).record
    const { record } = mergeClaudeArtifactVersion(
      first,
      event(2, { title: null }),
      ORIGIN,
      PENDING,
      at(1)
    )
    expect(record.title).toBe('Title 1')
  })

  it('is idempotent for a version it already has', () => {
    const first = mergeClaudeArtifactVersion(null, event(1), ORIGIN, CAPTURED, at(0)).record
    const again = mergeClaudeArtifactVersion(first, event(1), ORIGIN, PENDING, at(3))
    expect(again.record.versions).toEqual(first.versions)
    expect(again.dropped).toEqual([])
  })

  it('names a version by sequence when Claude gave no id', () => {
    const first = mergeClaudeArtifactVersion(
      null,
      event(1, { versionId: null, versionNumber: null }),
      ORIGIN,
      PENDING,
      at(0)
    ).record
    const second = mergeClaudeArtifactVersion(
      first,
      event(2, { versionId: null, versionNumber: null }),
      ORIGIN,
      PENDING,
      at(1)
    ).record
    expect(second.versions.map((v) => v.versionId)).toEqual(['seq-2', 'seq-1'])
  })

  it(`trims to ${CLAUDE_ARTIFACT_MAX_VERSIONS} versions and reports what it dropped`, () => {
    let record = mergeClaudeArtifactVersion(null, event(1), ORIGIN, PENDING, at(0)).record
    let dropped: readonly string[] = []
    for (let n = 2; n <= CLAUDE_ARTIFACT_MAX_VERSIONS + 2; n += 1) {
      const next = mergeClaudeArtifactVersion(record, event(n), ORIGIN, PENDING, at(n))
      record = next.record
      dropped = [...dropped, ...next.dropped]
    }
    expect(record.versions).toHaveLength(CLAUDE_ARTIFACT_MAX_VERSIONS)
    expect(record.versions[0].versionId).toBe(`v-${CLAUDE_ARTIFACT_MAX_VERSIONS + 2}`)
    expect(dropped).toEqual(['v-1', 'v-2'])
  })

  it('switches to claude-viewer once any version needs claude.ai', () => {
    const first = mergeClaudeArtifactVersion(null, event(1), ORIGIN, PENDING, at(0)).record
    const { record } = mergeClaudeArtifactVersion(
      first,
      event(2, {
        renderMode: 'claude-viewer',
        typeUrl: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd'
      }),
      ORIGIN,
      { status: 'not-applicable' },
      at(1)
    )
    expect(record.renderMode).toBe('claude-viewer')
    expect(record.typeUrl).toBe('https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd')
  })
})

describe('withClaudeArtifactSnapshot', () => {
  it('replaces one version snapshot', () => {
    const first = mergeClaudeArtifactVersion(null, event(1), ORIGIN, PENDING, at(0)).record
    const next = withClaudeArtifactSnapshot(first, 'v-1', CAPTURED, at(2))
    expect(next.versions[0].snapshot).toEqual(CAPTURED)
    expect(next.updatedAt).toBe(at(2).toISOString())
  })

  it('leaves the record alone for an unknown version', () => {
    const first = mergeClaudeArtifactVersion(null, event(1), ORIGIN, PENDING, at(0)).record
    expect(withClaudeArtifactSnapshot(first, 'nope', CAPTURED, at(2))).toBe(first)
  })
})
