import { afterEach, describe, expect, it } from 'vitest'
import { testTopoSessionId } from '../../../../../shared/agent-session/identity/topo-session-address-test-fixture'
import { OrchestrationDb } from '../orchestration-db'
import { dispatchReportMailbox } from '../../workers/reports/dispatch-report-mailbox'
import { currentRunCoordinatorTopoSessionId } from './run-coordinator-topo-session'
import { handOverCoordinatorChatRuns } from './run-coordinator-handover'

const CLOSED = testTopoSessionId('7b0c4c55-1f7e-4c55-9d43-1b1a8c3c0a01')
const HOME = testTopoSessionId('7b0c4c55-1f7e-4c55-9d43-1b1a8c3c0a02')
const party = (topoSessionId: typeof HOME) => ({
  topoSessionId,
  paneKey: null,
  terminalHandle: null
})

let db: OrchestrationDb
afterEach(() => db.close())

describe('handing a closed chat’s Runs over', () => {
  it('sends its workers’ reports, already pointed or still to come, to the chat that reads now', () => {
    db = new OrchestrationDb(':memory:')
    const own = db.runs.createRun({
      objective: 'home work',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorTopoSessionId: HOME
    })
    const room = db.runs.createRun({
      objective: 'room work',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorTopoSessionId: CLOSED
    })
    const task = db.tasks.createTask({ runId: room.id, spec: 'work' })
    const dispatch = db.dispatches.createDispatchContext({
      taskId: task.id,
      assigneeHandle: 'term_worker',
      creator: { kind: 'system' },
      maxDepth: Number.MAX_SAFE_INTEGER
    })
    // A report the closed chat was pointed at but never read.
    const pointed = db.messages.insertMessage({
      runId: room.id,
      from: 'term_worker',
      to: dispatchReportMailbox(db, dispatch),
      subject: 'done',
      type: 'worker_done'
    })
    db.db.prepare("UPDATE messages SET delivered_at = datetime('now') WHERE id = ?").run(pointed.id)

    expect(handOverCoordinatorChatRuns(db, CLOSED, HOME)).toBe(true)

    expect(db.runs.runsBoundToCoordinator(party(CLOSED))).toEqual([])
    expect(
      db.runs
        .runsBoundToCoordinator(party(HOME))
        .map((run) => run.id)
        .toSorted()
    ).toEqual([own.id, room.id].toSorted())
    expect(currentRunCoordinatorTopoSessionId(db.runs.getRun(room.id)!)).toBe(HOME)
    expect(dispatchReportMailbox(db, dispatch)).toBe(`run:${room.id}`)
    expect(db.inbox.getMessageById(pointed.id)).toMatchObject({ read: 0, delivered_at: null })
    expect(handOverCoordinatorChatRuns(db, CLOSED, HOME)).toBe(false)
  })
})
