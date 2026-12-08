import type { HookListenerState } from '../../../shared/agent-hook-listener/listener-state'
import {
  AntigravityHookTranscriptPrefetcher,
  prefetchAntigravityHookTranscriptReadsWithin
} from '../../../shared/agent-hook-listener/providers/antigravity/antigravity-hook-transcript-prefetch'
import { withPrefetchedAntigravityTranscriptReads } from '../../../shared/agent-hook-listener/providers/antigravity/antigravity-transcript-prefetch-scope'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'

// Topo's Stop normalization reads the reply through tool fields, so prefetch it too.
const STOP_REPLY = { includeStopReply: true }

export type PrefetchedHookScope = {
  run: <T>(fn: () => T) => T
  release: () => void
}

/** Keeps Antigravity transcript opens off Electron main for both live hooks and spool replay (#55044). */
export class ServerHookTranscriptPrefetch {
  private readonly antigravity = new AntigravityHookTranscriptPrefetcher()

  async prefetchLive(
    state: HookListenerState,
    source: AgentHookSource,
    body: unknown
  ): Promise<PrefetchedHookScope | undefined> {
    if (source === 'antigravity') {
      const prefetch = await this.antigravity.prefetch(state, body, STOP_REPLY)
      return {
        run: (fn) => withPrefetchedAntigravityTranscriptReads(prefetch.reads, fn),
        release: prefetch.release
      }
    }
    return undefined
  }

  prefetchSpool(
    state: HookListenerState,
    source: AgentHookSource,
    body: unknown
  ): Promise<PrefetchedHookScope> | undefined {
    if (source === 'antigravity') {
      return prefetchAntigravityHookTranscriptReadsWithin(state, body, STOP_REPLY).then(
        (reads) => ({
          run: (fn) => withPrefetchedAntigravityTranscriptReads(reads, fn),
          release: () => undefined
        })
      )
    }
    return undefined
  }
}
