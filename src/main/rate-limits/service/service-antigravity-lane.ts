import { localAccountRuntimeTargetKey } from '../../../shared/local-account-runtime'
import { fetchAntigravityReadingForTarget } from './antigravity-reading-fetch'
import { disabledUsageSnapshot } from './disabled-usage-snapshot'
import { hasKnownProvenanceChange } from './service-result-policy'
import { RateLimitServiceProviderCycles } from './service-provider-cycles'
import { MIN_REFETCH_MS } from './service-types'

type AntigravityFetchRequest = { force: boolean; allowDisabled?: boolean }

// Antigravity runs on its own lane so slow `agy` CLI probes never serialize other providers.
export abstract class RateLimitServiceAntigravityLane extends RateLimitServiceProviderCycles {
  protected async fetchAntigravityOnly(options?: {
    force?: boolean
    allowDisabled?: boolean
  }): Promise<void> {
    const allowDisabled = options?.allowDisabled === true
    if (!allowDisabled && !this.isAntigravityUsageEnabled()) {
      this.settleDisabledAntigravityUsage()
      return
    }
    if (this.isAntigravityFetching) {
      if (options?.force) {
        this.antigravityFetchQueued = {
          force: true,
          allowDisabled: this.antigravityFetchQueued?.allowDisabled || allowDisabled
        }
        return this.waitForAntigravityFetchIdle()
      }
      return
    }
    return this.runAntigravityFetchQueue({ force: options?.force ?? false, allowDisabled })
  }

  // A busy shared lane makes every focus event plan a full fetch; don't spawn agy for each one.
  protected antigravityFetchStartedRecently(): boolean {
    const elapsed = Date.now() - this.antigravityFetchStartedAt
    return elapsed >= 0 && elapsed < MIN_REFETCH_MS
  }

  protected settleDisabledAntigravityUsage(): void {
    const current = this.state.antigravity
    if (current?.status === 'idle' && !current.session && !current.weekly && !current.error) {
      return
    }
    this.updateState({ ...this.state, antigravity: disabledUsageSnapshot('antigravity') })
  }

  private async runAntigravityFetchQueue(first: AntigravityFetchRequest): Promise<void> {
    this.isAntigravityFetching = true
    try {
      let next: AntigravityFetchRequest | null = first
      while (next) {
        const signal = this.antigravityUsageAbortController.signal
        await this.runFetchAntigravityOnlyCycle(signal, next)
        // stop() and retargets swap the controller, which ends this lane.
        if (signal.aborted) {
          break
        }
        next = this.antigravityFetchQueued
        this.antigravityFetchQueued = null
      }
    } finally {
      this.isAntigravityFetching = false
      // A request queued after stop() or before a throw would otherwise strand its waiters.
      this.antigravityFetchQueued = null
      this.resolveAntigravityFetchIdleWaiters()
    }
  }

  private async runFetchAntigravityOnlyCycle(
    signal: AbortSignal,
    options: AntigravityFetchRequest
  ): Promise<void> {
    if (signal.aborted) {
      return
    }
    const allowDisabled = options.allowDisabled === true
    if (!allowDisabled && !this.isAntigravityUsageEnabled()) {
      this.settleDisabledAntigravityUsage()
      return
    }
    if (!options.force && this.shouldSkipAutomatedFetch('antigravity', this.state.antigravity)) {
      return
    }
    const generation = this.antigravityFetchGeneration
    const target = this.antigravityFetchTarget
    const targetKey = localAccountRuntimeTargetKey(target)
    const previousAntigravity = this.state.antigravity
    const isStillValid = (): boolean =>
      !signal.aborted &&
      (allowDisabled || this.isAntigravityUsageEnabled()) &&
      generation === this.antigravityFetchGeneration &&
      localAccountRuntimeTargetKey(this.antigravityFetchTarget) === targetKey
    this.antigravityFetchStartedAt = Date.now()
    this.updateState({
      ...this.state,
      antigravity: this.withFetchingStatus(previousAntigravity, 'antigravity')
    })

    const antigravity = await fetchAntigravityReadingForTarget({
      signal,
      target,
      targetKey,
      networkProxySettings: this.networkProxySettingsResolver?.(),
      isStillValid
    })
    if (!antigravity || !isStillValid()) {
      return
    }
    this.trackActiveFailureStreak('antigravity', antigravity)
    this.updateState({
      ...this.state,
      antigravity: hasKnownProvenanceChange(previousAntigravity, antigravity)
        ? antigravity
        : this.applyStalePolicy(antigravity, previousAntigravity)
    })
  }
}
