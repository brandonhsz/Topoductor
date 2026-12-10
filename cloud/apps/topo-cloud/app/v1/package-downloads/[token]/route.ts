import { servePackageDownload } from '../../../../src/packages/package-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  return servePackageDownload((await context.params).token)
}
