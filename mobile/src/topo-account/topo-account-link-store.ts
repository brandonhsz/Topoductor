// What the phone remembers of each of its account's hosts: the host card it linked (or found paired),
// that the user removed it, and when it last asked for a pairing link.
import * as z from 'zod'

const LINKS_KEY = 'topo:account-device-links'

const LinkSchema = z.object({
  hostMachineId: z.string(),
  /** The key the host card was paired under; another key is a reinstalled host. */
  hostPublicKey: z.string().optional(),
  hostId: z.string().optional(),
  /** The user removed the host card: it is not linked again until they ask. */
  dismissed: z.literal(true).optional(),
  askedAt: z.number().optional()
})
export type TopoAccountLink = z.infer<typeof LinkSchema>

export type TopoAccountLinkStorage = {
  getItem: (key: string) => Promise<string | null>
  setItem: (key: string, value: string) => Promise<void>
}

export type TopoAccountLinkStore = {
  loaded: Promise<void>
  get: (hostMachineId: string) => TopoAccountLink | undefined
  list: () => TopoAccountLink[]
  put: (link: TopoAccountLink) => void
  remove: (hostMachineId: string) => void
  clear: () => void
}

export function createTopoAccountLinkStore(storage: TopoAccountLinkStorage): TopoAccountLinkStore {
  const links = new Map<string, TopoAccountLink>()
  let writes: Promise<void> = Promise.resolve()
  const persist = (): void => {
    const snapshot = JSON.stringify([...links.values()])
    writes = writes
      .then(() => storage.setItem(LINKS_KEY, snapshot))
      .catch((error: unknown) => console.warn('[topo-account] saving device links failed', error))
  }
  const loaded = storage
    .getItem(LINKS_KEY)
    .then((raw) => {
      const parsed = raw ? z.array(LinkSchema).safeParse(JSON.parse(raw)) : null
      for (const link of parsed?.success ? parsed.data : []) {
        if (!links.has(link.hostMachineId)) {
          links.set(link.hostMachineId, link)
        }
      }
    })
    .catch(() => undefined)
  return {
    loaded,
    get: (hostMachineId) => links.get(hostMachineId),
    list: () => [...links.values()],
    put: (link) => {
      links.set(link.hostMachineId, link)
      persist()
    },
    remove: (hostMachineId) => {
      if (links.delete(hostMachineId)) {
        persist()
      }
    },
    clear: () => {
      links.clear()
      persist()
    }
  }
}
