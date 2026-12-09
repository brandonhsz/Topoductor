export type ReleaseNotesKind = 'new' | 'improvement' | 'fix'

export type ReleaseNotesOrigin = 'topo' | 'orca'

export type ReleaseNotesEntry = {
  kind: ReleaseNotesKind
  text: string
  origin: ReleaseNotesOrigin
}

export type ReleaseNotesHighlight = {
  /** lucide icon name in kebab case; unknown names fall back to a generic icon. */
  icon: string
  title: string
  description: string
}

export type ReleaseNotesContent = {
  summary: string
  highlights: ReleaseNotesHighlight[]
  entries: ReleaseNotesEntry[]
}

export type VersionReleaseNotes = {
  version: string
  publishedAt: string | null
  url: string
  content: ReleaseNotesContent
  /** `whats-changed` is the fallback built from GitHub's generated PR list. */
  source: 'block' | 'whats-changed'
}

export type ReleaseNotesRequest = {
  /** Exclusive lower bound; null returns only `toVersion`. */
  fromVersion: string | null
  toVersion: string
}
