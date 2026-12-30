import { createHash } from 'node:crypto'
import {
  topodMigrationAutomationRunHistoryBlob,
  serializeTopodMigrationAutomationRunHistory
} from '#shared/topod-migration/topod-migration-automation-run-history'
import {
  TOPOD_MIGRATION_BLOB_KIND_CONTRACTS,
  type TopodMigrationBlobDescriptor
} from '#shared/topod-migration/topod-migration-blob-transfer'
import type { TopodMigrationCatalogPayload } from '#shared/topod-migration/topod-migration-manifest'

export type TopodMigrationExportedBlob = {
  descriptor: TopodMigrationBlobDescriptor
  bytes: Buffer
}

/** Run history scales with every run ever kept, so it travels beside the manifest, never in it. */
export function moveAutomationRunsToBlob(
  payload: TopodMigrationCatalogPayload,
  tooLarge: (bytes: number, maxBytes: number) => Error
): {
  payload: TopodMigrationCatalogPayload
  runHistory: TopodMigrationExportedBlob | null
} {
  if (!payload.dormantState?.automationRuns?.length) {
    return { payload, runHistory: null }
  }
  const { automationRuns, ...dormantState } = payload.dormantState
  // The JSON round trip matches what the manifest's own normalization keeps.
  const bytes = Buffer.from(
    serializeTopodMigrationAutomationRunHistory(JSON.parse(JSON.stringify(automationRuns))),
    'utf8'
  )
  const maxBytes = TOPOD_MIGRATION_BLOB_KIND_CONTRACTS['automation-run-history'].maxBytes
  if (bytes.length > maxBytes) {
    throw tooLarge(bytes.length, maxBytes)
  }
  const ref = { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }
  return {
    payload: {
      ...payload,
      dormantState: { ...dormantState, automationRunHistory: ref }
    },
    runHistory: { descriptor: topodMigrationAutomationRunHistoryBlob(ref), bytes }
  }
}
