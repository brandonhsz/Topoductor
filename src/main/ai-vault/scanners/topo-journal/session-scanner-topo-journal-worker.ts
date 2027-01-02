import type { AiVaultScanIssue, AiVaultSession } from '#shared/ai-vault/contracts/ai-vault-types'
import { aiVaultScanIssueText } from '#shared/ai-vault/scanning/ai-vault-scan-issue-copy'
import { errorMessage } from '#shared/errors/error-message'
import { locateForeignSqliteReaderEntry } from '../../../foreign-sqlite-readers/foreign-sqlite-reader-entry-path'
import {
  recordLongJournalReadSnapshot,
  type JournalReadSnapshotOwner
} from '../../../native-chat/agent-session-journal/sql-reader/journal-read-snapshot-span'
import { WorkerThreadRequestQueue } from '../../../worker-threads/worker-thread-request-queue'
import { spawnWorkerThread } from '../../../worker-threads/worker-thread-spawn'
import type { WorkerRequestTransport } from '../../../worker-threads/worker-thread-transport'
import { asRecord } from '../../parsing/session-record-fields'
import { parseOpenCodeSqliteCaptureValue } from '../opencode/reader-transport/session-scanner-opencode-sqlite-worker-response'
import type {
  TopoJournalCaptureResume,
  TopoJournalCaptureValue,
  TopoJournalDiscoveryRow,
  TopoJournalSqliteRequest,
  TopoJournalSqliteResponse
} from './topo-journal-sqlite-protocol'

const DISCOVER_TIMEOUT_MS = 30_000
const PARSE_TIMEOUT_MS = 15_000
const CAPTURE_TIMEOUT_MS = 30_000
const HOLDS_CHATS_TIMEOUT_MS = 15_000
const GRACEFUL_CLOSE_TIMEOUT_MS = 2_000
const IDLE_TEARDOWN_MS = 30_000
const MAX_CONSECUTIVE_DEATHS = 3

type TopoJournalSqliteWorkerData = { cancelBuffer?: SharedArrayBuffer }

const describeTimeout = (ms: number): string => `Topo journal SQLite worker timed out after ${ms}ms`

class TopoJournalWorkerUnavailableError extends Error {}

export class TopoJournalSqliteWorkerClient {
  private readonly log: (message: string) => void
  private readonly requests: WorkerThreadRequestQueue<
    TopoJournalSqliteRequest,
    TopoJournalSqliteResponse
  >

  constructor(options: {
    workerFactory: (workerData?: TopoJournalSqliteWorkerData) => WorkerRequestTransport
    log?: (message: string) => void
    idleTeardownMs?: number
  }) {
    const log = options.log ?? ((message: string) => console.warn(message))
    this.log = log
    const cancelViews = new WeakMap<WorkerRequestTransport, Int32Array>()
    this.requests = new WorkerThreadRequestQueue({
      name: 'topo-journal-sqlite',
      factory: () => {
        const cancelBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
        const worker = options.workerFactory({ cancelBuffer })
        cancelViews.set(worker, new Int32Array(cancelBuffer))
        return worker
      },
      idleTeardownMs: options.idleTeardownMs ?? IDLE_TEARDOWN_MS,
      awaitRetirement: true,
      gracefulClose: {
        timeoutMs: GRACEFUL_CLOSE_TIMEOUT_MS,
        requestClose: (worker) => {
          const cancel = cancelViews.get(worker)
          if (cancel) {
            Atomics.store(cancel, 0, 1)
          }
          worker.postMessage({ type: 'close' })
        }
      },
      queueCap: {
        maxQueuedCalls: 64,
        describeFull: () => 'Topo journal SQLite reader queue is full.'
      },
      maxConsecutiveDeaths: MAX_CONSECUTIVE_DEATHS,
      createUnavailableError: (message) => new TopoJournalWorkerUnavailableError(message),
      describeTimeout,
      describeExit: (code) => `Topo journal SQLite worker exited with code ${code}`,
      describeCrashLoop: (lastError) =>
        `Topo journal SQLite worker crashed repeatedly; skipping remaining sessions (${lastError})`,
      onUnavailable: (err) =>
        log(
          `Topo journal SQLite worker unavailable; skipping journal history. ${errorMessage(err)}`
        )
    })
  }

  async discover(args: {
    dbPath: string
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    taskFolderRootsByWorkspaceId?: Readonly<Record<string, string>>
    issues: AiVaultScanIssue[]
    signal?: AbortSignal
  }): Promise<TopoJournalDiscoveryRow[]> {
    try {
      const response = await this.dispatch(
        (id) => ({
          id,
          kind: 'topoJournalDiscover',
          dbPath: args.dbPath,
          ...(args.folderWorkspacePathsById
            ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
            : {}),
          ...(args.taskFolderRootsByWorkspaceId
            ? { taskFolderRootsByWorkspaceId: args.taskFolderRootsByWorkspaceId }
            : {})
        }),
        DISCOVER_TIMEOUT_MS,
        args.signal
      )
      if (response.kind !== 'topoJournalDiscover') {
        throw new Error('Unexpected Topo journal discover response.')
      }
      args.issues.push(...response.value.issues)
      return response.value.rows
    } catch (err) {
      if (args.signal?.aborted) {
        throw err
      }
      args.issues.push({
        agent: 'devin',
        kind: 'scope',
        path: args.dbPath,
        ...(err instanceof TopoJournalWorkerUnavailableError
          ? aiVaultScanIssueText('topoJournalScannerUnavailable')
          : aiVaultScanIssueText('topoJournalScanIncomplete', { detail: errorMessage(err) }))
      })
      return []
    }
  }

  async parse(args: {
    dbPath: string
    topoSessionId: string
    platform: NodeJS.Platform
    fullFirstUserPrompt?: boolean
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    taskFolderRootsByWorkspaceId?: Readonly<Record<string, string>>
    signal?: AbortSignal
  }): Promise<AiVaultSession | null> {
    const response = await this.dispatch(
      (id) => ({
        id,
        kind: 'topoJournalParse',
        dbPath: args.dbPath,
        topoSessionId: args.topoSessionId,
        platform: args.platform,
        ...(args.fullFirstUserPrompt ? { fullFirstUserPrompt: true } : {}),
        ...(args.folderWorkspacePathsById
          ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
          : {}),
        ...(args.taskFolderRootsByWorkspaceId
          ? { taskFolderRootsByWorkspaceId: args.taskFolderRootsByWorkspaceId }
          : {})
      }),
      PARSE_TIMEOUT_MS,
      args.signal
    )
    if (response.kind !== 'topoJournalParse') {
      throw new Error('Unexpected Topo journal parse response.')
    }
    return response.value
  }

  async capture(args: {
    dbPath: string
    topoSessionId: string
    platform: NodeJS.Platform
    folderWorkspacePathsById?: Readonly<Record<string, string>>
    taskFolderRootsByWorkspaceId?: Readonly<Record<string, string>>
    resume?: TopoJournalCaptureResume
    signal?: AbortSignal
  }): Promise<TopoJournalCaptureValue> {
    const response = await this.dispatch(
      (id) => ({
        id,
        kind: 'topoJournalCapture',
        dbPath: args.dbPath,
        topoSessionId: args.topoSessionId,
        platform: args.platform,
        ...(args.folderWorkspacePathsById
          ? { folderWorkspacePathsById: args.folderWorkspacePathsById }
          : {}),
        ...(args.taskFolderRootsByWorkspaceId
          ? { taskFolderRootsByWorkspaceId: args.taskFolderRootsByWorkspaceId }
          : {}),
        ...(args.resume ? { resume: args.resume } : {})
      }),
      CAPTURE_TIMEOUT_MS,
      args.signal
    )
    if (response.kind !== 'topoJournalCapture') {
      throw new Error('Unexpected Topo journal capture response.')
    }
    return parseTopoJournalCaptureValue(response.value)
  }

  /** Rejects when the database can't be read or the worker can't answer; neither means empty. */
  async holdsChats(dbPath: string, signal?: AbortSignal): Promise<boolean> {
    const response = await this.dispatch(
      (id) => ({ id, kind: 'topoJournalHoldsChats', dbPath }),
      HOLDS_CHATS_TIMEOUT_MS,
      signal
    )
    if (response.kind !== 'topoJournalHoldsChats') {
      throw new Error('Unexpected Topo journal chats response.')
    }
    return response.value
  }

  dispose(): void {
    this.requests.dispose()
  }

  private async dispatch(
    buildRequest: (id: number) => TopoJournalSqliteRequest,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<Extract<TopoJournalSqliteResponse, { ok: true }>> {
    let requestKind: TopoJournalSqliteRequest['kind'] = 'topoJournalDiscover'
    let response: TopoJournalSqliteResponse
    try {
      response = await this.requests.dispatch(
        (id) => {
          const request = buildRequest(id)
          requestKind = request.kind
          return request
        },
        timeoutMs,
        signal
      )
    } catch (err) {
      if (err instanceof Error && err.message === describeTimeout(timeoutMs)) {
        this.log(
          `[ai-vault] Topo journal SQLite worker ${requestKind} timed out after ${timeoutMs}ms`
        )
      }
      throw err
    }
    if (response.maxSnapshotMs !== undefined) {
      const owner: JournalReadSnapshotOwner =
        requestKind === 'topoJournalDiscover'
          ? 'ai-vault-discover'
          : requestKind === 'topoJournalParse'
            ? 'ai-vault-parse'
            : 'ai-vault-capture'
      recordLongJournalReadSnapshot(owner, response.maxSnapshotMs, requestKind)
    }
    if (!response.ok) {
      throw new Error(response.error)
    }
    return response
  }
}

let sharedClient: Promise<TopoJournalSqliteWorkerClient> | null = null
let reportedMissingBundle = false

export function getTopoJournalSqliteClient(): Promise<TopoJournalSqliteWorkerClient> {
  if (sharedClient) {
    return sharedClient
  }
  const pending = locateForeignSqliteReaderEntry(__dirname).then((workerPath) => {
    if (!workerPath && sharedClient === pending) {
      sharedClient = null
    }
    if (workerPath) {
      reportedMissingBundle = false
    }
    return new TopoJournalSqliteWorkerClient({
      ...(workerPath ? {} : { log: reportMissingBundleOnce }),
      workerFactory: (workerData) => {
        if (!workerPath) {
          throw new Error(`Topo journal SQLite worker entry not found under ${__dirname}`)
        }
        return spawnWorkerThread(workerPath, {
          name: 'topo-foreign-sqlite-reader',
          ...(workerData ? { workerData } : {})
        })
      }
    })
  })
  sharedClient = pending
  return pending
}

function reportMissingBundleOnce(message: string): void {
  if (!reportedMissingBundle) {
    reportedMissingBundle = true
    console.warn(message)
  }
}

export async function discoverTopoJournalRowsViaWorker(args: {
  dbPath: string
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  taskFolderRootsByWorkspaceId?: Readonly<Record<string, string>>
  issues: AiVaultScanIssue[]
  signal?: AbortSignal
}): Promise<TopoJournalDiscoveryRow[]> {
  return (await getTopoJournalSqliteClient()).discover(args)
}

export async function parseTopoJournalSessionViaWorker(args: {
  dbPath: string
  topoSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  taskFolderRootsByWorkspaceId?: Readonly<Record<string, string>>
  signal?: AbortSignal
}): Promise<AiVaultSession | null> {
  return (await getTopoJournalSqliteClient()).parse(args)
}

export async function captureTopoJournalSessionViaWorker(args: {
  dbPath: string
  topoSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
  taskFolderRootsByWorkspaceId?: Readonly<Record<string, string>>
  resume?: TopoJournalCaptureResume
  signal?: AbortSignal
}): Promise<TopoJournalCaptureValue> {
  return (await getTopoJournalSqliteClient()).capture(args)
}

function parseTopoJournalCaptureValue(value: unknown): TopoJournalCaptureValue {
  const { session, messages } = parseOpenCodeSqliteCaptureValue(value)
  const record = asRecord(value)
  return {
    session,
    messages,
    mode: record?.mode === 'append' ? 'append' : 'replace',
    committedSequence: typeof record?.committedSequence === 'number' ? record.committedSequence : 0,
    ...(typeof record?.prefixHash === 'string' && record.prefixHash.length > 0
      ? { prefixHash: record.prefixHash }
      : {})
  }
}
