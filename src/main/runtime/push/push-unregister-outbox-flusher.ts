import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import type { PushGatewayClient } from './push-gateway-client'
import type { PushUnregisterOutbox } from './push-unregister-outbox'

// Split out of desktop-push-service.ts to keep that file under the line ratchet.

const OUTBOX_RETRY_BASE_MS = 30_000
const OUTBOX_RETRY_MAX_MS = 10 * 60_000

type PushUnregisterOutboxFlusherDeps = {
  outbox: PushUnregisterOutbox
  client: PushGatewayClient
  registry: DeviceRegistry
  deviceOperations: Map<string, Promise<void>>
  isStopped: () => boolean
  scheduleRetry: (run: () => void, delayMs: number) => void
  /** Badges reach only a phone's newest row, so a removed row hands them to another one. */
  onDrainStart: () => void
}

/** Drains deletes queued while the gateway was unreachable, retrying with backoff. */
export class PushUnregisterOutboxFlusher {
  private flushLoop: Promise<void> | null = null
  private flushRequested = false
  private retryArmed = false
  private retryDelayMs = OUTBOX_RETRY_BASE_MS

  constructor(private readonly deps: PushUnregisterOutboxFlusherDeps) {}

  /** Joining an in-flight drain still waits for the item this call queued. */
  async flush(): Promise<void> {
    if (this.deps.isStopped()) {
      return
    }
    this.deps.onDrainStart()
    this.flushRequested = true
    this.flushLoop ??= this.runFlushLoop()
    await this.flushLoop
  }

  async deleteQueued(reqId: string, registrationId: string): Promise<boolean> {
    if (!this.deps.outbox.pending().some((item) => item.reqId === reqId)) {
      return true
    }
    const deleted = await this.deps.client.deleteDevice(registrationId)
    if (!deleted) {
      return false
    }
    this.deps.outbox.remove(reqId)
    return true
  }

  scheduleRetry(): void {
    if (this.retryArmed || this.deps.isStopped()) {
      return
    }
    this.retryArmed = true
    const delayMs = this.retryDelayMs
    this.retryDelayMs = Math.min(delayMs * 2, OUTBOX_RETRY_MAX_MS)
    this.deps.scheduleRetry(() => {
      this.retryArmed = false
      void this.flush()
    }, delayMs)
  }

  private async runFlushLoop(): Promise<void> {
    try {
      while (this.flushRequested && !this.deps.isStopped()) {
        // Cleared before the pass, so a delete queued mid-drain earns another one.
        this.flushRequested = false
        if (await this.drainPending()) {
          this.scheduleRetry()
        } else {
          this.retryDelayMs = OUTBOX_RETRY_BASE_MS
        }
      }
    } finally {
      // Clear ownership before the runner settles, so a late request starts a new drain.
      this.flushLoop = null
    }
  }

  /** Returns true when the pass left behind an item the gateway may still accept. */
  private async drainPending(): Promise<boolean> {
    let retryable = false
    // Every enqueue requests a flush; the outer loop owns work added during this pass.
    for (const item of this.deps.outbox.pending()) {
      try {
        const deleted = await runKeyedSerializedOperation(
          this.deps.deviceOperations,
          item.deviceId,
          () => {
            // Failed local removal must not delete a still-attached gateway registration.
            if (
              this.deps.registry.getDevice(item.deviceId)?.pushRegistration?.registrationId ===
              item.registrationId
            ) {
              return Promise.resolve(false)
            }
            return this.deleteQueued(item.reqId, item.registrationId)
          }
        )
        if (!deleted) {
          retryable = true
        }
      } catch (error) {
        // One bad delete must not strand the rest of the queue.
        console.warn('[push] Failed to drain the push unregister outbox:', error)
        retryable = true
      }
    }
    return retryable
  }
}
