import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The cloud/ pnpm workspace, so tracing and Turbopack don't pick the repository root's lockfile.
const workspaceRoot = join(dirname(fileURLToPath(import.meta.url)), '../..')

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Next's build-time check can't drive TypeScript 7 (tsgo); `pnpm typecheck` runs tsc instead.
  typescript: { ignoreBuildErrors: true },
  serverExternalPackages: ['@libsql/client', 'libsql'],
  outputFileTracingRoot: workspaceRoot,
  turbopack: { root: workspaceRoot },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' }
        ]
      }
    ]
  }
}

export default nextConfig
