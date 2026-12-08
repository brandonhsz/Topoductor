import { describe, expect, it } from 'vitest'
import type { TopoProfileCloudSummary } from '../../../../shared/topo-profiles/topo-profiles'
import { appRailAccount } from './AppRailAccountMenu'

const CLOUD: TopoProfileCloudSummary = {
  cloudProfileId: 'c1',
  userId: 'u1',
  email: 'alex@example.com',
  displayName: 'Alex Chen',
  linkedAt: 1
}

describe('appRailAccount', () => {
  it('prefers the display name, then the email, then the fallback', () => {
    expect(appRailAccount(CLOUD, 'Topo account')).toEqual({
      name: 'Alex Chen',
      email: 'alex@example.com',
      initial: 'A'
    })
    expect(appRailAccount({ ...CLOUD, displayName: '  ' }, 'Topo account').name).toBe(
      'alex@example.com'
    )
    expect(appRailAccount(undefined, 'Topo account')).toEqual({
      name: 'Topo account',
      email: undefined,
      initial: 'T'
    })
  })
})
