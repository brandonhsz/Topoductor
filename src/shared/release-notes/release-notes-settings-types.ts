export type ReleaseNotesSettings = {
  /** Newest app version whose "Topo se actualizó" notes were shown or skipped; unset before the first launch that records it. */
  releaseNotesLastSeenVersion?: string
  /** False stops the release notes modal after updates; unset means on. */
  releaseNotesShowOnUpdate?: boolean
}
