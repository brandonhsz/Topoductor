import { describe, expect, it } from 'vitest'
import { delegatedLineageFact, isDelegatedLineage } from './delegated-lineage'

const orchestration = { origin: 'orchestration' as const }
const cli = { origin: 'cli' as const }
const folderEdge = { parentWorkspaceKey: 'folder:f' as const }

describe('isDelegatedLineage', () => {
  it('reads the first record present, in nesting order', () => {
    expect(isDelegatedLineage([orchestration, null, cli])).toBe(true)
    expect(isDelegatedLineage([null, undefined, orchestration])).toBe(true)
    expect(isDelegatedLineage([cli, null, orchestration])).toBe(false)
  })

  it('treats a bare folder edge, which names no origin, as not delegated', () => {
    expect(isDelegatedLineage([null, folderEdge, orchestration])).toBe(false)
  })

  it('is false without any record', () => {
    expect(isDelegatedLineage([null, undefined])).toBe(false)
    expect(delegatedLineageFact([undefined])).toEqual({})
    expect(delegatedLineageFact([orchestration])).toEqual({ delegated: true })
  })
})
