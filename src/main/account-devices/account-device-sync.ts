// Signed in to Topo, every device of the account links to the others with no pairing step. Each poll
// says who this device is to Topo Cloud and hears back the account's devices. As a host, it answers
// their asks with a Relay invite sealed to the asker; as a client, it asks each host it has no live
// credential for and saves the host's offer as a paired server.
import type {
  AccountDevice,
  AccountDeviceKind,
  AccountDevicesCloud
} from '../../shared/account-devices/account-devices-cloud-contract'
import type { AccountDevicesState } from '../../shared/account-devices/account-devices-state'
import { answerOfferRequests, type AccountDeviceHostSide } from './account-device-host-answers'
import type { AccountDeviceIdentity } from './account-device-identity'
import { takeDeliveredOffers, type AccountDeviceServers } from './account-device-offer-intake'
import { hasLiveCredential, type AccountDeviceLinkStore } from './account-device-link-store'
import { waitWhileBackgroundSuspended } from '../power/system-power-lifecycle'

export type { AccountDevicesState } from '../../shared/account-devices/account-devices-state'
export type { AccountDeviceHostSide } from './account-device-host-answers'
export type { AccountDeviceServers } from './account-device-offer-intake'

// An unanswered ask is repeated after this while its host stays online.
export const OFFER_REQUEST_RETRY_MS = 60_000
const IDLE_MS = 30_000
// Alone on the account with no links: nothing to offer or take, so it polls rarely. A device that
// signs in wakes it through the connector's wake socket (account-device-install.ts).
const ALONE_MS = 5 * 60_000
const FAILURE_BACKOFF_MS = [5_000, 15_000, 30_000, 60_000] as const

export type AccountDeviceSelf = {
  machineId: string
  kind: Exclude<AccountDeviceKind, 'mobile'>
  label: string
  platform: string
  topoVersion: string
}

export type AccountDeviceSyncDeps = {
  cloud: AccountDevicesCloud
  /** Signed in to a Topo Cloud that links devices. */
  enabled: () => boolean
  self: () => Promise<AccountDeviceSelf>
  identity: () => Promise<AccountDeviceIdentity>
  host: AccountDeviceHostSide | null
  links: AccountDeviceLinkStore
  servers: AccountDeviceServers
  publish: (state: AccountDevicesState) => void
  now?: () => number
}

export class AccountDeviceSync {
  private running = false
  private abort: AbortController | null = null
  private wake: (() => void) | null = null
  private failures = 0
  private state: AccountDevicesState = { status: 'off' }
  private devices: AccountDevice[] = []
  private selfMachineId: string | null = null
  private readonly now: () => number

  constructor(private readonly deps: AccountDeviceSyncDeps) {
    this.now = deps.now ?? Date.now
  }

  start(): void {
    if (this.running) {
      return
    }
    this.running = true
    void this.loop()
  }

  stop(): void {
    this.running = false
    this.abort?.abort()
    this.wake?.()
  }

  /** Poll now: sign-in changed, the network came back, or the user asked. */
  refresh(): void {
    this.abort?.abort()
    this.wake?.()
  }

  current(): AccountDevicesState {
    return this.state
  }

  async revoke(targetMachineId: string): Promise<boolean> {
    const self = this.selfMachineId
    if (!self) {
      return false
    }
    const answer = await this.deps.cloud.revoke({ machineId: self, targetMachineId })
    this.refresh()
    return answer.status === 'ok'
  }

  /** The saved server an account host is, while this device holds a link to it. */
  environmentOf(hostMachineId: string): string | null {
    const link = this.deps.links.get(hostMachineId)
    return link?.environmentId && !link.dismissed ? link.environmentId : null
  }

  /** Links a host the user had removed from their servers again. */
  relink(hostMachineId: string): void {
    const link = this.deps.links.get(hostMachineId)
    if (link?.dismissed) {
      const { dismissed: _dismissed, environmentId: _environmentId, ...rest } = link
      this.deps.links.put(rest)
      this.refresh()
    }
  }

  private setState(state: AccountDevicesState): void {
    this.state = state
    this.deps.publish(state)
  }

  private async loop(): Promise<void> {
    await this.deps.links.loaded.catch(() => undefined)
    while (this.running) {
      let waitMs = IDLE_MS
      try {
        waitMs = await this.tick()
      } catch (error) {
        console.warn('[account-devices] sync failed', error)
        waitMs = this.backoff()
      }
      if (this.running) {
        await this.sleep(waitMs)
        await waitWhileBackgroundSuspended(this.suspendWait())
      }
    }
  }

  /** Ends a suspended wait on stop. */
  private suspendWait(): AbortSignal {
    const stopped = new AbortController()
    this.wake = () => {
      this.wake = null
      stopped.abort()
    }
    if (!this.running) {
      stopped.abort()
    }
    return stopped.signal
  }

  private backoff(): number {
    const ms = FAILURE_BACKOFF_MS[Math.min(this.failures, FAILURE_BACKOFF_MS.length - 1)]!
    this.failures++
    return ms
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms)
      timer.unref?.()
      function done(): void {
        clearTimeout(timer)
        resolve()
      }
      this.wake = () => {
        this.wake = null
        done()
      }
    })
  }

  /** One poll and everything it asks for; how long to wait before the next. */
  async tick(): Promise<number> {
    if (!this.deps.enabled()) {
      if (this.state.status !== 'off') {
        this.setState({ status: 'off' })
      }
      return IDLE_MS
    }
    const [self, identity] = await Promise.all([this.deps.self(), this.deps.identity()])
    this.selfMachineId = self.machineId
    const reach = this.deps.host?.reach() ?? null
    this.abort = new AbortController()
    const answer = await this.deps.cloud.poll(
      {
        ...self,
        devicePublicKey: identity.devicePublicKey,
        sealPublicKey: identity.sealPublicKey,
        ...(reach ? { host: reach } : {})
      },
      this.abort.signal
    )
    this.abort = null
    if (answer.status === 'signed-out') {
      this.setState({ status: 'signed-out' })
      return IDLE_MS
    }
    if (answer.status === 'failed') {
      this.setState({ status: 'unavailable', error: answer.error })
      return this.backoff()
    }
    this.failures = 0
    const poll = answer.value
    this.devices = poll.devices
    if (this.deps.host && poll.requests.length > 0) {
      await this.deps.cloud.report({
        machineId: self.machineId,
        results: await answerOfferRequests(this.deps.host, self.machineId, poll)
      })
    }
    if (poll.revokedKeys.length > 0 || poll.revokedMachineIds.length > 0) {
      this.deps.host?.forget({ keys: poll.revokedKeys, machineIds: poll.revokedMachineIds })
    }
    await takeDeliveredOffers(this.deps, identity, poll)
    await this.askHosts(self)
    await this.dropEndedLinks()
    this.publishDevices(self.machineId)
    if (poll.requests.length > 0) {
      return 0
    }
    const alone =
      this.deps.links.list().length === 0 &&
      poll.devices.every((device) => device.self || device.revokedAt !== null)
    return Math.max(poll.pausedForMs ?? 0, alone ? ALONE_MS : 1_000)
  }

  private async askHosts(self: AccountDeviceSelf) {
    const now = this.now()
    for (const device of this.devices) {
      if (device.self || !device.host || device.revokedAt !== null || !device.online) {
        continue
      }
      let link = this.deps.links.get(device.machineId)
      if (
        link?.environmentId &&
        !link.dismissed &&
        !(await this.deps.servers.exists(link.environmentId))
      ) {
        // The user removed this server: leave it removed until they link it again.
        link = {
          ...link,
          dismissed: true,
          offer: undefined,
          resume: undefined,
          pendingResume: undefined
        }
        this.deps.links.put(link)
      }
      if (link?.dismissed || link?.pairedByHand) {
        continue
      }
      // A host reinstalled under a new key: its old offer and credential name nothing now.
      if (link?.offer && link.offer.hostPublicKeyB64 !== device.host.publicKey) {
        link = { ...link, offer: undefined, resume: undefined, pendingResume: undefined }
        this.deps.links.put(link)
      }
      if (link && hasLiveCredential(link, now)) {
        continue
      }
      if (link?.requestedAt !== undefined && now - link.requestedAt < OFFER_REQUEST_RETRY_MS) {
        continue
      }
      const asked = await this.deps.cloud.requestOffer({
        machineId: self.machineId,
        hostMachineId: device.machineId
      })
      if (asked.status === 'ok') {
        this.deps.links.put({
          ...(link ?? { hostMachineId: device.machineId, label: device.label }),
          requestedAt: now
        })
      }
    }
  }

  /** Hosts the account revoked or no longer lists lose their saved server here. */
  private async dropEndedLinks() {
    const listed = new Map(this.devices.map((device) => [device.machineId, device]))
    for (const link of this.deps.links.list()) {
      const device = listed.get(link.hostMachineId)
      if (device && device.revokedAt === null && device.host) {
        continue
      }
      if (link.environmentId && !link.dismissed && !link.pairedByHand) {
        await this.deps.servers
          .remove(link.environmentId)
          .catch((error: unknown) =>
            console.warn('[account-devices] removing an unlinked server failed', error)
          )
      }
      this.deps.links.remove(link.hostMachineId)
    }
  }

  private publishDevices(selfMachineId: string) {
    const now = this.now()
    this.setState({
      status: 'on',
      self: selfMachineId,
      devices: this.devices.map((device) => {
        const link = this.deps.links.get(device.machineId)
        return {
          ...device,
          link: !link
            ? 'none'
            : link.dismissed
              ? 'dismissed'
              : link.pairedByHand
                ? 'paired-by-hand'
                : link.environmentId && hasLiveCredential(link, now)
                  ? 'linked'
                  : 'linking'
        }
      })
    })
  }
}
