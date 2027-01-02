/** Transport stamps proven scope; unstamped calls are local desktop/owner CLI. Non-owner methods require an explicitly granted permission. */
import { MOBILE_RPC_METHOD_ALLOWLIST } from '../server/runtime-rpc-mobile-method-allowlist'
import { memberMayCall, teammateMethodClass } from '../../../bots/team-share/teammate-rules'
import { isBotLevelsReleased } from '#shared/bots/sharing/bot-levels-release'
import { BOT_TEAM_PAUSED_TEXT } from '#shared/bots/sharing/bot-share-role'
import { PHONE_CHAT_METHODS } from './phone-chat-methods'
import type { RpcMethodPermission, RuntimeDeviceGrant } from './rpc-method-permission'
import type { RpcMethodShare } from '#shared/bots/sharing/bot-share-rpc-methods'
import { denyLimitedAccessMethod } from '../limited-access/limited-access-admission'
import {
  denyPrivateFolderMethod,
  privateFolderScopeOf,
  type PrivateFolderScope
} from './private-folder-admission'

export { privateFolderScopeOf, type PrivateFolderScope }
import {
  LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY,
  LINKED_THREAD_READ_ONLY_METHODS
} from '../../../../shared/linked-threads/linked-thread-read-only-methods'

/** A limited link acts only inside workspaces created by these pairing rows (see limited-access/). */
export type LimitedPairedAccess = { ownerDeviceIds: readonly string[] }

/** A paired browser shown only these repos' workspaces (Topo Cloud web sessions); it hides, never
 *  blocks. A private-folder session is shown its one folder workspace and no repo. */
export type PairedRepoView = { repoIds: readonly string[]; folderWorkspaceIds?: readonly string[] }

/** readOnly narrows any scope to LINKED_THREAD_READ_ONLY_METHODS; nothing can widen it again. */
export type RpcCallerScope = (
  | { kind: 'owner' }
  /** Delegated phones inherit at most their paired desktop's scope, which never includes pairing-admin. */
  | {
      kind: 'mobile'
      delegated?: boolean
      limited?: LimitedPairedAccess
      privateFolder?: PrivateFolderScope
    }
  | {
      kind: 'runtime-paired'
      grants: readonly RuntimeDeviceGrant[]
      browser?: true
      /** Test-only: a desktop paired over Relay keeps its own Relay credential, as a phone does. */
      relayCredentialSelf?: true
      limited?: LimitedPairedAccess
      repoView?: PairedRepoView
      privateFolder?: PrivateFolderScope
    }
  /** A teammate the owner shared one bot with, by the share row their device key signed in as. */
  | BotShareCallerScope
) & { readOnly?: true }

export type BotShareCallerScope = {
  kind: 'bot-share'
  botId: string
  accountId: string
  /** Their Topo works in the agent's workspaces (`bots.share-workspaces.v1`): every method as
   *  `teammateMethodClass` classifies it, each list kept to the agent's workspaces. */
  workspaceTier?: true
  /** Shared with them by their team, where they are a Member: only methods marked for Members. Read
   *  from their share on every call (`BotShareRoles.accessOf`). */
  member?: true
  /** Shared with them by a team whose list can't be read now: only what keeps the connection. */
  paused?: true
  /** A phone that accepted with its own sign-in: only PHONE_CHAT_METHODS, whatever it claims. */
  chatOnly?: true
  /** A view of this teammate's workspace (teammate-view-caller.ts): calls land in their list, but
   *  the viewer acts: the host's own window, or another teammate's connection. */
  viewedBy?: 'owner' | { accountId: string }
  /** This teammate's view of the owner's own workspace in the agent's Home: its tab writes land in
   *  the host's list, as in a worker workspace, the teammate acting. */
  viewsOwnerList?: true
}

/** Whether this person has the shared agent's settings: full access, on a connection that works in its
 *  workspaces. A Member, a phone and a chats-only Topo don't, whatever a method lets them name, nor anyone
 *  until the levels are released. */
export function teammateMayChangeBot(
  scope: Pick<BotShareCallerScope, 'workspaceTier' | 'member' | 'paused'>
): boolean {
  return isBotLevelsReleased() && scope.workspaceTier === true && !scope.member && !scope.paused
}

export const OWNER_RPC_CALLER_SCOPE: RpcCallerScope = { kind: 'owner' }

// Remote UI needs settings/accounts/skills/SSH/updates; workspace already runs host-user commands (rpc-method-permission.ts).
// Desktop control requires pairing-time grant; pairing admin is never granted.
const RUNTIME_PAIRED_STANDARD: ReadonlySet<RpcMethodPermission> = new Set([
  'workspace',
  'settings-write',
  'accounts-admin',
  'skills-admin',
  'host-admin',
  'device-self'
])

// A Relay client's calls for its own Relay credential (installed and renewed through this host).
const RELAY_CREDENTIAL_SELF_METHODS: ReadonlySet<string> = new Set([
  'pairing.getEndpoints',
  'pairing.provisionRelay'
])

/** Latched at authentication: a later capability update must never lift it. */
export function declaresLinkedThreadReadOnly(capabilities: readonly string[]): boolean {
  return capabilities.includes(LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY)
}

export function withReadOnly(scope: RpcCallerScope, readOnly: boolean | undefined): RpcCallerScope {
  return readOnly ? { ...scope, readOnly: true } : scope
}
// A connection that could not even ask for these would read as an unpaired or too old host. An upload
// the pause cut off is given up, so it holds no place until it runs out.
const CONNECTION_METHODS: ReadonlySet<string> = new Set([
  'status.get',
  'runtime.clientCapabilities.update',
  'pairing.getEndpoints',
  'pairing.provisionRelay',
  'pairing.renewPhonePass',
  'agentSessionAttachment.uploadAbort'
])

/** Answered during a pause too, so an answer to it says nothing about one. */
export const isAnsweredWhilePaused = (method: string): boolean => CONNECTION_METHODS.has(method)

/** Mobile checks unknown methods by name because older phones interpret forbidden as unsupported; other callers retain method_not_found. */
export function denyRpcMethodForCaller(
  scope: RpcCallerScope,
  methodName: string,
  permission: RpcMethodPermission | undefined,
  share: RpcMethodShare | undefined
): string | null {
  if (scope.readOnly && !LINKED_THREAD_READ_ONLY_METHODS.has(methodName)) {
    return `Method '${methodName}' is not available to a read-only viewer; connect to this server to interact.`
  }
  if (privateFolderScopeOf(scope)) {
    // Its own refusals first; what passes them still needs the standard paired grants below.
    const refusal = denyPrivateFolderMethod(scope, methodName, permission)
    if (refusal) {
      return refusal
    }
  }
  if (scope.kind === 'mobile') {
    if (!MOBILE_RPC_METHOD_ALLOWLIST.has(methodName)) {
      return `Method '${methodName}' is not available to mobile clients`
    }
    if (scope.delegated && permission === 'pairing-admin') {
      return `Method '${methodName}' is not available to a phone connected through a paired desktop`
    }
    return scope.limited ? denyLimitedAccessMethod(methodName, permission) : null
  }
  if (scope.kind === 'bot-share') {
    // The workspace tier admits by its one table; a chats-only teammate by each method's share rule.
    const shared = scope.workspaceTier
      ? teammateMethodClass(methodName) !== 'refused'
      : share !== undefined && share !== 'not-shared'
    if (scope.paused && !CONNECTION_METHODS.has(methodName)) {
      return BOT_TEAM_PAUSED_TEXT
    }
    const allowed = shared && (!scope.chatOnly || PHONE_CHAT_METHODS.has(methodName))
    return allowed && (!scope.member || memberMayCall(methodName))
      ? null
      : `Method '${methodName}' is not available to a shared agent's teammates`
  }
  if (scope.kind === 'owner' || permission === undefined) {
    return null
  }
  if (scope.relayCredentialSelf && RELAY_CREDENTIAL_SELF_METHODS.has(methodName)) {
    return null
  }
  if (
    !RUNTIME_PAIRED_STANDARD.has(permission) &&
    !scope.grants.some((grant) => grant === permission)
  ) {
    return `Method '${methodName}' needs the '${permission}' permission, which this paired client was not granted when it paired.`
  }
  return scope.limited ? denyLimitedAccessMethod(methodName, permission) : null
}
