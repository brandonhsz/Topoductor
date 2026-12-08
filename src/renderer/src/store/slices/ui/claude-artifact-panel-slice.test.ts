import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '../../index'
import { CLOSED_CLAUDE_ARTIFACT_PANEL } from './claude-artifact-panel-slice'

const panel = () => useAppStore.getState().claudeArtifactPanel
const actions = () => useAppStore.getState()

describe('claude artifact panel slice', () => {
  beforeEach(() => {
    useAppStore.setState({ claudeArtifactPanel: CLOSED_CLAUDE_ARTIFACT_PANEL })
  })

  it('starts closed and following nothing', () => {
    expect(panel()).toEqual({
      recordId: null,
      versionId: null,
      updatedRecordIds: {},
      origin: null
    })
  })

  it('opens a record on its newest version unless one is named', () => {
    actions().openClaudeArtifactPanel('a1')
    expect(panel()).toMatchObject({ recordId: 'a1', versionId: null, origin: null })
    actions().openClaudeArtifactPanel('a2', 'v1', {
      target: { kind: 'environment', environmentId: 'env-1' },
      hostKey: 'tab-1',
      worktreeId: 'wt-1'
    })
    expect(panel()).toMatchObject({
      recordId: 'a2',
      versionId: 'v1',
      origin: { hostKey: 'tab-1', target: { kind: 'environment', environmentId: 'env-1' } }
    })
  })

  it('selects a version and goes back to following the newest', () => {
    actions().openClaudeArtifactPanel('a1')
    actions().selectClaudeArtifactVersion('v2')
    expect(panel().versionId).toBe('v2')
    actions().selectClaudeArtifactVersion(null)
    expect(panel().versionId).toBeNull()
  })

  it('marks new versions, keeping an open record that follows the newest on it', () => {
    actions().openClaudeArtifactPanel('a1')
    actions().applyClaudeArtifactChanges({
      seq: 7,
      changes: [
        { seq: 5, recordId: 'a1', kind: 'version-added' },
        { seq: 6, recordId: 'b1', kind: 'snapshot-updated' },
        { seq: 7, recordId: 'c1', kind: 'version-added' }
      ]
    })
    expect(panel()).toMatchObject({
      recordId: 'a1',
      versionId: null,
      updatedRecordIds: { a1: 5, c1: 7 }
    })
  })

  it('leaves a pinned version where it is while still marking the record', () => {
    actions().openClaudeArtifactPanel('a1', 'v1')
    actions().applyClaudeArtifactChanges({
      seq: 2,
      changes: [{ seq: 2, recordId: 'a1', kind: 'version-added' }]
    })
    expect(panel()).toMatchObject({ versionId: 'v1', updatedRecordIds: { a1: 2 } })
  })

  it('clears a mark once its record is opened or closed, and forgets deleted records', () => {
    actions().applyClaudeArtifactChanges({
      seq: 3,
      changes: [
        { seq: 1, recordId: 'a1', kind: 'version-added' },
        { seq: 2, recordId: 'b1', kind: 'version-added' },
        { seq: 3, recordId: 'c1', kind: 'version-added' }
      ]
    })
    actions().openClaudeArtifactPanel('a1')
    expect(panel().updatedRecordIds).toEqual({ b1: 2, c1: 3 })
    actions().applyClaudeArtifactChanges({
      seq: 4,
      changes: [{ seq: 4, recordId: 'a1', kind: 'version-added' }]
    })
    actions().closeClaudeArtifactPanel()
    expect(panel()).toMatchObject({ recordId: null, versionId: null, origin: null })
    expect(panel().updatedRecordIds).toEqual({ b1: 2, c1: 3 })
    actions().applyClaudeArtifactChanges({
      seq: 5,
      changes: [{ seq: 5, recordId: 'b1', kind: 'deleted' }]
    })
    expect(panel().updatedRecordIds).toEqual({ c1: 3 })
  })

  it('does not notify subscribers for pages that change nothing', () => {
    let notifications = 0
    const unsubscribe = useAppStore.subscribe(() => {
      notifications += 1
    })
    actions().applyClaudeArtifactChanges({ seq: 1, changes: [] })
    actions().applyClaudeArtifactChanges({
      seq: 2,
      changes: [{ seq: 2, recordId: 'x', kind: 'snapshot-updated' }]
    })
    actions().closeClaudeArtifactPanel()
    unsubscribe()
    expect(notifications).toBe(0)
  })
})
