// This device's link to each host of its Topo account: the host's latest offer, the Relay resume
// credential it installed there, and the saved server it is. Memory is the truth while running;
// every change is written behind, in order.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { SharedHostLinkEntry } from '../../shared/remote-runtime/relay/client/shared-host-relay-link'
import { writeSecureFileAsync } from '../../shared/secure-storage/secure-file-async-write'
import { isMissingFileError } from '../runtime/rpc/server/pairing/device-registry-corruption'

export const ACCOUNT_DEVICE_LINKS_FILENAME = 'account-device-links.json'

const LinkSchema = lazyZodSchema(() => {
  const Text = z.string().min(1)
  return z.looseObject({
    hostMachineId: Text,
    label: z.string(),
    // The saved server this link is; absent until the first offer saved it.
    environmentId: Text.optional(),
    // The user removed that server: it is not saved again until they link it again.
    dismissed: z.literal(true).optional(),
    // The server was paired by hand before: the account never replaces that pairing.
    pairedByHand: z.literal(true).optional(),
    offer: z
      .looseObject({
        relay: z.looseObject({
          cellUrl: Text,
          relayHostId: Text,
          inviteToken: Text,
          inviteExpiresAt: z.number()
        }),
        hostPublicKeyB64: Text,
        deviceId: Text
      })
      .optional(),
    refusedInvite: Text.optional(),
    pendingResume: z.looseObject({ token: Text, hash: Text, reqId: Text }).optional(),
    resume: z
      .looseObject({
        token: Text,
        hash: Text,
        version: z.number().int().positive(),
        relay: z.looseObject({ cellUrl: Text, relayHostId: Text })
      })
      .optional(),
    requestedAt: z.number().optional()
  })
})

export type AccountDeviceLink = z.infer<typeof LinkSchema> & SharedHostLinkEntry

const FileSchema = lazyZodSchema(() => z.object({ v: z.literal(1), links: z.array(LinkSchema) }))

export class AccountDeviceLinkStore {
  private links = new Map<string, AccountDeviceLink>()
  private writes: Promise<unknown> = Promise.resolve()
  private readonly path: string
  readonly loaded: Promise<void>

  constructor(userDataPath: string) {
    this.path = join(userDataPath, ACCOUNT_DEVICE_LINKS_FILENAME)
    this.loaded = this.load()
  }

  private async load(): Promise<void> {
    let raw: string
    try {
      raw = await readFile(this.path, 'utf8')
    } catch (error) {
      if (isMissingFileError(error)) {
        return
      }
      throw error
    }
    const parsed = FileSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) {
      console.warn('[account-devices] unreadable links file; linking again')
      return
    }
    for (const link of parsed.data.links) {
      this.links.set(link.hostMachineId, link)
    }
  }

  get(hostMachineId: string): AccountDeviceLink | undefined {
    return this.links.get(hostMachineId)
  }

  byEnvironment(environmentId: string): AccountDeviceLink | undefined {
    return [...this.links.values()].find((link) => link.environmentId === environmentId)
  }

  list(): AccountDeviceLink[] {
    return [...this.links.values()]
  }

  put(link: AccountDeviceLink): void {
    this.links.set(link.hostMachineId, link)
    this.persist()
  }

  remove(hostMachineId: string): void {
    if (this.links.delete(hostMachineId)) {
      this.persist()
    }
  }

  /** Resolves once every change so far is on disk. */
  flushed(): Promise<void> {
    return this.writes.then(() => undefined)
  }

  private persist(): void {
    const contents = JSON.stringify({ v: 1, links: [...this.links.values()] })
    this.writes = this.writes
      .catch(() => undefined)
      .then(() => writeSecureFileAsync(this.path, contents, { durable: true }))
      .catch((error: unknown) => console.warn('[account-devices] links write failed', error))
  }
}

/** A resume credential, one being installed, or an unspent invite: the Relay opener can dial it. */
export function hasLiveCredential(link: AccountDeviceLink, now: number): boolean {
  if (link.resume || link.pendingResume) {
    return true
  }
  const invite = link.offer?.relay
  return !!invite && invite.inviteExpiresAt > now && invite.inviteToken !== link.refusedInvite
}
