import type {
  CloudAccount,
  CloudProviderId,
  CloudProviderInfo,
  CloudTokenInspection,
  CloudTokenScope
} from '../../shared/cloud-accounts/cloud-account-types'

export type CloudFetch = (
  url: string,
  init: { headers: Record<string, string> }
) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

export class CloudTokenRejectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CloudTokenRejectedError'
  }
}

export type CloudProviderAdapter = CloudProviderInfo & {
  inspect: (token: string, fetchFn: CloudFetch) => Promise<CloudTokenInspection>
  env: (account: Pick<CloudAccount, 'scopeId'>, token: string) => Record<string, string>
}

const REQUEST_TIMEOUT_MS = 10_000

async function getJson(
  fetchFn: CloudFetch,
  url: string,
  token: string
): Promise<{ status: number; ok: boolean; body: unknown }> {
  const response = await Promise.race([
    fetchFn(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }),
    new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error('The provider did not answer in time.')),
        REQUEST_TIMEOUT_MS
      )
      timer.unref?.()
    })
  ])
  const body = await response.json().catch(() => null)
  return { status: response.status, ok: response.ok, body }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function epochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Vercel answers in ms; anything below 1e12 is seconds.
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

const vercel: CloudProviderAdapter = {
  id: 'vercel',
  label: 'Vercel',
  envNames: ['VERCEL_TOKEN'],
  tokenUrl: 'https://vercel.com/account/settings/tokens',
  inspect: async (token, fetchFn) => {
    const user = await getJson(fetchFn, 'https://api.vercel.com/v2/user', token)
    if (user.status === 401 || user.status === 403) {
      throw new CloudTokenRejectedError('Vercel rejected this token.')
    }
    if (!user.ok) {
      throw new Error(`Vercel answered ${user.status}.`)
    }
    const profile = record(record(user.body).user)
    const username = text(profile.username) ?? text(profile.name) ?? 'Vercel'
    const scopes: CloudTokenScope[] = []
    const userId = text(profile.id)
    if (userId) {
      scopes.push({ id: userId, name: username, kind: 'personal' })
    }
    const teams = await getJson(fetchFn, 'https://api.vercel.com/v2/teams?limit=100', token)
    if (teams.ok) {
      const list = record(teams.body).teams
      for (const team of Array.isArray(list) ? list : []) {
        const entry = record(team)
        const id = text(entry.id)
        if (id) {
          scopes.push({ id, name: text(entry.name) ?? text(entry.slug) ?? id, kind: 'team' })
        }
      }
    }
    const current = await getJson(fetchFn, 'https://api.vercel.com/v5/user/tokens/current', token)
    const expiresAt = current.ok ? epochMs(record(record(current.body).token).expiresAt) : null
    return { identity: username, scopes, expiresAt }
  },
  // VERCEL_ORG_ID only works alongside VERCEL_PROJECT_ID; the team comes from .vercel/project.json.
  env: (_account, token) => ({ VERCEL_TOKEN: token })
}

const cloudflare: CloudProviderAdapter = {
  id: 'cloudflare',
  label: 'Cloudflare',
  envNames: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
  tokenUrl: 'https://dash.cloudflare.com/profile/api-tokens',
  inspect: async (token, fetchFn) => {
    const accounts = await getJson(
      fetchFn,
      'https://api.cloudflare.com/client/v4/accounts?per_page=50',
      token
    )
    if (accounts.status === 401 || accounts.status === 403) {
      throw new CloudTokenRejectedError('Cloudflare rejected this token.')
    }
    if (!accounts.ok) {
      throw new Error(`Cloudflare answered ${accounts.status}.`)
    }
    const list = record(accounts.body).result
    const scopes: CloudTokenScope[] = []
    for (const account of Array.isArray(list) ? list : []) {
      const entry = record(account)
      const id = text(entry.id)
      if (id) {
        scopes.push({ id, name: text(entry.name) ?? id, kind: 'account' })
      }
    }
    if (scopes.length === 0) {
      throw new CloudTokenRejectedError('This Cloudflare token cannot see any account.')
    }
    // User tokens verify here; account-owned tokens don't, and then carry no expiry we can read.
    const verify = await getJson(
      fetchFn,
      'https://api.cloudflare.com/client/v4/user/tokens/verify',
      token
    )
    const result = record(record(verify.body).result)
    if (verify.ok && text(result.status) && result.status !== 'active') {
      throw new CloudTokenRejectedError(`This Cloudflare token is ${String(result.status)}.`)
    }
    return {
      identity: scopes[0].name,
      scopes,
      expiresAt: verify.ok ? epochMs(result.expires_on) : null
    }
  },
  env: (account, token) => ({
    CLOUDFLARE_API_TOKEN: token,
    CLOUDFLARE_ACCOUNT_ID: account.scopeId
  })
}

export const CLOUD_PROVIDERS: Record<CloudProviderId, CloudProviderAdapter> = {
  vercel,
  cloudflare
}

export function cloudProviderInfo(adapter: CloudProviderAdapter): CloudProviderInfo {
  return {
    id: adapter.id,
    label: adapter.label,
    envNames: adapter.envNames,
    tokenUrl: adapter.tokenUrl
  }
}
