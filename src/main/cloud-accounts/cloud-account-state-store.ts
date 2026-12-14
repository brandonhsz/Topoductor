import fs from 'node:fs/promises'
import type {
  CloudAccountStatus,
  CloudAccountsState,
  CloudProjectOverride
} from '../../shared/cloud-accounts/cloud-account-types'
import { isCloudProviderId, isCloudRuleKind } from '../../shared/cloud-accounts/cloud-account-types'
import { writePrivateSecretStoreFile } from '../credentials/project-secrets/project-secret-sealing'

export function emptyCloudAccountsState(): CloudAccountsState {
  return { version: 1, profiles: [], accounts: [], rules: [], projects: {} }
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function timestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const ACCOUNT_STATUSES: readonly CloudAccountStatus[] = [
  'valid',
  'invalid',
  'expiring',
  'unchecked'
]

function accountStatus(value: unknown): CloudAccountStatus {
  return ACCOUNT_STATUSES.find((status) => status === value) ?? 'unchecked'
}

function projectOverride(value: Record<string, unknown>): CloudProjectOverride {
  const override: CloudProjectOverride = {}
  if (typeof value.pinnedProfileId === 'string') {
    override.pinnedProfileId = value.pinnedProfileId
  }
  if (isRecord(value.providers)) {
    const providers: NonNullable<CloudProjectOverride['providers']> = {}
    for (const [provider, choice] of Object.entries(value.providers)) {
      if (isCloudProviderId(provider) && (choice === null || typeof choice === 'string')) {
        providers[provider] = choice
      }
    }
    override.providers = providers
  }
  return override
}

/** Drops rows a hand edit broke instead of refusing the whole file. */
export function normalizeCloudAccountsState(raw: unknown): CloudAccountsState {
  const source = isRecord(raw) ? raw : {}
  const state = emptyCloudAccountsState()
  for (const profile of array(source.profiles)) {
    if (isRecord(profile) && typeof profile.id === 'string' && typeof profile.name === 'string') {
      state.profiles.push({
        id: profile.id,
        name: profile.name,
        isDefault: profile.isDefault === true,
        createdAt: timestamp(profile.createdAt) ?? 0
      })
    }
  }
  const profileIds = new Set(state.profiles.map((profile) => profile.id))
  for (const account of array(source.accounts)) {
    if (
      isRecord(account) &&
      typeof account.id === 'string' &&
      typeof account.profileId === 'string' &&
      profileIds.has(account.profileId) &&
      isCloudProviderId(account.provider) &&
      typeof account.scopeId === 'string'
    ) {
      state.accounts.push({
        id: account.id,
        profileId: account.profileId,
        provider: account.provider,
        identity: text(account.identity),
        scopeId: account.scopeId,
        scopeName: text(account.scopeName, account.scopeId),
        status: accountStatus(account.status),
        expiresAt: timestamp(account.expiresAt),
        checkedAt: timestamp(account.checkedAt),
        ...(typeof account.error === 'string' ? { error: account.error } : {}),
        addedAt: timestamp(account.addedAt) ?? 0
      })
    }
  }
  for (const rule of array(source.rules)) {
    if (
      isRecord(rule) &&
      typeof rule.id === 'string' &&
      isCloudRuleKind(rule.kind) &&
      typeof rule.pattern === 'string' &&
      typeof rule.profileId === 'string' &&
      profileIds.has(rule.profileId)
    ) {
      state.rules.push({
        id: rule.id,
        kind: rule.kind,
        pattern: rule.pattern,
        profileId: rule.profileId,
        createdAt: timestamp(rule.createdAt) ?? 0
      })
    }
  }
  if (isRecord(source.projects)) {
    for (const [repoId, override] of Object.entries(source.projects)) {
      if (isRecord(override)) {
        state.projects[repoId] = projectOverride(override)
      }
    }
  }
  if (state.profiles.length > 0 && !state.profiles.some((profile) => profile.isDefault)) {
    state.profiles[0].isDefault = true
  }
  return state
}

/** One JSON file, read once and kept in memory; writes are serialized and atomic. */
export class CloudAccountStateStore {
  private cached: CloudAccountsState | null = null
  private loading: Promise<CloudAccountsState> | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly filePath: string) {}

  read(): Promise<CloudAccountsState> {
    if (this.cached) {
      return Promise.resolve(this.cached)
    }
    this.loading ??= fs
      .readFile(this.filePath, 'utf8')
      .then((contents) => normalizeCloudAccountsState(JSON.parse(contents)))
      .catch(() => emptyCloudAccountsState())
      .then((state) => {
        this.cached = state
        this.loading = null
        return state
      })
    return this.loading
  }

  update<T>(change: (draft: CloudAccountsState) => T | Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const draft = structuredClone(await this.read())
      const result = await change(draft)
      const next = normalizeCloudAccountsState(draft)
      await writePrivateSecretStoreFile(this.filePath, JSON.stringify(next, null, 2))
      this.cached = next
      return result
    })
    this.queue = run.catch(() => undefined)
    return run
  }
}
