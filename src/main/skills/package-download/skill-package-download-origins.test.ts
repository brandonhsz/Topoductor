import { afterEach, describe, expect, it, vi } from 'vitest'
import { skillPackageDownloadOrigins } from './skill-package-download-origins'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('skillPackageDownloadOrigins', () => {
  it('downloads from Topo Cloud in a packaged build', () => {
    vi.stubEnv('TOPO_SKILL_PACKAGE_DOWNLOAD_ORIGINS', 'http://127.0.0.1:9000')
    expect(skillPackageDownloadOrigins(false)).toEqual(['https://topo-cloud.vercel.app'])
  })

  it('adds the configured test origins in a dev build', () => {
    vi.stubEnv('TOPO_SKILL_PACKAGE_DOWNLOAD_ORIGINS', 'http://127.0.0.1:9000')
    vi.stubEnv('TOPO_CLOUD_API_URL', '')
    expect(skillPackageDownloadOrigins(true)).toEqual([
      'https://topo-cloud.vercel.app',
      'http://127.0.0.1:9000'
    ])
  })
})
