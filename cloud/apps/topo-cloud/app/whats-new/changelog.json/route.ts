import { NUDGE_CACHE_CONTROL } from '../../../src/whats-new/update-nudge'

export const runtime = 'nodejs'
export const dynamic = 'force-static'

// Rich update cards (src/main/updater/releases/updater-changelog.ts); none yet, so updates show their Novedades.
export function GET(): Response {
  return Response.json([], { headers: { 'cache-control': NUDGE_CACHE_CONTROL } })
}
