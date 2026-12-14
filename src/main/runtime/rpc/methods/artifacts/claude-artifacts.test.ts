import { describe, expect, it, vi } from 'vitest'
import type { TopoRuntimeService } from '../../../topo-runtime'
import { eraseRpcMethods, isStreamingMethod } from '../../core'
import { CLAUDE_ARTIFACT_METHODS } from './claude-artifacts'

function method(name: string) {
  const found = eraseRpcMethods(CLAUDE_ARTIFACT_METHODS).find(
    (candidate) => candidate.name === name
  )
  if (!found || isStreamingMethod(found)) {
    throw new Error(`Missing request method ${name}`)
  }
  return found
}

describe('Claude artifact RPC methods', () => {
  it('registers the six workspace methods of the contract', () => {
    expect(
      eraseRpcMethods(CLAUDE_ARTIFACT_METHODS).map((entry) => [entry.name, entry.permission])
    ).toEqual([
      ['artifacts.claude.list', 'workspace'],
      ['artifacts.claude.get', 'workspace'],
      ['artifacts.claude.view', 'workspace'],
      ['artifacts.claude.changes', 'workspace'],
      ['artifacts.claude.registerPasted', 'workspace'],
      ['artifacts.claude.delete', 'workspace']
    ])
  })

  it('validates params and forwards them to the runtime', async () => {
    const runtime = {
      listClaudeArtifacts: vi.fn(() => ({ records: [] })),
      getClaudeArtifact: vi.fn(() => ({ status: 'not-found' })),
      viewClaudeArtifact: vi.fn(async () => ({ status: 'not-found' })),
      claudeArtifactChanges: vi.fn(() => ({ seq: 0, changes: [] })),
      registerPastedClaudeArtifact: vi.fn(() => ({ id: 'x' })),
      deleteClaudeArtifact: vi.fn(() => ({ status: 'not-found' }))
    }
    const ctx = {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these methods call only the members above.
      runtime: runtime as unknown as TopoRuntimeService,
      clientKind: 'runtime' as const
    }
    const call = (name: string, params: unknown) => {
      const found = method(name)
      return found.handler(found.params ? found.params.parse(params) : params, ctx)
    }

    await call('artifacts.claude.list', { worktreeId: 'wt' })
    await call('artifacts.claude.get', { id: 'artifact-1' })
    await call('artifacts.claude.view', { id: 'artifact-1', versionId: 'v-1' })
    await call('artifacts.claude.changes', { afterSeq: 3 })
    await call('artifacts.claude.registerPasted', { url: 'https://claude.ai/artifact/abcdefghij' })
    await call('artifacts.claude.delete', { id: 'artifact-1' })

    expect(runtime.listClaudeArtifacts).toHaveBeenCalledWith({ worktreeId: 'wt' })
    expect(runtime.getClaudeArtifact).toHaveBeenCalledWith('artifact-1')
    expect(runtime.viewClaudeArtifact).toHaveBeenCalledWith({ id: 'artifact-1', versionId: 'v-1' })
    expect(runtime.claudeArtifactChanges).toHaveBeenCalledWith({ afterSeq: 3 })
    expect(runtime.registerPastedClaudeArtifact).toHaveBeenCalledWith({
      url: 'https://claude.ai/artifact/abcdefghij'
    })
    expect(runtime.deleteClaudeArtifact).toHaveBeenCalledWith({ id: 'artifact-1' })
    expect(() => method('artifacts.claude.changes').params?.parse({ afterSeq: -1 })).toThrow()
  })
})
