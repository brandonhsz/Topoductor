/**
 * A WSL move's manifest must fit one catalog request with room to spare: every stage, state and
 * abort carries it whole, and a reset that cannot carry it can only ask the host by identity.
 * Capping it when the move is recorded keeps new moves out of that gap entirely.
 */
import type {
  TopodMigrationCatalogPayload,
  TopodMigrationDormantStatePayload,
  TopodMigrationManifest
} from '#shared/topod-migration/topod-migration-manifest'
import { isPaneSleepRecord } from '#shared/agent-session/lifecycle/agent-session-resume'
import type {
  WslMoveManifestPart,
  WslMoveTooLargeSize
} from '#shared/wsl-move/wsl-move-driver-types'
import { TOPOD_MIGRATION_MANIFEST_TOO_LARGE } from '../../../managed-server/migration/catalog/topod-migration-payload-capacity'
import { TOPOD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES } from '../../../managed-server/migration/catalog/topod-migration-request-budget'

// Headroom for a host whose request limit is a little lower than this build's.
const WSL_MOVE_MANIFEST_MARGIN_BYTES = 16 * 1024

export const WSL_MOVE_MANIFEST_REQUEST_BUDGET_BYTES =
  TOPOD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES - WSL_MOVE_MANIFEST_MARGIN_BYTES

// The pause saves the last prompt (up to 200 characters) and sleep fields on each agent's record.
const PAUSE_GROWTH_PER_AGENT_BYTES = 1024
// A few agents that have no record yet, and the window's own last save.
const PAUSE_GROWTH_BASE_BYTES = 8 * 1024

/** Too much saved state for one move. The window words it, in the user's language. */
export class WslMoveManifestTooLargeError extends Error {
  constructor(
    readonly largestPart: WslMoveManifestPart,
    readonly size: WslMoveTooLargeSize
  ) {
    super(`wsl_move_manifest_too_large:${largestPart} ${size.bytes}/${size.limitBytes}`)
    this.name = 'WslMoveManifestTooLargeError'
  }
}

export function wslMoveManifestRequestBytes(manifest: TopodMigrationManifest): number {
  return Buffer.byteLength(JSON.stringify({ manifest }), 'utf8')
}

/** What the pause can add to a manifest exported before it. */
export function wslMovePauseGrowthBytes(manifest: TopodMigrationManifest): number {
  const records =
    manifest.payload.dormantState?.workspaceSession?.sleepingAgentSessionsByPaneKey ?? {}
  const awake = Object.values(records).filter((record) => !isPaneSleepRecord(record)).length
  return PAUSE_GROWTH_BASE_BYTES + awake * PAUSE_GROWTH_PER_AGENT_BYTES
}

/** Throws the user-facing refusal before a move is recorded, so nothing is fenced. */
export function assertWslMoveManifestFits(manifest: TopodMigrationManifest, reserve = 0): void {
  const bytes = wslMoveManifestRequestBytes(manifest) + reserve
  if (bytes > WSL_MOVE_MANIFEST_REQUEST_BUDGET_BYTES) {
    throw manifestTooLarge(manifest.payload, bytes)
  }
}

/** The parser's own cap is a little higher and says only its code. */
export function parsedWithinWslMoveLimit<T>(
  parse: () => T,
  payload: TopodMigrationCatalogPayload
): T {
  try {
    return parse()
  } catch (error) {
    if (error instanceof Error && error.message === TOPOD_MIGRATION_MANIFEST_TOO_LARGE) {
      throw manifestTooLarge(payload, jsonBytes(payload))
    }
    throw error
  }
}

export function wslMoveRunHistoryTooLarge(bytes: number, limitBytes: number): Error {
  return new WslMoveManifestTooLargeError('run_history', { bytes, limitBytes })
}

function manifestTooLarge(
  payload: TopodMigrationCatalogPayload,
  bytes: number
): WslMoveManifestTooLargeError {
  return new WslMoveManifestTooLargeError(largestPart(payload), {
    bytes,
    limitBytes: WSL_MOVE_MANIFEST_REQUEST_BUDGET_BYTES,
    projects: payload.repositories.length + payload.folderWorkspaces.length
  })
}

function largestPart(payload: TopodMigrationCatalogPayload): WslMoveManifestPart {
  const {
    automationRuns,
    worktreeMeta,
    worktreeLineage,
    workspaceLineage,
    workspaceSession,
    terminalScrollbackSnapshots,
    ...rest
  }: Partial<TopodMigrationDormantStatePayload> = payload.dormantState ?? {}
  const parts: [WslMoveManifestPart, unknown][] = [
    ['run_history', automationRuns],
    [
      'workspace_details',
      [worktreeMeta, worktreeLineage, workspaceLineage, payload.folderWorkspaces]
    ],
    ['tabs', [workspaceSession, terminalScrollbackSnapshots]],
    ['other', [rest, payload.repositories, payload.projectGroups]]
  ]
  return parts
    .map(([part, value]) => ({ part, bytes: jsonBytes(value) }))
    .reduce((largest, next) => (next.bytes > largest.bytes ? next : largest)).part
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8')
}
