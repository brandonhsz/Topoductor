export const TOPO_PET_ID = 'topo-the-miner'
export const CLAUDE_PET_ID = 'claude-the-mage'
export const DEFAULT_PET_ID = TOPO_PET_ID
export const OPENCODE_PET_ID = 'opencode-the-rogue'
export const GREMLIN_PET_ID = 'gremlin-the-trickster'
export const GOPHER_PET_ID = 'gopher-the-dancer'

export type BundledPetId =
  | typeof TOPO_PET_ID
  | typeof CLAUDE_PET_ID
  | typeof OPENCODE_PET_ID
  | typeof GREMLIN_PET_ID
  | typeof GOPHER_PET_ID

const BUNDLED_PET_IDS: ReadonlySet<string> = new Set([
  TOPO_PET_ID,
  CLAUDE_PET_ID,
  OPENCODE_PET_ID,
  GREMLIN_PET_ID,
  GOPHER_PET_ID
])

export function isBundledPetId(id: string | undefined): boolean {
  return id !== undefined && BUNDLED_PET_IDS.has(id)
}
