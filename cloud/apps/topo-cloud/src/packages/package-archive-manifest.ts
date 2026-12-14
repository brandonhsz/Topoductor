// Reads the manifest a desktop package archive (gzip'd ustar) carries, to learn what was uploaded:
// a skill (`manifest.json`), a skill bundle or a Topo (bot). The desktop verifies every file on
// install; here only the identity and the listing fields are taken, after a shape check.
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'

export type PackageKind = 'skill' | 'bundle' | 'bot'

export type PackageArchiveManifest = {
  kind: PackageKind
  packageId: string
  versionId: string
  name: string
  description: string
  packageDigest: string
  manifest: Record<string, unknown>
}

const BLOCK = 512
const MAX_EXPANDED_BYTES = 40 * 1024 * 1024
const MAX_MANIFEST_BYTES = 1024 * 1024
const ID = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const SHA256 = z.string().regex(/^[a-f0-9]{64}$/)

const MANIFEST_PATHS: Record<string, PackageKind> = {
  'manifest.json': 'skill',
  'dev.topo.skill-sharing/manifest.json': 'bundle',
  'dev.topo.bot-sharing/manifest.json': 'bot'
}

const SkillManifest = z.looseObject({
  schemaVersion: z.literal(1),
  packageId: ID,
  versionId: ID,
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  description: z.string().max(4096),
  packageDigest: SHA256,
  files: z.array(z.unknown()).min(1)
})

const BundleManifest = z.looseObject({
  schemaVersion: z.literal(1),
  packageId: ID,
  versionId: ID,
  bundleName: z.string().min(1).max(64),
  description: z.string().max(4096),
  bundleDigest: SHA256,
  skills: z.array(z.unknown()).min(1)
})

const BotManifest = z.looseObject({
  schemaVersion: z.literal(1),
  kind: z.literal('bot'),
  packageId: ID,
  versionId: ID,
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  displayName: z.string().min(1).max(80),
  description: z.string().max(200),
  botDigest: SHA256,
  files: z.array(z.unknown()).min(2)
})

export class PackageArchiveError extends Error {}

function field(header: Buffer, offset: number, length: number): string {
  const raw = header.subarray(offset, offset + length)
  const end = raw.indexOf(0)
  return raw.subarray(0, end === -1 ? length : end).toString('utf8')
}

function octal(header: Buffer, offset: number, length: number): number {
  const text = field(header, offset, length).trim()
  if (!/^[0-7]+$/.test(text)) {
    throw new PackageArchiveError('skill_package_archive_invalid')
  }
  return Number.parseInt(text, 8)
}

function parse(kind: PackageKind, value: unknown): PackageArchiveManifest {
  if (kind === 'skill') {
    const m = SkillManifest.safeParse(value)
    if (m.success) {
      return { kind, packageId: m.data.packageId, versionId: m.data.versionId, name: m.data.name, description: m.data.description, packageDigest: m.data.packageDigest, manifest: m.data }
    }
  } else if (kind === 'bundle') {
    const m = BundleManifest.safeParse(value)
    if (m.success) {
      return { kind, packageId: m.data.packageId, versionId: m.data.versionId, name: m.data.bundleName, description: m.data.description, packageDigest: m.data.bundleDigest, manifest: m.data }
    }
  } else {
    const m = BotManifest.safeParse(value)
    if (m.success) {
      return { kind, packageId: m.data.packageId, versionId: m.data.versionId, name: m.data.name, description: m.data.description, packageDigest: m.data.botDigest, manifest: m.data }
    }
  }
  throw new PackageArchiveError('skill_package_manifest_invalid')
}

export function readPackageArchiveManifest(archive: Buffer): PackageArchiveManifest {
  let tar: Buffer
  try {
    tar = gunzipSync(archive, { maxOutputLength: MAX_EXPANDED_BYTES })
  } catch (error) {
    throw new PackageArchiveError(
      (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'
        ? 'skill_package_expanded_size_limit'
        : 'skill_package_archive_invalid'
    )
  }
  for (let offset = 0; offset + BLOCK <= tar.length; ) {
    const header = tar.subarray(offset, offset + BLOCK)
    if (header.every((byte) => byte === 0)) {
      break
    }
    const name = field(header, 0, 100)
    const prefix = field(header, 345, 155)
    const path = prefix ? `${prefix}/${name}` : name
    const size = octal(header, 124, 12)
    const type = String.fromCharCode(header[156] ?? 0)
    const kind = MANIFEST_PATHS[path]
    if (kind && (type === '0' || type === '\0')) {
      if (size > MAX_MANIFEST_BYTES || offset + BLOCK + size > tar.length) {
        throw new PackageArchiveError('skill_package_manifest_invalid')
      }
      let value: unknown
      try {
        value = JSON.parse(tar.subarray(offset + BLOCK, offset + BLOCK + size).toString('utf8'))
      } catch {
        throw new PackageArchiveError('skill_package_manifest_invalid')
      }
      return parse(kind, value)
    }
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK
  }
  throw new PackageArchiveError('skill_package_manifest_missing')
}
