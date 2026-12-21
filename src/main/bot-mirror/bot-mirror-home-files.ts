// The files a bot's copy carries, read from and written into its home. Only plain files under the
// listed names; links, and anything larger than a copy allows, stay where they are.
import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  BOT_MIRROR_HOME_FILES,
  BOT_MIRROR_HOME_FOLDERS,
  BOT_MIRROR_MAX_FILE_BYTES,
  BOT_MIRROR_MAX_FILES,
  type BotMirrorFile
} from '../../shared/bot-mirror/bot-mirror-contract'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'

const SKIPPED_FOLDERS = new Set(['.git', 'node_modules', '.DS_Store'])

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

async function plainFile(path: string): Promise<{ size: number } | null> {
  const info = await lstat(path).catch(() => null)
  return info?.isFile() ? { size: info.size } : null
}

async function walk(root: string, relative: string, found: string[]): Promise<void> {
  const entries = await readdir(join(root, relative), { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const path = `${relative}/${entry.name}`
    if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) {
      await walk(root, path, found)
    } else if (entry.isFile()) {
      found.push(path)
    }
    if (found.length > BOT_MIRROR_MAX_FILES) {
      return
    }
  }
}

/** Home-relative paths the copy carries, sorted. */
export async function listHomeFiles(home: string): Promise<string[]> {
  const found: string[] = []
  for (const file of BOT_MIRROR_HOME_FILES) {
    if (await plainFile(join(home, file))) {
      found.push(file)
    }
  }
  for (const folder of BOT_MIRROR_HOME_FOLDERS) {
    const info = await lstat(join(home, folder)).catch(() => null)
    if (info?.isDirectory()) {
      await walk(home, folder, found)
    }
  }
  return found.slice(0, BOT_MIRROR_MAX_FILES).sort()
}

/** Each file with its hash; one too large for a copy is left out. */
export async function describeFiles(
  root: string,
  paths: readonly string[]
): Promise<BotMirrorFile[]> {
  const files: BotMirrorFile[] = []
  for (const path of paths) {
    const full = join(root, ...path.split('/'))
    const info = await plainFile(full)
    if (!info || info.size > BOT_MIRROR_MAX_FILE_BYTES) {
      continue
    }
    const bytes = await readFile(full).catch(() => null)
    if (bytes) {
      files.push({ path, sha256: sha256(bytes), size: bytes.length })
    }
  }
  return files
}

/** Whether a received path may be written into the home at all. */
export function isCopiedHomePath(path: string): boolean {
  const [first, ...rest] = path.split('/')
  return (
    (rest.length === 0 && (BOT_MIRROR_HOME_FILES as readonly string[]).includes(first ?? '')) ||
    (rest.length > 0 && (BOT_MIRROR_HOME_FOLDERS as readonly string[]).includes(first ?? ''))
  )
}

/** The file's hash; null when it is missing or not a plain file. */
export async function hashOf(full: string): Promise<string | null> {
  if (!(await plainFile(full))) {
    return null
  }
  const bytes = await readFile(full).catch(() => null)
  return bytes ? sha256(bytes) : null
}

/** Replaces the file whole or not at all. */
export async function writeWholeFile(full: string, bytes: Uint8Array) {
  await mkdir(dirname(full), { recursive: true })
  await writeFileDurable(durableWriteTempPath(full), full, bytes)
}

/** Removes the home's copied files the holder no longer has. */
export async function removeFilesNotIn(home: string, kept: ReadonlySet<string>): Promise<void> {
  for (const path of await listHomeFiles(home)) {
    if (!kept.has(path)) {
      await rm(join(home, ...path.split('/')), { force: true })
    }
  }
}
