// Browsers subscribed on the Topo account, registered with the push gateway as this host's own targets.
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { MobilePushRegistration } from '../../../shared/notifications/mobile-push-contract'
import { writeSecureFileAsync } from '../../../shared/secure-storage/secure-file-async-write'
import type { AccountWebPushCloud, AccountWebPushSubscription } from './account-web-push-cloud'
import type { PushGatewayClient } from './push-gateway-client'
import type { PushDispatcherRegistry } from './push-target-registry'
import { mobilePushTokenDigest } from './push-token-digest'

export const ACCOUNT_WEB_PUSH_DEVICE_PREFIX = 'account-web:'
const SYNC_INTERVAL_MS = 5 * 60_000
// Removal is driven by the account list, so a registration never lapses on its own.
const NO_EXPIRY = Number.MAX_SAFE_INTEGER

type Entry = {
  deviceId: string
  subscriptionId: string
  pushRegistration: MobilePushRegistration
}

const StoredEntriesSchema = lazyZodSchema(() =>
  z
    .array(
      z.object({
        subscriptionId: z.string().min(1).max(64),
        registrationId: z.string().min(1).max(512),
        tokenDigest: z.string().max(128)
      })
    )
    .max(64)
)

type StoredEntry = z.infer<typeof StoredEntriesSchema>[number]

export type AccountWebPushRegistrationsOptions = {
  cloud: AccountWebPushCloud
  gateway: Pick<PushGatewayClient, 'registerDevice' | 'deleteDevice'>
  /** Keeps gateway registration ids across restarts, so retired ones can still be deleted. */
  storePath?: string
  scheduleSync?: (run: () => void, delayMs: number) => () => void
}

function webPushRegistration(registrationId: string, tokenDigest: string): MobilePushRegistration {
  return {
    registrationId,
    filter: { sound: true },
    expiresAt: NO_EXPIRY,
    tokenDigest,
    platform: 'web'
  }
}

function subscriptionToken(subscription: AccountWebPushSubscription): string {
  return JSON.stringify({ endpoint: subscription.endpoint, keys: subscription.keys })
}

export class AccountWebPushRegistrations implements PushDispatcherRegistry {
  private readonly entries = new Map<string, Entry>()
  private readonly cloud: AccountWebPushCloud
  private readonly gateway: AccountWebPushRegistrationsOptions['gateway']
  private readonly storePath: string | undefined
  private readonly scheduleSync: NonNullable<AccountWebPushRegistrationsOptions['scheduleSync']>
  private syncing: Promise<void> | null = null
  private cancelTimer: (() => void) | null = null
  private stopped = true

  constructor(options: AccountWebPushRegistrationsOptions) {
    this.cloud = options.cloud
    this.gateway = options.gateway
    this.storePath = options.storePath
    this.scheduleSync =
      options.scheduleSync ??
      ((run, delayMs) => {
        // Why: a pending account sync must never hold the app open at quit.
        const timer = setInterval(run, delayMs)
        timer.unref?.()
        return () => clearInterval(timer)
      })
  }

  async start(): Promise<void> {
    this.stopped = false
    await this.load()
    this.cancelTimer = this.scheduleSync(() => void this.sync(), SYNC_INTERVAL_MS)
    await this.sync()
  }

  stop(): void {
    this.stopped = true
    this.cancelTimer?.()
    this.cancelTimer = null
  }

  listDevices(): { deviceId: string; pushRegistration: MobilePushRegistration }[] {
    return [...this.entries.values()].map(({ deviceId, pushRegistration }) => ({
      deviceId,
      pushRegistration
    }))
  }

  /** The dispatcher clears a registration the push service retired; the account forgets it too. */
  setPushRegistration(deviceId: string, registration: MobilePushRegistration | null): boolean {
    const entry = this.entries.get(deviceId)
    if (!entry || registration !== null) {
      return false
    }
    this.entries.delete(deviceId)
    void this.cloud.retire([entry.subscriptionId])
    void this.save()
    return true
  }

  /** Joins a sync in flight rather than racing it. */
  sync(): Promise<void> {
    this.syncing ??= this.runSync().finally(() => {
      this.syncing = null
    })
    return this.syncing
  }

  private async runSync(): Promise<void> {
    if (this.stopped) {
      return
    }
    const listed = await this.cloud.list()
    if (listed.status === 'failed') {
      // Offline or Topo Cloud down: keep pushing to the browsers last known.
      console.warn('[push] Could not read account web push subscriptions:', listed.error)
      return
    }
    const subscriptions = listed.status === 'ok' ? listed.subscriptions : []
    const wanted = new Set<string>()
    for (const subscription of subscriptions) {
      const deviceId = `${ACCOUNT_WEB_PUSH_DEVICE_PREFIX}${subscription.id}`
      wanted.add(deviceId)
      const token = subscriptionToken(subscription)
      const tokenDigest = mobilePushTokenDigest({ platform: 'web', token })
      if (this.entries.get(deviceId)?.pushRegistration.tokenDigest === tokenDigest) {
        continue
      }
      const result = await this.gateway.registerDevice({ deviceId, platform: 'web', token })
      if (this.stopped) {
        return
      }
      if (result.ok) {
        this.entries.set(deviceId, {
          deviceId,
          subscriptionId: subscription.id,
          pushRegistration: webPushRegistration(result.registrationId, tokenDigest)
        })
      } else {
        console.warn('[push] Push gateway refused an account web push subscription:', result.reason)
      }
    }
    for (const [deviceId, entry] of this.entries) {
      if (wanted.has(deviceId)) {
        continue
      }
      // Kept until the gateway confirms, so a failed delete is retried next sync.
      if (await this.gateway.deleteDevice(entry.pushRegistration.registrationId)) {
        this.entries.delete(deviceId)
      }
    }
    await this.save()
  }

  private async load(): Promise<void> {
    if (!this.storePath) {
      return
    }
    let stored: unknown
    try {
      stored = JSON.parse(await readFile(this.storePath, 'utf8'))
    } catch {
      return
    }
    const parsed = StoredEntriesSchema.safeParse(stored)
    if (!parsed.success) {
      return
    }
    for (const item of parsed.data) {
      const deviceId = `${ACCOUNT_WEB_PUSH_DEVICE_PREFIX}${item.subscriptionId}`
      this.entries.set(deviceId, {
        deviceId,
        subscriptionId: item.subscriptionId,
        pushRegistration: webPushRegistration(item.registrationId, item.tokenDigest)
      })
    }
  }

  private async save(): Promise<void> {
    if (!this.storePath) {
      return
    }
    const stored: StoredEntry[] = [...this.entries.values()].map((entry) => ({
      subscriptionId: entry.subscriptionId,
      registrationId: entry.pushRegistration.registrationId,
      tokenDigest: entry.pushRegistration.tokenDigest ?? ''
    }))
    try {
      await writeSecureFileAsync(this.storePath, JSON.stringify(stored), { durable: true })
    } catch (error) {
      console.warn('[push] Could not save account web push registrations:', error)
    }
  }
}

/** Phone pairings plus account browsers, as one target list for the push dispatcher. */
export function withAccountWebPushTargets(
  devices: PushDispatcherRegistry,
  accountWeb: PushDispatcherRegistry
): PushDispatcherRegistry {
  return {
    listDevices: () => [...devices.listDevices(), ...accountWeb.listDevices()],
    setPushRegistration: (deviceId, registration) =>
      deviceId.startsWith(ACCOUNT_WEB_PUSH_DEVICE_PREFIX)
        ? accountWeb.setPushRegistration(deviceId, registration)
        : devices.setPushRegistration(deviceId, registration)
  }
}
