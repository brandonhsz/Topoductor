import { ConnectorBotLinearCommentRequestSchema } from '@topo-cloud/connector-contract'
import { requireConnectorCaller } from '../../../../../../../src/connector/connector-tokens'
import { noContent, readJsonBody } from '../../../../../../../src/http/json-endpoint'
import { postBotLinearComment } from '../../../../../../../src/linear/linear-actions'
import { linearEndpoint } from '../../../../../../../src/linear/linear-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A comment the bot posts on a Linear issue on its own; one postId posts once. 204. */
export const POST = linearEndpoint<{ params: Promise<{ botId: string }> }>(
  async (config, request, { params }) => {
    const caller = await requireConnectorCaller(request)
    const body = await readJsonBody(request, ConnectorBotLinearCommentRequestSchema, 128 * 1024)
    await postBotLinearComment(config, caller, (await params).botId, body)
    return noContent()
  }
)
