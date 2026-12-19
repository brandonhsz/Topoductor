// Signed in to Topo, the phone pairs with every host of its account with no QR code: each poll lists
// the account's devices, the phone asks each online host it has no card for, and pairs the way a
// scan does with the pairing link the host seals back to it, once that link names the listed key.
import type { AccountPhoneOffer } from '../../../src/shared/account-devices/account-device-offer'
import type {
  AccountDevice,
  AccountDevicePollAnswer,
  AccountDevicesCloud
} from '../../../src/shared/account-devices/account-devices-cloud-contract'
import type { TopoAccountDeviceIdentity } from './topo-account-device-identity'
import type { TopoAccountLinkStore } from './topo-account-link-store'

// An unanswered ask is repeated after this while its host stays online.
export const OFFER_REQUEST_RETRY_MS = 60_000
const IDLE_MS = 30_000
// Soon after an ask, so the host's answer is picked up before the user wonders.
const AWAITING_OFFER_MS = 5_000
const FAILURE_BACKOFF_MS = [5_000, 15_000, 30_000, 60_000] as const
const HANDLED_OFFERS_LIMIT = 500

export type TopoAccountPairedHost = { id: string; publicKeyB64: string }

export type TopoAccountDeviceLinkState = 'self' | 'linked' | 'linking' | 'dismissed' | 'none'

export type TopoAccountDeviceView = AccountDevice & { link: TopoAccountDeviceLinkState }

export type TopoAccountDevicesState =
  | { status: 'off' }
  | { status: 'signed-out' }
  | { status: 'unavailable'; error: string }
  | { status: 'on'; devices: TopoAccountDeviceView[] }

export type TopoAccountDeviceSyncDeps<Pairing extends { publicKeyB64: string }> = {
  cloud: AccountDevicesCloud
  /** Signed in to a Topo Cloud that links devices. */
  enabled: () => Promise<boolean>
  self: () => { label: string; platform: string; topoVersion: string }
  identity: () => Promise<TopoAccountDeviceIdentity>
  links: TopoAccountLinkStore
  pairedHosts: () => Promise<TopoAccountPairedHost[]>
  openOffer: (args: {
    sealSecretKey: Uint8Array
    sealed: string
    expect: { hostMachineId: string }
  }) => AccountPhoneOffer | null
  readPairingCode: (code: string) => Pairing | null
  /** Pairs as a scanned code would; rejects when it doesn't. */
  pair: (pairing: Pairing) => Promise<{ hostId: string }>
  publish: (state: TopoAccountDevicesState) => void
  now?: () => number
}

export class TopoAccountDeviceSync<Pairing extends { publicKeyB64: string }> {
  private running = false
  // A stop then start while a tick is in flight must not leave two loops polling.
  private generation = 0
  private wake: (() => void) | null = null
  private failures = 0
  private state: TopoAccountDevicesState = { status: 'off' }
  private readonly handledOffers = new Set<string>()
  private readonly now: () => number

  constructor(private readonly deps: TopoAccountDeviceSyncDeps<Pairing>) {
    this.now = deps.now ?? Date.now
  }

  start(): void {
    if (this.running) {
      return
    }
    this.running = true
    void this.loop(++this.generation)
  }

  stop(): void {
    this.running = false
    this.wake?.()
  }

  /** Poll now: sign-in changed, the app came back, or the user asked. */
  refresh(): void {
    this.wake?.()
  }

  current(): TopoAccountDevicesState {
    return this.state
  }

  /** Links a host the user had removed from the phone again. */
  relink(hostMachineId: string): void {
    if (this.deps.links.get(hostMachineId)?.dismissed) {
      this.deps.links.put({ hostMachineId })
      this.refresh()
    }
  }

  private setState(state: TopoAccountDevicesState): void {
    this.state = state
    this.deps.publish(state)
  }

  private async loop(generation: number): Promise<void> {
    await this.deps.links.loaded
    const isCurrent = (): boolean => this.running && generation === this.generation
    while (isCurrent()) {
      let waitMs = IDLE_MS
      try {
        waitMs = await this.tick()
      } catch (error) {
        console.warn('[topo-account] device sync failed', error)
        waitMs = this.backoff()
      }
      if (isCurrent()) {
        await this.sleep(waitMs)
      }
    }
  }

  private backoff(): number {
    const ms = FAILURE_BACKOFF_MS[Math.min(this.failures, FAILURE_BACKOFF_MS.length - 1)]!
    this.failures++
    return ms
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.wake = null
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.wake = done
    })
  }

  /** One poll and everything it asks for; how long to wait before the next. */
  async tick(): Promise<number> {
    if (!(await this.deps.enabled())) {
      if (this.state.status !== 'off') {
        this.setState({ status: 'off' })
      }
      return IDLE_MS
    }
    const identity = await this.deps.identity()
    const answer = await this.deps.cloud.poll({
      machineId: identity.machineId,
      kind: 'mobile',
      ...this.deps.self(),
      devicePublicKey: identity.devicePublicKey,
      sealPublicKey: identity.sealPublicKey,
      hold: false
    })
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
    const hosts = await this.deps.pairedHosts()
    this.reconcileLinks(poll.devices, hosts)
    // A phone the account revoked keeps what it has but asks for nothing more.
    if (!poll.devices.some((device) => device.self && device.revokedAt !== null)) {
      await this.takeOffers(identity, poll, hosts)
      await this.askHosts(identity.machineId, poll.devices, hosts)
    }
    this.publishDevices(poll.devices, hosts)
    const awaiting = this.deps.links
      .list()
      .some((link) => !link.hostId && !link.dismissed && this.recentlyAsked(link.askedAt))
    return Math.max(poll.pausedForMs ?? 0, awaiting ? AWAITING_OFFER_MS : IDLE_MS)
  }

  private recentlyAsked(askedAt: number | undefined): boolean {
    return askedAt !== undefined && this.now() - askedAt < OFFER_REQUEST_RETRY_MS
  }

  /** Records host cards paired by hand, notices ones the user removed, forgets unlisted hosts. */
  private reconcileLinks(devices: AccountDevice[], hosts: TopoAccountPairedHost[]): void {
    const listed = new Map(devices.map((device) => [device.machineId, device]))
    for (const link of this.deps.links.list()) {
      if (!listed.get(link.hostMachineId)?.host) {
        this.deps.links.remove(link.hostMachineId)
      }
    }
    for (const device of devices) {
      if (device.self || !device.host) {
        continue
      }
      const key = device.host.publicKey
      let link = this.deps.links.get(device.machineId)
      // A host reinstalled under a new key: the card it had names nothing now.
      if (link?.hostPublicKey && link.hostPublicKey !== key) {
        link = { hostMachineId: device.machineId, ...(link.dismissed ? { dismissed: true } : {}) }
        this.deps.links.put(link)
      }
      const paired = hosts.find((host) => host.publicKeyB64 === key)
      if (paired) {
        if (link?.hostId !== paired.id) {
          this.deps.links.put({
            hostMachineId: device.machineId,
            hostPublicKey: key,
            hostId: paired.id
          })
        }
      } else if (link?.hostId && !link.dismissed) {
        // The user removed this host card: leave it removed until they link it again.
        this.deps.links.put({
          hostMachineId: device.machineId,
          hostPublicKey: key,
          dismissed: true
        })
      }
    }
  }

  private async takeOffers(
    identity: TopoAccountDeviceIdentity,
    poll: Pick<AccountDevicePollAnswer, 'devices' | 'offers'>,
    hosts: TopoAccountPairedHost[]
  ): Promise<void> {
    const seenHosts = new Set<string>()
    // Newest first: each host's latest offer is the one worth pairing with.
    for (const delivered of poll.offers) {
      if (seenHosts.has(delivered.hostMachineId) || this.handledOffers.has(delivered.requestId)) {
        continue
      }
      seenHosts.add(delivered.hostMachineId)
      this.rememberHandled(delivered.requestId)
      const device = poll.devices.find((entry) => entry.machineId === delivered.hostMachineId)
      if (!device?.host || device.self || device.revokedAt !== null) {
        continue
      }
      const key = device.host.publicKey
      if (
        this.deps.links.get(device.machineId)?.dismissed ||
        hosts.some((host) => host.publicKeyB64 === key)
      ) {
        continue
      }
      const offer = this.deps.openOffer({
        sealSecretKey: identity.sealSecretKey,
        sealed: delivered.sealedOffer,
        expect: { hostMachineId: delivered.hostMachineId }
      })
      const pairing = offer ? this.deps.readPairingCode(offer.pairingCode) : null
      // The cloud vouches for the host's key; a pairing link under another one is not this host's.
      if (!pairing || pairing.publicKeyB64 !== key) {
        console.warn('[topo-account] refused an offer that does not match its host', device.label)
        continue
      }
      try {
        const { hostId } = await this.deps.pair(pairing)
        this.deps.links.put({ hostMachineId: device.machineId, hostPublicKey: key, hostId })
        hosts.push({ id: hostId, publicKeyB64: key })
      } catch (error) {
        console.warn('[topo-account] pairing with an account host failed', error)
      }
    }
  }

  private rememberHandled(requestId: string): void {
    if (this.handledOffers.size >= HANDLED_OFFERS_LIMIT) {
      this.handledOffers.clear()
    }
    this.handledOffers.add(requestId)
  }

  private async askHosts(
    machineId: string,
    devices: AccountDevice[],
    hosts: TopoAccountPairedHost[]
  ): Promise<void> {
    for (const device of devices) {
      if (device.self || !device.host || device.revokedAt !== null || !device.online) {
        continue
      }
      const link = this.deps.links.get(device.machineId)
      const key = device.host.publicKey
      if (
        link?.dismissed ||
        hosts.some((host) => host.publicKeyB64 === key) ||
        this.recentlyAsked(link?.askedAt)
      ) {
        continue
      }
      const asked = await this.deps.cloud.requestOffer({
        machineId,
        hostMachineId: device.machineId
      })
      if (asked.status === 'ok') {
        this.deps.links.put({
          ...(link ?? { hostMachineId: device.machineId }),
          askedAt: this.now()
        })
      }
    }
  }

  private publishDevices(devices: AccountDevice[], hosts: TopoAccountPairedHost[]): void {
    this.setState({
      status: 'on',
      devices: devices.map((device) => {
        const link = this.deps.links.get(device.machineId)
        const key = device.host?.publicKey
        return {
          ...device,
          link: device.self
            ? 'self'
            : link?.dismissed
              ? 'dismissed'
              : key && hosts.some((host) => host.publicKeyB64 === key)
                ? 'linked'
                : this.recentlyAsked(link?.askedAt)
                  ? 'linking'
                  : 'none'
        }
      })
    })
  }
}
