import type { z } from 'zod'
import {
  TopodMigrationCatalogParams,
  TopodMigrationCatalogReferenceParams,
  TopodMigrationCommitCatalogParams,
  TopodMigrationStayedTabsParams
} from '../../../../../shared/rpc-contract/host-management/topod-migration-params'
import { parseTopodMigrationManifest } from '../../../../../shared/topod-migration/topod-migration-manifest-validation'
import { TopodMigrationSnapshotChunkRequestSchema } from '../../../../../shared/topod-migration/topod-migration-scrollback'
import { TopodMigrationBlobChunkRequestSchema } from '../../../../../shared/topod-migration/topod-migration-blob-transfer'
import { assertTopodMigrationManifestDigest } from '../../../../topod/migration/topod-migration-manifest-digest'
import { assertTopodMigrationSourceServedHere } from '../../../../topod/migration/topod-migration-wsl-destination'
import { defineMethod, type RpcContext } from '../../core'

export const TOPOD_MIGRATION_METHODS = [
  defineMethod({
    name: 'topod.migration.stageCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.stageCatalog(
        migrationManifest(params),
        {
          signal: context.signal
        }
      )
    }
  }),
  defineMethod({
    name: 'topod.migration.commitCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationCommitCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.commitCatalog(
        migrationManifest(params),
        {
          signal: context.signal,
          ...(params.expectedBlobs ? { expectedBlobs: params.expectedBlobs } : {})
        }
      )
    }
  }),
  defineMethod({
    name: 'topod.migration.stageSnapshotChunk',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationSnapshotChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.stageSnapshotChunk(params)
    }
  }),
  // A separate method, not a field on stageSnapshotChunk: an older host would strip the field and
  // stage the bytes as a snapshot.
  defineMethod({
    name: 'topod.migration.stageBlobChunk',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationBlobChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.stageBlobChunk(params)
    }
  }),
  defineMethod({
    name: 'topod.migration.abortCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.abortCatalog(
        migrationManifest(params),
        {
          signal: context.signal
        }
      )
    }
  }),
  // Why a reference: a source fenced on a manifest no request can carry must still be releasable.
  defineMethod({
    name: 'topod.migration.abortCatalogByReference',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationCatalogReferenceParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.abortCatalogByReference(params, {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'topod.migration.importStayedTabs',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationStayedTabsParams,
    handler: async ({ migrationId, worktreeId, session }, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.importStayedTabs(
        { migrationId, worktreeId, session },
        { signal: context.signal }
      )
    }
  }),
  defineMethod({
    name: 'topod.migration.catalogState',
    permission: 'host-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: TopodMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.parts.hostMoves.topodMigration.getCatalogState(
        migrationManifest(params)
      )
    }
  })
]

function migrationManifest(params: z.infer<typeof TopodMigrationCatalogParams>) {
  const manifest = parseTopodMigrationManifest(params.manifest)
  // Raw, not parsed: parsing drops fields this host predates, which a newer client signed.
  assertTopodMigrationManifestDigest(params.manifest)
  assertTopodMigrationSourceServedHere(manifest.source)
  return manifest
}

function requireMigrationRuntimeClient(context: RpcContext): void {
  if (context.clientKind !== 'runtime' || !context.pairedDeviceId) {
    throw new Error('topod_migration_runtime_client_required')
  }
}
