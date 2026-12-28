import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../../filesystem/durable-file-write'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'

const tokenPath = (): string => join(getCanonicalUserDataPath(), 'dictation-portal-consent')

/** Lets a Wayland desktop skip its "allow remote control" prompt after the first dictation. */
export async function readPortalConsentToken(): Promise<string | null> {
  return (await readFile(tokenPath(), 'utf8').catch(() => '')).trim() || null
}

export async function savePortalConsentToken(token: string): Promise<void> {
  const path = tokenPath()
  await writeFileDurable(durableWriteTempPath(path), path, token, 0o600).catch((error: unknown) =>
    console.warn('[system-dictation] could not save the desktop consent', error)
  )
}
