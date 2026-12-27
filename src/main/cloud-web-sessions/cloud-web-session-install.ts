// Wires Topo Cloud web sessions to this process's runtime listener, settings and Topo sign-in.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeSecureFileAsync } from '../../shared/secure-storage/secure-file-async-write'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { getTopoCloudAuthConfig } from '../topo-profiles/cloud-auth/profile-cloud-auth-config'
import { loadOrCreateHostInstallationId } from '../runtime/hosts/platform-probe/host-descriptor'
import type { TopoRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import type { Repo } from '../../shared/repository/repo-types'
import { createCloudWebSessionCloud } from './cloud-web-session-cloud-client'
import {
  cloudWebSessionMirrorOf,
  cloudWebSessionRepoIdsOf,
  withCloudWebSessionMirror,
  type CloudWebSessionScopeSettings
} from './cloud-web-session-scope'
import { CloudWebSessionHost } from './cloud-web-session-host'
import { sealCloudWebSessionOffer } from './cloud-web-session-offer-seal'
import { onConnectorWake } from '../connector-cloud/connector-wake-listeners'
import { resolveCloudflaredBinary } from './cloudflared-binary'
import { startQuickTunnelWithRetry } from './cloudflared-quick-tunnel'
import { ensurePrivateFolder } from './private-folder/private-folder-location'

const DEVICE_LEDGER_FILE = 'cloud-web-session-devices.json'
// A browser must open its link within this long; the session itself lasts until it stops.
const OFFER_TTL_MS = 10 * 60_000
// Topo Cloud's own caps on a host's repo report.
const MAX_REPORTED_REPOS = 200
const MAX_REPO_ID_LENGTH = 300
const WILDCARD_HOSTS = new Set(['0.0.0.0', '[::]', '::'])

export type CloudWebSessionInstallOptions = {
  rpcServer: Pick<
    TopoRuntimeRpcServer,
    | 'getWebSocketEndpoint'
    | 'createPairingOffer'
    | 'revokeRuntimeAccess'
    | 'deviceApprovals'
  >
  settings: {
    getSettings: () => Pick<GlobalSettings, 'cloudWebSessionsEnabled'> &
      CloudWebSessionScopeSettings
    onSettingsChanged: (listener: (updates: Partial<GlobalSettings>) => void) => () => void
  }
  machineName: () => string
  /** The profile folder holding this host's Topo sign-in and install id. */
  profileUserDataPath: string
  /** The folder holding the pairing registry, where the device ledger sits beside it. */
  pairingUserDataPath: string
  hasWebClient: boolean
  repos: () => readonly Pick<Repo, 'id' | 'displayName'>[]
  /** Tells connected browsers to re-read their lists after a rescope. */
  onRepoViewChanged: () => void
  /** The id of the folder workspace for a private folder, made the first time. */
  privateFolderWorkspace: (folder: { root: string; name: string }) => Promise<string>
}

/** The http origin cloudflared forwards to: the listener's own address, loopback for a wildcard bind. */
export function listenerOriginOf(webSocketEndpoint: string | null): string | null {
  if (!webSocketEndpoint) {
    return null
  }
  const url = new URL(webSocketEndpoint)
  const host = WILDCARD_HOSTS.has(url.hostname) ? '127.0.0.1' : url.hostname
  return `http://${host}:${url.port}`
}

async function readLedger(path: string): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** The guest's folder and its folder workspace; null for a name with nothing usable in it. */
async function privateFolderWithWorkspace(
  asked: { name: string; sessionId: string },
  options: Pick<CloudWebSessionInstallOptions, 'privateFolderWorkspace'>
) {
  const folder = await ensurePrivateFolder(asked.name, asked.sessionId)
  return folder ? { ...folder, workspaceId: await options.privateFolderWorkspace(folder) } : null
}

/** Null when this build has no Topo Cloud sign-in. */
export function installCloudWebSessions(
  options: CloudWebSessionInstallOptions
): CloudWebSessionHost | null {
  const auth = getTopoCloudAuthConfig()
  if (!auth.configured) {
    return null
  }
  const { rpcServer, profileUserDataPath } = options
  const ledgerPath = join(options.pairingUserDataPath, DEVICE_LEDGER_FILE)
  const host = new CloudWebSessionHost({
    enabled: () => options.settings.getSettings().cloudWebSessionsEnabled === true,
    onEnabledChanged: (listener) =>
      options.settings.onSettingsChanged((updates) => {
        if ('cloudWebSessionsEnabled' in updates) {
          listener()
        }
      }),
    onRepoScopeChanged: (listener) =>
      options.settings.onSettingsChanged((updates) => {
        if ('cloudWebSessionRepoIds' in updates) {
          listener()
          options.onRepoViewChanged()
        }
      }),
    rescopeDevice: (deviceId, askedRepoIds) => {
      const repoIds = cloudWebSessionRepoIdsOf(options.settings.getSettings(), askedRepoIds)
      rpcServer.deviceApprovals.setVisibleRepoIds(deviceId, repoIds)
    },
    cloud: createCloudWebSessionCloud(auth.config, profileUserDataPath),
    machine: async () => ({
      machineId: await loadOrCreateHostInstallationId(profileUserDataPath),
      label: options.machineName(),
      platform: `${process.platform}-${process.arch}`,
      topoVersion: getAppEnvironment().getVersion(),
      repos: options
        .repos()
        .filter((repo) => repo.id.length <= MAX_REPO_ID_LENGTH)
        .slice(0, MAX_REPORTED_REPOS)
        .map((repo) => ({ id: repo.id, name: repo.displayName.slice(0, 200) }))
    }),
    hasWebClient: () => options.hasWebClient,
    listenerOrigin: () => listenerOriginOf(rpcServer.getWebSocketEndpoint()),
    startTunnel: async (origin) =>
      startQuickTunnelWithRetry({
        binary: await resolveCloudflaredBinary({ userDataPath: profileUserDataPath }),
        origin,
        workFolder: join(profileUserDataPath, 'cloudflared'),
        probePath: '/web-index.html'
      }),
    mintOffer: async (publicWebSocketUrl, expiresAt, askedRepoIds, askedFolder) => {
      const scope = options.settings.getSettings()
      // A private folder replaces the repo view: that browser is shown its folder workspace alone.
      const privateFolder =
        askedFolder === undefined
          ? undefined
          : await privateFolderWithWorkspace(askedFolder, options).catch(() => null)
      if (privateFolder === null) {
        return { ok: false, error: 'private_folder_unavailable' }
      }
      const visibleRepoIds = privateFolder
        ? undefined
        : cloudWebSessionRepoIdsOf(scope, askedRepoIds)
      const offer = rpcServer.createPairingOffer({
        address: publicWebSocketUrl,
        name: `Topo Cloud web · ${new Date().toLocaleString()}`,
        scope: 'runtime',
        // The tunnel reaches the listener over loopback, so the grant must never widen the bind.
        reach: 'this-computer',
        access: 'full',
        offerTtlMs: Math.min(OFFER_TTL_MS, Math.max(1_000, expiresAt - Date.now())),
        isolated: true,
        isolatedRow: { visibleRepoIds, privateFolder }
      })
      if (!offer.available) {
        return { ok: false, error: offer.reason }
      }
      if (!offer.webClientUrl) {
        return { ok: false, error: 'host_without_web_client' }
      }
      return {
        ok: true,
        webClientUrl: withCloudWebSessionMirror(offer.webClientUrl, cloudWebSessionMirrorOf(scope)),
        deviceId: offer.deviceId
      }
    },
    revokeDevice: (deviceId) => {
      rpcServer.revokeRuntimeAccess(deviceId)
    },
    seal: sealCloudWebSessionOffer,
    // The fragment keeps the token out of every server log on the way.
    shareUrl: (token) => `${new URL('/s', `${auth.config.apiBaseUrl}/`).toString()}#${token}`,
    deviceLedger: {
      read: () => readLedger(ledgerPath),
      write: async (deviceIds) => {
        await writeSecureFileAsync(ledgerPath, JSON.stringify(deviceIds), { durable: true })
      }
    }
  })
  host.start()
  onConnectorWake(() => host.pollNow())
  return host
}
