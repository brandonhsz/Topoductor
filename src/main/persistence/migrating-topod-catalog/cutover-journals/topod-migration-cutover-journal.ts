/** Persist journals in owner-only profile sidecars: older profile schemas drop unknown fields but retain fences, so an in-profile journal could vanish on downgrade. Unreadable journals fail closed. */
import {
  MAX_TOPOD_MIGRATION_SOURCE_CUTOVERS,
  isRetainedTopodMigrationSourceCutover,
  parseTopodMigrationSourceCutover,
  type TopodMigrationSourceCutover
} from '../../../../shared/topod-migration/topod-migration-source-cutover'
import {
  createMigrationJournalDirectory,
  orderMigrationJournalChain
} from './migration-journal-directory'

class TopodMigrationCutoverJournalUnreadableError extends Error {
  constructor(detail: string) {
    super(`The migration journal cannot be read, so the SSH host stays fenced: ${detail}`)
    this.name = 'TopodMigrationCutoverJournalUnreadableError'
  }
}

type JournalChangeListener = (userDataPath: string) => void
let journalChangeListener: JournalChangeListener | null = null
const journalChangeSubscribers = new Set<JournalChangeListener>()
let journalRevision = 0
let cachedMigrationSummary: {
  userDataPath: string
  revision: number
  pendingInitialTargetIds: ReadonlySet<string>
  pendingAutomationTargetIds: ReadonlySet<string>
} | null = null

export function setTopodMigrationJournalChangeListener(
  listener: JournalChangeListener | null
): void {
  journalChangeListener = listener
}

export function onTopodMigrationJournalChanged(listener: JournalChangeListener): () => void {
  journalChangeSubscribers.add(listener)
  return () => {
    journalChangeSubscribers.delete(listener)
  }
}

export function getTopodMigrationJournalRevision(): number {
  return journalRevision
}

const journals = createMigrationJournalDirectory({
  directoryName: 'topod-migration-cutovers',
  // A manifest carries catalog rows and dormant session state, never scrollback bytes.
  maxFileBytes: 16 * 1024 * 1024,
  parse: parseTopodMigrationSourceCutover,
  unreadable: (detail) => new TopodMigrationCutoverJournalUnreadableError(detail),
  onChange: (userDataPath) => {
    journalRevision += 1
    cachedMigrationSummary = null
    journalChangeListener?.(userDataPath)
    for (const subscriber of journalChangeSubscribers) {
      subscriber(userDataPath)
    }
  }
})

export function topodMigrationCutoverJournalDirectory(userDataPath: string): string {
  return journals.directory(userDataPath)
}

/** Never skip an unreadable or untrusted journal. */
export function listTopodMigrationSourceCutovers(
  userDataPath: string
): TopodMigrationSourceCutover[] {
  return journals.list(userDataPath)
}

export function findTopodMigrationSourceCutoverForTarget(
  userDataPath: string,
  sshTargetId: string
): TopodMigrationSourceCutover | null {
  const chain = listTopodMigrationCutoverChainForTarget(userDataPath, sshTargetId)
  return chain.at(-1) ?? null
}

function getCachedTopodMigrationSummary(userDataPath: string): {
  pendingInitialTargetIds: ReadonlySet<string>
  pendingAutomationTargetIds: ReadonlySet<string>
} {
  if (
    cachedMigrationSummary &&
    cachedMigrationSummary.userDataPath === userDataPath &&
    cachedMigrationSummary.revision === journalRevision
  ) {
    return cachedMigrationSummary
  }
  const pendingInitialTargetIds = new Set<string>()
  const pendingAutomationTargetIds = new Set<string>()
  try {
    const cutoversByTargetId = new Map<string, TopodMigrationSourceCutover[]>()
    for (const cutover of listTopodMigrationSourceCutovers(userDataPath)) {
      const list = cutoversByTargetId.get(cutover.sshTargetId)
      if (list) {
        list.push(cutover)
      } else {
        cutoversByTargetId.set(cutover.sshTargetId, [cutover])
      }
    }
    for (const [targetId, entries] of cutoversByTargetId) {
      let chain: TopodMigrationSourceCutover[]
      try {
        chain = orderMigrationJournalChain(
          entries,
          (detail) => new TopodMigrationCutoverJournalUnreadableError(detail),
          `SSH target ${targetId}`
        )
      } catch {
        continue
      }
      const head = chain.at(-1)
      if (
        head &&
        !head.supersedesMigrationId &&
        (head.phase === 'source-fenced' || head.phase === 'destination-staged')
      ) {
        pendingInitialTargetIds.add(targetId)
      }
      if (
        chain.some(
          (entry) =>
            entry.phase === 'destination-committed' &&
            (entry.automationsToEnableOnServer?.length ?? 0) > 0
        )
      ) {
        pendingAutomationTargetIds.add(targetId)
      }
    }
  } catch {
    // Unreadable journal directory stays empty here; visibility checks still fail closed.
  }
  cachedMigrationSummary = {
    userDataPath,
    revision: journalRevision,
    pendingInitialTargetIds,
    pendingAutomationTargetIds
  }
  return cachedMigrationSummary
}

/** True when an initial (non-delta) migration stopped before destination-committed and can still resume. */
export function hasPendingInitialTopodMigrationForTarget(
  userDataPath: string,
  sshTargetId: string
): boolean {
  return getCachedTopodMigrationSummary(userDataPath).pendingInitialTargetIds.has(sshTargetId)
}

/** True when any committed cutover in the target's chain still owes server automation re-enables. */
export function hasPendingMovedTopodAutomationsForTarget(
  userDataPath: string,
  sshTargetId: string
): boolean {
  return getCachedTopodMigrationSummary(userDataPath).pendingAutomationTargetIds.has(sshTargetId)
}

/** Oldest first; throws unless the target's journals form one chain of delta moves. */
export function listTopodMigrationCutoverChainForTarget(
  userDataPath: string,
  sshTargetId: string
): TopodMigrationSourceCutover[] {
  const matches = listTopodMigrationSourceCutovers(userDataPath).filter(
    (cutover) => cutover.sshTargetId === sshTargetId
  )
  return orderMigrationJournalChain(
    matches,
    (detail) => new TopodMigrationCutoverJournalUnreadableError(detail),
    `SSH target ${sshTargetId}`
  )
}

/** Flush before returning so later fence writes always have a durable journal. */
export function writeTopodMigrationSourceCutover(
  userDataPath: string,
  cutover: TopodMigrationSourceCutover
): void {
  const parsed = parseTopodMigrationSourceCutover(cutover)
  const existing = listTopodMigrationSourceCutovers(userDataPath)
  // Finished retained cutovers can wait two releases; only in-flight journals count toward the bound.
  const inFlight = existing.filter(
    (entry) => entry.phase !== 'source-retired' && !isRetainedTopodMigrationSourceCutover(entry)
  )
  if (
    !existing.some((entry) => entry.migrationId === parsed.migrationId) &&
    inFlight.length >= MAX_TOPOD_MIGRATION_SOURCE_CUTOVERS
  ) {
    throw new Error('topod_migration_cutover_capacity_exceeded')
  }
  journals.write(userDataPath, parsed)
}

export function removeTopodMigrationSourceCutover(userDataPath: string, migrationId: string): void {
  journals.remove(userDataPath, migrationId)
}

export function removeTopodMigrationJournalsForDestination(
  userDataPath: string,
  sshTargetId: string,
  environmentId: string
): void {
  for (const cutover of listTopodMigrationSourceCutovers(userDataPath)) {
    if (cutover.sshTargetId === sshTargetId && cutover.destinationEnvironmentId === environmentId) {
      removeTopodMigrationSourceCutover(userDataPath, cutover.migrationId)
    }
  }
}
