import { cookies } from 'next/headers'
import type { UserAccount } from '../accounts/user-accounts'
import { resolveWebSession, WEB_SESSION_COOKIE } from './web-sessions'

/** The browser's signed-in account for a server-rendered page. */
export async function currentWebUser(): Promise<UserAccount | null> {
  return resolveWebSession((await cookies()).get(WEB_SESSION_COOKIE)?.value)
}
