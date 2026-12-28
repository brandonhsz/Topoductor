// A private-folder web session (Topo Cloud): the guest works in one folder workspace of their own,
// with its terminals and agents. Its lists show only that workspace, and a call that names another
// workspace, terminal, agent session, repo, project or an absolute path outside the folder is
// refused. It is not isolation: a shell or agent there runs as this computer's user and can reach
// whatever that user can.
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { REGISTER_DEVICE_KEY_METHOD } from '../../../../shared/remote-runtime/pairing/device-key-capability'
import { DECLARE_TOPO_ACCOUNT_METHOD } from '../../../../shared/remote-runtime/pairing/paired-desktop-account-contract'
import { EXCHANGE_PAIRING_TICKET_METHOD } from '../../../../shared/remote-runtime/pairing/ticket-exchange-capability'
import {
  folderWorkspaceKey,
  workspaceKeyOfRow
} from '../../../../shared/workspace/identity/workspace-scope'
import type { LimitedAccessRuntime } from '../limited-access/limited-access-ownership'

export type PrivateFolderRuntime = Pick<LimitedAccessRuntime, 'openAgentSessionRecordStore'> & {
  parts: Pick<LimitedAccessRuntime['parts'], 'queries'> & {
    catalog: {
      showManagedWorktree(
        selector: string,
        requiredHostId?: undefined,
        options?: { matchFolders?: boolean }
      ): Promise<{ id: string }>
    }
  }
}
import type { RpcMethodPermission } from './rpc-method-permission'

/** The guest's folder and the folder workspace Topo made for it. */
export type PrivateFolderScope = { root: string; name: string; workspaceId: string }

type ScopeWithFolder = { kind: string; privateFolder?: PrivateFolderScope }

export function privateFolderScopeOf(
  scope: ScopeWithFolder | undefined
): PrivateFolderScope | null {
  return (scope?.kind === 'runtime-paired' || scope?.kind === 'mobile') && scope.privateFolder
    ? scope.privateFolder
    : null
}

/** A phone from a private-folder lineage gets only its connection's handshake (the transport
 *  refuses phones too). */
const PRIVATE_FOLDER_PHONE_METHODS: ReadonlySet<string> = new Set([
  'status.get',
  'runtime.clientCapabilities.update',
  'host.declareClient',
  REGISTER_DEVICE_KEY_METHOD,
  DECLARE_TOPO_ACCOUNT_METHOD,
  EXCHANGE_PAIRING_TICKET_METHOD
])

// Settings, host admin (incl. starting web sessions), accounts, skills, pairing and desktop control
// are the owner's.
const PRIVATE_FOLDER_PERMISSIONS: ReadonlySet<RpcMethodPermission> = new Set([
  'workspace',
  'device-self'
])

// The owner's projects, history, integrations and automations; only the lists below are read
// (kept empty or to the guest's workspace).
const REFUSED_NAMESPACES: ReadonlySet<string> = new Set([
  'accounts',
  'agentCliUpdate',
  'agentHooks',
  'aiVault',
  'automation',
  'bitbucket',
  'bots',
  'brain',
  'cloudAccounts',
  'connector',
  'folderWorkspace',
  'github',
  'gitlab',
  'google',
  'harness',
  'jira',
  'linear',
  'managedRuntime',
  'managedServer',
  'mcpServers',
  'mobileRelay',
  'mobileWeb',
  'orchestration',
  'pairing',
  'plugins',
  'project',
  'projectGroup',
  'projectHostSetup',
  'repo',
  'runtimeEnvironment',
  'ssh',
  'stats',
  'terminalDaemon',
  'webSession'
])

const ALLOWED_IN_REFUSED_NAMESPACES: ReadonlySet<string> = new Set([
  'repo.list',
  'project.list',
  'project.readInlineIcons',
  'projectHostSetup.list',
  'projectGroup.list',
  'folderWorkspace.list',
  'folderWorkspace.show'
])

/** Lists answered empty: the guest sees no project of the owner's. */
export const PRIVATE_FOLDER_EMPTY_LISTS: Readonly<Record<string, Record<string, unknown[]>>> = {
  'project.list': { projects: [] },
  'projectHostSetup.list': { setups: [] }
}

export function denyPrivateFolderMethod(
  scope: ScopeWithFolder,
  methodName: string,
  permission: RpcMethodPermission | undefined
): string | null {
  const refusal = `Method '${methodName}' is not available to a private-folder session.`
  if (scope.kind === 'mobile') {
    return PRIVATE_FOLDER_PHONE_METHODS.has(methodName) ? null : refusal
  }
  if (permission !== undefined && !PRIVATE_FOLDER_PERMISSIONS.has(permission)) {
    return refusal
  }
  const namespace = methodName.split('.')[0] ?? ''
  return REFUSED_NAMESPACES.has(namespace) && !ALLOWED_IN_REFUSED_NAMESPACES.has(methodName)
    ? refusal
    : null
}

/** A private folder runs only on this computer, as itself: never relayed to another host, never as a
 *  phone and never as a view of a teammate's workspace. */
export function privateFolderRelayRefusal(
  scope: ScopeWithFolder,
  request: { executionHost?: unknown },
  device: { scope: string },
  socket: { device: { teammateView?: unknown } } | undefined
): string | null {
  if (!privateFolderScopeOf(scope)) {
    return null
  }
  return request.executionHost !== undefined ||
    device.scope !== 'runtime' ||
    socket?.device.teammateView !== undefined
    ? 'A private-folder session works only in its own folder workspace on this computer.'
    : null
}

const WORKSPACE_FIELDS = new Set([
  'worktree',
  'worktreeId',
  'workspace',
  'workspaceId',
  'workspaceKey',
  'folderWorkspaceId'
])
const TERMINAL_FIELDS = new Set(['terminal', 'terminalHandle'])
const PROJECT_FIELDS = new Set([
  'repo',
  'repoId',
  'repoIds',
  'repoPath',
  'projectId',
  'projectGroupId',
  'parentWorkspace',
  'parentWorktree'
])
const PATH_FIELDS = new Set([
  'path',
  'paths',
  'filePath',
  'filePaths',
  'cwd',
  'rootPath',
  'worktreePath',
  'folderPath',
  'directory',
  'dirPath',
  'targetPath',
  'sourcePath',
  'destinationPath',
  'fromPath',
  'toPath',
  'oldPath',
  'newPath',
  'absolutePath'
])
const MAX_DEPTH = 4

type Found = { field: string; value: unknown }

function collectFields(value: unknown, found: Found[], depth = 0): void {
  if (depth > MAX_DEPTH || typeof value !== 'object' || value === null) {
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectFields(item, found, depth + 1)
    }
    return
  }
  for (const [field, child] of Object.entries(value)) {
    found.push({ field, value: child })
    collectFields(child, found, depth + 1)
  }
}

const strings = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : []

function looksAbsolute(path: string): boolean {
  return isAbsolute(path) || /^[a-zA-Z]:/.test(path) || path.startsWith('~')
}

/** Lexical: a link inside the folder is not followed. The guest has a shell anyway. */
export function insidePrivateFolder(root: string, path: string): boolean {
  if (!root || path.startsWith('~')) {
    return false
  }
  const fold = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value)
  const within = relative(fold(resolve(root)), fold(resolve(path)))
  return within === '' || (within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within))
}

async function inWorkspace(
  runtime: PrivateFolderRuntime,
  folder: PrivateFolderScope,
  selector: string
): Promise<boolean> {
  if (!folder.workspaceId) {
    return false
  }
  const key = folderWorkspaceKey(folder.workspaceId)
  const bare = selector.startsWith('id:') ? selector.slice(3) : selector
  if (bare === folder.workspaceId || workspaceKeyOfRow(bare) === key) {
    return true
  }
  try {
    const { id } = await runtime.parts.catalog.showManagedWorktree(selector, undefined, {
      matchFolders: true
    })
    return workspaceKeyOfRow(id) === key
  } catch {
    // Unresolvable selectors must not reveal whether a workspace exists.
    return false
  }
}

async function terminalInWorkspace(
  runtime: PrivateFolderRuntime,
  folder: PrivateFolderScope,
  handle: string
): Promise<boolean> {
  try {
    return await inWorkspace(
      runtime,
      folder,
      (await runtime.parts.queries.showTerminal(handle)).worktreeId
    )
  } catch {
    return false
  }
}

async function agentSessionInWorkspace(
  runtime: PrivateFolderRuntime,
  folder: PrivateFolderScope,
  sessionId: string
): Promise<boolean> {
  try {
    const record = (await runtime.openAgentSessionRecordStore()).getRecord(sessionId)
    return record ? await inWorkspace(runtime, folder, record.location.workspaceId) : false
  } catch {
    return false
  }
}

/** Null when the call stays in the guest's workspace and folder; else why it is refused. */
export async function admitPrivateFolderParams(
  runtime: PrivateFolderRuntime,
  folder: PrivateFolderScope,
  methodName: string,
  params: unknown
): Promise<string | null> {
  const found: Found[] = []
  collectFields(params, found)
  const outside = `This private-folder session works only in its own folder workspace ('${methodName}').`
  for (const { field, value } of found) {
    if (PROJECT_FIELDS.has(field) && value !== undefined && value !== null) {
      return outside
    }
    if (PATH_FIELDS.has(field)) {
      const absolute = strings(value).filter(looksAbsolute)
      if (absolute.some((path) => !insidePrivateFolder(folder.root, path))) {
        return outside
      }
    }
    for (const selector of WORKSPACE_FIELDS.has(field) ? strings(value) : []) {
      if (!(await inWorkspace(runtime, folder, selector))) {
        return outside
      }
    }
    for (const handle of TERMINAL_FIELDS.has(field) ? strings(value) : []) {
      if (!(await terminalInWorkspace(runtime, folder, handle))) {
        return outside
      }
    }
    if (field === 'sessionId' && methodName.startsWith('agentSession.')) {
      for (const sessionId of strings(value)) {
        if (!(await agentSessionInWorkspace(runtime, folder, sessionId))) {
          return outside
        }
      }
    }
  }
  return null
}
