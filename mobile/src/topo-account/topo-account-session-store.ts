// The phone's one Topo sign-in, kept in the keychain: every Topo Cloud call runs under it, refreshed
// once (for every caller at once) when its access token runs out or is refused.
import {
  logOutTopoAccount,
  refreshTopoAccountSession,
  StoredTopoAccountSessionSchema,
  type TopoAccountHttp,
  type TopoAccountSession
} from './topo-account-cloud-calls'

export type TopoAccountSecretStorage = {
  read: (key: string) => Promise<string | null>
  write: (key: string, value: string) => Promise<void>
  remove: (key: string) => Promise<void>
}

const SESSION_KEY = 'topo.account.session'
// Refresh a little early so a call never starts with a token that dies in flight.
const REFRESH_EARLY_MS = 60_000

function statusCodeOf(error: unknown): number | null {
  return error instanceof Error &&
    typeof (error as Error & { statusCode?: unknown }).statusCode === 'number'
    ? (error as Error & { statusCode: number }).statusCode
    : null
}

export type TopoAccountCallAnswer<T> = { status: 'ok'; value: T } | { status: 'signed-out' }

export class TopoAccountSessionStore {
  private session: TopoAccountSession | null | undefined = undefined
  private loading: Promise<TopoAccountSession | null> | null = null
  private refreshing: Promise<TopoAccountSession | null> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly now: () => number

  constructor(
    private readonly deps: {
      http: TopoAccountHttp
      storage: TopoAccountSecretStorage
      machineId: () => Promise<string>
      now?: () => number
    }
  ) {
    this.now = deps.now ?? Date.now
  }

  /** Undefined until the keychain has been read. */
  current(): TopoAccountSession | null | undefined {
    return this.session
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  load(): Promise<TopoAccountSession | null> {
    if (this.session !== undefined) {
      return Promise.resolve(this.session)
    }
    this.loading ??= this.deps.storage
      .read(SESSION_KEY)
      .then((raw) => {
        if (this.session !== undefined) {
          return this.session
        }
        const parsed = raw ? StoredTopoAccountSessionSchema.safeParse(safeJson(raw)) : null
        this.set(parsed?.success ? parsed.data : null)
        return this.session ?? null
      })
      .finally(() => {
        this.loading = null
      })
    return this.loading
  }

  async save(session: TopoAccountSession): Promise<void> {
    await this.deps.storage.write(SESSION_KEY, JSON.stringify(session))
    this.set(session)
  }

  async signOut(): Promise<void> {
    const session = await this.load()
    await this.clear()
    if (session) {
      await logOutTopoAccount(this.deps.http, session).catch(() => undefined)
    }
  }

  async withAccessToken<T>(
    operation: (accessToken: string) => Promise<T>
  ): Promise<TopoAccountCallAnswer<T>> {
    let session = await this.load()
    if (session && session.expiresAt - this.now() < REFRESH_EARLY_MS) {
      session = await this.refresh(session)
    }
    if (!session) {
      return { status: 'signed-out' }
    }
    try {
      return { status: 'ok', value: await operation(session.accessToken) }
    } catch (error) {
      if (statusCodeOf(error) !== 401) {
        throw error
      }
    }
    const refreshed = await this.refresh(session)
    return refreshed
      ? { status: 'ok', value: await operation(refreshed.accessToken) }
      : { status: 'signed-out' }
  }

  /** The refreshed sign-in, or null once Topo Cloud has ended it; one refresh at a time. */
  private refresh(stale: TopoAccountSession): Promise<TopoAccountSession | null> {
    if (this.session && this.session.refreshToken !== stale.refreshToken) {
      return Promise.resolve(this.session)
    }
    this.refreshing ??= (async () => {
      try {
        const machineId = await this.deps.machineId()
        const next = await refreshTopoAccountSession(this.deps.http, {
          refreshToken: stale.refreshToken,
          machineId
        })
        await this.save(next)
        return next
      } catch (error) {
        if (statusCodeOf(error) === 401) {
          await this.clear()
          return null
        }
        throw error
      }
    })().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private async clear(): Promise<void> {
    this.set(null)
    await this.deps.storage.remove(SESSION_KEY)
  }

  private set(session: TopoAccountSession | null): void {
    this.session = session
    for (const listener of this.listeners) {
      listener()
    }
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}
