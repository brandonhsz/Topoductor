import type { HandlerContext } from '../dispatch'
import { ANTIGRAVITY_ACCOUNTS_RUNTIME_CAPABILITY } from '../../shared/account-runtime-capabilities'
import type {
  AntigravityAccountState,
  AntigravityAccountTarget
} from '../../shared/antigravity-account-types'
import type { RuntimeStatus } from '../../shared/runtime-types'
import { getWslAccountTarget } from './account-wsl-location'

export async function supportsAntigravityAccounts({ client }: HandlerContext): Promise<boolean> {
  const status = await client.call<RuntimeStatus>('status.get')
  return status.result.capabilities?.includes(ANTIGRAVITY_ACCOUNTS_RUNTIME_CAPABILITY) ?? false
}

export function antigravityTarget(cwd: string): AntigravityAccountTarget {
  return getWslAccountTarget(cwd) ?? { runtime: 'host' }
}

/** The Antigravity block for the full `topo account list`, or null on a host that cannot read it. */
export async function readAntigravityAccountsForList(
  ctx: HandlerContext
): Promise<AntigravityAccountState | null> {
  if (!(await supportsAntigravityAccounts(ctx))) {
    return null
  }
  // Why: a host can advertise the capability yet have no native credential adapter
  // (Linux Secret Service today). The overview must still show every other provider;
  // `topo account list --agent antigravity` keeps reporting the reason.
  try {
    const response = await ctx.client.call<AntigravityAccountState>(
      'accounts.antigravityList',
      antigravityTarget(ctx.cwd)
    )
    return response.result
  } catch {
    return null
  }
}
