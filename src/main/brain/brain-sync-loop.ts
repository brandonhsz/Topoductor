// Desktop side of brain sync: the desktop is the hub, so every paired server converges through it.
// Each round pulls what the server has, applies it here, then pushes what the server lacks. It only
// talks to servers already connected and never wakes or dials one.
import type { BrainRemote } from './brain-ops'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'
import type { OrchestrationEnvironmentCallOptions } from '../runtime/orchestration/federation/environment-transport'
import { BrainSyncBatchResult } from '../../shared/rpc-contract/brain-params'

export const BRAIN_SYNC_FIRST_DELAY_MS = 5 * 60 * 1000
export const BRAIN_SYNC_MAX_DELAY_MS = 60 * 60 * 1000
const BRAIN_SYNC_CALL_TIMEOUT_MS = 60_000
// One pass moves at most this many batches each way; the next pass picks up the rest.
const MAX_ROUNDS = 20
const READY_ONLY: OrchestrationEnvironmentCallOptions = { readyOnly: true }

export type BrainSyncRuntime = {
  brain(): BrainRemote
  listOrchestrationWorkerServers(): Promise<readonly { environmentId: string }[]>
  resolveOrchestrationWorkerServer(selector: string): Promise<{ sharedHost?: true }>
  callOrchestrationWorkerServer(
    selector: string,
    method: string,
    params: unknown,
    timeoutMs?: number,
    envelope?: undefined,
    internal?: OrchestrationEnvironmentCallOptions
  ): Promise<unknown>
}

export class BrainSyncLoop {
  private readonly running = new Map<string, Promise<boolean>>()
  /** Servers whose topod predates brain sync; forgotten when they reconnect (maybe upgraded). */
  private readonly unsupported = new Set<string>()
  private stopped = false

  constructor(private readonly runtime: BrainSyncRuntime) {}

  stop(): void {
    this.stopped = true
  }

  serverReady(environmentId: string): void {
    this.unsupported.delete(environmentId)
    void this.syncServer(environmentId)
  }

  /** Whether any op moved, so the caller can back off while both sides are idle. */
  async syncAll(): Promise<{ servers: number; moved: boolean }> {
    const servers = await this.runtime.listOrchestrationWorkerServers().catch(() => [])
    const moved = await Promise.all(servers.map((server) => this.syncServer(server.environmentId)))
    return { servers: servers.length, moved: moved.some(Boolean) }
  }

  syncServer(environmentId: string): Promise<boolean> {
    if (this.stopped || this.unsupported.has(environmentId)) {
      return Promise.resolve(false)
    }
    const current = this.running.get(environmentId)
    if (current) {
      return current
    }
    const run = this.exchange(environmentId)
      .catch((error: unknown) => {
        if (error instanceof OrchestrationError && error.code === 'method_not_found') {
          this.unsupported.add(environmentId)
        }
        return false
      })
      .finally(() => this.running.delete(environmentId))
    this.running.set(environmentId, run)
    return run
  }

  private async exchange(environmentId: string): Promise<boolean> {
    if ((await this.runtime.resolveOrchestrationWorkerServer(environmentId)).sharedHost) {
      return false
    }
    const brain = this.runtime.brain()
    let moved = false
    for (let round = 0; round < MAX_ROUNDS && !this.stopped; round++) {
      const theirs = BrainSyncBatchResult.parse(
        await this.call(environmentId, 'brain.sync.pull', { vector: await brain.syncVector() })
      )
      if (theirs.ops.length > 0) {
        await brain.syncPush(theirs.ops)
        moved = true
      }
      const ours = await brain.syncPull(theirs.vector)
      if (ours.ops.length > 0) {
        await this.call(environmentId, 'brain.sync.push', { ops: ours.ops })
        moved = true
      }
      if (!theirs.more && !ours.more) {
        break
      }
    }
    return moved
  }

  private call(environmentId: string, method: string, params: unknown): Promise<unknown> {
    return this.runtime.callOrchestrationWorkerServer(
      environmentId,
      method,
      params,
      BRAIN_SYNC_CALL_TIMEOUT_MS,
      undefined,
      READY_ONLY
    )
  }
}

/** Syncs at start and whenever a server connects; between those it checks again after 5 minutes,
 *  doubling up to an hour while nothing changes and stopping while no server is paired. */
export function startBrainSyncLoop(
  runtime: BrainSyncRuntime,
  onServerReady: (listener: (environmentId: string) => void) => () => void
): () => void {
  const loop = new BrainSyncLoop(runtime)
  let delay = BRAIN_SYNC_FIRST_DELAY_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const pass = async (): Promise<void> => {
    timer = undefined
    const { servers, moved } = await loop.syncAll()
    delay = moved ? BRAIN_SYNC_FIRST_DELAY_MS : Math.min(delay * 2, BRAIN_SYNC_MAX_DELAY_MS)
    if (!stopped && servers > 0) {
      timer = setTimeout(() => void pass(), delay)
      timer.unref?.()
    }
  }
  const unsubscribe = onServerReady((environmentId) => {
    loop.serverReady(environmentId)
    delay = BRAIN_SYNC_FIRST_DELAY_MS
    if (!timer && !stopped) {
      timer = setTimeout(() => void pass(), delay)
      timer.unref?.()
    }
  })
  void pass()
  return () => {
    stopped = true
    loop.stop()
    clearTimeout(timer)
    unsubscribe()
  }
}
