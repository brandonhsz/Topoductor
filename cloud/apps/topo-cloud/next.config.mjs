import { join } from 'node:path'

// The cloud/ pnpm workspace, so tracing and Turbopack don't pick the repository root's lockfile.
const workspaceRoot = join(import.meta.dirname, '../..')

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // The traced copy that scripts/package-self-host-release.mjs turns into a portable folder.
  ...(process.env.TOPO_CLOUD_SELF_HOST_BUILD === '1' ? { output: 'standalone' } : {}),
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
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' }
        ]
      }
    ]
  }
}

export default nextConfig
