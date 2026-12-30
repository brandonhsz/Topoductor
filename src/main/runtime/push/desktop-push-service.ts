// Push authenticates with host keys, independent of cloud sign-in; retain gateway registrations and durable cleanup for accountless hosts too.
// A signed-in host also pushes to the browsers subscribed on its Topo account.
import type {
  MobilePushTestResult,
  MobilePushRegisterInput,
  MobilePushRegisterResult
} from '../../../shared/notifications/mobile-push-contract'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type { DeviceScope } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import type { TopoRuntimeService } from '../topo-runtime'
import type { TopoRuntimeRpcServer } from '../rpc/server/runtime-rpc'
import { PushDispatcher, type PushCoverageRequest } from './push-dispatcher'
import type { ExecutionHostPushCoverage } from './push-burst-slots'
import { mobilePushTokenDigest } from './push-token-digest'
import {
  storeDevicePushRegistration,
  unregisterDevicePushRegistration,
  unregisterLinkedPushAnchor
} from './linked-push-anchor'
import { sendMobilePushTestNotification } from './push-test-result'
import { PushGatewayClient } from './push-gateway-client'
import { PushRegisterThrottle } from './push-register-throttle'
import {
  readMobilePushDeliveryMode,
  type MobilePushDeliveryMode
} from './mobile-push-delivery-policy'
import type { PushUnregisterOutbox } from './push-unregister-outbox'
import { deleteQueuedPushRegistration, drainPushUnregisterOutbox } from './push-outbox-drain'
import type { AccountWebPushCloud } from './account-web-push-cloud'
import {
  AccountWebPushRegistrations,
  enqueueAfterAccountFreshness,
  withAccountWebPushTargets
} from './account-web-push-registrations'

const OUTBOX_RETRY_BASE_MS = 30_000
const OUTBOX_RETRY_MAX_MS = 10 * 60_000

// A phone registers on its own paired 'mobile' row; browsers come from the Topo account instead.
function isPushEligibleDeviceScope(scope: DeviceScope | undefined): boolean {
  return scope === 'mobile'
}

type DesktopPushServiceOptions = {
  runtime: TopoRuntimeService
  runtimeRpc: TopoRuntimeRpcServer
  gatewayUrl: string
  /** Inject a gateway client for tests. */
  client?: PushGatewayClient
  /** Inject outbox backoff scheduling for tests. */
  scheduleRetry?: (run: () => void, delayMs: number) => void
  /** Inject the per-device registration bucket for tests. */
  registerThrottle?: PushRegisterThrottle
  /** Asks a mirrored session's execution host which of this host's phones it pushes itself. */
  coverage?: ExecutionHostPushCoverage
  /** Browsers subscribed on this host's Topo account; absent when the build has no Topo sign-in. */
  accountWebPush?: { cloud: AccountWebPushCloud; storePath?: string }
}

export class DesktopPushService {
  private readonly runtime: TopoRuntimeService
  private readonly runtimeRpc: TopoRuntimeRpcServer
  private readonly registry: DeviceRegistry
  private readonly outbox: PushUnregisterOutbox
  private readonly client: PushGatewayClient
  private readonly dispatcher: PushDispatcher
  private readonly deliveryMode: MobilePushDeliveryMode
  private readonly registerThrottle: PushRegisterThrottle
  private readonly scheduleRetry: (run: () => void, delayMs: number) => void
  private readonly accountWebPush: AccountWebPushRegistrations | null
  private unsubscribe: (() => void) | null = null
  private flushLoop: Promise<void> | null = null
  private flushRequested = false
  private retryArmed = false
  private retryDelayMs = OUTBOX_RETRY_BASE_MS
  private stopped = false
  private readonly deviceOperations = new Map<string, Promise<void>>()

  private constructor(
    options: DesktopPushServiceOptions,
    registry: DeviceRegistry,
    client: PushGatewayClient
  ) {
    this.runtime = options.runtime
    this.runtimeRpc = options.runtimeRpc
    this.registry = registry
    this.client = client
    this.outbox = options.runtimeRpc.getPushUnregisterOutbox()
    this.deliveryMode = readMobilePushDeliveryMode()
    this.accountWebPush = options.accountWebPush
      ? new AccountWebPushRegistrations({
          cloud: options.accountWebPush.cloud,
          gateway: client,
          storePath: options.accountWebPush.storePath
        })
      : null
    this.dispatcher = new PushDispatcher({
      client,
      registry: this.accountWebPush
        ? withAccountWebPushTargets(registry, this.accountWebPush)
        : registry,
      deliveryMode: this.deliveryMode,
      coverage: options.coverage
    })
    this.registerThrottle = options.registerThrottle ?? new PushRegisterThrottle()
    this.scheduleRetry =
      options.scheduleRetry ??
      ((run, delayMs) => {
        // Why: a queued gateway delete must never hold the app open at quit.
        setTimeout(run, delayMs).unref?.()
      })
  }

  /** Returns null when the mobile runtime never came up, so there is nothing to push for. */
  static create(options: DesktopPushServiceOptions): DesktopPushService | null {
    const keypair = options.runtimeRpc.getE2EEKeypair()
    const registry = options.runtimeRpc.getDeviceRegistry()
    if (!keypair || !registry) {
      return null
    }
    const client =
      options.client ?? new PushGatewayClient({ gatewayUrl: options.gatewayUrl, keypair })
    return new DesktopPushService(options, registry, client)
  }

  start(): void {
    this.stopped = false
    this.dispatcher.start()
    this.runtime.parts.events.mobileNotifications.setPushRegistrar(this)
    this.unsubscribe = this.runtime.parts.events.mobileNotifications.onDispatched((event) => {
      enqueueAfterAccountFreshness(this.accountWebPush, () => {
        if (!this.stopped) {
          this.dispatcher.enqueue(event)
        }
      })
    })
    if (this.deliveryMode !== 'disabled') {
      this.accountWebPush?.start().catch((error: unknown) => {
        console.warn('[push] Account web push sync failed to start:', error)
      })
    }
    // Unpairing queues a delete without going through this service; drain on that too.
    this.runtimeRpc.setOnPushUnregisterQueued(() => {
      void this.flushUnregisterOutbox()
    })
    // Deletes queued while the gateway was unreachable — including across restarts.
    void this.flushUnregisterOutbox()
  }

  stop(): void {
    this.stopped = true
    this.dispatcher.stop()
    this.unsubscribe?.()
    this.unsubscribe = null
    this.accountWebPush?.stop()
    this.runtimeRpc.setOnPushUnregisterQueued(null)
    this.runtime.parts.events.mobileNotifications.setPushRegistrar(null)
  }

  test(deviceId: string): Promise<MobilePushTestResult> {
    const device = this.registry.getDevice(deviceId)
    return sendMobilePushTestNotification({
      client: this.client,
      registration: device?.pushRegistration,
      isMobile: device?.scope === 'mobile',
      active: !this.stopped && this.deliveryMode !== 'disabled'
    })
  }

  async register(input: MobilePushRegisterInput): Promise<MobilePushRegisterResult> {
    if (this.deliveryMode === 'disabled') {
      return { registered: false, reason: 'gateway_rejected' }
    }
    if (!isPushEligibleDeviceScope(this.registry.getDevice(input.deviceId)?.scope)) {
      return { registered: false, reason: 'not_mobile' }
    }
    // Only registration needs a bucket; unregister is a lookup or one delete per successful register.
    if (!this.registerThrottle.allow(input.deviceId)) {
      return { registered: false, reason: 'throttled' }
    }
    const result = await runKeyedSerializedOperation(this.deviceOperations, input.deviceId, () =>
      this.registerAfterCleanup(input)
    )
    if (!result.registered && result.reason === 'gateway_unreachable') {
      const now = Date.now()
      const digest = mobilePushTokenDigest(input)
      // Re-pairing can leave another live row for this phone. Older rows may lack a digest.
      const hasActivePushRoute = this.registry
        .listDevices()
        .some(
          ({ deviceId, pushRegistration: route }) =>
            route &&
            route.expiresAt > now &&
            (deviceId === input.deviceId || !route.tokenDigest || route.tokenDigest === digest)
        )
      return { ...result, hasActivePushRoute }
    }
    if (result.registered) {
      await this.cleanLinkedAnchor(
        input.deviceId,
        mobilePushTokenDigest(input),
        'same-token'
      ).catch((error: unknown) =>
        console.warn('[push] Failed to clean up superseded anchor push registration:', error)
      )
    }
    return result
  }

  private async registerAfterCleanup(
    input: MobilePushRegisterInput
  ): Promise<MobilePushRegisterResult> {
    if (this.outbox.isUnreadable()) {
      return { registered: false, reason: 'registration_storage_failed' }
    }
    // A stable gateway ID must not inherit a delete from an earlier registration.
    for (const item of this.outbox.pending().filter((entry) => entry.deviceId === input.deviceId)) {
      if (
        !(await deleteQueuedPushRegistration(this.drainContext(), item.reqId, item.registrationId))
      ) {
        this.scheduleFlushRetry()
        return { registered: false, reason: 'gateway_unreachable' }
      }
    }
    if (!isPushEligibleDeviceScope(this.registry.getDevice(input.deviceId)?.scope)) {
      return { registered: false, reason: 'not_mobile' }
    }
    if (this.stopped) {
      return { registered: false, reason: 'gateway_unreachable' }
    }
    const result = await this.client.registerDevice(input)
    if (!result.ok) {
      return {
        registered: false,
        reason: result.reason === 'unreachable' ? 'gateway_unreachable' : 'gateway_rejected'
      }
    }
    const failure = storeDevicePushRegistration(this.registry, input, result.registrationId)
    if (failure) {
      // Gateway accepted an unstorable token; durably queue deletion rather than leak it.
      this.outbox.enqueue({ registrationId: result.registrationId, deviceId: input.deviceId })
    }
    void this.flushUnregisterOutbox()
    return failure
      ? { registered: false, reason: failure }
      : { registered: true, registrationId: result.registrationId }
  }

  coveredTokenDigests(request: PushCoverageRequest) {
    return this.dispatcher.coveredTokenDigests(request)
  }

  async unregister(deviceId: string): Promise<{ unregistered: boolean }> {
    const onFlush = () => void this.flushUnregisterOutbox()
    const primary = await runKeyedSerializedOperation(this.deviceOperations, deviceId, async () =>
      unregisterDevicePushRegistration({
        registry: this.registry,
        outbox: this.outbox,
        deviceId,
        onFlush
      })
    )
    const anchorUnregistered = await this.cleanLinkedAnchor(
      deviceId,
      primary.tokenDigest,
      'opt-out'
    )
    return { unregistered: primary.unregistered || anchorUnregistered }
  }

  private cleanLinkedAnchor(
    deviceId: string,
    forkTokenDigest: string | undefined,
    mode: 'same-token' | 'opt-out'
  ): Promise<boolean> {
    return unregisterLinkedPushAnchor({
      deviceOperations: this.deviceOperations,
      registry: this.registry,
      outbox: this.outbox,
      deviceId,
      forkTokenDigest,
      mode,
      onFlush: () => void this.flushUnregisterOutbox()
    })
  }

  /** Joining an in-flight drain still waits for the item this call queued. */
  async flushUnregisterOutbox(): Promise<void> {
    if (this.stopped) {
      return
    }
    this.flushRequested = true
    this.flushLoop ??= this.runFlushLoop()
    await this.flushLoop
  }

  private async runFlushLoop(): Promise<void> {
    try {
      while (this.flushRequested && !this.stopped) {
        // Cleared before the pass, so a delete queued mid-drain earns another one.
        this.flushRequested = false
        if (await drainPushUnregisterOutbox(this.drainContext())) {
          this.scheduleFlushRetry()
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
  private drainContext() {
    return {
      registry: this.registry,
      outbox: this.outbox,
      client: this.client,
      deviceOperations: this.deviceOperations
    }
  }

  private scheduleFlushRetry(): void {
    if (this.retryArmed || this.stopped) {
      return
    }
    this.retryArmed = true
    const delayMs = this.retryDelayMs
    this.retryDelayMs = Math.min(delayMs * 2, OUTBOX_RETRY_MAX_MS)
    this.scheduleRetry(() => {
      this.retryArmed = false
      void this.flushUnregisterOutbox()
    }, delayMs)
  }
}
