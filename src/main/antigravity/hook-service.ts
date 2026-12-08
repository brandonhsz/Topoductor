import { readFile } from 'node:fs/promises'
import type { SFTPWrapper } from 'ssh2'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { readHooksJson } from '../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeHooksJsonAsync } from '../agent-hooks/installation/configuration/hooks-json-write-async'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import type { HookDefinition } from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  readHooksJsonRemote,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { shouldRepairOrphanedWindowsHookCommand } from '../agent-hooks/installation/commands/windows-guarded-cmd-hook-command'
import { WINDOWS_ANTIGRAVITY_JSON_POST_SCRIPT } from './windows-hook-json-post'
import {
  restoreManagedScript,
  refreshManagedScriptIfPresent,
  scriptStillExists
} from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { ANTIGRAVITY_EVENTS, type AntigravityEvent } from './hook-events'
import {
  getAntigravityHookConfigPath,
  getAntigravityManagedCommand,
  getAntigravityManagedScriptPath,
  getAntigravityPosixManagedCommand,
  getAntigravityWindowsWrapperScriptPath
} from './hook-command'
import { getManagedScript, getWindowsWrapperScript } from './hook-script'
import {
  buildInstalledConfig,
  bundleHasStaleManagedCommand,
  createAntigravityManagedCommandMatcher,
  getBundle,
  hasManagedCommand,
  removeInstalledConfig
} from './hooks-json-bundle'
import { refreshAntigravityHookEntries } from './hook-entry-refresh'

export class AntigravityHookService {
  private getWindowsRuntimePath = (): string => process.execPath

  setWindowsRuntimePathProvider(provider: () => string): void {
    this.getWindowsRuntimePath = provider
  }

  async refreshManagedScripts(): Promise<void> {
    const corePresent =
      process.platform !== 'win32' || (await scriptStillExists(getAntigravityManagedScriptPath()))
    if (corePresent) {
      const runtimePath = process.platform === 'win32' ? this.getWindowsRuntimePath() : undefined
      if (process.platform === 'win32') {
        await restoreManagedScript(
          getSharedManagedScriptPath('antigravity-hook-post.cjs'),
          WINDOWS_ANTIGRAVITY_JSON_POST_SCRIPT
        )
        for (const event of ANTIGRAVITY_EVENTS) {
          await refreshManagedScriptIfPresent(
            getAntigravityWindowsWrapperScriptPath(event),
            getWindowsWrapperScript(event.eventName)
          )
        }
      }
      await refreshManagedScriptIfPresent(
        getAntigravityManagedScriptPath(),
        getManagedScript('local', runtimePath)
      )
    }
    const configPath = getAntigravityHookConfigPath()
    const raw = await readFile(configPath, 'utf8').catch(() => null)
    if (raw === null) {
      return
    }
    const availableEvents = new Set<AntigravityEvent>()
    if (corePresent) {
      for (const event of ANTIGRAVITY_EVENTS) {
        if (
          process.platform !== 'win32' ||
          (await scriptStillExists(getAntigravityWindowsWrapperScriptPath(event)))
        ) {
          availableEvents.add(event)
        }
      }
    }
    const serialized = refreshAntigravityHookEntries(raw, (event, existingCommand) => {
      // Orphaned unguarded Windows entries are upgraded in place even after the scripts are gone.
      const repair =
        process.platform === 'win32' && shouldRepairOrphanedWindowsHookCommand(existingCommand)
      return availableEvents.has(event) || repair
        ? getAntigravityManagedCommand(getAntigravityManagedScriptPath(), event)
        : undefined
    })
    if (serialized !== raw) {
      await writeHooksJsonAsync(configPath, {}, { serialized, expectedRaw: raw })
    }
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getAntigravityHookConfigPath()
    const scriptPath = getAntigravityManagedScriptPath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'antigravity',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Antigravity hooks.json'
      }
    }

    const bundle = getBundle(config)
    const isManagedCommand = createAntigravityManagedCommandMatcher()
    const currentCommands = new Set(
      ANTIGRAVITY_EVENTS.map((event) => getAntigravityManagedCommand(scriptPath, event))
    )
    const staleManagedPresent = bundleHasStaleManagedCommand(
      bundle,
      isManagedCommand,
      currentCommands
    )
    const missing: string[] = []
    let presentCount = 0
    for (const event of ANTIGRAVITY_EVENTS) {
      const definitions = Array.isArray(bundle[event.eventName])
        ? (bundle[event.eventName] as HookDefinition[])
        : []
      if (hasManagedCommand(definitions, getAntigravityManagedCommand(scriptPath, event))) {
        presentCount += 1
      } else {
        missing.push(event.eventName)
      }
    }

    const managedHooksPresent = presentCount > 0 || staleManagedPresent
    let state: AgentHookInstallState
    let detail: string | null
    if (missing.length === 0 && !staleManagedPresent) {
      state = 'installed'
      detail = null
    } else if (presentCount === 0 && !staleManagedPresent) {
      state = 'not_installed'
      detail = null
    } else {
      state = 'partial'
      detail =
        missing.length > 0
          ? `Managed hook missing for events: ${missing.join(', ')}`
          : 'Stale managed hook entries need cleanup'
    }
    return { agent: 'antigravity', state, configPath, managedHooksPresent, detail }
  }

  install(): AgentHookInstallStatus {
    const configPath = getAntigravityHookConfigPath()
    const scriptPath = getAntigravityManagedScriptPath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'antigravity',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Antigravity hooks.json'
      }
    }

    buildInstalledConfig(
      config,
      (event) => getAntigravityManagedCommand(scriptPath, event),
      createAntigravityManagedCommandMatcher()
    )
    const runtimePath = process.platform === 'win32' ? this.getWindowsRuntimePath() : undefined
    if (process.platform === 'win32') {
      writeManagedScript(
        getSharedManagedScriptPath('antigravity-hook-post.cjs'),
        WINDOWS_ANTIGRAVITY_JSON_POST_SCRIPT
      )
    }
    writeManagedScript(scriptPath, getManagedScript('local', runtimePath))
    if (process.platform === 'win32') {
      // Event wrappers avoid nested quoting in cmd.exe hook commands.
      for (const event of ANTIGRAVITY_EVENTS) {
        writeManagedScript(
          getAntigravityWindowsWrapperScriptPath(event),
          getWindowsWrapperScript(event.eventName)
        )
      }
    }
    writeHooksJson(configPath, config)
    return this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const home = remoteHome.replace(/\/$/, '')
    const remoteConfigPath = `${home}/.gemini/config/hooks.json`
    const remoteScriptPath = `${home}/.topo/agent-hooks/antigravity-hook.sh`
    try {
      const config = await readHooksJsonRemote(sftp, remoteConfigPath)
      if (!config) {
        return {
          agent: 'antigravity',
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: 'Could not parse remote Antigravity hooks.json'
        }
      }

      buildInstalledConfig(
        config,
        (event) => getAntigravityPosixManagedCommand(remoteScriptPath, event),
        createAntigravityManagedCommandMatcher()
      )
      await writeManagedScriptRemote(sftp, remoteScriptPath, getManagedScript('posix'))
      await writeHooksJsonRemote(sftp, remoteConfigPath, config)

      return {
        agent: 'antigravity',
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return {
        agent: 'antigravity',
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getAntigravityHookConfigPath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'antigravity',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Antigravity hooks.json'
      }
    }

    removeInstalledConfig(config)
    writeHooksJson(configPath, config)
    return this.getStatus()
  }
}

export const antigravityHookService = new AntigravityHookService()
