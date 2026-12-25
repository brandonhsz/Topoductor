// Wires account device linking to this process: its Topo sign-in, its runtime as a host, the
// paired-server store as a client, and the window's device list.
import { BrowserWindow, ipcMain } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { AccountDeviceOffer } from '../../shared/account-devices/account-device-offer'
import {
  createAccountDevicesCloud,
  TOPO_CLOUD_ACCOUNT_DEVICES_FLAG
} from '../../shared/account-devices/account-devices-cloud-contract'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  preferredEndpoint,
  type KnownRuntimeEnvironment
} from '../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  addOrUpdateEnvironmentFromPairingCode,
  listEnvironments,
  removeEnvironment,
  updateEnvironmentFromPairingCode
} from '../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  accountHostDeviceToken,
  accountHostMachineIdOf,
  setAccountHosts,
  type AccountHost
} from '../../shared/remote-runtime/pairing/account-host-keys'
import { PAIRING_OFFER_VERSION } from '../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { encodePairingOffer } from '../../shared/remote-runtime/pairing/pairing'
import { runtimeRelayEndpoint } from '../../shared/remote-runtime/pairing/runtime-relay-endpoint'
import { connectorAccountCloudCall } from '../connector-cloud/connector-token-mint'
import { publishRuntimeEnvironmentCatalogChanged } from '../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import {
  retireRemovedRuntimeEnvironment,
  type RemovedServerStore
} from '../ipc/runtime-environments/catalog/runtime-environment-removal-cleanup'
import { runBeforeRuntimeEnvironmentRemoval } from '../ipc/runtime-environments/catalog/runtime-environment-removal-hooks'
import { clearRuntimeEnvironmentManualDisconnect } from '../ipc/runtime-environments/connectivity/runtime-environment-manual-disconnect'
import { deriveRelayHostId } from '../runtime/mobile-cloud-relay/director/relay-http-client'
import { loadOrCreateHostInstallationId } from '../runtime/hosts/platform-probe/host-descriptor'
import type { TopoRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import {
  isActiveCloudFlagOn,
  onTeamCapabilitiesInvalidated
} from '../topo-profiles/cloud-auth/active-team-capabilities'
import { getTopoCloudAuthConfig } from '../topo-profiles/cloud-auth/profile-cloud-auth-config'
import { TopoCloudRequestError } from '../topo-profiles/cloud-auth/profile-cloud-request-error'
import {
  loadOrCreateAccountDeviceIdentity,
  type AccountDeviceIdentity
} from './account-device-identity'
import { onConnectorWake } from '../connector-cloud/connector-wake-listeners'
import { AccountDeviceLinkStore, type AccountDeviceLink } from './account-device-link-store'
import {
  AccountDeviceSync,
  type AccountDeviceServers,
  type AccountDevicesState
} from './account-device-sync'

export const ACCOUNT_DEVICES_CHANGED_CHANNEL = 'accountDevices:changed'

export type AccountDevicesInstallOptions = {
  kind: 'desktop' | 'server'
  rpcServer: Pick<
    TopoRuntimeRpcServer,
    | 'canHostAccountDevices'
    | 'getE2EEKeypair'
    | 'mintAccountDeviceOffer'
    | 'mintAccountPhoneOffer'
    | 'forgetAccountDevices'
  >
  machineName: () => string
  /** The profile folder holding this device's Topo sign-in, install id and account keys. */
  profileUserDataPath: string
  /** Where the paired-server store lives. */
  environmentsUserDataPath: () => string
  store: RemovedServerStore
  invalidateTransport: (environmentId: string) => Promise<void> | void
}

const MachineArgs = lazyZodSchema(() => z.object({ machineId: z.string().min(1).max(128) }))

/** Null when this build has no Topo Cloud sign-in. */
export function installAccountDevices(
  options: AccountDevicesInstallOptions
): AccountDeviceSync | null {
  const auth = getTopoCloudAuthConfig()
  if (!auth.configured) {
    return null
  }
  const links = new AccountDeviceLinkStore(options.profileUserDataPath)
  let identity: AccountDeviceIdentity | null = null
  const loadIdentity = async () =>
    (identity = await loadOrCreateAccountDeviceIdentity(options.profileUserDataPath))
  void loadIdentity().catch((error: unknown) =>
    console.warn('[account-devices] keys unavailable', error)
  )
  setAccountHosts(accountHostRegistry(links, () => identity))
  const call = connectorAccountCloudCall(auth.config, options.profileUserDataPath)
  const sync = new AccountDeviceSync({
    cloud: createAccountDevicesCloud({
      apiBaseUrl: auth.config.apiBaseUrl,
      fetch: globalThis.fetch,
      withAccessToken: async (operation) => {
        const answer = await call((accessToken) => operation(accessToken))
        return answer.status === 'ok' ? answer : { status: 'signed-out' }
      },
      httpError: (statusCode, errorCode) => new TopoCloudRequestError(statusCode, errorCode)
    }),
    enabled: () => isActiveCloudFlagOn(TOPO_CLOUD_ACCOUNT_DEVICES_FLAG),
    self: async () => ({
      machineId: await loadOrCreateHostInstallationId(options.profileUserDataPath),
      kind: options.kind,
      label: options.machineName().slice(0, 200) || 'Topo',
      platform: `${process.platform}-${process.arch}`,
      topoVersion: getAppEnvironment().getVersion()
    }),
    identity: loadIdentity,
    host: {
      reach: () => {
        const keypair = options.rpcServer.getE2EEKeypair()
        return keypair && options.rpcServer.canHostAccountDevices()
          ? { publicKey: keypair.publicKeyB64, relayHostId: deriveRelayHostId(keypair.publicKey) }
          : null
      },
      mint: (ask) => options.rpcServer.mintAccountDeviceOffer(ask),
      mintPhone: (ask) => options.rpcServer.mintAccountPhoneOffer(ask),
      forget: (revoked) => void options.rpcServer.forgetAccountDevices(revoked)
    },
    links,
    servers: accountDeviceServers(options),
    publish: publishState
  })
  registerIpc(sync)
  onTeamCapabilitiesInvalidated(() => sync.refresh())
  onConnectorWake(() => sync.refresh())
  sync.start()
  return sync
}

function accountHostRegistry(
  links: AccountDeviceLinkStore,
  identity: () => AccountDeviceIdentity | null
) {
  const hostOf = (link: AccountDeviceLink | undefined): AccountHost | null => {
    const keys = identity()
    if (!link?.offer || !keys || link.dismissed || link.pairedByHand) {
      return null
    }
    const { hostMachineId } = link
    return {
      credential: { kind: 'device-key', deviceId: link.offer.deviceId, sign: keys.sign },
      relay: {
        entry: () => links.get(hostMachineId),
        // Only the link's own fields change here; the rest of the entry is read fresh.
        save: (next) => {
          const current = links.get(hostMachineId)
          if (current) {
            links.put({
              ...current,
              refusedInvite: next.refusedInvite,
              pendingResume: next.pendingResume,
              resume: next.resume
            })
          }
        }
      }
    }
  }
  return {
    host: (hostMachineId: string) => hostOf(links.get(hostMachineId)),
    hostOfEnvironment: (environmentId: string) => hostOf(links.byEnvironment(environmentId))
  }
}

function accountDeviceServers(options: AccountDevicesInstallOptions): AccountDeviceServers {
  const userData = options.environmentsUserDataPath
  return {
    save: async (link: AccountDeviceLink, offer: AccountDeviceOffer, label: string) => {
      const environments = await listEnvironments(userData())
      const sameHost = environments.find(
        (environment) => hostKeyOf(environment) === offer.hostPublicKeyB64
      )
      if (sameHost && accountLinkOf(sameHost) !== link.hostMachineId) {
        return null
      }
      const pairingCode = encodePairingOffer({
        v: PAIRING_OFFER_VERSION,
        endpoint: runtimeRelayEndpoint(offer.relay),
        deviceToken: accountHostDeviceToken(link.hostMachineId),
        publicKeyB64: offer.hostPublicKeyB64,
        pairedDeviceId: offer.deviceId,
        scope: 'runtime'
      })
      const current =
        (link.environmentId &&
          environments.find((environment) => environment.id === link.environmentId)) ||
        sameHost
      let environmentId: string
      if (current) {
        environmentId = (
          await updateEnvironmentFromPairingCode(userData(), current.id, { pairingCode })
        ).id
        await options.invalidateTransport(environmentId)
      } else {
        const outcome = await addOrUpdateEnvironmentFromPairingCode(userData(), {
          name: uniqueName(label, environments),
          pairingCode
        })
        environmentId = outcome.environment.id
      }
      clearRuntimeEnvironmentManualDisconnect(environmentId)
      publishRuntimeEnvironmentCatalogChanged()
      return environmentId
    },
    exists: async (environmentId) =>
      (await listEnvironments(userData())).some((environment) => environment.id === environmentId),
    remove: async (environmentId) => {
      await runBeforeRuntimeEnvironmentRemoval(environmentId)
      const removed = await removeEnvironment(userData(), environmentId)
      void retireRemovedRuntimeEnvironment(
        removed.id,
        options.invalidateTransport,
        options.store,
        userData()
      )
      publishRuntimeEnvironmentCatalogChanged()
    }
  }
}

function hostKeyOf(environment: KnownRuntimeEnvironment): string | null {
  try {
    return preferredEndpoint(environment).publicKeyB64
  } catch {
    return null
  }
}

function accountLinkOf(environment: KnownRuntimeEnvironment): string | null {
  try {
    return accountHostMachineIdOf(preferredEndpoint(environment).deviceToken)
  } catch {
    return null
  }
}

/** Server names are unique, case-insensitively; a second "Laptop" becomes "Laptop (2)". */
export function uniqueName(label: string, environments: readonly { name: string }[]): string {
  const taken = new Set(environments.map((environment) => environment.name.toLowerCase()))
  if (!taken.has(label.toLowerCase())) {
    return label
  }
  for (let index = 2; ; index++) {
    const candidate = `${label} (${index})`
    if (!taken.has(candidate.toLowerCase())) {
      return candidate
    }
  }
}

function publishState(state: AccountDevicesState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      try {
        window.webContents.send(ACCOUNT_DEVICES_CHANGED_CHANNEL, state)
      } catch {
        // A renderer can disappear between isDestroyed() and send().
      }
    }
  }
}

function registerIpc(sync: AccountDeviceSync): void {
  for (const channel of [
    'accountDevices:state',
    'accountDevices:refresh',
    'accountDevices:revoke',
    'accountDevices:relink'
  ]) {
    ipcMain.removeHandler(channel)
  }
  ipcMain.handle('accountDevices:state', () => sync.current())
  ipcMain.handle('accountDevices:refresh', () => sync.refresh())
  ipcMain.handle('accountDevices:revoke', (_event, raw: unknown) =>
    sync.revoke(MachineArgs.parse(raw).machineId)
  )
  ipcMain.handle('accountDevices:relink', (_event, raw: unknown) =>
    sync.relink(MachineArgs.parse(raw).machineId)
  )
}
