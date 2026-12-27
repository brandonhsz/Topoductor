/** Before Add persists its record, removal/disable/startup cannot find the connection or detached holder. Every unsuccessful Add must release both here. */
import { errorMessage } from '../../../shared/errors/error-message'
import type { WslHostAddResult } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { TopodHostUnsupportedError } from '../../topod/diagnostics/topod-host-unavailable'
import type { WslHostConnector } from './wsl-host-connector-contract'
import { WslTopodLaunchDeferredError } from '../topod/wsl-topod-connection-errors'
import type { WslTopodConnectIntent } from '../topod/wsl-topod-connection-status'
import {
  offersSetAsideLeftovers,
  WslSetAsideRefusedError
} from '../topod/wsl-topod-set-aside-leftovers'
import {
  WslDistroNotRegisteredError,
  WslDistroVersion1Error,
  wslUnsupportedDistroFixMessage
} from '../discovery/wsl-distro-unsupported'
import { wslHostFailureReason } from './wsl-host-failure-reason'
import { wslHostAddRefusal } from './wsl-host-add-admission'
import { RemoteNodeRuntimeSelfTestError } from '../../managed-server/install/topod-remote-node-runtime-report'
import type { WslTopodConnection } from '../topod/wsl-topod-connection-types'

type WslHostAddRefusal = Extract<WslHostAddResult, { ok: false }>
type AddConnector = Pick<WslHostConnector, 'connect' | 'disconnect' | 'releaseHolder'>

export async function abandonWslHostAdd(connector: AddConnector, distro: string): Promise<void> {
  await connector.disconnect(distro).catch(() => {})
  await connector.releaseHolder(distro).catch(() => {})
}

/** `lateRefusal` is re-read once the connect lands: the setting can change while it runs. */
export async function connectForWslHostAdd(
  connector: AddConnector,
  distro: string,
  lateRefusal: () => WslHostAddRefusal | null,
  options: Pick<WslTopodConnectIntent, 'setAsideLeftovers'> = {}
): Promise<{ connection: WslTopodConnection } | WslHostAddRefusal> {
  let connection: WslTopodConnection
  try {
    connection = await connector.connect(distro, options)
  } catch (error) {
    await abandonWslHostAdd(connector, distro)
    if (error instanceof WslSetAsideRefusedError) {
      const { text, code, params } = error.coded
      return {
        ok: false,
        kind: 'failed',
        message: text,
        errorCode: code,
        errorParams: params,
        leftoverServerFiles: true
      }
    }
    if (error instanceof WslTopodLaunchDeferredError) {
      return {
        ok: false,
        kind: 'deferred',
        message: error.launch.reason,
        ...(offersSetAsideLeftovers(error) ? { leftoverServerFiles: true } : {})
      }
    }
    if (error instanceof WslDistroVersion1Error) {
      return wslHostAddRefusal('unsupported-wsl1', 'wsl1', { distro: error.distro })
    }
    if (error instanceof WslDistroNotRegisteredError) {
      return wslHostAddRefusal('unsupported-distro', 'notRegistered', { distro: error.distro })
    }
    return {
      ok: false,
      kind: connectFailureKind(error),
      message: wslUnsupportedDistroFixMessage(error) ?? errorMessage(error),
      failureReason: wslHostFailureReason(error),
      ...(offersSetAsideLeftovers(error) ? { leftoverServerFiles: true } : {})
    }
  }
  const refusal = lateRefusal()
  if (refusal) {
    await abandonWslHostAdd(connector, distro)
    return refusal
  }
  return { connection }
}

/** A distro Topo can't run in reads apart from a connect that may work on retry. */
function connectFailureKind(error: unknown): WslHostAddRefusal['kind'] {
  return error instanceof TopodHostUnsupportedError ||
    error instanceof RemoteNodeRuntimeSelfTestError
    ? 'unsupported-distro'
    : 'failed'
}
