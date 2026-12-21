import { focusedFullWindow } from '../window/app-window-registry'
import { loadWindowsSecurityAsync } from '../../shared/secure-storage/windows-security-addon'

const ERROR_SUCCESS = 0
const ERROR_CANCELLED = 1223
const ERROR_LOGON_FAILURE = 1326

// Windows locks an account after repeated failures (10 by default, often 5 at work) and forgets them
// only after a quiet period, so failures are counted the same way here, across prompts.
const MAX_FAILURES = 3
const FAILURE_RESET_MS = 15 * 60 * 1000

let failures = 0
let lastFailureAt = 0
let prompting = false

/** Asks for the signed-in user's Windows password; the addon checks it and returns only a code. */
export async function promptWindowsPassword(reason: string): Promise<boolean> {
  if (prompting) {
    return false
  }
  prompting = true
  try {
    return await promptUntilVerified(
      `Topo wants to ${reason}. Enter your Windows password, or leave it empty if your account has none.`
    )
  } finally {
    prompting = false
  }
}

async function promptUntilVerified(message: string): Promise<boolean> {
  const security = await loadWindowsSecurityAsync()
  if ('error' in security) {
    return false
  }
  if (Date.now() - lastFailureAt >= FAILURE_RESET_MS) {
    failures = 0
  }
  let previousError = ERROR_SUCCESS
  while (failures < MAX_FAILURES) {
    // Why an owner window: without one the prompt can open behind Topo.
    const owner = focusedFullWindow()?.window
    if (!owner) {
      return false
    }
    const result = await security.addon.requestWindowsPasswordAsync(
      owner.getNativeWindowHandle(),
      message,
      previousError
    )
    if (result === ERROR_SUCCESS) {
      failures = 0
      return true
    }
    if (result === ERROR_CANCELLED) {
      return false
    }
    // Offline or a lost window is not a wrong password, so it must not use up the attempts.
    if (result !== ERROR_LOGON_FAILURE) {
      console.error('[browser-passwords] Windows password check failed with Win32 error', result)
      return false
    }
    failures += 1
    lastFailureAt = Date.now()
    previousError = result
  }
  return false
}
