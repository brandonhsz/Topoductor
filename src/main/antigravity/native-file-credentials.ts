import { existsSync, lstatSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeCredentialFileAtomic } from '../credentials/integration-credential-file'
import { readPrivateWindowsFile } from '../../shared/secure-storage/secure-path-windows-acl'
import { parseAntigravityNativeCredential } from './native-credential-codec'
import type { AntigravityCredentialBackend } from './native-account-service'

const CONFLICT =
  'The native Antigravity credential changed during selection; refresh before retrying.'

const DOCKER_MARKER = '/.dockerenv'
const CONTAINER_OR_WSL_MARKERS = [
  ['/proc/1/cgroup', /docker|containerd|kubepods/],
  ['/proc/sys/kernel/osrelease', /microsoft|wsl/i]
] as const

const sessionBusAddressMissing = (env: NodeJS.ProcessEnv): boolean =>
  ['', 'none:', 'disabled:'].includes(env.DBUS_SESSION_BUS_ADDRESS ?? '')
const sessionBusSocket = (): string => `/run/user/${process.getuid?.()}/bus`

// Mirrors agy's Linux dbus detector: no session bus address and no per-user bus socket.
function lacksAntigravitySessionBus(env: NodeJS.ProcessEnv): boolean {
  if (!sessionBusAddressMissing(env)) {
    return false
  }
  try {
    return !statSync(sessionBusSocket()).isSocket()
  } catch {
    return true
  }
}

/** `isAntigravityFileStorageHost` and `isAntigravityContainerOrWslHost` together, read without
 *  blocking: where agy keeps its login in its token file on Linux. */
export async function antigravityUsesFileStoreAsync(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  if (await isAntigravityFileStorageHostAsync(env, platform)) {
    return true
  }
  if (platform !== 'linux') {
    return false
  }
  if (
    await stat(DOCKER_MARKER).then(
      () => true,
      () => false
    )
  ) {
    return true
  }
  const texts = await Promise.all(
    CONTAINER_OR_WSL_MARKERS.map(([path]) => readFile(path, 'utf8').catch(() => ''))
  )
  return CONTAINER_OR_WSL_MARKERS.some(([, pattern], index) => pattern.test(texts[index] ?? ''))
}

const FILE_STORE_ENV_KEYS = [
  'SSH_TTY',
  'SSH_CLIENT',
  'SSH_CONNECTION',
  'WSL_DISTRO_NAME',
  'WSL_INTEROP'
] as const
const FILE_STORE_ENV_KEY_SET: ReadonlySet<string> = new Set(FILE_STORE_ENV_KEYS)

/** agy keeps its login in a file, not a keyring, in a remote or WSL session. */
export function forcesAntigravityFileStore(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): boolean {
  return platform !== 'win32'
    ? FILE_STORE_ENV_KEYS.some((name) => Boolean(env[name]))
    : Object.entries(env).some(
        ([key, value]) => Boolean(value) && FILE_STORE_ENV_KEY_SET.has(key.toUpperCase())
      )
}

/** `isAntigravityFileStorageHost` without blocking. */
export async function isAntigravityFileStorageHostAsync(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  if (forcesAntigravityFileStore(env, platform)) {
    return true
  }
  return (
    platform === 'linux' &&
    sessionBusAddressMissing(env) &&
    stat(sessionBusSocket()).then(
      (bus) => !bus.isSocket(),
      () => true
    )
  )
}

export function isAntigravityFileStorageHost(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): boolean {
  return (
    forcesAntigravityFileStore(env, platform) ||
    (platform === 'linux' && lacksAntigravitySessionBus(env))
  )
}

export function isAntigravityContainerOrWslHost(): boolean {
  if (existsSync(DOCKER_MARKER)) {
    return true
  }
  for (const [path, pattern] of CONTAINER_OR_WSL_MARKERS) {
    try {
      if (pattern.test(readFileSync(path, 'utf8'))) {
        return true
      }
    } catch {}
  }
  return false
}

export function readAntigravityCredentialFile(path: string): string | null {
  try {
    if (process.platform === 'win32') {
      const raw = readPrivateWindowsFile(path, 64 * 1024)
      return raw ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw) : null
    }
    if (!existsSync(path)) {
      return null
    }
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > 64 * 1024 || (stat.mode & 0o077) !== 0) {
      throw new Error('unsafe credential file')
    }
    return readFileSync(path, 'utf8')
  } catch {
    throw new Error('The Antigravity execution-host credential file could not be read safely.')
  }
}

export function createAntigravityFileCredentialBackend(
  path: string,
  parseCredential = parseAntigravityNativeCredential
): AntigravityCredentialBackend {
  async function read() {
    try {
      const contents = readAntigravityCredentialFile(path)
      return contents === null ? null : parseCredential(contents)
    } catch {
      throw new Error('The Antigravity execution-host credential file could not be read safely.')
    }
  }
  return {
    read,
    async write(contents, expected) {
      parseCredential(contents)
      if ((await read())?.contents !== (expected ?? undefined)) {
        throw new Error(CONFLICT)
      }
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        writeCredentialFileAtomic(path, Buffer.from(contents, 'utf8'), undefined, true)
      } catch (error) {
        if (process.platform === 'win32') {
          throw new Error(
            'Antigravity could not update its credential file privately. Check the file permissions and try again.'
          )
        }
        throw error
      }
      if ((await read())?.contents !== contents) {
        throw new Error(CONFLICT)
      }
    }
  }
}
