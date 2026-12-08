import { randomUUID } from 'node:crypto'
import { lstat, realpath, mkdir, readFile, writeFile, stat, chmod, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Stats } from 'node:fs'
import {
  copyFileWithWindowsRetryAsync,
  renameFileWithWindowsRetryAsync
} from '../../../../shared/windows-retry-file-operations'

class ConcurrentFileEditError extends Error {
  constructor(filePath: string) {
    super(`${filePath} changed while Topo was updating it`)
    this.name = 'ConcurrentFileEditError'
  }
}

// A hard-linked read-only backup stays untouched: clearing its attribute would change the other file.
function isReplaceableReadOnlyBackup(backup: Pick<Stats, 'mode' | 'nlink'> | null): boolean {
  return backup !== null && (backup.mode & 0o200) === 0 && backup.nlink === 1
}

async function resolveWritePath(configPath: string): Promise<string> {
  const link = await lstat(configPath).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  return link?.isSymbolicLink() ? realpath(configPath) : configPath
}

export async function writeHooksJsonAsync(
  configPath: string,
  config: Record<string, unknown>,
  options?: { serialized?: string; expectedRaw?: string }
): Promise<void> {
  const writePath = await resolveWritePath(configPath)
  const serialized = options?.serialized ?? `${JSON.stringify(config, null, 2)}\n`
  const original = await readFile(writePath, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  if (original === serialized) {
    return
  }
  const assertCurrent = async (): Promise<void> => {
    if (options?.expectedRaw === undefined) {
      return
    }
    const currentPath = await resolveWritePath(configPath).catch(() => null)
    const currentRaw =
      currentPath === writePath ? await readFile(writePath, 'utf8').catch(() => null) : null
    if (currentRaw !== options.expectedRaw) {
      throw new ConcurrentFileEditError(configPath)
    }
  }
  if (options?.expectedRaw !== undefined && original !== options.expectedRaw) {
    throw new ConcurrentFileEditError(configPath)
  }
  await mkdir(dirname(writePath), { recursive: true })
  const mode = original !== null ? (await stat(writePath)).mode & 0o777 : 0o600
  const tmp = `${writePath}.${randomUUID()}.tmp`
  const backup = `${writePath}.bak`
  const backupTmp = `${backup}.${randomUUID()}.tmp`
  try {
    // Windows read-only mode could prevent deleting a failed temporary write.
    const tmpMode = process.platform === 'win32' ? undefined : mode
    await writeFile(tmp, serialized, { encoding: 'utf8', mode: tmpMode, flag: 'wx' })
    if (process.platform !== 'win32') {
      await chmod(tmp, mode)
    }
    if (original !== null) {
      const backupLink = await lstat(backup).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          return null
        }
        throw error
      })
      if (backupLink?.isSymbolicLink()) {
        throw new Error(`Refusing to overwrite symlinked backup: ${backup}`)
      }
      if (options?.expectedRaw !== undefined) {
        await writeFile(backupTmp, options.expectedRaw, {
          encoding: 'utf8',
          mode: tmpMode,
          flag: 'wx'
        })
        if (process.platform !== 'win32') {
          await chmod(backupTmp, mode)
        }
      } else {
        await copyFileWithWindowsRetryAsync(writePath, backupTmp)
        if (process.platform === 'win32') {
          // Why: copyFile keeps a read-only attribute, and Windows refuses to rename over a read-only file.
          await chmod(backupTmp, 0o666)
        }
      }
      if (process.platform === 'win32' && isReplaceableReadOnlyBackup(backupLink)) {
        await assertCurrent()
        await chmod(backup, 0o666)
      }
      await renameFileWithWindowsRetryAsync(backupTmp, backup, async () => {
        await assertCurrent()
        return true
      })
    }
    await renameFileWithWindowsRetryAsync(tmp, writePath, async () => {
      await assertCurrent()
      return true
    })
  } finally {
    await Promise.all([
      rm(tmp, { force: true }).catch(() => undefined),
      rm(backupTmp, { force: true }).catch(() => undefined)
    ])
  }
}
