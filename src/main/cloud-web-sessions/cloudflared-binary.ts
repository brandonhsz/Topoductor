// Finds cloudflared on the host, or fetches one pinned, hash-checked release into Topo's data folder.
import { createHash } from 'node:crypto'
import { chmod, mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { resolveCommandOnLocalPath } from '../ipc/command-path/command-path-resolver'
import { hostShellEnvironment } from '../runtime/agent-session/environment/structured-agent-shell-environment'

export const CLOUDFLARED_PINNED_VERSION = '2026.11.2'

type PinnedAsset = { name: string; sha256: string; archive: 'tgz' | 'raw' }

// SHA-256 of each release asset as published with the release.
const PINNED_ASSETS: Readonly<Record<string, PinnedAsset>> = {
  'darwin-arm64': {
    name: 'cloudflared-darwin-arm64.tgz',
    sha256: 'f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55',
    archive: 'tgz'
  },
  'darwin-x64': {
    name: 'cloudflared-darwin-amd64.tgz',
    sha256: '6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311',
    archive: 'tgz'
  },
  'linux-x64': {
    name: 'cloudflared-linux-amd64',
    sha256: '56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf',
    archive: 'raw'
  },
  'linux-arm64': {
    name: 'cloudflared-linux-arm64',
    sha256: '04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281',
    archive: 'raw'
  },
  'win32-x64': {
    name: 'cloudflared-windows-amd64.exe',
    sha256: '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113',
    archive: 'raw'
  }
}

const MAX_DOWNLOAD_BYTES = 128 * 1024 * 1024

export class CloudflaredUnavailableError extends Error {
  constructor(readonly code: 'unsupported_platform' | 'download_failed' | 'checksum_mismatch') {
    super(`cloudflared_${code}`)
  }
}

export type CloudflaredBinaryDeps = {
  platform?: NodeJS.Platform
  arch?: string
  userDataPath: string
  fetchImpl?: typeof globalThis.fetch
  findOnPath?: () => Promise<string | null>
}

function executableName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
}

export function pinnedCloudflaredAsset(
  platform: NodeJS.Platform,
  arch: string
): PinnedAsset | null {
  return PINNED_ASSETS[`${platform}-${arch}`] ?? null
}

async function findCloudflaredOnPath(platform: NodeJS.Platform): Promise<string | null> {
  return resolveCommandOnLocalPath('cloudflared', { platform, env: await hostShellEnvironment() })
}

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() === true
}

/** The one regular file in a gzip'd tar, as cloudflared's macOS archives hold. */
export async function extractSingleFileFromTgz(
  archive: Uint8Array,
  wanted: string
): Promise<Buffer> {
  const tar = await promisify(gunzip)(archive)
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512)
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '')
    if (!name) {
      break
    }
    const size = Number.parseInt(header.subarray(124, 136).toString('utf8').trim() || '0', 8)
    const type = String.fromCharCode(header[156] ?? 0)
    const body = offset + 512
    if ((type === '0' || type === '\0') && name.split('/').pop() === wanted) {
      return Buffer.from(tar.subarray(body, body + size))
    }
    offset = body + Math.ceil(size / 512) * 512
  }
  throw new CloudflaredUnavailableError('download_failed')
}

async function downloadPinned(asset: PinnedAsset, fetchImpl: typeof globalThis.fetch) {
  const url = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_PINNED_VERSION}/${asset.name}`
  const response = await fetchImpl(url, { redirect: 'follow' }).catch(() => null)
  if (!response?.ok) {
    throw new CloudflaredUnavailableError('download_failed')
  }
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (declared > MAX_DOWNLOAD_BYTES) {
    throw new CloudflaredUnavailableError('download_failed')
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length > MAX_DOWNLOAD_BYTES) {
    throw new CloudflaredUnavailableError('download_failed')
  }
  if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
    throw new CloudflaredUnavailableError('checksum_mismatch')
  }
  return bytes
}

/** A cloudflared to run: the host's own first, else the pinned release, downloaded once. */
export async function resolveCloudflaredBinary(deps: CloudflaredBinaryDeps): Promise<string> {
  const platform = deps.platform ?? process.platform
  const arch = deps.arch ?? process.arch
  const onPath = await (deps.findOnPath ?? (() => findCloudflaredOnPath(platform)))()
  if (onPath) {
    return onPath
  }
  const asset = pinnedCloudflaredAsset(platform, arch)
  if (!asset) {
    throw new CloudflaredUnavailableError('unsupported_platform')
  }
  const folder = join(deps.userDataPath, 'cloudflared', CLOUDFLARED_PINNED_VERSION)
  const target = join(folder, executableName(platform))
  if (await isFile(target)) {
    return target
  }
  const bytes = await downloadPinned(asset, deps.fetchImpl ?? globalThis.fetch)
  const binary =
    asset.archive === 'tgz' ? await extractSingleFileFromTgz(bytes, 'cloudflared') : bytes
  await mkdir(folder, { recursive: true })
  const partial = `${target}.partial`
  await writeFile(partial, binary, { mode: 0o755 })
  if (platform !== 'win32') {
    await chmod(partial, 0o755)
  }
  await rename(partial, target)
  return target
}
