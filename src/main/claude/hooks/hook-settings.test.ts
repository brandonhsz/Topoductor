import { win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type {
  HookCommandConfig,
  HooksConfig
} from '../../agent-hooks/installation/configuration/hook-config-schema'
import { getManagedEventHook, getPosixManagedEventHook } from './claude-managed-event-hook'
import { getClaudeManagedHookPlan } from './claude-managed-hook-events'
import {
  applyManagedHooks,
  CLAUDE_HOOK_SETTINGS,
  getWindowsManagedLifecycleHook as launcher,
  OPENCLAUDE_HOOK_SETTINGS,
  removeManagedHooks,
  type ClaudeCompatibleHookSettings
} from './hook-settings'

const hostPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const plan = getClaudeManagedHookPlan('2.1.139')
const QWEN_SETTINGS: ClaudeCompatibleHookSettings = {
  configDirName: '.qwen',
  scriptBaseName: 'qwen-code-hook',
  usesWindowsCompatLauncher: true,
  windowsHookShell: 'powershell'
}
const PROFILES = [
  'C:\\Users\\dev',
  'C:\\Users\\Jane Doe',
  'C:\\Users\\Jane & Doe',
  'C:\\Users\\José'
]
// Every Windows form Topo writes: exec form, Claude before exec form, no exe, PowerShell shell.
const FORMS = [
  { name: 'exec form', settings: CLAUDE_HOOK_SETTINGS, exe: true, execForm: true },
  { name: 'pre-exec-form Claude', settings: CLAUDE_HOOK_SETTINGS, exe: true, execForm: false },
  { name: 'missing exe', settings: CLAUDE_HOOK_SETTINGS, exe: false, execForm: true },
  { name: 'Qwen PowerShell', settings: QWEN_SETTINGS, exe: false, execForm: false }
]

describe('Windows Claude-compatible hook ownership', () => {
  beforeEach(() => Object.defineProperty(process, 'platform', { value: 'win32' }))
  afterEach(() => hostPlatform && Object.defineProperty(process, 'platform', hostPlatform))

  it.each(FORMS.flatMap((form) => PROFILES.map((profile) => ({ ...form, profile }))))(
    'keeps one Topo entry per event across installs and removes it: $name, $profile',
    ({ settings, exe, execForm, profile }) => {
      const agentHooks = win32.join(profile, '.topo', 'agent-hooks')
      const scriptFileName = `${settings.scriptBaseName}.cmd`
      const scriptPath = win32.join(agentHooks, scriptFileName)
      const exePath = win32.join(agentHooks, 'topo-agent-hook.exe')
      const hookFor = (eventName: string): HookCommandConfig =>
        getManagedEventHook(eventName, scriptPath, settings, exe ? exePath : null, { execForm })
      const install = (config: HooksConfig): HooksConfig =>
        applyManagedHooks(config, hookFor, scriptFileName, plan, () => launcher(scriptPath))
      // Topo never writes these invocations of its exe, so they stay with the user.
      const userHooks: HookCommandConfig[] = [
        { type: 'command', command: exePath, args: ['claude', scriptPath, '--log'] },
        { type: 'command', command: exePath, args: ['codex', scriptPath] },
        { type: 'command', command: exePath, args: ['claude', win32.join(profile, 'mine.cmd')] }
      ]
      const userDefinitions = userHooks.map((hook) => ({ hooks: [hook] }))
      // Earlier builds left one copy per install.
      const piled = { hooks: [hookFor('PostToolUse')] }

      const installed = install(
        install(install({ hooks: { PostToolUse: [...userDefinitions, piled, piled] } }))
      )

      for (const { eventName } of plan.install) {
        const hooks = installed.hooks?.[eventName]?.flatMap((definition) => definition.hooks ?? [])
        const user = eventName === 'PostToolUse' ? userHooks : []
        expect(hooks).toEqual([...user, expect.objectContaining(hookFor(eventName))])
      }
      expect(removeManagedHooks(installed, scriptFileName).config.hooks).toEqual({
        PostToolUse: userDefinitions
      })
    }
  )
})

describe('Windows Claude PermissionRequest answers', () => {
  beforeEach(() => Object.defineProperty(process, 'platform', { value: 'win32' }))
  afterEach(() => hostPlatform && Object.defineProperty(process, 'platform', hostPlatform))

  const agentHooks = 'C:\\Users\\dev\\.topo\\agent-hooks'
  const exePath = win32.join(agentHooks, 'topo-agent-hook.exe')
  const scriptPath = win32.join(agentHooks, 'claude-hook.cmd')
  const hookFor = (eventName: string, exe: string | null = exePath): HookCommandConfig =>
    getManagedEventHook(eventName, scriptPath, CLAUDE_HOOK_SETTINGS, exe, { execForm: true })

  it('outlasts the hold only for the entry that can wait for an answer', () => {
    expect(hookFor('PermissionRequest').timeout).toBe(130)
    expect(hookFor('PermissionRequest', null).timeout).toBe(10)
    expect(hookFor('PreToolUse').timeout).toBe(10)
  })

  it('never registers a waiting launcher as async, whose answer Claude would ignore', () => {
    const optedIn = { hooks: [{ ...hookFor('PermissionRequest'), async: true }] }
    const install = (config: HooksConfig): HooksConfig =>
      applyManagedHooks(
        config,
        (event) => hookFor(event),
        'claude-hook.cmd',
        plan,
        () => launcher(scriptPath)
      )

    const installed = install(install({ hooks: { PermissionRequest: [optedIn] } }))

    const hooks = installed.hooks?.PermissionRequest?.flatMap((d) => d.hooks ?? [])
    expect(hooks).toEqual([expect.objectContaining({ async: true, timeout: 10 })])
    expect(JSON.stringify(hooks)).not.toContain('topo-agent-hook.exe')
  })
})

describe('POSIX Claude-compatible async PermissionRequest ownership', () => {
  beforeEach(() => Object.defineProperty(process, 'platform', { value: 'linux' }))
  afterEach(() => hostPlatform && Object.defineProperty(process, 'platform', hostPlatform))

  it.each(
    [CLAUDE_HOOK_SETTINGS, OPENCLAUDE_HOOK_SETTINGS, QWEN_SETTINGS].flatMap((settings) =>
      [true, false].map((remote) => ({ settings, remote }))
    )
  )(
    'keeps the async opt-in in one entry and removes it: $settings.scriptBaseName, remote=$remote',
    ({ settings, remote }) => {
      const scriptFileName = `${settings.scriptBaseName}.sh`
      const scriptPath = `/home/dev/.topo/agent-hooks/${scriptFileName}`
      const hookFor = (eventName: string): HookCommandConfig =>
        remote
          ? getPosixManagedEventHook(eventName, scriptPath)
          : getManagedEventHook(eventName, scriptPath, settings)
      const install = (config: HooksConfig): HooksConfig =>
        applyManagedHooks(config, hookFor, scriptFileName, plan, null)
      const userDefinition = {
        hooks: [{ type: 'command' as const, command: '/home/dev/bin/guard.sh' }]
      }
      const optedIn = { hooks: [{ ...hookFor('PermissionRequest'), async: true }] }

      const installed = install(
        install({ hooks: { PermissionRequest: [userDefinition, optedIn] } })
      )

      const hooks = installed.hooks?.PermissionRequest?.flatMap((d) => d.hooks ?? [])
      expect(hooks).toEqual([
        userDefinition.hooks[0],
        expect.objectContaining({
          command: expect.stringMatching(/^export TOPO_HOOK_ASYNC=1; /),
          async: true,
          timeout: 10
        })
      ])
      expect(removeManagedHooks(installed, scriptFileName).config.hooks).toEqual({
        PermissionRequest: [userDefinition]
      })
    }
  )
})
