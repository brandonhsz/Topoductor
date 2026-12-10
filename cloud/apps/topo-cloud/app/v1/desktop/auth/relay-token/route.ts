import { HttpError, jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Why refused: Topo has no hosted relay yet; a self-hosted one uses host-key auth (TOPO_SOLO_RELAY_URL).
export const POST = jsonEndpoint(async () => {
  throw new HttpError(503, 'relay_not_configured')
})
