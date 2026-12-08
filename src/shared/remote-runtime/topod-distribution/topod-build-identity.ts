import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { TOPOD_LAUNCHER_FILENAME, TOPOD_SERVER_ENTRY_FILENAME } from './topod-artifacts'
import {
  TOPOD_STANDALONE_POSIX_EXECUTABLE,
  TOPOD_STANDALONE_WINDOWS_EXECUTABLE
} from './topod-standalone-executable'

export const TOPOD_BUILD_HASH_LENGTH = 16
export const TOPOD_BUILD_HASH_FILENAME = '.build-hash'

const BUILD_HASH_RE = /^[0-9a-f]{16}$/

/** The launcher embeds its server digest, keeping the hash older clients calculate. */
export function hashTopodLauncher(entryPath: string): string {
  const dir = dirname(entryPath)
  const candidates =
    basename(entryPath) === TOPOD_LAUNCHER_FILENAME
      ? [
          join(dir, TOPOD_STANDALONE_POSIX_EXECUTABLE),
          join(dir, TOPOD_STANDALONE_WINDOWS_EXECUTABLE),
          entryPath
        ]
      : [entryPath]
  let entry: string | undefined
  let lastError: unknown
  for (const candidate of candidates) {
    try {
      entry = realpathSync(candidate)
      break
    } catch (error) {
      lastError = error
    }
  }
  if (entry === undefined) {
    throw lastError
  }
  const entryName = basename(entry)
  const isStandalone =
    entryName === TOPOD_STANDALONE_POSIX_EXECUTABLE ||
    entryName === TOPOD_STANDALONE_WINDOWS_EXECUTABLE
  const launcher =
    entryName === TOPOD_SERVER_ENTRY_FILENAME
      ? join(dirname(entry), TOPOD_LAUNCHER_FILENAME)
      : entry
  const hashFile = join(dirname(entry), TOPOD_BUILD_HASH_FILENAME)
  const filesToRead = isStandalone ? [hashFile, launcher] : [launcher]
  for (const file of filesToRead) {
    try {
      const content = readFileSync(file)
      if (file === hashFile) {
        const precomputed = content.toString('utf8').trim().toLowerCase()
        if (BUILD_HASH_RE.test(precomputed)) {
          return precomputed
        }
        continue
      }
      return createHash('sha256').update(content).digest('hex').slice(0, TOPOD_BUILD_HASH_LENGTH)
    } catch (error) {
      if (file === launcher) {
        throw error
      }
    }
  }
  throw lastError
}
