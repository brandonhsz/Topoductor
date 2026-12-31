import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { topodTemplateCommonFilenames } from '../../remote-runtime/topod-distribution/topod-artifacts'
import { topodStandaloneTemplateCommonFilenames } from '../../remote-runtime/topod-distribution/topod-standalone-artifacts'
import { satisfiesTopoEngineRange } from '../manifest/plugin-manifest-engine-range'
import { PLUGIN_CHAT_APPS_SINCE } from '../manifest/plugin-schema-field-docs'

const { assertNotDarkBuild, darkBuildDefines } = createRequire(import.meta.url)(
  '../../../../config/dark-build-switches.cjs'
)
const example = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      '../../../cli/plugins/authoring/__fixtures__/chat-app-examples/orca-plugin.json'
    ),
    'utf8'
  )
)
const [chatApp] = example.contributes.chatApps

async function load(on: boolean) {
  vi.resetModules()
  vi.stubGlobal('TOPO_CHAT_APP_PLUGINS', on ? 'main' : 'off')
  const { parseHostPluginManifest, parsePluginManifest } =
    await import('../manifest/plugin-manifest')
  const { fingerprintPluginConsent } = await import('../approval/plugin-consent-fingerprint')
  const { pluginContributionSummarySchema } = await import('./plugin-contribution-summary')
  const { pluginHostVersion } = await import('../installation/plugin-host-version')
  const { pluginSchemaGeneratedFiles } = await import('../manifest/plugin-json-schema')
  const error = (contributes: unknown, rest: object = {}) => {
    const parsed = parseHostPluginManifest({ ...example, ...rest, contributes })
    return parsed.ok ? null : parsed.error
  }
  return {
    parseHostPluginManifest,
    parsePluginManifest,
    fingerprintPluginConsent,
    pluginContributionSummarySchema,
    pluginSchemaGeneratedFiles,
    pluginHostVersion,
    error,
    chatAppError: (change: object) => error({ chatApps: [{ ...chatApp, ...change }] })
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('chat apps switched off', () => {
  it('stays off in a released build, whatever the environment says', async () => {
    vi.resetModules()
    vi.stubGlobal('TOPO_CHAT_APP_PLUGINS', JSON.parse(darkBuildDefines({}).TOPO_CHAT_APP_PLUGINS))
    for (const value of ['1', 'main', 'true']) {
      vi.stubEnv('TOPO_CHAT_APP_PLUGINS', value)
      const { PLUGIN_CHAT_APPS_ENABLED } = await import('./plugin-chat-app-contribution')
      expect(PLUGIN_CHAT_APPS_ENABLED).toBe(false)
      vi.resetModules()
    }
    const asked = { TOPO_CHAT_APP_PLUGINS: 'main' }
    expect(() => assertNotDarkBuild([], asked)).toThrow('unset it to package a release')
  })

  it('refuses the entry as an unknown key and says why, even when empty', async () => {
    const { error, pluginContributionSummarySchema, pluginSchemaGeneratedFiles } = await load(false)
    const said =
      'contributes: unknown key "chatApps" (chat apps are a trial, and this Topo was built without it)'
    expect(error({ chatApps: [chatApp] })).toBe(said)
    expect(error({ chatApps: [] })).toBe(said)
    expect(
      pluginContributionSummarySchema.parse([
        { kind: 'chatApps', name: 'My App' },
        { kind: 'themes', name: 'Dusk' }
      ])
    ).toEqual([{ kind: 'themes', name: 'Dusk' }])
    expect(Object.values(pluginSchemaGeneratedFiles()).join('\n')).not.toMatch(/chat ?app/i)
  })

  // Whoever finds the types in a released server would build on them.
  it('leaves the types out of the server package', () => {
    const files = [
      ...topodTemplateCommonFilenames([]),
      ...topodStandaloneTemplateCommonFilenames([])
    ]
    expect(files.filter((file) => file.includes('types/orca-worker.'))).toHaveLength(2)
    expect(files.filter((file) => file.includes('types/orca-chat.'))).toEqual([])
  })

  // The fingerprint is the one Topo gave before chat apps; another one would ask everybody again.
  it('reads and approves a plugin of today as before', async () => {
    const { parseHostPluginManifest, fingerprintPluginConsent } = await load(false)
    const parsed = parseHostPluginManifest({ ...example, contributes: {} })
    expect(parsed.ok && Object.keys(parsed.manifest.contributes)).not.toContain('chatApps')
    expect(parsed.ok && fingerprintPluginConsent(parsed.manifest, 'content')).toBe(
      'sha256-X3D1LZM76VOJ6bom9TEPWBHvz0jHEgT2G8j7KI5d6oo='
    )
  })
})

describe('chat apps switched on', () => {
  it('reads the documented entry and asks for its own approval', async () => {
    const { parsePluginManifest, fingerprintPluginConsent } = await load(true)
    const parsed = parsePluginManifest(example)
    expect(parsed.ok && parsed.manifest.contributes.chatApps).toEqual([chatApp])
    const without = parsePluginManifest({ ...example, contributes: {} })
    // A development folder, whose approval does not name its files.
    expect(without.ok).toBe(true)
    expect(parsed.ok && fingerprintPluginConsent(parsed.manifest)).not.toBe(
      without.ok && fingerprintPluginConsent(without.manifest)
    )
  })

  it('refuses what it does not know instead of loading half of it', async () => {
    const { chatAppError, error } = await load(true)
    expect(chatAppError({ chatApi: 1 })).toContain(
      'targets chat app version 1, but this Topo supports only "trial-2"; update Topo'
    )
    expect(chatAppError({ chatApi: 1.5 })).toMatch(/must be "trial-2"$/)
    // As a later Topo will answer a plugin of today.
    expect(chatAppError({ chatApi: 'trial-0' })).toContain(
      'was written for the trial "trial-0" of chat apps, which this Topo does not run'
    )
    expect(error({ chatApps: [] })).toContain('must be at least 1 item')
    expect(chatAppError({ chatApi: undefined })).toContain('chatApi')
    expect(chatAppError({ color: 'blue' })).toContain('unknown key "color"')
    expect(chatAppError({ fields: [{ key: 'a', title: 'A', kind: 'number' }] })).toContain(
      'unknown key "kind"'
    )
    expect(chatAppError({ fields: [{ key: 'constructor', title: 'A' }] })).toContain('reserved')
    expect(
      chatAppError({
        fields: [
          { key: 'a', title: 'A' },
          { key: 'a', title: 'B' }
        ]
      })
    ).toContain('must not repeat a key')
    expect(error({ chatApps: [chatApp, chatApp] })).toContain('duplicate chat app id: my-app')
    expect(error({ chatApps: [chatApp] }, { execution: 'sandboxed-ui' })).toContain(
      'trusted-worker'
    )
    expect(error({ chatApps: [chatApp] }, { main: undefined })).toContain('main')
  })

  it('refuses a label nobody can see, and keeps joiners inside a word', async () => {
    const { chatAppError } = await load(true)
    for (const label of ['   ', '\n\n', '\u200d', ' \u200c ', '\u3164', '\u2800']) {
      expect(chatAppError({ name: label })).toContain('must contain visible characters')
      expect(chatAppError({ fields: [{ key: 'a', title: label }] })).toContain(
        'must contain visible characters'
      )
    }
    expect(chatAppError({ name: 'می\u200cخواهم' })).toBeNull()
  })

  it('makes an author name the first Topo that reads chat apps, in both formats', async () => {
    const { parsePluginManifest, pluginHostVersion } = await load(true)
    const { execution: _, ...rest } = example
    const format1 = { ...rest, manifestVersion: 1, pluginApi: 1, publisher: 'acme' }
    for (const manifest of [example, format1]) {
      const parsed = parsePluginManifest({ ...manifest, engines: { orca: '>=1.4.291' } })
      expect(parsed.ok ? null : parsed.error).toContain('because contributes.chatApps')
      expect(parsePluginManifest(manifest).ok).toBe(true)
    }
    // A development build carries an old number, but reads the entry.
    expect(
      satisfiesTopoEngineRange(pluginHostVersion('1.4.214'), `>=${PLUGIN_CHAT_APPS_SINCE}`)
    ).toBe(true)
  })
})
