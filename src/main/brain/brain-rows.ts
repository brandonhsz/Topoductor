import { createHash } from 'node:crypto'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type {
  BrainIndex,
  BrainPage,
  BrainPageSummary,
  BrainProposal
} from '../../shared/brain/brain-types'

export type PageContent = Pick<
  BrainPage,
  'scope' | 'slug' | 'title' | 'body' | 'tags' | 'sources' | 'localOnly' | 'verifiedAt'
>

export type PutPayload = PageContent & { createdAt: number; updatedAt: number }

export function revOf(content: PageContent): string {
  const canonical = JSON.stringify([
    content.scope,
    content.slug,
    content.title,
    content.body,
    content.tags,
    content.sources,
    content.localOnly,
    content.verifiedAt
  ])
  return createHash('sha256').update(canonical).digest('hex').slice(0, 32)
}

export const text = (row: SqliteRow, key: string): string => String(row[key] ?? '')
export const num = (row: SqliteRow, key: string): number => Number(row[key] ?? 0)
export const optionalNum = (row: SqliteRow, key: string): number | null =>
  row[key] === null || row[key] === undefined ? null : Number(row[key])
export const list = (row: SqliteRow, key: string): string[] => {
  const parsed: unknown = JSON.parse(text(row, key) || '[]')
  return Array.isArray(parsed) ? parsed.map(String) : []
}

export function pageOf(row: SqliteRow): BrainPage {
  return {
    id: text(row, 'id'),
    scope: text(row, 'scope'),
    slug: text(row, 'slug'),
    title: text(row, 'title'),
    body: text(row, 'body'),
    tags: list(row, 'tags'),
    sources: list(row, 'sources'),
    localOnly: num(row, 'local_only') === 1,
    verifiedAt: optionalNum(row, 'verified_at'),
    rev: text(row, 'rev'),
    createdAt: num(row, 'created_at'),
    updatedAt: num(row, 'updated_at')
  }
}

export function summaryOf(page: BrainPage): BrainPageSummary {
  const { id, scope, slug, title, tags, verifiedAt, updatedAt } = page
  return { id, scope, slug, title, tags, verifiedAt, updatedAt }
}

export function proposalOf(row: SqliteRow): BrainProposal {
  const status = text(row, 'status')
  const proposedBy = text(row, 'proposed_by')
  return {
    id: text(row, 'id'),
    pageId: row.page_id === null ? null : text(row, 'page_id'),
    scope: text(row, 'scope'),
    title: text(row, 'title'),
    body: text(row, 'body'),
    tags: list(row, 'tags'),
    sources: list(row, 'sources'),
    reason: text(row, 'reason'),
    proposedBy: proposedBy === 'person' ? 'person' : 'agent',
    status: status === 'approved' || status === 'rejected' ? status : 'pending',
    createdAt: num(row, 'created_at'),
    decidedAt: optionalNum(row, 'decided_at')
  }
}

export const placeholders = (count: number): string =>
  Array.from({ length: count }, () => '?').join(', ')

export function indexOf(pages: readonly BrainPageSummary[], cap: number): BrainIndex {
  const lines: string[] = []
  let shown = 0
  let scope: string | null = null
  for (const page of pages) {
    if (lines.length >= cap) {
      break
    }
    if (page.scope !== scope) {
      scope = page.scope
      lines.push(`## ${scope}`)
    }
    lines.push(`- ${page.title} (\`${page.slug}\`)`)
    shown++
  }
  return { markdown: lines.join('\n'), pages: pages.length, truncated: shown < pages.length }
}
