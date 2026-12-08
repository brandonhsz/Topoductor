import type { z } from 'zod'
import { deleteClaudeArtifactCopies } from './claude-artifact-copy-deletion'
import { parseClaudeArtifactUrl } from '../../../shared/artifacts/claude-artifact-publish-parse'
import { mergeClaudeArtifactVersion } from '../../../shared/artifacts/claude-artifact-record'
import {
  CLAUDE_AI_SESSION_PARTITION,
  type ClaudeArtifactChangesPage,
  type ClaudeArtifactListPage,
  type ClaudeArtifactOperation,
  type ClaudeArtifactRecord,
  type ClaudeArtifactView
} from '../../../shared/artifacts/claude-artifacts'
import type {
  ClaudeArtifactsChangesParams,
  ClaudeArtifactsDeleteParams,
  ClaudeArtifactsGetParams,
  ClaudeArtifactsListParams,
  ClaudeArtifactsRegisterPastedParams,
  ClaudeArtifactsViewParams
} from '../../../shared/rpc-contract/claude-artifacts-params'
import type { ClaudeArtifactCaptureQueue } from './claude-artifact-capture-queue'
import type { ClaudeArtifactIndexStore } from './claude-artifact-index-store'
import type { ClaudeArtifactStoreClient } from './claude-artifact-store-client'

// What the `artifacts.claude.*` RPC methods read and change on this host.

export type ClaudeArtifactCatalogOptions = {
  index: ClaudeArtifactIndexStore
  client: Pick<ClaudeArtifactStoreClient, 'view'>
  queue: Pick<ClaudeArtifactCaptureQueue, 'enqueueDelete' | 'cancelArtifact'>
  resolveProfileId: () => string
  now?: () => Date
}

export class ClaudeArtifactCatalog {
  private readonly options: ClaudeArtifactCatalogOptions
  private readonly now: () => Date

  constructor(options: ClaudeArtifactCatalogOptions) {
    this.options = options
    this.now = options.now ?? (() => new Date())
  }

  list(params: z.infer<typeof ClaudeArtifactsListParams>): Promise<ClaudeArtifactListPage> {
    return this.options.index.list(this.options.resolveProfileId(), params)
  }

  async get(
    id: z.infer<typeof ClaudeArtifactsGetParams>['id']
  ): Promise<ClaudeArtifactOperation<ClaudeArtifactRecord>> {
    const record = await this.options.index.get(this.options.resolveProfileId(), id)
    return record ? { status: 'ok', value: record } : { status: 'not-found' }
  }

  async view(
    params: z.infer<typeof ClaudeArtifactsViewParams>
  ): Promise<ClaudeArtifactOperation<ClaudeArtifactView>> {
    const record = await this.options.index.get(this.options.resolveProfileId(), params.id)
    const version = params.versionId
      ? record?.versions.find((entry) => entry.versionId === params.versionId)
      : record?.versions[0]
    if (!record || (params.versionId && !version)) {
      return { status: 'not-found' }
    }
    const versionId = version?.versionId ?? null
    const snapshot = version?.snapshot
    if (
      record.renderMode === 'claude-viewer' ||
      !snapshot ||
      snapshot.status === 'not-applicable'
    ) {
      return {
        status: 'ok',
        value: {
          mode: 'claude-viewer',
          versionId,
          url: record.artifactUrl,
          partition: CLAUDE_AI_SESSION_PARTITION
        }
      }
    }
    const unavailable = (
      reason: Extract<ClaudeArtifactView, { mode: 'unavailable' }>['reason']
    ): ClaudeArtifactOperation<ClaudeArtifactView> => ({
      status: 'ok',
      value: { mode: 'unavailable', versionId, url: record.artifactUrl, reason }
    })
    if (snapshot.status === 'pending') {
      return unavailable('pending')
    }
    if (snapshot.status === 'missing') {
      return unavailable(snapshot.reason)
    }
    const signed = await this.options.client.view(record.id, version.versionId, snapshot.entryPath)
    if (!signed.ok) {
      return unavailable(signed.reason === 'not-found' ? 'upload-failed' : 'store-unavailable')
    }
    return {
      status: 'ok',
      value: {
        mode: 'topo-copy',
        versionId: version.versionId,
        contentUrl: signed.value.contentUrl,
        expiresAt: signed.value.expiresAt
      }
    }
  }

  changes(params: z.infer<typeof ClaudeArtifactsChangesParams>): ClaudeArtifactChangesPage {
    return this.options.index.changes(params.afterSeq)
  }

  /** A claude.ai link the person pasted; an artifact already in the catalog is returned as is. */
  async registerPasted(
    params: z.infer<typeof ClaudeArtifactsRegisterPastedParams>
  ): Promise<ClaudeArtifactRecord> {
    const url = params.url.trim()
    const parsed = parseClaudeArtifactUrl(url)
    if (!parsed || parsed.artifactUrl !== url) {
      throw new Error('Only claude.ai artifact links can be added.')
    }
    const profileId = this.options.resolveProfileId()
    const existing = await this.options.index.get(profileId, parsed.artifactKey)
    if (existing) {
      return existing
    }
    const { record } = mergeClaudeArtifactVersion(
      null,
      {
        artifactUrl: parsed.artifactUrl,
        artifactKey: parsed.artifactKey,
        versionId: null,
        versionNumber: null,
        title: null,
        typeUrl: null,
        renderMode: 'claude-viewer',
        sourceFiles: []
      },
      {
        surface: 'pasted',
        worktreeId: params.worktreeId ?? null,
        paneKey: null,
        agentSessionId: params.agentSessionId ?? null
      },
      { status: 'not-applicable' },
      this.now()
    )
    const { evicted } = await this.options.index.save(profileId, record, 'created')
    deleteClaudeArtifactCopies(this.options.queue, evicted)
    return record
  }

  async delete(
    params: z.infer<typeof ClaudeArtifactsDeleteParams>
  ): Promise<ClaudeArtifactOperation<void>> {
    const removed = await this.options.index.remove(this.options.resolveProfileId(), params.id)
    if (!removed) {
      return { status: 'not-found' }
    }
    deleteClaudeArtifactCopies(this.options.queue, [removed])
    return { status: 'ok', value: undefined }
  }
}
