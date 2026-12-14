import { describe, expect, it } from 'vitest'
import { pluginPanelContributionSchema } from './plugin-panel-contribution'
import { parsePluginManifest } from '../manifest/plugin-manifest'

const panel = { id: 'board', title: 'Board' }

function manifest(engine: string, panelFields: Record<string, unknown>) {
  return {
    manifestVersion: 2,
    execution: 'sandboxed-ui',
    id: 'board',
    publisher: 'acme',
    name: 'Board',
    version: '1.0.0',
    engines: { orca: engine },
    pluginApi: 1,
    contributes: { panels: [{ ...panel, entry: 'panel.js', ...panelFields }] }
  }
}

describe('panel sidebarEntry', () => {
  it('is read from the release that lists panels in the left sidebar', () => {
    expect(parsePluginManifest(manifest('>=1.4.273', { sidebarEntry: true })).ok).toBe(false)
    expect(parsePluginManifest(manifest('>=1.4.274', { sidebarEntry: true })).ok).toBe(true)
  })

  it('takes only a boolean', () => {
    expect(
      pluginPanelContributionSchema.safeParse({ ...panel, entry: 'panel.js', sidebarEntry: 'left' })
        .success
    ).toBe(false)
  })
})
