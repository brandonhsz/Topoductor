import { pollConnector } from '../../../../src/connector/connector-poll'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// A poll holds a few seconds at most (connector-poll.ts).
export const maxDuration = 60

export const POST = jsonEndpoint(pollConnector)
