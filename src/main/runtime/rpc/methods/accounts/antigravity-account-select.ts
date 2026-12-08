import type { z } from 'zod'
import type { TopoRuntimeService } from '../../../topo-runtime'
import type { AntigravityAccountSelectParams } from '../../../../../shared/rpc-contract/antigravity-accounts-params'
import type { AntigravityAccountSelectResult } from '../../../../../shared/antigravity-account-types'
import { getAntigravityAccountService } from '../../../../antigravity/native-account-host'
import { antigravityChatSignIn } from '../../../../antigravity/antigravity-chat-account'
import { antigravitySignInHoldsNativeLogin } from '../../../../antigravity/antigravity-chat-sign-in'
import { AGY_HOST_SELECTION } from '../../../../antigravity/agy-account-selection'
import { withAntigravityChatBackend } from './antigravity-chat-backend'
import { forgetAgyLogin } from './agy-login-change'

/** Selects a saved Antigravity account: agy's login now, chats at their next send, and the host's
 *  agy terminals keep the login they started on until they restart. */
export async function selectAntigravityAccount(
  { target, accountId }: z.infer<typeof AntigravityAccountSelectParams>,
  runtime: TopoRuntimeService
): Promise<AntigravityAccountSelectResult> {
  const service = await getAntigravityAccountService(target)
  // The sign-in writes agy's login itself; a switch now would race it.
  if (target.runtime === 'host' && antigravitySignInHoldsNativeLogin()) {
    throw new Error('Antigravity is signing in. Select an account after it finishes.')
  }
  // Undefined until agy's login is written; then the selection it replaced, which agy already
  // running in a terminal still holds (read in the same serialized step).
  const switched: { previous?: string | null } = {}
  // New chats use the account at once; running ones move at their next send (the selection
  // noted by the host's vault drives that).
  const state = await service
    .selectAccount(accountId, (previous) => {
      switched.previous = previous
    })
    .catch((error: unknown) => {
      // agy's login changed even though a check after the write failed: drop what described the old one.
      if (target.runtime === 'host' && switched.previous !== undefined) {
        forgetAgyLogin()
      }
      throw error
    })
  if (target.runtime === 'host') {
    // agy's login now verifiably holds it: chats a failed move held back follow at their next send.
    AGY_HOST_SELECTION.prepared({ key: accountId, target: accountId })
  }
  // Chats here run only on the host's agy; a WSL distro's run their own.
  if (target.runtime === 'host' && switched.previous !== undefined) {
    // What chats listed belongs to the previous account; bump sign-in revision so open chats refresh.
    forgetAgyLogin()
    const currentSignIn = antigravityChatSignIn.get().value
    antigravityChatSignIn.set({
      ...currentSignIn,
      auth: currentSignIn.auth === 'signedOut' ? 'unknown' : currentSignIn.auth
    })
  }
  return withAntigravityChatBackend(runtime, target, state)
}
