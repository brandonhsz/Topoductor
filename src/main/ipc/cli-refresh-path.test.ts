import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment
} from '#shared/app-lifecycle/app-environment'
import { _resetHydrateShellPathCache } from '../shell-environment/hydrate-shell-path'
import type { IpcHandleListener } from './lazy-ipc-group'
import { registerCliHandlers } from './cli'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

// Only POSIX shells support this executable login-shell probe and symlinked Linux package layout.
it.skipIf(process.platform === 'win32')(
  're-probes the Linux login shell PATH only when cli:getInstallStatus requests a refresh',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'topo-cli-refresh-path-'))
    const resourcesPath = join(root, 'opt', 'Topo', 'resources')
    const launcher = join(resourcesPath, 'bin', 'topo-ide')
    const usrBin = join(root, 'usr', 'bin')
    const packageLink = join(usrBin, 'topo-ide')
    const shadowBin = join(root, 'shadow')
    const pathFile = join(root, 'login-path')
    const fakeShell = join(root, 'fake-shell.sh')
    const originalPlatform = process.platform
    const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    const previousAppEnv = hasAppEnvironment() ? getAppEnvironment() : null
    const savedEnv = {
      APPIMAGE: process.env.APPIMAGE,
      HOME: process.env.HOME,
      TOPO_CLI_INSTALL_PATH: process.env.TOPO_CLI_INSTALL_PATH,
      TOPO_TEST_LOGIN_PATH_FILE: process.env.TOPO_TEST_LOGIN_PATH_FILE,
      PATH: process.env.PATH,
      SHELL: process.env.SHELL
    }
    try {
      mkdirSync(join(resourcesPath, 'bin'), { recursive: true })
      mkdirSync(usrBin, { recursive: true })
      mkdirSync(shadowBin, { recursive: true })
      writeFileSync(launcher, '#!/bin/sh\n', { mode: 0o755 })
      symlinkSync(launcher, packageLink)
      writeFileSync(join(shadowBin, 'topo-ide'), '#!/bin/sh\n', { mode: 0o755 })
      writeFileSync(
        fakeShell,
        [
          '#!/bin/sh',
          'IFS= read -r p < "$TOPO_TEST_LOGIN_PATH_FILE"',
          'printf "%s%s%s" __TOPO_SHELL_PATH__ "$p" __TOPO_SHELL_PATH__',
          ''
        ].join('\n'),
        { mode: 0o755 }
      )
      writeFileSync(pathFile, `${usrBin}\n`)

      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      Object.defineProperty(process, 'resourcesPath', { value: resourcesPath, configurable: true })
      delete process.env.APPIMAGE
      delete process.env.TOPO_CLI_INSTALL_PATH
      process.env.HOME = join(root, 'home')
      process.env.TOPO_TEST_LOGIN_PATH_FILE = pathFile
      process.env.SHELL = fakeShell
      setAppEnvironment({
        getPath: () => join(root, 'userData'),
        getAppPath: () => root,
        getVersion: () => '0.0.0',
        isPackaged: () => true,
        onWillQuit: () => {},
        exit: () => {},
        getAppMetrics: () => []
      })
      _resetHydrateShellPathCache()

      const handlers = new Map<string, IpcHandleListener>()
      registerCliHandlers({ handle: (ch, fn) => void handlers.set(ch, fn) })
      const getInstallStatus = handlers.get('cli:getInstallStatus')
      if (!getInstallStatus) {
        throw new Error('cli:getInstallStatus handler was not registered')
      }
      const getStatus = (args?: { refreshShellPath?: boolean }) =>
        Reflect.apply(getInstallStatus, undefined, [null, args])

      expect(await getStatus()).toMatchObject({
        state: 'not_installed',
        packagedCommandPath: packageLink
      })

      // Another `topo-ide` now shadows the package link: passive reads stay cached,
      // while an explicit Refresh re-probes the login shell and unblocks registration.
      writeFileSync(pathFile, `${shadowBin}:${usrBin}\n`)
      expect(await getStatus()).toMatchObject({
        state: 'not_installed',
        packagedCommandPath: packageLink
      })
      const shadowed = await getStatus({ refreshShellPath: true })
      expect(shadowed).toMatchObject({ state: 'not_installed' })
      expect(shadowed).not.toHaveProperty('packagedCommandPath')

      // Correcting PATH order back to put the package first is picked up on Refresh too.
      writeFileSync(pathFile, `${usrBin}:${shadowBin}\n`)
      expect(await getStatus({ refreshShellPath: true })).toMatchObject({
        state: 'not_installed',
        packagedCommandPath: packageLink
      })
      expect(await getStatus()).toMatchObject({
        state: 'not_installed',
        packagedCommandPath: packageLink
      })
    } finally {
      _resetHydrateShellPathCache()
      if (previousAppEnv) {
        setAppEnvironment(previousAppEnv)
      }
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      if (originalResourcesPath) {
        Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
      } else {
        Reflect.deleteProperty(process, 'resourcesPath')
      }
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) {
          delete process.env[key]
        } else {
          process.env[key] = value
        }
      }
      await rm(root, { recursive: true, force: true })
    }
  }
)
