import { afterEach, describe, expect, it } from 'vitest'
import type { TopoCloudTeamPolicy } from '../../../shared/topo-profiles/topo-cloud-team-policy'
import { createDefaultLocalTopoProfile } from '../../../shared/topo-profiles/topo-profiles'
import {
  initializeActiveTeamProfile,
  observeActiveTeamSession
} from '../../topo-profiles/cloud-auth/active-team-capabilities'
import { checkTopodPinnedVersion, type TopodUpdatePolicyFetch } from './topod-update-team-policy'

const ROOT = '/topo-topod-update-policy-test'
const NOW_MS = Date.parse('2026-12-11T12:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000

function seedTeamPolicy(teamPolicy: TopoCloudTeamPolicy | undefined): void {
  const cloud = {
    userId: 'user_1',
    cloudProfileId: 'cloud_1',
    email: 'member@example.test',
    linkedAt: 1,
    activeOrgId: 'org_1'
  }
  const profile = { ...createDefaultLocalTopoProfile(1), cloud }
  const finish = initializeActiveTeamProfile(ROOT, profile)
  finish({
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: NOW_MS + DAY_MS,
    identity: cloud,
    capabilities: {
      flags: { team_settings: true },
      ...(teamPolicy ? { teamPolicy } : {}),
      refreshedAt: NOW_MS
    }
  })
}

function releaseAgeFetch(publishedAt: string | null): TopodUpdatePolicyFetch {
  return async () =>
    publishedAt === null
      ? new Response('not found', { status: 404 })
      : new Response(JSON.stringify({ published_at: publishedAt, draft: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
}

afterEach(() => {
  const profile = createDefaultLocalTopoProfile(1)
  initializeActiveTeamProfile(ROOT, profile)(undefined)
  observeActiveTeamSession(ROOT, profile.id, undefined)
})

describe('checkTopodPinnedVersion', () => {
  it('blocks when disableUpdates is enabled', async () => {
    seedTeamPolicy({ orgIds: ['org_1'], disableUpdates: true })

    await expect(checkTopodPinnedVersion('1.4.300', 'v1.4.301')).resolves.toBe('blocked')
  })

  it('blocks an rc tag under the stable channel', async () => {
    seedTeamPolicy({ orgIds: ['org_1'], updateChannel: 'stable' })

    await expect(checkTopodPinnedVersion('1.4.300', 'v1.4.301-rc.1')).resolves.toBe('blocked')
  })

  it('delays a fresh tag inside the team delay window and allows it once past the delay', async () => {
    seedTeamPolicy({ orgIds: ['org_1'], updateChannel: 'stable', updateDelayDays: 7 })
    const twoDaysAgo = new Date(NOW_MS - 2 * DAY_MS).toISOString()
    const eightDaysAgo = new Date(NOW_MS - 8 * DAY_MS).toISOString()

    await expect(
      checkTopodPinnedVersion('1.4.300', 'v1.4.301', {
        fetch: releaseAgeFetch(twoDaysAgo),
        now: () => NOW_MS
      })
    ).resolves.toEqual({
      delayed: {
        version: '1.4.301',
        releasedAt: twoDaysAgo,
        availableAt: new Date(Date.parse(twoDaysAgo) + 7 * DAY_MS).toISOString(),
        delayDays: 7
      }
    })

    await expect(
      checkTopodPinnedVersion('1.4.300', 'v1.4.301', {
        fetch: releaseAgeFetch(eightDaysAgo),
        now: () => NOW_MS
      })
    ).resolves.toBe('allow')

    await expect(
      checkTopodPinnedVersion('1.4.300', 'v1.4.301', {
        fetch: releaseAgeFetch(null),
        now: () => NOW_MS
      })
    ).resolves.toBe('age-unknown')
  })
})
