import type { WorkspaceLineageEdge, WorktreeLineage } from './lineage-types'

/** A row's lineage record; a bare folder edge, as some hosts report it, carries no origin. */
type LineageOriginRecord = Pick<WorktreeLineage, 'origin'> | WorkspaceLineageEdge | null | undefined

/** Whether orchestration (`delegate`, `worker-start`) made the row. Pass its records in nesting
 * order: worktree edge, folder workspace record, parent in another store; the first present decides. */
export function isDelegatedLineage(records: readonly LineageOriginRecord[]): boolean {
  const nesting = records.find((record) => record !== null && record !== undefined)
  return Boolean(nesting && 'origin' in nesting && nesting.origin === 'orchestration')
}

/** The fact a host lists with a row so readers can count it as a delegate. */
export function delegatedLineageFact(records: readonly LineageOriginRecord[]): {
  delegated?: true
} {
  return isDelegatedLineage(records) ? { delegated: true } : {}
}
