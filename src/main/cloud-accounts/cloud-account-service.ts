import { randomUUID } from 'node:crypto'
import {
  CLOUD_PROVIDER_IDS,
  cloudAccountStatusFor,
  type CloudAccount,
  type CloudAccountsOverview,
  type CloudProfile,
  type CloudProjectView,
  type CloudProviderId,
  type CloudRule,
  type CloudRuleKind,
  type CloudTokenInspection
} from '../../shared/cloud-accounts/cloud-account-types'
import type { CloudProjectSignals } from '../../shared/cloud-accounts/cloud-account-rules'
import {
  CLOUD_PROVIDERS,
  CloudTokenRejectedError,
  type CloudFetch
} from './cloud-account-providers'
import type { CloudAccountStateStore } from './cloud-account-state-store'
import type { CloudTokenVault } from './cloud-account-token-vault'
import { readCloudProjectSignals } from './cloud-account-project-signals'
import { resolveCloudProject } from './cloud-account-project-resolution'
import { CloudAccountError, type CloudRepoRef } from './cloud-account-error'
import { checkCloudAccountToken } from './cloud-account-token-check'
import {
  applyCloudProjectPin,
  applyCloudProjectProvider,
  buildCloudAccountsOverview,
  buildCloudProjectView
} from './cloud-account-project-view'

export { CloudAccountError, type CloudRepoRef } from './cloud-account-error'

export type CloudAccountServiceDeps = {
  store: CloudAccountStateStore
  vault: CloudTokenVault
  fetchFn: CloudFetch
  homeDir: string
  now?: () => number
  readSignals?: (folder: string) => Promise<CloudProjectSignals>
}

export class CloudAccountService {
  // Spawning `security` per terminal would cost ~30 ms each; tokens stay in memory once read.
  private readonly tokens = new Map<string, string>()
  private readonly now: () => number
  private readonly readSignals: (folder: string) => Promise<CloudProjectSignals>

  constructor(private readonly deps: CloudAccountServiceDeps) {
    this.now = deps.now ?? Date.now
    this.readSignals = deps.readSignals ?? readCloudProjectSignals
  }

  async overview(repos: readonly CloudRepoRef[]): Promise<CloudAccountsOverview> {
    const state = await this.deps.store.read()
    const signals = await Promise.all(repos.map((repo) => this.readSignals(repo.path)))
    return buildCloudAccountsOverview(state, signals, this.deps.homeDir, this.deps.vault.kind())
  }

  saveProfile(input: { id?: string; name: string; isDefault?: boolean }): Promise<CloudProfile> {
    return this.deps.store.update((draft) => {
      const clash = draft.profiles.find(
        (profile) =>
          profile.id !== input.id && profile.name.toLowerCase() === input.name.toLowerCase()
      )
      if (clash) {
        throw new CloudAccountError('invalid_argument', `A profile named ${input.name} exists.`)
      }
      let profile = input.id ? draft.profiles.find((entry) => entry.id === input.id) : undefined
      if (input.id && !profile) {
        throw new CloudAccountError('not_found', 'That profile no longer exists.')
      }
      if (!profile) {
        profile = {
          id: randomUUID(),
          name: input.name,
          isDefault: draft.profiles.length === 0,
          createdAt: this.now()
        }
        draft.profiles.push(profile)
      }
      profile.name = input.name
      if (input.isDefault) {
        for (const entry of draft.profiles) {
          entry.isDefault = entry.id === profile.id
        }
      }
      return { ...profile }
    })
  }

  async removeProfile(id: string): Promise<void> {
    const removed = await this.deps.store.update((draft) => {
      const accounts = draft.accounts.filter((account) => account.profileId === id)
      draft.profiles = draft.profiles.filter((profile) => profile.id !== id)
      draft.accounts = draft.accounts.filter((account) => account.profileId !== id)
      draft.rules = draft.rules.filter((rule) => rule.profileId !== id)
      for (const override of Object.values(draft.projects)) {
        if (override.pinnedProfileId === id) {
          delete override.pinnedProfileId
        }
        for (const provider of CLOUD_PROVIDER_IDS) {
          if (override.providers?.[provider] === id) {
            delete override.providers[provider]
          }
        }
      }
      return accounts
    })
    await Promise.all(removed.map((account) => this.forgetToken(account.id)))
  }

  async inspect(provider: CloudProviderId, token: string): Promise<CloudTokenInspection> {
    try {
      return await CLOUD_PROVIDERS[provider].inspect(token, this.deps.fetchFn)
    } catch (error) {
      if (error instanceof CloudTokenRejectedError) {
        throw new CloudAccountError('token_rejected', error.message)
      }
      throw error
    }
  }

  async addAccount(input: {
    profileId: string
    provider: CloudProviderId
    token: string
    scopeId: string
  }): Promise<CloudAccount> {
    if (this.deps.vault.kind() === 'unavailable') {
      throw new CloudAccountError(
        'vault_unavailable',
        'This computer has no secure storage for tokens.'
      )
    }
    const state = await this.deps.store.read()
    if (!state.profiles.some((profile) => profile.id === input.profileId)) {
      throw new CloudAccountError('not_found', 'That profile no longer exists.')
    }
    const inspection = await this.inspect(input.provider, input.token)
    const scope = inspection.scopes.find((entry) => entry.id === input.scopeId)
    if (!scope) {
      throw new CloudAccountError(
        'invalid_argument',
        'This token cannot reach that team or account.'
      )
    }
    const account: CloudAccount = {
      id: randomUUID(),
      profileId: input.profileId,
      provider: input.provider,
      identity: inspection.identity,
      scopeId: scope.id,
      scopeName: scope.name,
      status: cloudAccountStatusFor(inspection.expiresAt, this.now()),
      expiresAt: inspection.expiresAt,
      checkedAt: this.now(),
      addedAt: this.now()
    }
    await this.deps.vault.write(account.id, input.token)
    this.tokens.set(account.id, input.token)
    const replaced = await this.deps.store.update((draft) => {
      const previous = draft.accounts.filter(
        (entry) => entry.profileId === input.profileId && entry.provider === input.provider
      )
      draft.accounts = draft.accounts.filter((entry) => !previous.includes(entry))
      draft.accounts.push(account)
      return previous
    })
    await Promise.all(replaced.map((entry) => this.forgetToken(entry.id)))
    return account
  }

  async removeAccount(id: string): Promise<void> {
    await this.deps.store.update((draft) => {
      draft.accounts = draft.accounts.filter((account) => account.id !== id)
    })
    await this.forgetToken(id)
  }

  async testAccount(id: string): Promise<CloudAccount> {
    const account = (await this.deps.store.read()).accounts.find((entry) => entry.id === id)
    if (!account) {
      throw new CloudAccountError('not_found', 'That account no longer exists.')
    }
    const token = await this.token(account.id)
    const patch = await checkCloudAccountToken(account, token, this.now(), (provider, value) =>
      this.inspect(provider, value)
    )
    return this.deps.store.update((draft) => {
      const entry = draft.accounts.find((candidate) => candidate.id === id)
      if (!entry) {
        throw new CloudAccountError('not_found', 'That account no longer exists.')
      }
      Object.assign(entry, patch, { checkedAt: this.now() })
      if (patch.error === undefined) {
        delete entry.error
      }
      return { ...entry }
    })
  }

  saveRule(input: {
    id?: string
    kind: CloudRuleKind
    pattern: string
    profileId: string
  }): Promise<CloudRule> {
    return this.deps.store.update((draft) => {
      if (!draft.profiles.some((profile) => profile.id === input.profileId)) {
        throw new CloudAccountError('not_found', 'That profile no longer exists.')
      }
      const existing = input.id ? draft.rules.find((rule) => rule.id === input.id) : undefined
      if (existing) {
        Object.assign(existing, {
          kind: input.kind,
          pattern: input.pattern,
          profileId: input.profileId
        })
        return { ...existing }
      }
      const rule: CloudRule = {
        id: randomUUID(),
        kind: input.kind,
        pattern: input.pattern,
        profileId: input.profileId,
        createdAt: this.now()
      }
      draft.rules.push(rule)
      return rule
    })
  }

  async removeRule(id: string): Promise<void> {
    await this.deps.store.update((draft) => {
      draft.rules = draft.rules.filter((rule) => rule.id !== id)
    })
  }

  async projectView(repo: CloudRepoRef): Promise<CloudProjectView> {
    const state = await this.deps.store.read()
    return buildCloudProjectView(state, repo, await this.readSignals(repo.path), this.deps.homeDir)
  }

  /** Pins a profile (by id or name) to the project; null lets rules decide again. */
  async pinProject(repoId: string, profile: string | null): Promise<void> {
    await this.deps.store.update((draft) => applyCloudProjectPin(draft, repoId, profile))
  }

  async setProjectProvider(
    repoId: string,
    provider: CloudProviderId,
    profileId: string | null
  ): Promise<void> {
    await this.deps.store.update((draft) =>
      applyCloudProjectProvider(draft, repoId, provider, profileId)
    )
  }

  /** Env for a terminal or agent opened in `folder` of `repo`; empty when nothing resolves. */
  async terminalEnv(repo: CloudRepoRef, folder: string): Promise<Record<string, string>> {
    const state = await this.deps.store.read()
    if (state.accounts.length === 0) {
      return {}
    }
    const resolved = resolveCloudProject(
      state,
      repo.id,
      await this.readSignals(folder),
      this.deps.homeDir
    )
    const env: Record<string, string> = {}
    for (const entry of resolved.providers) {
      if (!entry.account || entry.account.status === 'invalid') {
        continue
      }
      const token = await this.token(entry.account.id)
      if (token) {
        Object.assign(env, CLOUD_PROVIDERS[entry.provider].env(entry.account, token))
      }
    }
    return env
  }

  private async token(accountId: string): Promise<string | null> {
    const cached = this.tokens.get(accountId)
    if (cached) {
      return cached
    }
    const token = await this.deps.vault.read(accountId)
    if (token) {
      this.tokens.set(accountId, token)
    }
    return token
  }

  private async forgetToken(accountId: string): Promise<void> {
    this.tokens.delete(accountId)
    await this.deps.vault.remove(accountId).catch((error: unknown) => {
      console.warn('[cloud-accounts] could not delete a token', {
        error: error instanceof Error ? error.message : String(error)
      })
    })
  }
}
