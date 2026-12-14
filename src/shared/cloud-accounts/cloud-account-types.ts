export const CLOUD_PROVIDER_IDS = ['vercel', 'cloudflare'] as const
export type CloudProviderId = (typeof CLOUD_PROVIDER_IDS)[number]

export function isCloudProviderId(value: unknown): value is CloudProviderId {
  return CLOUD_PROVIDER_IDS.some((id) => id === value)
}

export type CloudAccountStatus = 'valid' | 'invalid' | 'expiring' | 'unchecked'

/** Metadata only: the token lives in the OS keychain under the account id. */
export type CloudAccount = {
  id: string
  profileId: string
  provider: CloudProviderId
  /** What the provider calls the token owner, e.g. a Vercel username. */
  identity: string
  /** Vercel team or user id; Cloudflare account id. */
  scopeId: string
  scopeName: string
  status: CloudAccountStatus
  expiresAt: number | null
  checkedAt: number | null
  error?: string
  addedAt: number
}

export type CloudProfile = {
  id: string
  name: string
  isDefault: boolean
  createdAt: number
}

export const CLOUD_RULE_KINDS = ['folder', 'git-remote', 'wrangler-account'] as const
export type CloudRuleKind = (typeof CLOUD_RULE_KINDS)[number]

export function isCloudRuleKind(value: unknown): value is CloudRuleKind {
  return CLOUD_RULE_KINDS.some((kind) => kind === value)
}

export type CloudRule = {
  id: string
  kind: CloudRuleKind
  /** Glob for folder and git-remote; exact account id for wrangler-account. */
  pattern: string
  profileId: string
  createdAt: number
}

export type CloudProjectOverride = {
  pinnedProfileId?: string
  /** Per-provider choice: a profile id, or null for no account in this project. */
  providers?: Partial<Record<CloudProviderId, string | null>>
}

export type CloudAccountsState = {
  version: 1
  profiles: CloudProfile[]
  accounts: CloudAccount[]
  rules: CloudRule[]
  projects: Record<string, CloudProjectOverride>
}

export type CloudProviderInfo = {
  id: CloudProviderId
  label: string
  envNames: string[]
  tokenUrl: string
}

export type CloudTokenVaultKind = 'keychain' | 'sealed-file' | 'unavailable'

export type CloudProfileView = CloudProfile & { accounts: CloudAccount[] }

export type CloudRuleView = CloudRule & { projectCount: number }

export type CloudAccountsOverview = {
  profiles: CloudProfileView[]
  rules: CloudRuleView[]
  providers: CloudProviderInfo[]
  vault: CloudTokenVaultKind
  /** Local projects no rule matches, so they use the default profile. */
  unmatchedProjectCount: number
}

export type CloudTokenScope = { id: string; name: string; kind: 'personal' | 'team' | 'account' }

export type CloudTokenInspection = {
  identity: string
  scopes: CloudTokenScope[]
  expiresAt: number | null
}

export type CloudProjectSource =
  | { kind: 'pinned' }
  | { kind: 'rule'; ruleId: string; ruleKind: CloudRuleKind; pattern: string }
  | { kind: 'default' }
  | { kind: 'none' }

export type CloudProjectMismatch = {
  file: string
  expected: string
  found: string
}

export type CloudProjectProviderView = {
  provider: CloudProviderId
  label: string
  account: (CloudAccount & { profileName: string }) | null
  /** `override` when the project picked a different profile for this provider alone. */
  source: 'profile' | 'override' | 'none'
  mismatch: CloudProjectMismatch | null
}

export type CloudProjectEnvEntry = {
  name: string
  /** Tokens arrive masked; ids are shown as they are. */
  preview: string
  secret: boolean
  provider: CloudProviderId
}

export type CloudProjectView = {
  repoId: string
  repoName: string
  repoPath: string
  profile: { id: string; name: string } | null
  source: CloudProjectSource
  pinned: boolean
  providers: CloudProjectProviderView[]
  env: CloudProjectEnvEntry[]
  profiles: {
    id: string
    name: string
    isDefault: boolean
    accounts: { provider: CloudProviderId; scopeName: string }[]
  }[]
}

export const CLOUD_TOKEN_EXPIRY_WARNING_MS = 7 * 24 * 60 * 60 * 1000

export function cloudAccountStatusFor(
  expiresAt: number | null,
  now: number
): Extract<CloudAccountStatus, 'valid' | 'expiring' | 'invalid'> {
  if (expiresAt === null) {
    return 'valid'
  }
  if (expiresAt <= now) {
    return 'invalid'
  }
  return expiresAt - now <= CLOUD_TOKEN_EXPIRY_WARNING_MS ? 'expiring' : 'valid'
}

/** Never derived from the token: not even a prefix leaves the host. */
export const MASKED_CLOUD_TOKEN = '••••••••'
