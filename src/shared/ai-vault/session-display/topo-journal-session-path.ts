const TOPO_JOURNAL_SESSION_MARKER = '#topo-journal:'

export function buildTopoJournalSessionPath(dbPath: string, topoSessionId: string): string {
  return `${dbPath}${TOPO_JOURNAL_SESSION_MARKER}${topoSessionId}`
}

export function splitTopoJournalSessionPath(
  filePath: string
): { dbPath: string; topoSessionId: string } | null {
  const index = filePath.lastIndexOf(TOPO_JOURNAL_SESSION_MARKER)
  if (index <= 0) {
    return null
  }
  const dbPath = filePath.slice(0, index)
  const topoSessionId = filePath.slice(index + TOPO_JOURNAL_SESSION_MARKER.length)
  if (
    !topoSessionId ||
    topoSessionId.includes('/') ||
    topoSessionId.includes('\\') ||
    topoSessionId.includes('#')
  ) {
    return null
  }
  return { dbPath, topoSessionId }
}

export function isTopoJournalSessionPath(filePath: string): boolean {
  return splitTopoJournalSessionPath(filePath) !== null
}
