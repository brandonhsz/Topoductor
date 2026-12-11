import fs from 'node:fs/promises'
import path from 'node:path'
import {
  normalizeGitRemote,
  type CloudProjectSignals
} from '../../shared/cloud-accounts/cloud-account-rules'

const MAX_CONFIG_BYTES = 256 * 1024
const WRANGLER_FILES = ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'] as const

async function readSmallFile(filePath: string): Promise<string | null> {
  try {
    const handle = await fs.open(filePath, 'r')
    try {
      const { size } = await handle.stat()
      if (size > MAX_CONFIG_BYTES) {
        return null
      }
      return await handle.readFile('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

/** A linked worktree's `.git` is a file naming its gitdir; the shared config sits in the common dir. */
async function gitConfigPath(folder: string): Promise<string | null> {
  const dotGit = path.join(folder, '.git')
  const pointer = await readSmallFile(dotGit)
  if (pointer === null) {
    return path.join(dotGit, 'config')
  }
  const gitDir = /^gitdir:\s*(.+)$/m.exec(pointer)?.[1]?.trim()
  if (!gitDir) {
    return null
  }
  const resolvedGitDir = path.resolve(folder, gitDir)
  const common = (await readSmallFile(path.join(resolvedGitDir, 'commondir')))?.trim()
  return path.join(common ? path.resolve(resolvedGitDir, common) : resolvedGitDir, 'config')
}

export function parseGitConfigRemotes(config: string): string[] {
  const remotes: string[] = []
  let inRemote = false
  for (const line of config.split(/\r?\n/)) {
    const section = /^\s*\[([^\]]+)\]/.exec(line)
    if (section) {
      inRemote = /^remote\s+"/.test(section[1].trim())
      continue
    }
    const url = inRemote ? /^\s*url\s*=\s*(.+?)\s*$/.exec(line)?.[1] : undefined
    if (url) {
      remotes.push(normalizeGitRemote(url))
    }
  }
  return [...new Set(remotes)]
}

export function parseWranglerAccountIds(contents: string, fileName: string): string[] {
  const pattern = fileName.endsWith('.toml')
    ? /^\s*account_id\s*=\s*["']([^"']+)["']/gm
    : /"account_id"\s*:\s*"([^"]+)"/g
  return [...new Set([...contents.matchAll(pattern)].map((match) => match[1].trim()))]
}

export async function readWranglerAccountIds(
  folder: string
): Promise<{ file: string; ids: string[] } | null> {
  for (const fileName of WRANGLER_FILES) {
    const contents = await readSmallFile(path.join(folder, fileName))
    if (contents !== null) {
      return { file: fileName, ids: parseWranglerAccountIds(contents, fileName) }
    }
  }
  return null
}

export async function readVercelProjectOrgId(folder: string): Promise<string | null> {
  const contents = await readSmallFile(path.join(folder, '.vercel', 'project.json'))
  if (contents === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(contents)
    const orgId =
      typeof parsed === 'object' && parsed !== null && 'orgId' in parsed ? parsed.orgId : null
    return typeof orgId === 'string' && orgId ? orgId : null
  } catch {
    return null
  }
}

export async function readCloudProjectSignals(folder: string): Promise<CloudProjectSignals> {
  const [configPath, wrangler] = await Promise.all([
    gitConfigPath(folder),
    readWranglerAccountIds(folder)
  ])
  const config = configPath ? await readSmallFile(configPath) : null
  return {
    path: folder,
    remotes: config ? parseGitConfigRemotes(config) : [],
    wranglerAccountIds: wrangler?.ids ?? []
  }
}
