import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  CloudAccount,
  CloudAccountsOverview,
  CloudProfile,
  CloudProjectView,
  CloudProviderId,
  CloudRule,
  CloudRuleKind,
  CloudTokenInspection
} from '../../../../../shared/cloud-accounts/cloud-account-types'

/** Cloud tokens live in this computer's keychain, so every call goes to the local runtime. */
const LOCAL: RuntimeClientTarget = { kind: 'local' }

export function readCloudAccountsOverview(): Promise<CloudAccountsOverview> {
  return callRuntimeRpc<CloudAccountsOverview>(LOCAL, 'cloudAccounts.overview', {})
}

export function saveCloudProfile(input: {
  id?: string
  name: string
  isDefault?: boolean
}): Promise<CloudProfile> {
  return callRuntimeRpc<CloudProfile>(LOCAL, 'cloudAccounts.profile.save', input)
}

export async function removeCloudProfile(id: string): Promise<void> {
  await callRuntimeRpc(LOCAL, 'cloudAccounts.profile.remove', { id })
}

export function inspectCloudToken(
  provider: CloudProviderId,
  token: string
): Promise<CloudTokenInspection> {
  return callRuntimeRpc<CloudTokenInspection>(LOCAL, 'cloudAccounts.token.inspect', {
    provider,
    token
  })
}

export function addCloudAccount(input: {
  profileId: string
  provider: CloudProviderId
  token: string
  scopeId: string
}): Promise<CloudAccount> {
  return callRuntimeRpc<CloudAccount>(LOCAL, 'cloudAccounts.account.add', input)
}

export async function removeCloudAccount(id: string): Promise<void> {
  await callRuntimeRpc(LOCAL, 'cloudAccounts.account.remove', { id })
}

export function testCloudAccount(id: string): Promise<CloudAccount> {
  return callRuntimeRpc<CloudAccount>(LOCAL, 'cloudAccounts.account.test', { id })
}

export function saveCloudRule(input: {
  id?: string
  kind: CloudRuleKind
  pattern: string
  profileId: string
}): Promise<CloudRule> {
  return callRuntimeRpc<CloudRule>(LOCAL, 'cloudAccounts.rule.save', input)
}

export async function removeCloudRule(id: string): Promise<void> {
  await callRuntimeRpc(LOCAL, 'cloudAccounts.rule.remove', { id })
}

export function readCloudProject(repoId: string): Promise<CloudProjectView> {
  return callRuntimeRpc<CloudProjectView>(LOCAL, 'cloudAccounts.project.get', { repoId })
}

export function pinCloudProject(repoId: string, profile: string | null): Promise<CloudProjectView> {
  return callRuntimeRpc<CloudProjectView>(LOCAL, 'cloudAccounts.project.pin', { repoId, profile })
}

export function setCloudProjectProvider(
  repoId: string,
  provider: CloudProviderId,
  profileId: string | null
): Promise<CloudProjectView> {
  return callRuntimeRpc<CloudProjectView>(LOCAL, 'cloudAccounts.project.provider', {
    repoId,
    provider,
    profileId
  })
}

/** Status bar, project page and Settings re-read when any of them changes something. */
export const CLOUD_ACCOUNTS_CHANGED_EVENT = 'topo:cloud-accounts-changed'

export function announceCloudAccountsChanged(): void {
  window.dispatchEvent(new Event(CLOUD_ACCOUNTS_CHANGED_EVENT))
}
