// Also imported by config/scripts/release/notes (Node type stripping): keep runtime imports out.
import type {
  ReleaseNotesContent,
  ReleaseNotesEntry,
  ReleaseNotesHighlight,
  ReleaseNotesKind,
  ReleaseNotesOrigin
} from './release-notes-types'

export const RELEASE_NOTES_START_MARKER = '<!-- topo-release-notes:start -->'
export const RELEASE_NOTES_END_MARKER = '<!-- topo-release-notes:end -->'

type Section = 'summary' | 'highlights' | ReleaseNotesKind

const SECTION_HEADINGS: readonly [Section, RegExp][] = [
  ['highlights', /^(lo destacado|destacados?|highlights?)$/i],
  ['new', /^(nuevo|nuevos|nuevas|new)$/i],
  ['improvement', /^(mejoras?|improvements?)$/i],
  ['fix', /^(arreglos?|correcciones|fixes)$/i]
]

const KIND_HEADINGS: Record<ReleaseNotesKind, string> = {
  new: 'Nuevo',
  improvement: 'Mejoras',
  fix: 'Arreglos'
}

const KIND_ORDER: readonly ReleaseNotesKind[] = ['new', 'improvement', 'fix']

const ORIGIN_LABELS: Record<ReleaseNotesOrigin, string> = { topo: 'Topo', orca: 'Orca' }

const EDIT_HINT =
  '<!-- Edita este bloque a mano si hace falta. Formato: resumen en el primer párrafo; "- `icono` **Título** — descripción" en Lo destacado (iconos de lucide.dev); "- [Orca|Topo] texto" en Nuevo, Mejoras y Arreglos. -->'

function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Plain text for the modal: links keep their label, emphasis and code ticks drop. */
export function stripInlineMarkdown(text: string): string {
  return singleLine(
    text
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
  )
}

function extractBlock(body: string): string | null {
  const start = body.indexOf(RELEASE_NOTES_START_MARKER)
  if (start === -1) {
    return null
  }
  const contentStart = start + RELEASE_NOTES_START_MARKER.length
  const end = body.indexOf(RELEASE_NOTES_END_MARKER, contentStart)
  return body.slice(contentStart, end === -1 ? undefined : end)
}

function sectionForHeading(heading: string): Section | null {
  const normalized = stripInlineMarkdown(heading)
  return SECTION_HEADINGS.find(([, pattern]) => pattern.test(normalized))?.[0] ?? null
}

function parseHighlight(item: string): ReleaseNotesHighlight | null {
  const match = item.match(/^(?:`([a-z0-9-]+)`\s*)?(?:\*\*(.+?)\*\*)?\s*(?:[—–:-]\s*)?(.*)$/i)
  if (!match) {
    return null
  }
  const [, icon, boldTitle, rest] = match
  const title = stripInlineMarkdown(boldTitle ?? rest)
  if (!title) {
    return null
  }
  return {
    icon: icon?.toLowerCase() ?? 'sparkles',
    title,
    description: boldTitle ? stripInlineMarkdown(rest) : ''
  }
}

function parseEntry(item: string, kind: ReleaseNotesKind): ReleaseNotesEntry | null {
  const match = item.match(/^\[(orca|topo)\]\s*(.*)$/i)
  const origin: ReleaseNotesOrigin = match?.[1].toLowerCase() === 'orca' ? 'orca' : 'topo'
  const text = stripInlineMarkdown(match ? match[2] : item)
  return text ? { kind, text, origin } : null
}

/** Reads the structured block the release workflow writes into a release body; null when absent or empty. */
export function parseReleaseNotesBlock(body: string): ReleaseNotesContent | null {
  const block = extractBlock(body)
  if (block === null) {
    return null
  }
  const summaryLines: string[] = []
  const highlights: ReleaseNotesHighlight[] = []
  const entries: ReleaseNotesEntry[] = []
  let section: Section | null = 'summary'
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^<!--.*-->$/.test(line)) {
      continue
    }
    const heading = line.match(/^(#{2,6})\s+(.*)$/)
    if (heading) {
      // The `##` title opens the summary; any other unknown heading is ignored with its items.
      section = heading[1] === '##' ? 'summary' : sectionForHeading(heading[2])
      continue
    }
    const bullet = line.match(/^[-*+]\s+(.*)$/)
    if (section === 'summary') {
      if (!bullet) {
        summaryLines.push(line.replace(/^>\s?/, ''))
      }
      continue
    }
    if (!bullet || section === null) {
      continue
    }
    if (section === 'highlights') {
      const highlight = parseHighlight(bullet[1])
      if (highlight) {
        highlights.push(highlight)
      }
      continue
    }
    const entry = parseEntry(bullet[1], section)
    if (entry) {
      entries.push(entry)
    }
  }
  const summary = stripInlineMarkdown(summaryLines.join(' '))
  if (!summary && highlights.length === 0 && entries.length === 0) {
    return null
  }
  return { summary, highlights, entries }
}

export function serializeReleaseNotesBlock(content: ReleaseNotesContent): string {
  const lines = [RELEASE_NOTES_START_MARKER, EDIT_HINT, '## Novedades', '']
  if (content.summary) {
    lines.push(singleLine(content.summary), '')
  }
  if (content.highlights.length > 0) {
    lines.push('### Lo destacado', '')
    for (const highlight of content.highlights) {
      const description = singleLine(highlight.description)
      lines.push(
        `- \`${highlight.icon}\` **${singleLine(highlight.title)}**${description ? ` — ${description}` : ''}`
      )
    }
    lines.push('')
  }
  for (const kind of KIND_ORDER) {
    const items = content.entries.filter((entry) => entry.kind === kind)
    if (items.length === 0) {
      continue
    }
    lines.push(`### ${KIND_HEADINGS[kind]}`, '')
    for (const entry of items) {
      lines.push(`- [${ORIGIN_LABELS[entry.origin]}] ${singleLine(entry.text)}`)
    }
    lines.push('')
  }
  lines.push(RELEASE_NOTES_END_MARKER)
  return lines.join('\n')
}

/** PR titles from GitHub's generated "What's Changed" list, for releases published without a block. */
export function parseWhatsChangedTitles(body: string): string[] {
  const section = body.match(
    /^##\s+What's Changed\s*$([\s\S]*?)(?=^##\s|^\*\*Full Changelog|$(?![\s\S]))/im
  )
  if (!section) {
    return []
  }
  const titles: string[] = []
  for (const line of section[1].split(/\r?\n/)) {
    const match = line.trim().match(/^[-*]\s+(.+?)(?:\s+by\s+@\S+)?(?:\s+in\s+https?:\/\/\S+)?$/)
    if (match) {
      titles.push(stripInlineMarkdown(match[1]))
    }
  }
  return titles.filter(Boolean)
}
