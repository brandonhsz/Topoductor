import { isKnownDesktopClient } from '../../../../../../src/auth/desktop-clients'
import { jsonResponse } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The desktop probes this before a server sign-in: 200 for a client this cloud accepts. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ clientId: string }> }
): Promise<Response> {
  const { clientId } = await params
  return isKnownDesktopClient(clientId)
    ? jsonResponse({ clientId })
    : jsonResponse({ error: 'unknown_client' }, 404)
}
