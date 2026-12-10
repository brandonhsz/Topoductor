import { describe, expect, it } from 'vitest'
import { resolveArtifactCloudApiUrl } from './artifact-cloud-config'

describe('resolveArtifactCloudApiUrl', () => {
  it('shares through Topo Cloud by default', () => {
    expect(resolveArtifactCloudApiUrl(undefined, {}, true)).toBe('https://topo-cloud.vercel.app')
  })

  it('follows a self-hosted Topo Cloud and allows loopback only unpackaged', () => {
    const env = { TOPO_CLOUD_API_URL: 'http://127.0.0.1:3000' }
    expect(resolveArtifactCloudApiUrl(undefined, env, false)).toBe('http://127.0.0.1:3000')
    expect(() => resolveArtifactCloudApiUrl('http://localhost:4000', {}, true)).toThrow('HTTPS')
  })

  it('refuses Orca and other hosts', () => {
    expect(() => resolveArtifactCloudApiUrl('https://share.onorca.dev', {}, true)).toThrow(
      'Topo Cloud'
    )
  })
})
