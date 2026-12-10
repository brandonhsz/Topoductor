// The second brain: one owner's memory shared by every agent Topo launches, mirrored across hosts.
// See docs/second-brain-design.md.

export const BRAIN_GLOBAL_SCOPE = 'global'

/** `global`, `repo:<canonical remote>` (same repo on any host) or `workspace:<id>` (this host only). */
export type BrainScope = string

export type BrainAuthor = 'person' | 'agent'

export type BrainPage = {
  id: string
  scope: BrainScope
  slug: string
  title: string
  body: string
  tags: string[]
  /** AI Vault session ids the fact came from. */
  sources: string[]
  /** Never leaves the host it was written on. */
  localOnly: boolean
  verifiedAt: number | null
  /** Content hash; a sync conflict is two edits on the same `rev`. */
  rev: string
  createdAt: number
  updatedAt: number
}

export type BrainPageSummary = Pick<
  BrainPage,
  'id' | 'scope' | 'slug' | 'title' | 'tags' | 'verifiedAt' | 'updatedAt'
>

export type BrainSearchHit = BrainPageSummary & { snippet: string }

export type BrainProposalStatus = 'pending' | 'approved' | 'rejected'

export type BrainProposal = {
  id: string
  /** Set when the proposal rewrites an existing page. */
  pageId: string | null
  scope: BrainScope
  title: string
  body: string
  tags: string[]
  sources: string[]
  /** Why the proposer thinks it is worth remembering. */
  reason: string
  proposedBy: BrainAuthor
  status: BrainProposalStatus
  createdAt: number
  decidedAt: number | null
}

/** What a caller sees: its scopes, widest first, so an index lists global facts before repo ones. */
export type BrainCallerScopes = { scopes: BrainScope[]; writeScope: BrainScope }

export type BrainIndex = { markdown: string; pages: number; truncated: boolean }

/** Highest op seq this store holds from each host. */
export type BrainVersionVector = Record<string, number>

/** One op as it travels between hosts; `(hostId, seq)` makes applying it twice a no-op. */
export type BrainSyncOp = {
  hostId: string
  seq: number
  hlc: number
  pageId: string
  kind: 'put' | 'delete'
  baseRev: string | null
  payload: BrainPagePayload | null
  author: BrainAuthor
}

export type BrainPagePayload = Omit<BrainPage, 'id' | 'rev'>

export type BrainSyncBatch = {
  hostId: string
  vector: BrainVersionVector
  ops: BrainSyncOp[]
  more: boolean
}

export type BrainIngestResult = { applied: number; conflicts: number }

export type BrainSearchMiss = { query: string; scopes: BrainScope[]; at: number }

export const BRAIN_ERROR_CODES = [
  'brain_page_not_found',
  'brain_proposal_not_found',
  'brain_proposal_decided',
  'brain_scope_unavailable',
  'brain_unavailable'
] as const

export type BrainErrorCode = (typeof BRAIN_ERROR_CODES)[number]

/** Carries its code to RPC callers, so an agent can react without parsing text. */
export class BrainError extends Error {
  readonly code: BrainErrorCode

  constructor(code: BrainErrorCode, detail: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'BrainError'
    this.code = code
  }
}
