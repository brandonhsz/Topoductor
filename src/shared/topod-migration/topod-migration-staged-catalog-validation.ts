import type { TopodMigrationStagedCatalog } from './topod-migration-manifest'
import {
  TOPOD_MIGRATION_MANIFEST_VERSION,
  parseTopodMigrationManifest
} from './topod-migration-manifest-validation'
import { isPlainRecord } from '../validation/plain-record'

export const MAX_TOPOD_MIGRATION_STAGED_CATALOGS = 4

export function normalizeTopodMigrationStagedCatalogs(
  value: unknown
): TopodMigrationStagedCatalog[] {
  if (!Array.isArray(value)) {
    return []
  }
  const staged: TopodMigrationStagedCatalog[] = []
  const seen = new Set<string>()
  for (let index = value.length - 1; index >= 0; index--) {
    try {
      const entry = parseStagedCatalog(value[index])
      if (!seen.has(entry.manifest.migrationId)) {
        seen.add(entry.manifest.migrationId)
        staged.push(entry)
        if (staged.length === MAX_TOPOD_MIGRATION_STAGED_CATALOGS) {
          break
        }
      }
    } catch {
      // Invalid staging cannot prove fencing; drop it fail-closed.
    }
  }
  // Keep the migration journal runnable in the documented Node 18 rollback slot.
  return staged.reduceRight<TopodMigrationStagedCatalog[]>((reversed, entry) => {
    reversed.push(entry)
    return reversed
  }, [])
}

function parseStagedCatalog(value: unknown): TopodMigrationStagedCatalog {
  if (!isPlainRecord(value) || value.version !== TOPOD_MIGRATION_MANIFEST_VERSION) {
    throw new Error('topod_migration_staged_catalog_invalid')
  }
  const stagedAt = typeof value.stagedAt === 'string' ? value.stagedAt : ''
  if (!Number.isFinite(Date.parse(stagedAt))) {
    throw new Error('topod_migration_staged_at_invalid')
  }
  return {
    version: TOPOD_MIGRATION_MANIFEST_VERSION,
    manifest: parseTopodMigrationManifest(value.manifest),
    stagedAt
  }
}
