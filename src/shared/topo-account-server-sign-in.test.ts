import { describe, expect, it } from 'vitest'
import { isTopoCloudSignInPage, topoCloudSignInPagePrefix } from './topo-account-server-sign-in'

describe('isTopoCloudSignInPage', () => {
  it('accepts only Topo Cloud pages when no self-hosted cloud is baked in', () => {
    expect(isTopoCloudSignInPage('https://topo-cloud.vercel.app/server-sign-in', null)).toBe(true)
    expect(isTopoCloudSignInPage('https://topo-cloud.vercel.app.evil.test/', null)).toBe(false)
    expect(isTopoCloudSignInPage('https://cloud.example.test/server-sign-in', null)).toBe(false)
  })

  it('accepts only the baked self-hosted cloud when one is set', () => {
    const baked = 'https://cloud.example.test/'
    expect(topoCloudSignInPagePrefix(baked)).toBe('https://cloud.example.test/')
    expect(isTopoCloudSignInPage('https://cloud.example.test/server-sign-in', baked)).toBe(true)
    expect(isTopoCloudSignInPage('https://cloud.example.test.evil.test/', baked)).toBe(false)
    expect(isTopoCloudSignInPage('https://topo-cloud.vercel.app/server-sign-in', baked)).toBe(false)
  })

  it('falls back to Topo Cloud for a baked value that is not an https origin', () => {
    for (const baked of ['http://cloud.example.test', 'https://cloud.example.test/path', '']) {
      expect(topoCloudSignInPagePrefix(baked)).toBe('https://topo-cloud.vercel.app/')
    }
  })
})
