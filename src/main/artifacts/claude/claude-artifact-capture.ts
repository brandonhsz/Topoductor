import { deleteClaudeArtifactCopies } from './claude-artifact-copy-deletion'
import { constants, lstat, mkdir, open, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { parseAgentHookJson } from '../../../shared/agent-hook-listener/request-body'
import { structuredAgentSessionIdFromTabId } from '../../../shared/agent-session/view/structured-agent-session-tab-id'
import { parseClaudeArtifactPublish } from '../../../shared/artifacts/claude-artifact-publish-parse'
import {
  mergeClaudeArtifactVersion,
  withClaudeArtifactSnapshot
} from '../../../shared/artifacts/claude-artifact-record'
import {
  CLAUDE_ARTIFACT_MAX_VERSION_BYTES,
  type ClaudeArtifactOrigin,
  type ClaudeArtifactPublishEvent,
  type ClaudeArtifactRecord,
  type ClaudeArtifactSnapshot,
  type ClaudeArtifactSurface,
  type ClaudeArtifactVersion
} from '../../../shared/artifacts/claude-artifacts'
import { parsePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import {
  readAgentToolCall,
  type AgentToolCallOwner
} from '../../agent-hooks/tool-events/agent-tool-call-reader'
import { pluginFrameContentType } from '../../plugins/panels/frame-serving/plugin-frame-content-types'
import type {
  ClaudeArtifactCaptureQueue,
  ClaudeArtifactUploadSubject
} from './claude-artifact-capture-queue'
import type {
  ClaudeArtifactStagedFile,
  ClaudeArtifactUploadJobInput
} from './claude-artifact-queue-journal'
import type { ClaudeArtifactIndexStore } from './claude-artifact-index-store'
import { jsonFields } from './claude-artifact-json-fields'
import { isClaudeArtifactStorePath } from './claude-artifact-store-client'

// Turns Claude's PostToolUse for an `Artifact` publish into a catalog record and, for pages Topo
// can draw, a staged copy the queue uploads.

export type ClaudeArtifactCaptureOptions = {
  index: ClaudeArtifactIndexStore
  queue: Pick<
    ClaudeArtifactCaptureQueue,
    'newJobId' | 'stagingDirectory' | 'enqueueUpload' | 'enqueueDelete' | 'cancelArtifact'
  >
  resolveProfileId: () => string
  now?: () => Date
  maxVersionBytes?: number
}

/** A finished tool call as either surface reports it; only `Artifact` publishes are kept. */
export type ClaudeArtifactToolCall = {
  tool: string
  input: unknown
  output: unknown
  /** Resolves relative source paths; null leaves them unreadable. */
  cwd: string | null
  origin: ClaudeArtifactOrigin
}

type StageOutcome =
  | { kind: 'staged'; job: ClaudeArtifactUploadJobInput }
  | { kind: 'missing'; reason: 'source-gone' | 'too-large' }

const OPEN_NOFOLLOW = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
const ENTRY_PATH = 'index.html'

class VersionTooLargeError extends Error {}

/**
 * 'chat' when the hook came from a native chat (structured session) pane, whose pane key carries
 * the `structured-agent-session-<id>` tab; any other pane is a PTY terminal.
 */
export function claudeArtifactSurfaceForPane(paneKey: string): ClaudeArtifactSurface {
  const tabId = parsePaneKey(paneKey)?.tabId
  return tabId && structuredAgentSessionIdFromTabId(tabId) ? 'chat' : 'terminal'
}

function readHookContext(body: unknown): { cwd: string | null; sessionId: string | null } {
  const raw = jsonFields(body)?.payload
  let hook: unknown = raw
  try {
    hook = typeof raw === 'string' ? parseAgentHookJson(raw) : raw
  } catch {
    hook = null
  }
  const fields = jsonFields(hook) ?? {}
  const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
  return { cwd: text(fields.cwd), sessionId: text(fields.session_id) }
}

/** A version whose copy exists in the store, or may still land there. */
function inheritableVersion(record: ClaudeArtifactRecord | null): ClaudeArtifactVersion | null {
  return (
    record?.versions.find(
      ({ snapshot }) =>
        snapshot.status === 'captured' ||
        snapshot.status === 'pending' ||
        (snapshot.status === 'missing' && snapshot.reason === 'store-unavailable')
    ) ?? null
  )
}

async function readNoFollow(path: string, budget: number): Promise<Buffer> {
  // O_NOFOLLOW is POSIX-only; lstat also refuses a symlinked final component on Windows.
  if ((await lstat(path)).isSymbolicLink()) {
    throw new Error('symlink')
  }
  const handle = await open(path, constants.O_RDONLY | OPEN_NOFOLLOW)
  try {
    const stats = await handle.stat()
    if (!stats.isFile()) {
      throw new Error('not a file')
    }
    if (stats.size > budget) {
      throw new VersionTooLargeError()
    }
    const bytes = await handle.readFile()
    if (bytes.byteLength > budget) {
      throw new VersionTooLargeError()
    }
    return bytes
  } finally {
    await handle.close()
  }
}

export class ClaudeArtifactCapture {
  private readonly options: ClaudeArtifactCaptureOptions
  private readonly now: () => Date
  private serial: Promise<void> = Promise.resolve()

  constructor(options: ClaudeArtifactCaptureOptions) {
    this.options = options
    this.now = options.now ?? (() => new Date())
  }

  /** Captures one accepted PTY hook post (Claude's PostToolUse). */
  capturePostToolUse(
    source: AgentHookSource,
    body: unknown,
    owner: AgentToolCallOwner
  ): Promise<void> {
    const call = source === 'claude' ? readAgentToolCall(source, body, owner) : null
    if (call?.phase !== 'after') {
      return Promise.resolve()
    }
    const context = readHookContext(body)
    return this.captureToolCall({
      tool: call.payload.tool,
      input: call.payload.input,
      output: call.payload.output,
      cwd: context.cwd,
      origin: {
        surface: claudeArtifactSurfaceForPane(owner.paneKey),
        worktreeId: owner.worktreeId ?? null,
        paneKey: owner.paneKey,
        agentSessionId: context.sessionId
      }
    })
  }

  /** Captures one finished tool call from any surface; calls are serialized so republishes merge in order. */
  captureToolCall(call: ClaudeArtifactToolCall): Promise<void> {
    const run = this.serial.then(() => this.capture(call))
    this.serial = run.catch(() => undefined)
    return run
  }

  /** Queue callback: the copy of one version finished (or is waiting on the store). */
  async applySnapshot(
    subject: ClaudeArtifactUploadSubject,
    snapshot: ClaudeArtifactSnapshot
  ): Promise<void> {
    await this.options.index.update(
      subject.profileId,
      subject.artifactId,
      (record) => {
        const version = record.versions.find((entry) => entry.versionId === subject.versionId)
        return !version || JSON.stringify(version.snapshot) === JSON.stringify(snapshot)
          ? record
          : withClaudeArtifactSnapshot(record, subject.versionId, snapshot, this.now())
      },
      'snapshot-updated'
    )
  }

  private async capture(call: ClaudeArtifactToolCall): Promise<void> {
    const event = parseClaudeArtifactPublish(call.tool, call.input, call.output)
    if (!event) {
      return
    }
    const profileId = this.options.resolveProfileId()
    const existing = await this.options.index.get(profileId, event.artifactKey)
    const versionId = event.versionId ?? `seq-${(existing?.versions.length ?? 0) + 1}`
    if (existing?.versions.some((version) => version.versionId === versionId)) {
      return
    }
    const viewer = existing?.renderMode === 'claude-viewer' || event.renderMode === 'claude-viewer'
    const staged = viewer
      ? null
      : await this.stage(event, profileId, versionId, call.cwd, inheritableVersion(existing))
    const snapshot: ClaudeArtifactSnapshot = viewer
      ? { status: 'not-applicable' }
      : staged?.kind === 'staged'
        ? { status: 'pending' }
        : { status: 'missing', reason: staged?.reason ?? 'source-gone' }
    const { record, dropped } = mergeClaudeArtifactVersion(
      existing,
      event,
      call.origin,
      snapshot,
      this.now()
    )
    const { evicted } = await this.options.index.save(
      profileId,
      record,
      existing ? 'version-added' : 'created'
    )
    if (record.renderMode === 'topo-copy') {
      for (const old of dropped) {
        this.options.queue.enqueueDelete(record.id, old)
      }
    }
    deleteClaudeArtifactCopies(this.options.queue, evicted)
    if (staged?.kind === 'staged') {
      this.options.queue.enqueueUpload(staged.job)
    }
  }

  private async stage(
    event: ClaudeArtifactPublishEvent,
    profileId: string,
    versionId: string,
    cwd: string | null,
    previous: ClaudeArtifactVersion | null
  ): Promise<StageOutcome> {
    const hasEntry = event.sourceFiles.some((file) => file.publishedPath === ENTRY_PATH)
    if (!hasEntry && !previous) {
      return { kind: 'missing', reason: 'source-gone' }
    }
    const jobId = this.options.queue.newJobId()
    const directory = this.options.queue.stagingDirectory(jobId)
    await mkdir(directory, { recursive: true })
    const files: ClaudeArtifactStagedFile[] = []
    let remaining = this.options.maxVersionBytes ?? CLAUDE_ARTIFACT_MAX_VERSION_BYTES
    try {
      for (const source of event.sourceFiles) {
        const path = source.publishedPath
        if (!isClaudeArtifactStorePath(path) || files.some((file) => file.path === path)) {
          continue
        }
        const absolute = isAbsolute(source.localPath)
          ? source.localPath
          : cwd
            ? resolve(cwd, source.localPath)
            : null
        let bytes: Buffer
        try {
          if (!absolute) {
            throw new Error('relative path without cwd')
          }
          bytes = await readNoFollow(absolute, remaining)
        } catch (error) {
          if (error instanceof VersionTooLargeError) {
            throw error
          }
          // A missing extra file falls back to the previous version's copy; a missing page cannot.
          if (path === ENTRY_PATH) {
            await rm(directory, { recursive: true, force: true })
            return { kind: 'missing', reason: 'source-gone' }
          }
          continue
        }
        remaining -= bytes.byteLength
        const stagedPath = join(directory, String(files.length))
        await writeFile(stagedPath, bytes, { mode: 0o600 })
        files.push({
          path,
          contentType: pluginFrameContentType(path),
          byteSize: bytes.byteLength,
          stagedPath
        })
      }
    } catch (error) {
      await rm(directory, { recursive: true, force: true })
      if (error instanceof VersionTooLargeError) {
        return { kind: 'missing', reason: 'too-large' }
      }
      throw error
    }
    const previousFiles =
      previous?.snapshot.status === 'captured' ? [...previous.snapshot.files] : []
    return {
      kind: 'staged',
      job: {
        id: jobId,
        profileId,
        artifactId: event.artifactKey,
        versionId,
        entryPath: ENTRY_PATH,
        files,
        inheritFrom: previous ? { versionId: previous.versionId, files: previousFiles } : null
      }
    }
  }
}
