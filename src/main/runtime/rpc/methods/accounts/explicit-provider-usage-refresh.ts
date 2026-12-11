import type { RateLimitService } from '../../../../rate-limits/service/rate-limit-service'
import type { ExplicitUsageRefreshProvider } from '../../../../../shared/rpc-contract/accounts/accounts-params'

/** A person's explicit refresh of one provider's usage, inactive accounts included. */
export async function refreshExplicitProviderUsage(
  rateLimits: RateLimitService | null,
  provider: ExplicitUsageRefreshProvider
): Promise<void> {
  if (!rateLimits) {
    return
  }
  if (provider === 'claude' || provider === 'codex') {
    const state = await rateLimits.getState()
    await Promise.all(
      provider === 'claude'
        ? [
            rateLimits.refreshClaudeForTarget(state.claudeTarget, true),
            rateLimits.fetchInactiveClaudeAccountsOnOpen(false, true)
          ]
        : [
            rateLimits.refreshCodexForTarget(state.codexTarget, true),
            rateLimits.fetchInactiveCodexAccountsOnOpen()
          ]
    )
    return
  }
  const byProvider: Record<
    Exclude<ExplicitUsageRefreshProvider, 'claude' | 'codex'>,
    () => Promise<unknown>
  > = {
    antigravity: async () => {
      await rateLimits.refreshAntigravity({ allowDisabled: false })
      void rateLimits.fetchInactiveAntigravityAccountsOnOpen(true).catch(() => {})
    },
    kimi: () => rateLimits.refreshKimi(),
    grok: () => rateLimits.refreshGrok(),
    cursor: () => rateLimits.refreshCursor(),
    copilot: () => rateLimits.refreshCopilot(),
    'opencode-go': () => rateLimits.refreshOpenCodeGo(),
    zcode: () => rateLimits.refreshZcode(),
    deepseek: () => rateLimits.refreshDeepSeek()
  }
  await byProvider[provider]()
}
