// mcpServers.digests/sendable/receive: sending a server from one host's list to another's. The client
// compares hosts by digests, reads the server with its saved values here, and gives it to the other.
import {
  McpServerDigests,
  McpServerReceive,
  McpServerSendable
} from '../../../../shared/rpc-contract/mcp-servers-params'
import {
  mcpSendableServer,
  mcpServerDigests,
  receiveMcpServer
} from '../../../mcp-servers/mcp-host-list-send'
import { McpServersError } from '../../../mcp-servers/mcp-servers-error'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { defineMethod, notShared, type RpcContext } from '../core'
import { onHost } from './mcp-servers/mcp-servers'

/** Saved values leave this host only for a person's own app: never an agent, here or paired. */
function assertPersonApp(context: RpcContext): void {
  const { caller } = context
  const person =
    caller?.kind === 'desktop' ||
    (caller?.kind === 'paired-device' &&
      !isAgentRpcCaller(caller) &&
      context.orchestrationCaller === undefined)
  if (!person) {
    throw new McpServersError(
      'mcp_server_not_for_caller',
      'Only Topo’s app sends a server’s saved values to another host.'
    )
  }
}

export const MCP_SERVER_SEND_METHODS = [
  defineMethod({
    name: 'mcpServers.digests',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: McpServerDigests,
    handler: (params, context) =>
      onHost(context, async () => ({ servers: await mcpServerDigests(params.nonce) }))
  }),
  defineMethod({
    name: 'mcpServers.sendable',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: McpServerSendable,
    handler: (params, context) =>
      onHost(context, async () => {
        assertPersonApp(context)
        return mcpSendableServer(params.id)
      })
  }),
  defineMethod({
    name: 'mcpServers.receive',
    ...notShared('workspace'),
    callers: { phone: 'refused', teammate: 'refused' },
    params: McpServerReceive,
    handler: (params, context) =>
      onHost(
        context,
        () =>
          receiveMcpServer(
            params.config,
            { agentsOff: params.agentsOff, sharedProcess: params.sharedProcess },
            { signal: context.signal }
          ),
        'written'
      )
  })
]
