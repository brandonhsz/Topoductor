import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as BrowserPasswordReauth from './browser-password-reauth'

const mocks = vi.hoisted(() => ({
  availability: vi.fn<() => Promise<number>>(),
  request: vi.fn<(windowHandle: Uint8Array, message: string) => Promise<number>>(),
  password:
    vi.fn<(windowHandle: Uint8Array, message: string, previousError: number) => Promise<number>>(),
  security: vi.fn(),
  owner: vi.fn(),
  canPromptTouchID: vi.fn(() => true),
  promptTouchID: vi.fn<(reason: string) => Promise<void>>()
}))

vi.mock('electron', () => ({
  systemPreferences: {
    canPromptTouchID: mocks.canPromptTouchID,
    promptTouchID: mocks.promptTouchID
  }
}))
vi.mock('../window/app-window-registry', () => ({ focusedFullWindow: mocks.owner }))
vi.mock('../../shared/secure-storage/windows-security-addon', () => ({
  loadWindowsSecurityAsync: mocks.security
}))
vi.mock('./browser-password-vault-access', () => ({ browserPasswordSettings: () => ({}) }))

const HANDLE = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])
const originalPlatform = process.platform
let reauth: typeof BrowserPasswordReauth

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  setPlatform('win32')
  mocks.availability.mockResolvedValue(0)
  mocks.security.mockResolvedValue({
    addon: {
      userConsentAvailabilityAsync: mocks.availability,
      requestUserConsentAsync: mocks.request,
      requestWindowsPasswordAsync: mocks.password
    }
  })
  mocks.owner.mockReturnValue({ window: { getNativeWindowHandle: () => HANDLE } })
  // A fresh module per test: a successful check stays valid for five minutes.
  vi.resetModules()
  reauth = await import('./browser-password-reauth')
})

afterEach(() => {
  setPlatform(originalPlatform)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('prompts Windows Hello over the focused Topo window and reuses the check for five minutes', async () => {
  mocks.request.mockResolvedValue(0)

  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(true)
  await expect(reauth.confirmBrowserPasswordOwner('copy a saved password')).resolves.toBe(true)

  expect(mocks.request.mock.calls).toEqual([[HANDLE, 'Topo wants to show a saved password.']])
})

it.each([
  ['Hello was removed meanwhile', 2],
  ['the device is busy', 4],
  ['retries are exhausted', 5],
  ['the user cancels', 6]
])('refuses when %s, and asks again next time', async (_case, result) => {
  mocks.request.mockResolvedValue(result)

  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)

  expect(mocks.request).toHaveBeenCalledTimes(2)
})

it('refuses when the prompt fails or has no Topo window to open over', async () => {
  mocks.request.mockRejectedValue(new Error('RequestVerificationForWindowAsync failed'))
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)

  mocks.request.mockResolvedValue(0)
  mocks.owner.mockReturnValue(null)
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)
})

it.each([
  ['no device', 1],
  ['no Hello for this user', 2],
  ['Hello disabled by policy', 3]
])('asks for the Windows password on a PC with %s', async (_case, availability) => {
  mocks.availability.mockResolvedValue(availability)
  mocks.password.mockResolvedValue(0)

  await expect(reauth.browserPasswordReauthMethod()).resolves.toBe('windows-password')
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(true)

  expect(mocks.password).toHaveBeenCalledExactlyOnceWith(
    HANDLE,
    expect.stringContaining('Topo wants to show a saved password.'),
    0
  )
  expect(mocks.request).not.toHaveBeenCalled()
})

it('refuses without the Windows password: cancelled, not checkable, or no Topo window', async () => {
  mocks.availability.mockResolvedValue(1)
  const show = () => reauth.confirmBrowserPasswordOwner('show a saved password')

  mocks.password.mockResolvedValueOnce(1223)
  await expect(show()).resolves.toBe(false)
  // ERROR_NO_LOGON_SERVERS: a domain account offline with nothing cached.
  mocks.password.mockResolvedValueOnce(1311)
  await expect(show()).resolves.toBe(false)
  mocks.password.mockRejectedValueOnce(new Error('stale addon'))
  await expect(show()).resolves.toBe(false)
  expect(mocks.password).toHaveBeenCalledTimes(3)

  mocks.owner.mockReturnValue(null)
  await expect(show()).resolves.toBe(false)
  expect(mocks.password).toHaveBeenCalledTimes(3)
})

it('stops after three wrong Windows passwords until 15 quiet minutes pass', async () => {
  vi.useFakeTimers()
  mocks.availability.mockResolvedValue(1)
  mocks.password.mockResolvedValue(1326)
  const show = () => reauth.confirmBrowserPasswordOwner('show a saved password')

  await expect(show()).resolves.toBe(false)
  expect(mocks.password.mock.calls.map((call) => call[2])).toEqual([0, 1326, 1326])

  vi.advanceTimersByTime(14 * 60_000)
  await expect(show()).resolves.toBe(false)
  expect(mocks.password).toHaveBeenCalledTimes(3)

  vi.advanceTimersByTime(60_000)
  mocks.password.mockResolvedValue(0)
  await expect(show()).resolves.toBe(true)
  expect(mocks.password).toHaveBeenCalledTimes(4)
})

it('counts wrong Windows passwords across cancelled prompts', async () => {
  mocks.availability.mockResolvedValue(1)
  mocks.password.mockResolvedValueOnce(1326).mockResolvedValueOnce(1326).mockResolvedValueOnce(1223)
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)

  mocks.password.mockResolvedValue(1326)
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)
  expect(mocks.password).toHaveBeenCalledTimes(4)
})

it('keeps every attempt when Windows could not check the password', async () => {
  mocks.availability.mockResolvedValue(1)
  mocks.password.mockResolvedValue(1311)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)
  }

  mocks.password.mockResolvedValue(0)
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(true)
})

it('refuses a second request while the Windows password dialog is open', async () => {
  mocks.availability.mockResolvedValue(1)
  const dialog = Promise.withResolvers<number>()
  mocks.password.mockReturnValue(dialog.promise)

  const first = reauth.confirmBrowserPasswordOwner('show a saved password')
  await vi.waitFor(() => expect(mocks.password).toHaveBeenCalledTimes(1))
  await expect(reauth.confirmBrowserPasswordOwner('copy a saved password')).resolves.toBe(false)

  dialog.resolve(0)
  await expect(first).resolves.toBe(true)
  expect(mocks.password).toHaveBeenCalledTimes(1)
})

it('refuses when Hello is busy, its check fails, or the addon does not load', async () => {
  const expectRefused = async (): Promise<void> => {
    await expect(reauth.browserPasswordReauthMethod()).resolves.toBe('windows-hello-unavailable')
    await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)
  }
  mocks.availability.mockResolvedValue(4)
  await expectRefused()
  mocks.availability.mockRejectedValue(new Error('CheckAvailabilityAsync failed'))
  await expectRefused()
  mocks.security.mockResolvedValue({ error: 'missing addon' })
  await expectRefused()
})

it('keeps Touch ID on macOS and no check on Linux', async () => {
  setPlatform('linux')
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(true)

  setPlatform('darwin')
  mocks.canPromptTouchID.mockReturnValue(true)
  mocks.promptTouchID.mockRejectedValueOnce(new Error('canceled'))
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(false)
  mocks.promptTouchID.mockResolvedValueOnce()
  await expect(reauth.confirmBrowserPasswordOwner('show a saved password')).resolves.toBe(true)

  expect(mocks.promptTouchID).toHaveBeenCalledWith('show a saved password')
  expect(mocks.security).not.toHaveBeenCalled()
})
