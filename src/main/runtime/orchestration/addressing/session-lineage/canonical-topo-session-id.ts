import {
  isTopoSessionId,
  type TopoSessionId
} from '../../../../../shared/agent-session/identity/topo-session-address'
import {
  clearedInto,
  readAgentSessionRecordStore,
  type AgentSessionRecordReader
} from './structured-session-lineage'

type ClearLineageReader = Pick<
  AgentSessionRecordReader,
  'listRecords' | 'lineageRevision' | 'listClearedFrom' | 'latestClearedFrom'
>

/** Address by the /clear root to preserve Runs and mail; without records, retain the supplied id. */
export function canonicalTopoSessionId(
  topoSessionId: TopoSessionId,
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): TopoSessionId {
  return createCanonicalTopoSessionResolver(store)(topoSessionId)
}

/** A chat row's Topo session ID: its conversation's /clear root, from one lineage index. */
export function createChatTopoSessionIdResolver(
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): (sessionId: string) => string {
  const root = createCanonicalTopoSessionResolver(store)
  return (sessionId) => (isTopoSessionId(sessionId) ? root(sessionId) : sessionId)
}

/** Clear edges per lineage revision: mail checks ask per message, and must not rescan every record each time. */
const clearEdgesByRevision = new WeakMap<object, ReadonlyMap<string, string>>()

export function createCanonicalTopoSessionResolver(
  store: ClearLineageReader | null
): (id: TopoSessionId) => TopoSessionId {
  if (!store) {
    return (id) => id
  }
  if (store.latestClearedFrom) {
    return (id) =>
      canonicalTopoSessionFromPredecessor(
        id,
        (session) => store.latestClearedFrom!(session) ?? undefined
      )
  }
  if (store.listClearedFrom) {
    return (id) =>
      canonicalTopoSessionFromPredecessor(id, (session) => store.listClearedFrom!(session).at(-1))
  }
  const revision = store.lineageRevision?.()
  let clearedFrom = revision ? clearEdgesByRevision.get(revision) : undefined
  if (!clearedFrom) {
    const edges = new Map<string, string>()
    for (const record of store.listRecords()) {
      const next = clearedInto(record)
      if (next) {
        edges.set(next, record.sessionId)
      }
    }
    clearedFrom = edges
    if (revision) {
      clearEdgesByRevision.set(revision, edges)
    }
  }
  const edges = clearedFrom
  return (id) => canonicalTopoSessionFromEdges(id, edges)
}

export function canonicalTopoSessionFromEdges(
  topoSessionId: TopoSessionId,
  clearedFrom: ReadonlyMap<string, string>
): TopoSessionId {
  return canonicalTopoSessionFromPredecessor(topoSessionId, (id) => clearedFrom.get(id))
}

function canonicalTopoSessionFromPredecessor(
  topoSessionId: TopoSessionId,
  predecessor: (id: string) => string | undefined
): TopoSessionId {
  // The visited set bounds corrupt chains; valid clear lineage is acyclic.
  let root: string = topoSessionId
  const earlier = new Set([root])
  let prior = predecessor(root)
  while (prior && !earlier.has(prior)) {
    earlier.add(prior)
    root = prior
    prior = predecessor(root)
  }
  // Record ids are minted as Topo session ids; one that is not cannot name the conversation.
  return isTopoSessionId(root) ? root : topoSessionId
}
