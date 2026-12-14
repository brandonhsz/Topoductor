import { currentUpdateNudge, NUDGE_CACHE_CONTROL } from '../../../src/whats-new/update-nudge'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  return Response.json(await currentUpdateNudge(), {
    headers: { 'cache-control': NUDGE_CACHE_CONTROL }
  })
}
