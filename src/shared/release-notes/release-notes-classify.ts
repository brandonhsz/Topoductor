// Also imported by config/scripts/release/notes (Node type stripping): keep runtime imports out.
import type {
  ReleaseNotesContent,
  ReleaseNotesEntry,
  ReleaseNotesHighlight,
  ReleaseNotesKind,
  ReleaseNotesOrigin
} from './release-notes-types'

export type ReleaseNotesChange = {
  title: string
  origin: ReleaseNotesOrigin
  labels?: readonly string[]
  /** First sentence a highlight card can show under the title. */
  description?: string
}

const SKIP_LABELS = /^(skip-release-notes|no-release-notes|release-notes:skip)$/i
const FIX_LABELS = /^(bug|fix|bugfix|type:\s*bug)$/i
const NEW_LABELS = /^(feature|feat|type:\s*feature|new)$/i
const IMPROVEMENT_LABELS = /^(enhancement|improvement|perf|performance)$/i

const CONVENTIONAL_KINDS: Record<string, ReleaseNotesKind | null> = {
  feat: 'new',
  feature: 'new',
  fix: 'fix',
  perf: 'improvement',
  improve: 'improvement',
  ux: 'improvement',
  ui: 'improvement',
  chore: null,
  ci: null,
  test: null,
  tests: null,
  docs: null,
  doc: null,
  refactor: null,
  build: null,
  style: null,
  revert: null,
  deps: null
}

/** Scopes whose fixes are invisible to users (translations, build, tests). */
const SKIP_SCOPES = /^(i18n|l10n|build|ci|test|tests|deps|lint|release|e2e)$/i

const FIX_WORDS =
  /^(arregla|arreglo|corrige|correcci[oó]n|repara|evita|restaura|fix|fixes|fixed|repair|restore|prevent|avoid|stop)\b/i
const NEW_WORDS =
  /^(agrega|añade|nuevo|nueva|crea|permite|soporta|habilita|muestra|add|adds|new|support|introduce|enable|allow|show)\b/i
const SKIP_TITLES = /^(release\s+\d|revert\b|bump\b|merge\b)/i
const RESYNC_TITLE = /^re-?sync\b.*\borca\b/i

const HIGHLIGHT_ICONS: readonly [RegExp, string][] = [
  [/\b(cuenta|cuentas|account|accounts|l[ií]mite|login|sesi[oó]n)\b/i, 'user-round'],
  [/\b(navegador|browser|p[aá]gina|web)\b/i, 'globe'],
  [/\b(chat|conversaci[oó]n|mensaje)/i, 'message-square'],
  [/\b(r[aá]pid|arranque|startup|perf|lento|velocidad|carga)/i, 'zap'],
  [/\b(terminal|shell|pty)\b/i, 'square-terminal'],
  [/\b(git|rama|ramas|branch|pr|commit|worktree)s?\b/i, 'git-branch'],
  [/\b(bot|bots|agente|agentes|agent|agents|worker)\b/i, 'bot'],
  [/\b(mcp|servidor|servidores|server|host|hosts|remoto)\b/i, 'server'],
  [/\b(m[oó]vil|mobile|tel[eé]fono|phone)\b/i, 'smartphone'],
  [/\b(mascota|mascotas|pet|pets|topos?)\b/i, 'paw-print'],
  [/\b(ajustes|settings|configuraci[oó]n)\b/i, 'settings'],
  [/\b(vista|cuadr[ií]cula|grid|dise[nñ]o|tema|theme)\b/i, 'layout-grid'],
  [/\b(notificaci[oó]n|aviso|alerta)/i, 'bell']
]

export function isUpstreamResyncTitle(title: string): boolean {
  return RESYNC_TITLE.test(title.trim())
}

/** The `base..head` upstream range a re-sync PR body names, e.g. "`stablyai/orca` `195aeb0..12f2b78`". */
export function parseUpstreamRange(body: string): { base: string; head: string } | null {
  const match = body.match(/\b([0-9a-f]{7,40})\.\.\.?([0-9a-f]{7,40})\b/i)
  return match ? { base: match[1], head: match[2] } : null
}

function capitalize(text: string): string {
  return text ? text[0].toLocaleUpperCase() + text.slice(1) : text
}

function kindFromLabels(labels: readonly string[]): ReleaseNotesKind | 'skip' | null {
  if (labels.some((label) => SKIP_LABELS.test(label))) {
    return 'skip'
  }
  if (labels.some((label) => FIX_LABELS.test(label))) {
    return 'fix'
  }
  if (labels.some((label) => NEW_LABELS.test(label))) {
    return 'new'
  }
  if (labels.some((label) => IMPROVEMENT_LABELS.test(label))) {
    return 'improvement'
  }
  return null
}

/** Deterministic kind and display text for one PR or upstream commit title; null leaves it out. */
export function classifyChange(change: ReleaseNotesChange): ReleaseNotesEntry | null {
  const title = change.title.trim().replace(/(\s*\(#\d+\))+\s*$/, '')
  if (!title || SKIP_TITLES.test(title)) {
    return null
  }
  const labelKind = kindFromLabels(change.labels ?? [])
  if (labelKind === 'skip') {
    return null
  }
  const conventional = title.match(/^([a-z]+)(?:\(([^)]*)\))?!?:\s*(.+)$/i)
  let kind: ReleaseNotesKind | null = labelKind
  let text = title
  if (conventional) {
    const type = conventional[1].toLowerCase()
    const scope = conventional[2] ?? ''
    if (type in CONVENTIONAL_KINDS) {
      const conventionalKind = CONVENTIONAL_KINDS[type]
      if (conventionalKind === null || SKIP_SCOPES.test(scope)) {
        return null
      }
      kind ??= conventionalKind
      text = conventional[3]
    }
  }
  kind ??= FIX_WORDS.test(text) ? 'fix' : NEW_WORDS.test(text) ? 'new' : 'improvement'
  return { kind, text: capitalize(text.trim()), origin: change.origin }
}

export function chooseHighlightIcon(text: string): string {
  return HIGHLIGHT_ICONS.find(([pattern]) => pattern.test(text))?.[1] ?? 'sparkles'
}

/** First sentence of a PR's "ELI5" (or first) paragraph, short enough for a highlight card. */
export function firstSentenceOfPullBody(body: string, maxLength = 140): string {
  const eli5 = body.match(/^##\s*(?:ELI5|Resumen|Summary)\s*$([\s\S]*?)(?=^##\s|$(?![\s\S]))/im)
  const source = eli5?.[1] ?? body
  const paragraph = source
    .split(/\r?\n\s*\r?\n/)
    .map((part) => part.trim())
    .find(
      (part) =>
        part &&
        !part.startsWith('#') &&
        !part.startsWith('<!--') &&
        !/^[-*|>]/.test(part) &&
        !/generated with/i.test(part)
    )
  if (!paragraph) {
    return ''
  }
  const plain = paragraph
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const sentence = plain.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? plain
  return sentence.length > maxLength ? `${sentence.slice(0, maxLength - 1).trimEnd()}…` : sentence
}

function joinSpanish(items: string[]): string {
  if (items.length <= 1) {
    return items.join('')
  }
  return `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`
}

function lowerFirst(text: string): string {
  // Keep acronyms ("MCP", "PR") as written.
  return /^[A-ZÁÉÍÓÚÑ]{2}/.test(text) ? text : text[0].toLocaleLowerCase() + text.slice(1)
}

/** Topo's own features first (they carry descriptions), then upstream ones, new before improvements. */
export function pickHighlights(
  entries: readonly ReleaseNotesEntry[],
  descriptions: ReadonlyMap<string, string>,
  limit = 4
): ReleaseNotesHighlight[] {
  const rank = (entry: ReleaseNotesEntry): number =>
    (entry.origin === 'topo' ? 0 : 2) + (entry.kind === 'new' ? 0 : 1)
  return entries
    .filter((entry) => entry.kind !== 'fix')
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => rank(a.entry) - rank(b.entry) || a.index - b.index)
    .slice(0, limit)
    .map(({ entry }) => ({
      icon: chooseHighlightIcon(entry.text),
      title: entry.text,
      description: descriptions.get(entry.text) ?? ''
    }))
}

export function buildReleaseNotesSummary(
  highlights: readonly ReleaseNotesHighlight[],
  totalEntries: number
): string {
  if (highlights.length === 0) {
    return totalEntries > 0 ? `${totalEntries} cambios en esta versión.` : ''
  }
  const named = highlights
    .slice(0, 3)
    .map((highlight) => lowerFirst(highlight.title.replace(/\s*\([^)]*\)/g, '').trim()))
  const rest = totalEntries - named.length
  return rest > 0
    ? `Incluye ${joinSpanish(named)}, y ${rest} ${rest === 1 ? 'cambio más' : 'cambios más'}.`
    : `Incluye ${joinSpanish(named)}.`
}

export function buildReleaseNotesContent(
  changes: readonly ReleaseNotesChange[]
): ReleaseNotesContent {
  const entries: ReleaseNotesEntry[] = []
  const descriptions = new Map<string, string>()
  const seen = new Set<string>()
  for (const change of changes) {
    const entry = classifyChange(change)
    if (!entry || seen.has(entry.text.toLowerCase())) {
      continue
    }
    seen.add(entry.text.toLowerCase())
    entries.push(entry)
    if (change.description) {
      descriptions.set(entry.text, change.description)
    }
  }
  const highlights = pickHighlights(entries, descriptions)
  return {
    summary: buildReleaseNotesSummary(highlights, entries.length),
    highlights,
    entries
  }
}
