import type {
  TopodMigrationLocalWslManifestSource,
  TopodMigrationManifest
} from './topod-migration-manifest'
import {
  MAX_TOPOD_MIGRATION_FOLDER_WORKSPACES,
  MAX_TOPOD_MIGRATION_REPOSITORIES,
  boundedStringArray,
  requiredString
} from './topod-migration-manifest-fields'
import { isTopodMigrationLocalWslSource } from './topod-migration-source-kind'

function scopeIds(value: unknown, maximum: number, invalid: string): string[] {
  if (Array.isArray(value) && value.length > maximum) {
    throw new Error('topod_migration_manifest_source_too_many')
  }
  return boundedStringArray(value, maximum, invalid)
}

export function parseLocalWslSource(
  value: Record<string, unknown>
): TopodMigrationLocalWslManifestSource {
  // A non-SSH source naming an SSH target could only be a confused or forged manifest.
  if (value.sshTargetId !== undefined) {
    throw new Error('topod_migration_manifest_source_invalid')
  }
  const generation = value.generation
  if (!Number.isSafeInteger(generation) || Number(generation) < 1) {
    throw new Error('topod_migration_manifest_source_generation_invalid')
  }
  return {
    kind: 'local-wsl',
    distro: requiredString(value.distro, 'source.distro'),
    ...(value.distroGuid === undefined
      ? {}
      : { distroGuid: requiredString(value.distroGuid, 'source.distroGuid') }),
    scopeRepoIds: scopeIds(
      value.scopeRepoIds,
      MAX_TOPOD_MIGRATION_REPOSITORIES,
      'source.scopeRepoIds_invalid'
    ),
    scopeFolderWorkspaceIds: scopeIds(
      value.scopeFolderWorkspaceIds,
      MAX_TOPOD_MIGRATION_FOLDER_WORKSPACES,
      'source.scopeFolderWorkspaceIds_invalid'
    ),
    generation: Number(generation)
  }
}

/** The catalog a WSL source moves is exactly its declared scope; the host never infers scope. */
export function assertLocalWslScopeMatchesPayload(manifest: TopodMigrationManifest): void {
  const { source, payload } = manifest
  if (!isTopodMigrationLocalWslSource(source)) {
    return
  }
  const sameIds = (declared: readonly string[], rows: readonly { id: string }[]): boolean => {
    const ids = new Set(rows.map((row) => row.id))
    // A doubled declared id would let one payload row through unscoped.
    return (
      new Set(declared).size === declared.length &&
      declared.length === ids.size &&
      declared.every((id) => ids.has(id))
    )
  }
  if (
    !sameIds(source.scopeRepoIds, payload.repositories) ||
    !sameIds(source.scopeFolderWorkspaceIds, payload.folderWorkspaces)
  ) {
    throw new Error('topod_migration_manifest_source_scope_mismatch')
  }
}
