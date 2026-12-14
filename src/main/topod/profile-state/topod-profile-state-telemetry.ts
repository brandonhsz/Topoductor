import type { TopodProfileStateAuthoritySelection } from '../../../shared/remote-runtime/topod-distribution/topod-health-types'

/** Exclude paths, profile IDs and serialized state from fleet telemetry. */
export type { TopodProfileStateAuthoritySelection }

type TopodProfileStateTelemetrySink = (line: string) => void

export function formatTopodProfileStateAuthoritySelected(
  selection: TopodProfileStateAuthoritySelection
): string {
  // Select fields explicitly so structural typing cannot leak extra runtime data.
  return `[topod-telemetry] ${JSON.stringify({
    event: 'profile_state_authority_selected',
    backend: selection.backend,
    classification: selection.classification,
    authority_mode: selection.authority_mode,
    runtime: selection.runtime,
    migrated: selection.migrated
  })}`
}

/** Use stderr without desktop dependencies; telemetry failures must not block serving. */
export function emitTopodProfileStateAuthoritySelected(
  selection: TopodProfileStateAuthoritySelection,
  sink: TopodProfileStateTelemetrySink = (line) => console.error(line)
): void {
  try {
    sink(formatTopodProfileStateAuthoritySelected(selection))
  } catch {}
}
