import type * as NodeFs from 'node:fs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ runProcess: vi.fn() }))
vi.mock('electron', () => ({ app: { isPackaged: true } }))
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof NodeFs>()),
  existsSync: () => true
}))
vi.mock('@topo/process-host', () => ({ runProcess: mocks.runProcess }))
vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ isPackaged: () => true })
}))
vi.mock('../cli/packaged-assets/bundled-cli-launcher-path', () => ({
  getBundledLauncherPath: () => 'C:\\Topo\\resources\\bin\\topo.exe'
}))

import { prepareWindowsAdministratorRestart } from '../startup/quit/windows-administrator-restart'
import { getWindowsAdministratorStatus } from './windows-administrator-status'

/** The launcher ignores an option it does not know, so a mismatch fails silently at run time. */
function launcherOption(source: string): string | undefined {
  const path = join(import.meta.dirname, '../../../native/windows-cli-launcher/src', source)
  return /OsStr::new\("(--[a-z-]+)"\)/.exec(readFileSync(path, 'utf8'))?.[1]
}

beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
})

afterEach(() => {
  vi.restoreAllMocks()
})

it('asks for the administrator status with the option topo.exe answers', async () => {
  mocks.runProcess.mockResolvedValue({ code: 0, timedOut: false, stdout: 'true\r\n' })

  await expect(getWindowsAdministratorStatus()).resolves.toBe(true)
  expect(mocks.runProcess).toHaveBeenCalledWith(
    expect.objectContaining({ args: [launcherOption('administrator_status.rs')] })
  )
})

it('restarts with the option topo-administrator-restart.exe answers', () => {
  const { args, execPath } = prepareWindowsAdministratorRestart()

  expect(execPath).toBe('C:\\Topo\\resources\\bin\\topo-administrator-restart.exe')
  expect(args?.[0]).toBe(launcherOption('administrator_restart.rs'))
})
