// The bots-db worker's brain search plans queries with these; in the scanner chunk they cost it 400 KB it never runs.
export function isBrainSearchLeaf(normalizedId: string): boolean {
  return (
    normalizedId.endsWith('/src/main/ai-vault-search/query/session-search-query-planner.ts') ||
    normalizedId.endsWith('/src/main/ai-vault-search/storage/session-search-identifier-split.ts')
  )
}
