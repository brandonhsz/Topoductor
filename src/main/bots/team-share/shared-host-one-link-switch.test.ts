import { expect, it } from 'vitest'
import { createDefaultLocalTopoProfile } from '../../../shared/topo-profiles/topo-profiles'
import { initializeActiveTeamProfile } from '../../topo-profiles/cloud-auth/active-team-capabilities'
import { TopoRuntimeService } from '../../runtime/topo-runtime'
import { onSharedHostOneLinkTurnedOff, sharedHostOneLinkOn } from './shared-host-one-link-switch'

const cloud = {
  userId: 'user_a',
  cloudProfileId: 'cloud_a',
  email: 'a@example.test',
  linkedAt: 1
}

function signedInWith(flags: Record<string, boolean>): void {
  const profile = { ...createDefaultLocalTopoProfile(1), cloud }
  initializeActiveTeamProfile(
    '/topo-one-link',
    profile
  )({
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: 2,
    identity: cloud,
    capabilities: { flags, refreshedAt: 1 }
  })
}

it('is off, and this computer lists no lanes, until Topo Cloud says on', () => {
  const runtime = new TopoRuntimeService()
  const now = () => ({
    on: sharedHostOneLinkOn(),
    listed: runtime.getStatus().capabilities?.includes('relay.link-lanes.v1')
  })
  expect(now()).toEqual({ on: false, listed: false })
  signedInWith({})
  expect(now()).toEqual({ on: false, listed: false })
  signedInWith({ 'bots.sharedHostOneLink': true })
  expect(now()).toEqual({ on: true, listed: true })
  signedInWith({ 'bots.sharedHostOneLink': false })
  expect(now()).toEqual({ on: false, listed: false })
})

it('says when it turns off, once, until nothing follows it', async () => {
  signedInWith({ 'bots.sharedHostOneLink': true })
  let turnedOff = 0
  const stop = onSharedHostOneLinkTurnedOff(() => void (turnedOff += 1))
  const says = async (on: boolean) => {
    signedInWith({ 'bots.sharedHostOneLink': on })
    await Promise.resolve()
    return turnedOff
  }
  expect(await says(true)).toBe(0)
  expect(await says(false)).toBe(1)
  expect(await says(false)).toBe(1)
  expect(await says(true)).toBe(1)
  stop()
  expect(await says(false)).toBe(1)
})
