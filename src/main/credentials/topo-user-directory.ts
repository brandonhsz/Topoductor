import { mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function topoUserDir(): string {
  return join(homedir(), '.topo')
}

export async function ensureTopoUserDir(): Promise<void> {
  const dir = topoUserDir()
  try {
    await stat(dir)
  } catch {
    await mkdir(dir, { recursive: true })
  }
}
