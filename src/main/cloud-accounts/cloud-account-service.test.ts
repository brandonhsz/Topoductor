import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../credentials/project-secrets/project-secret-sealing', () => ({
  writePrivateSecretStoreFile: (target: string, contents: string) =>
    fs.writeFile(target, contents, 'utf8')
}))

import { CloudAccountService } from './cloud-account-service'
import { CloudAccountStateStore } from './cloud-account-state-store'
import type { CloudFetch } from './cloud-account-providers'
import type { CloudTokenVault } from './cloud-account-token-vault'

const VERCEL_TOKEN = 'vercel_token_avena'
const CF_TOKEN = 'cf_token_personal'

const responses: Record<string, Record<string, unknown>> = {
  [VERCEL_TOKEN]: {
    'https://api.vercel.com/v2/user': { user: { id: 'user_1', username: 'brandon' } },
    'https://api.vercel.com/v2/teams?limit=100': {
      teams: [{ id: 'team_avena', name: 'Avena Health', slug: 'avena-health' }]
    },
    'https://api.vercel.com/v5/user/tokens/current': { token: { expiresAt: null } }
  },
  [CF_TOKEN]: {
    'https://api.cloudflare.com/client/v4/accounts?per_page=50': {
      result: [{ id: 'acct_personal', name: 'Personal' }]
    },
    'https://api.cloudflare.com/client/v4/user/tokens/verify': {
      result: { status: 'active', expires_on: '2026-12-14T00:00:00Z' }
    }
  }
}

const fakeFetch: CloudFetch = async (url, init) => {
  const token = init.headers.Authorization.replace('Bearer ', '')
  const body = responses[token]?.[url]
  return { ok: body !== undefined, status: body ? 200 : 401, json: async () => body ?? {} }
}

function memoryVault(): CloudTokenVault & { tokens: Map<string, string> } {
  const tokens = new Map<string, string>()
  return {
    tokens,
    kind: () => 'keychain',
    read: async (id) => tokens.get(id) ?? null,
    write: async (id, token) => void tokens.set(id, token),
    remove: async (id) => void tokens.delete(id)
  }
}

let dir: string
let vault: ReturnType<typeof memoryVault>
let service: CloudAccountService
const NOW = Date.parse('2026-12-10T00:00:00Z')

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-accounts-'))
  vault = memoryVault()
  service = new CloudAccountService({
    store: new CloudAccountStateStore(path.join(dir, 'cloud-accounts.json')),
    vault,
    fetchFn: fakeFetch,
    homeDir: '/Users/me',
    now: () => NOW,
    readSignals: async (folder) => ({
      path: folder,
      remotes: folder.includes('avena') ? ['github.com/avena-io/panel'] : [],
      wranglerAccountIds: []
    })
  })
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

async function seed() {
  const personal = await service.saveProfile({ name: 'Personal' })
  const avena = await service.saveProfile({ name: 'Avena Health' })
  await service.addAccount({
    profileId: avena.id,
    provider: 'vercel',
    token: VERCEL_TOKEN,
    scopeId: 'team_avena'
  })
  await service.addAccount({
    profileId: personal.id,
    provider: 'cloudflare',
    token: CF_TOKEN,
    scopeId: 'acct_personal'
  })
  await service.saveRule({
    kind: 'git-remote',
    pattern: 'github.com/avena-io/*',
    profileId: avena.id
  })
  return { personal, avena }
}

const avenaRepo = { id: 'repo-avena', displayName: 'panel', path: '/Users/me/repos/avena/panel' }
const otherRepo = { id: 'repo-other', displayName: 'site', path: '/Users/me/repos/site' }

describe('CloudAccountService', () => {
  it('keeps tokens in the vault only and detects names and expiry', async () => {
    await seed()
    const overview = await service.overview([avenaRepo, otherRepo])
    expect(overview.profiles.map((profile) => profile.name)).toEqual(['Personal', 'Avena Health'])
    expect(overview.profiles[0].isDefault).toBe(true)
    const cloudflare = overview.profiles[0].accounts[0]
    expect(cloudflare).toMatchObject({ scopeName: 'Personal', status: 'expiring' })
    expect(overview.rules[0].projectCount).toBe(1)
    expect(overview.unmatchedProjectCount).toBe(1)
    const file = await fs.readFile(path.join(dir, 'cloud-accounts.json'), 'utf8')
    expect(file).not.toContain(VERCEL_TOKEN)
    expect(file).not.toContain(CF_TOKEN)
    expect([...vault.tokens.values()].sort()).toEqual([CF_TOKEN, VERCEL_TOKEN].sort())
  })

  it('resolves rule, default and pinned profiles into terminal env', async () => {
    const { avena } = await seed()
    expect(await service.terminalEnv(avenaRepo, avenaRepo.path)).toEqual({
      VERCEL_TOKEN
    })
    expect(await service.terminalEnv(otherRepo, otherRepo.path)).toEqual({
      CLOUDFLARE_API_TOKEN: CF_TOKEN,
      CLOUDFLARE_ACCOUNT_ID: 'acct_personal'
    })
    await service.pinProject(otherRepo.id, 'avena')
    const view = await service.projectView(otherRepo)
    expect(view.source).toEqual({ kind: 'pinned' })
    expect(view.profile?.id).toBe(avena.id)
    expect(view.env).toEqual([
      { name: 'VERCEL_TOKEN', preview: '••••••••', secret: true, provider: 'vercel' }
    ])
  })

  it('lets one provider follow another profile', async () => {
    const { personal } = await seed()
    await service.setProjectProvider(avenaRepo.id, 'cloudflare', personal.id)
    const env = await service.terminalEnv(avenaRepo, avenaRepo.path)
    expect(env).toEqual({
      VERCEL_TOKEN,
      CLOUDFLARE_API_TOKEN: CF_TOKEN,
      CLOUDFLARE_ACCOUNT_ID: 'acct_personal'
    })
    await service.setProjectProvider(avenaRepo.id, 'vercel', 'none')
    expect(await service.terminalEnv(avenaRepo, avenaRepo.path)).not.toHaveProperty('VERCEL_TOKEN')
  })

  it('refuses a token the provider rejects and a scope it cannot reach', async () => {
    const profile = await service.saveProfile({ name: 'Personal' })
    await expect(
      service.addAccount({
        profileId: profile.id,
        provider: 'vercel',
        token: 'wrong_token_here',
        scopeId: 'x'
      })
    ).rejects.toMatchObject({ code: 'token_rejected' })
    await expect(
      service.addAccount({
        profileId: profile.id,
        provider: 'vercel',
        token: VERCEL_TOKEN,
        scopeId: 'team_other'
      })
    ).rejects.toMatchObject({ code: 'invalid_argument' })
    expect(vault.tokens.size).toBe(0)
  })

  it('replaces a provider account and drops tokens with their profile', async () => {
    const { avena } = await seed()
    await service.addAccount({
      profileId: avena.id,
      provider: 'vercel',
      token: VERCEL_TOKEN,
      scopeId: 'user_1'
    })
    const overview = await service.overview([])
    expect(overview.profiles[1].accounts).toHaveLength(1)
    expect(overview.profiles[1].accounts[0].scopeId).toBe('user_1')
    await service.removeProfile(avena.id)
    expect([...vault.tokens.values()]).toEqual([CF_TOKEN])
    expect((await service.overview([])).rules).toEqual([])
  })

  it('warns when the repo points at another account', async () => {
    const { personal } = await seed()
    const folder = path.join(dir, 'site')
    await fs.mkdir(path.join(folder, '.vercel'), { recursive: true })
    await fs.writeFile(path.join(folder, 'wrangler.toml'), 'account_id = "acct_avena"\n')
    await service.pinProject(otherRepo.id, personal.id)
    const view = await service.projectView({ ...otherRepo, path: folder })
    expect(view.providers.find((entry) => entry.provider === 'cloudflare')?.mismatch).toEqual({
      file: 'wrangler.toml',
      expected: 'acct_personal',
      found: 'acct_avena'
    })
  })
})
