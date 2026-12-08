type MintedRelayToken = { relayToken: string; expiresAt: number }

// Renew a minute early so an upload never starts with a token about to lapse.
const RENEW_BEFORE_EXPIRY_MS = 60_000

/** A relay JWT for callers that need one with no phone paired: the live broker's, else one minted on demand. */
export class RelayTokenOnDemand {
  private minted: MintedRelayToken | null = null
  private inFlight: Promise<string | null> | null = null

  constructor(
    private readonly options: {
      activeToken: () => string | null
      mint: () => Promise<MintedRelayToken | null>
      now?: () => number
    }
  ) {}

  async token(): Promise<string | null> {
    const active = this.options.activeToken()
    if (active) {
      return active
    }
    const now = (this.options.now ?? Date.now)()
    if (this.minted && this.minted.expiresAt - RENEW_BEFORE_EXPIRY_MS > now) {
      return this.minted.relayToken
    }
    this.inFlight ??= this.mint().finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  private async mint(): Promise<string | null> {
    try {
      this.minted = await this.options.mint()
    } catch {
      this.minted = null
    }
    return this.minted?.relayToken ?? null
  }
}
