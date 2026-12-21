import { hostname, userInfo } from 'node:os'
import { describe, expect, it } from 'vitest'
import { runProcess } from '@topo/process-host'
import { loadWindowsSecurity } from '../../shared/secure-storage/windows-security-addon'

/** Which account may confirm with a blank password, on the real addon. Never signs in. */
describe.skipIf(process.platform !== 'win32')('blank Windows password account', () => {
  const isCurrentLocalAccount = (account: string): boolean => {
    const security = loadWindowsSecurity()
    if ('error' in security) {
      throw new Error(security.error)
    }
    return security.addon.isCurrentLocalAccount(account)
  }

  // Cold PowerShell on a busy Windows runner outlasts Vitest's default timeout.
  it('accepts the signed-in user in every form only when the account is local', async () => {
    // Windows' own label: `Local`, or `MicrosoftAccount` for a linked one; empty for a domain user.
    const source = await runProcess({
      program: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-LocalUser -SID ([Security.Principal.WindowsIdentity]::GetCurrent().User) -ErrorAction SilentlyContinue).PrincipalSource'
      ],
      timeoutMs: 30_000
    })
    const local = source.stdout.trim() === 'Local'
    const { username } = userInfo()

    expect(
      [username, `.\\${username}`, `${hostname()}\\${username}`].map(isCurrentLocalAccount)
    ).toEqual([local, local, local])
  }, 40_000)

  it('refuses other accounts and names it cannot resolve', () => {
    expect(
      ['', '.\\', 'topo-no-such-user', '.\\topo-no-such-user', 'NT AUTHORITY\\SYSTEM', 'Guest'].map(
        isCurrentLocalAccount
      )
    ).toEqual([false, false, false, false, false, false])
  })
})
