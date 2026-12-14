import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { topodTemplateMacEntitlements } = require('./packaged-topod-template.cjs')

const ENTITLEMENTS = '/repo/resources/build/entitlements.mac.plist'
const TEMPLATE_DIR = join('/app/Contents/Resources', 'topod-template')

describe('topodTemplateMacEntitlements', () => {
  it('gives the topod server binary the app entitlements', () => {
    const topod = join(TEMPLATE_DIR, 'targets', 'darwin-arm64', 'topod')
    expect(topodTemplateMacEntitlements(topod, ENTITLEMENTS)).toBe(ENTITLEMENTS)
  })

  it('signs other template binaries with default entitlements', () => {
    for (const path of [
      join('/app/Contents/Resources', 'ripgrep', 'darwin-arm64', 'rg'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'topod-browser'),
      join(TEMPLATE_DIR, 'targets', 'darwin-x64', 'topod.node'),
      join(TEMPLATE_DIR, 'topod', 'addon.node')
    ]) {
      expect(topodTemplateMacEntitlements(path, ENTITLEMENTS)).toBeUndefined()
    }
  })
})
