// Starts the bot mirror for this runtime once it links devices through Topo Cloud.
import {
  createBotTurnsCloud,
  TOPO_CLOUD_BOT_TURNS_FLAG
} from '../../shared/bot-mirror/bot-turns-cloud-contract'
import type { AccountDeviceSync } from '../account-devices/account-device-sync'
import { connectorAccountCloudCall } from '../connector-cloud/connector-token-mint'
import { loadOrCreateHostInstallationId } from '../runtime/hosts/platform-probe/host-descriptor'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { isActiveCloudFlagOn } from '../topo-profiles/cloud-auth/active-team-capabilities'
import { getTopoCloudAuthConfig } from '../topo-profiles/cloud-auth/profile-cloud-auth-config'
import { TopoCloudRequestError } from '../topo-profiles/cloud-auth/profile-cloud-request-error'
import { setBotMirrorService } from './bot-mirror-installed'
import { BotMirrorService } from './bot-mirror-service'

export function installBotMirror(options: {
  runtime: TopoRuntimeService
  devices: AccountDeviceSync
  profileUserDataPath: string
  machineName: () => string
}): BotMirrorService | null {
  const auth = getTopoCloudAuthConfig()
  if (!auth.configured) {
    return null
  }
  const call = connectorAccountCloudCall(auth.config, options.profileUserDataPath)
  const service = new BotMirrorService({
    runtime: options.runtime,
    userDataPath: options.profileUserDataPath,
    machineLabel: () => options.machineName().slice(0, 200) || 'Topo',
    cloudEnabled: () => isActiveCloudFlagOn(TOPO_CLOUD_BOT_TURNS_FLAG),
    cloud: createBotTurnsCloud({
      apiBaseUrl: auth.config.apiBaseUrl,
      fetch: globalThis.fetch,
      withAccessToken: async (operation) => {
        const answer = await call((accessToken) => operation(accessToken))
        return answer.status === 'ok' ? answer : { status: 'signed-out' }
      },
      httpError: (statusCode, errorCode) => new TopoCloudRequestError(statusCode, errorCode)
    }),
    hosts: {
      machineId: () => loadOrCreateHostInstallationId(options.profileUserDataPath),
      devices: () => {
        const state = options.devices.current()
        return state.status === 'on' ? state.devices : []
      },
      environmentOf: async (machineId) => options.devices.environmentOf(machineId)
    }
  })
  setBotMirrorService(service)
  service.start()
  return service
}
