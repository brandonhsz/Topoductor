import { shareLandingPage } from '../../../../src/packages/package-shares'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, context: { params: Promise<{ shareId: string }> }) {
  return shareLandingPage((await context.params).shareId, 'skill')
}
