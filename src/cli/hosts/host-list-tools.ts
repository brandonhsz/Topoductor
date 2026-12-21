import {
  HOST_TOOLS_METHOD,
  HOST_TOOLS_RUNTIME_CAPABILITY,
  type HostToolsReport
} from '../../shared/execution-host/host-tools'
import type { RuntimeStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import type { HostListEntry } from './host-format'

const HOST_TOOLS_TIMEOUT_MS = 30_000

/** What one host can build with; the error code when it could not say, never "no tools". */
export type HostToolsAnswer = { tools: HostToolsReport } | { toolsUnknown: string }

export async function readHostTools(client: Pick<RuntimeClient, 'call'>): Promise<HostToolsAnswer> {
  try {
    const { capabilities } = (await client.call<RuntimeStatus>('status.get')).result
    if (!capabilities?.includes(HOST_TOOLS_RUNTIME_CAPABILITY)) {
      return { toolsUnknown: 'incompatible_runtime' }
    }
    return { tools: (await client.call<HostToolsReport>(HOST_TOOLS_METHOD)).result }
  } catch (error) {
    return { toolsUnknown: error instanceof RuntimeClientError ? error.code : 'runtime_error' }
  }
}

/** Asks this machine and every paired server at once; SSH targets run no Topo to answer. */
export async function withHostTools(
  hosts: readonly HostListEntry[],
  userDataPath: string
): Promise<HostListEntry[]> {
  return Promise.all(
    hosts.map(async (host) => {
      if (host.kind !== 'local' && host.kind !== 'environment') {
        return host
      }
      const client = new RuntimeClient(
        userDataPath,
        HOST_TOOLS_TIMEOUT_MS,
        null,
        host.kind === 'local' ? null : host.id
      )
      return { ...host, ...(await readHostTools(client)) }
    })
  )
}
