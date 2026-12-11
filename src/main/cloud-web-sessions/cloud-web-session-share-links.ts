// A reusable link per live session for people without a Topo Cloud account. The token stays on
// this host; the cloud only ever sees its hash, and the link dies with the session.
import { createHash, randomBytes } from 'node:crypto'

export type CloudWebSessionShare = { sessionId: string; tokenHash: string }

export class CloudWebSessionShareLinks {
  private readonly tokens = new Map<string, string>()

  constructor(private readonly urlOf: (token: string) => string) {}

  private tokenOf(sessionId: string): string {
    let token = this.tokens.get(sessionId)
    if (!token) {
      token = randomBytes(32).toString('base64url')
      this.tokens.set(sessionId, token)
    }
    return token
  }

  /** What the poll announces, so the cloud can open each session for its link. */
  hashes(sessionIds: readonly string[]): CloudWebSessionShare[] {
    return sessionIds.map((sessionId) => ({
      sessionId,
      tokenHash: createHash('sha256').update(this.tokenOf(sessionId)).digest('hex')
    }))
  }

  url(sessionId: string): string {
    return this.urlOf(this.tokenOf(sessionId))
  }

  forget(sessionId: string): void {
    this.tokens.delete(sessionId)
  }
}
