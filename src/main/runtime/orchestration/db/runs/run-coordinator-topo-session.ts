import { topoSessionAddressSql } from '../topo-session-address-sql'
import type { TopoSessionId } from '#shared/agent-session/identity/topo-session-address'
import type { RunRow } from '../orchestration-records'

type RunCoordinatorTopoSessionFields = Pick<
  RunRow,
  'coordinator_topo_session_id' | 'coordinator_topo_session_id_generation' | 'consumer_generation'
>

/** Count a coordinator session id only at its stamped consumer generation; older writers bump generation without clearing it. */
export function currentRunCoordinatorTopoSessionId(
  run: RunCoordinatorTopoSessionFields
): TopoSessionId | null {
  return run.coordinator_topo_session_id_generation === run.consumer_generation
    ? run.coordinator_topo_session_id
    : null
}

/** The same rule in SQL, for a `runs` row named `row` (a table name, alias, or `NEW`). */
export function currentRunCoordinatorTopoSessionIdSql(row: string): string {
  return `(CASE WHEN ${row}.coordinator_topo_session_id_generation = ${row}.consumer_generation
    THEN ${row}.coordinator_topo_session_id END)`
}

/** The coordinator's `topo_session_id:<id>` address in SQL; NULL when it has no current Topo session id. */
export function currentRunCoordinatorSessionAddressSql(row: string): string {
  return topoSessionAddressSql(currentRunCoordinatorTopoSessionIdSql(row))
}

/** Every address the current coordinator of `row` sends mail from, as a SQL `IN` list. */
export function currentRunCoordinatorAddressesSql(row: string): string {
  return `(${row}.coordinator_handle, ${currentRunCoordinatorSessionAddressSql(row)})`
}

/** Whether `from` may hold question `q`, asked by message `asked`: its Run's current coordinator,
 *  or, for a child's question, the worker it was asked of while that Dispatch is open. */
export function fromQuestionHolderSql(from: string): string {
  return `(EXISTS (SELECT 1 FROM runs r
      WHERE r.id = q.run_id AND asked.to_handle = 'run:' || r.id
        AND ${from} IN ${currentRunCoordinatorAddressesSql('r')})
    OR EXISTS (SELECT 1 FROM dispatch_contexts parent
      WHERE asked.to_handle LIKE 'dispatch:%'
        AND parent.id = substr(asked.to_handle, ${'dispatch:'.length + 1})
        AND parent.run_id = q.run_id AND parent.status IN ('pending', 'dispatched')
        AND ${from} IN (parent.assignee_handle,
          ${topoSessionAddressSql('parent.assignee_topo_session_id')})))`
}
