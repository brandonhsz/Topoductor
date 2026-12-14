import {
  CLOUD_PROVIDER_IDS,
  MASKED_CLOUD_TOKEN,
  type CloudAccountsOverview,
  type CloudTokenVaultKind,
  type CloudAccount,
  type CloudAccountsState,
  type CloudProjectEnvEntry,
  type CloudProjectMismatch,
  type CloudProjectView,
  type CloudProviderId
} from '../../shared/cloud-accounts/cloud-account-types'
import {
  pickCloudRule,
  type CloudProjectSignals
} from '../../shared/cloud-accounts/cloud-account-rules'
import { CLOUD_PROVIDERS, cloudProviderInfo } from './cloud-account-providers'
import { CloudAccountError, type CloudRepoRef } from './cloud-account-error'
import { findCloudProfile, resolveCloudProject } from './cloud-account-project-resolution'
import { readVercelProjectOrgId, readWranglerAccountIds } from './cloud-account-project-signals'

export async function buildCloudProjectView(
  state: CloudAccountsState,
  repo: CloudRepoRef,
  signals: CloudProjectSignals,
  homeDir: string
): Promise<CloudProjectView> {
  const resolved = resolveCloudProject(state, repo.id, signals, homeDir)
  const profileNames = new Map(state.profiles.map((profile) => [profile.id, profile.name]))
  const providers = await Promise.all(
    resolved.providers.map(async (entry) => ({
      provider: entry.provider,
      label: CLOUD_PROVIDERS[entry.provider].label,
      account: entry.account
        ? { ...entry.account, profileName: profileNames.get(entry.account.profileId) ?? '' }
        : null,
      source: entry.source,
      mismatch: entry.account ? await cloudAccountMismatch(repo.path, entry.account) : null
    }))
  )
  const env: CloudProjectEnvEntry[] = []
  for (const entry of resolved.providers) {
    if (!entry.account) {
      continue
    }
    const preview = CLOUD_PROVIDERS[entry.provider].env(entry.account, MASKED_CLOUD_TOKEN)
    for (const [name, value] of Object.entries(preview)) {
      env.push({
        name,
        preview: value,
        secret: value === MASKED_CLOUD_TOKEN,
        provider: entry.provider
      })
    }
  }
  return {
    repoId: repo.id,
    repoName: repo.displayName,
    repoPath: repo.path,
    profile: resolved.profile ? { id: resolved.profile.id, name: resolved.profile.name } : null,
    source: resolved.source,
    pinned: resolved.pinned,
    providers,
    env,
    profiles: state.profiles.map(({ id, name, isDefault }) => ({
      id,
      name,
      isDefault,
      accounts: state.accounts
        .filter((account) => account.profileId === id)
        .map((account) => ({ provider: account.provider, scopeName: account.scopeName }))
    }))
  }
}

/** Pins a profile (by id or name) to the project; null lets rules decide again. */
export function applyCloudProjectPin(
  draft: CloudAccountsState,
  repoId: string,
  profile: string | null
): void {
  const override = draft.projects[repoId] ?? {}
  if (profile === null) {
    delete override.pinnedProfileId
  } else {
    const match = findCloudProfile(draft, profile)
    if (!match) {
      throw new CloudAccountError('not_found', `No profile named ${profile}.`)
    }
    override.pinnedProfileId = match.id
    // Switching profiles means every provider follows it.
    delete override.providers
  }
  draft.projects[repoId] = override
}

/** A profile id, `none` for no account here, or null to follow the project's profile. */
export function applyCloudProjectProvider(
  draft: CloudAccountsState,
  repoId: string,
  provider: CloudProviderId,
  profileId: string | null
): void {
  const override = draft.projects[repoId] ?? {}
  const providers = { ...override.providers }
  if (profileId === null) {
    delete providers[provider]
  } else if (profileId === 'none') {
    providers[provider] = null
  } else if (draft.profiles.some((entry) => entry.id === profileId)) {
    providers[provider] = profileId
  } else {
    throw new CloudAccountError('not_found', 'That profile no longer exists.')
  }
  override.providers = providers
  draft.projects[repoId] = override
}

export async function cloudAccountMismatch(
  folder: string,
  account: CloudAccount
): Promise<CloudProjectMismatch | null> {
  if (account.provider === 'vercel') {
    const orgId = await readVercelProjectOrgId(folder)
    return orgId && orgId !== account.scopeId
      ? { file: '.vercel/project.json', expected: account.scopeId, found: orgId }
      : null
  }
  const wrangler = await readWranglerAccountIds(folder)
  if (!wrangler || wrangler.ids.length === 0 || wrangler.ids.includes(account.scopeId)) {
    return null
  }
  return { file: wrangler.file, expected: account.scopeId, found: wrangler.ids.join(', ') }
}

/** Settings' summary; rule counts say how many local projects each rule wins today. */
export function buildCloudAccountsOverview(
  state: CloudAccountsState,
  signals: readonly CloudProjectSignals[],
  homeDir: string,
  vault: CloudTokenVaultKind
): CloudAccountsOverview {
  const counts = new Map<string, number>()
  let unmatched = 0
  for (const entry of signals) {
    const rule = pickCloudRule(state.rules, entry, homeDir)
    if (rule) {
      counts.set(rule.id, (counts.get(rule.id) ?? 0) + 1)
    } else {
      unmatched += 1
    }
  }
  return {
    profiles: state.profiles.map((profile) => ({
      ...profile,
      accounts: state.accounts.filter((account) => account.profileId === profile.id)
    })),
    rules: state.rules.map((rule) => ({ ...rule, projectCount: counts.get(rule.id) ?? 0 })),
    providers: CLOUD_PROVIDER_IDS.map((id) => cloudProviderInfo(CLOUD_PROVIDERS[id])),
    vault,
    unmatchedProjectCount: unmatched
  }
}
