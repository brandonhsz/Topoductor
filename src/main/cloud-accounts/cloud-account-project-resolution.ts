import {
  CLOUD_PROVIDER_IDS,
  type CloudAccount,
  type CloudAccountsState,
  type CloudProfile,
  type CloudProjectSource,
  type CloudProviderId
} from '../../shared/cloud-accounts/cloud-account-types'
import {
  pickCloudRule,
  type CloudProjectSignals
} from '../../shared/cloud-accounts/cloud-account-rules'

export type ResolvedCloudProject = {
  profile: CloudProfile | null
  source: CloudProjectSource
  pinned: boolean
  providers: {
    provider: CloudProviderId
    account: CloudAccount | null
    source: 'profile' | 'override' | 'none'
  }[]
}

function accountOf(
  state: CloudAccountsState,
  profileId: string | undefined,
  provider: CloudProviderId
): CloudAccount | null {
  if (!profileId) {
    return null
  }
  return (
    state.accounts.find(
      (account) => account.profileId === profileId && account.provider === provider
    ) ?? null
  )
}

/** Pinned profile, else the most specific rule, else the default profile. */
export function resolveCloudProject(
  state: CloudAccountsState,
  repoId: string,
  signals: CloudProjectSignals,
  homeDir: string
): ResolvedCloudProject {
  const override = state.projects[repoId] ?? {}
  const byId = new Map(state.profiles.map((profile) => [profile.id, profile]))
  let profile: CloudProfile | null = null
  let source: CloudProjectSource = { kind: 'none' }
  const pinned = override.pinnedProfileId ? byId.get(override.pinnedProfileId) : undefined
  if (pinned) {
    profile = pinned
    source = { kind: 'pinned' }
  } else {
    const rule = pickCloudRule(state.rules, signals, homeDir)
    const ruleProfile = rule ? byId.get(rule.profileId) : undefined
    if (rule && ruleProfile) {
      profile = ruleProfile
      source = { kind: 'rule', ruleId: rule.id, ruleKind: rule.kind, pattern: rule.pattern }
    } else {
      profile = state.profiles.find((entry) => entry.isDefault) ?? null
      source = profile ? { kind: 'default' } : { kind: 'none' }
    }
  }

  const providers = CLOUD_PROVIDER_IDS.map((provider) => {
    const choice = override.providers?.[provider]
    if (choice === null) {
      return { provider, account: null, source: 'override' as const }
    }
    if (choice && byId.has(choice) && choice !== profile?.id) {
      const account = accountOf(state, choice, provider)
      return { provider, account, source: account ? ('override' as const) : ('none' as const) }
    }
    const account = accountOf(state, profile?.id, provider)
    return { provider, account, source: account ? ('profile' as const) : ('none' as const) }
  })
  return { profile, source, pinned: Boolean(pinned), providers }
}

export function findCloudProfile(
  state: CloudAccountsState,
  idOrName: string
): CloudProfile | undefined {
  const needle = idOrName.trim().toLowerCase()
  return (
    state.profiles.find((profile) => profile.id === idOrName) ??
    state.profiles.find((profile) => profile.name.toLowerCase() === needle) ??
    state.profiles.find((profile) => profile.name.toLowerCase().startsWith(needle))
  )
}
