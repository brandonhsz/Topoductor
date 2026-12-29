import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  TOPOD_MOBILE_WEB_MANIFEST,
  TOPOD_SERVER_TARGET_FILENAME,
  TOPOD_VERSION,
  topodArtifactFilenames,
  topodIdentityFilenames,
  topodMobileWebAssetFilenames
} from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { topodStandaloneArtifactFilenames } from '../../../shared/remote-runtime/topod-distribution/topod-standalone-artifacts'
import {
  COMPAT_SERVER_TARGETS,
  SERVER_TARGETS
} from '../../../shared/node-runtime/node-runtime-pin'
import { topodAgentBrowserNativeName } from '../../../shared/remote-runtime/topod-distribution/topod-agent-browser-name'

/** Hash installed bytes in the build's order; a version marker is not proof of delivery. */
export async function readTopodArtifactIdentity(directory: string): Promise<string> {
  const hash = createHash('sha256')
  for (const filename of await listTopodArtifactFilenames(directory)) {
    for await (const chunk of createReadStream(join(directory, filename))) {
      hash.update(chunk)
    }
  }
  return `${TOPOD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}

/** The installed files the artifact identity covers, in the build's order. */
export async function listTopodArtifactFilenames(directory: string): Promise<string[]> {
  const pathExists = (filename: string): Promise<boolean> =>
    access(join(directory, filename)).then(
      () => true,
      () => false
    )
  const standaloneBin = (await pathExists('topod.exe'))
    ? 'topod.exe'
    : (await pathExists('topod'))
      ? 'topod'
      : null
  if (standaloneBin) {
    if (await pathExists(TOPOD_SERVER_TARGET_FILENAME)) {
      const target = z
        .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
        .parse((await readFile(join(directory, TOPOD_SERVER_TARGET_FILENAME), 'utf8')).trim())
      const platform = target.startsWith('win32-')
        ? 'win32'
        : target.startsWith('darwin-')
          ? 'darwin'
          : 'linux'
      const browser = topodAgentBrowserNativeName(
        platform,
        target.split('-')[1] ?? '',
        target.endsWith('-musl') ? 'musl' : 'glibc'
      )
      const mobileWebAssets = (await pathExists(TOPOD_MOBILE_WEB_MANIFEST))
        ? topodMobileWebAssetFilenames(
            await readFile(join(directory, TOPOD_MOBILE_WEB_MANIFEST), 'utf8')
          )
        : null
      const filenames = topodStandaloneArtifactFilenames(target, mobileWebAssets)
      if (await pathExists(browser)) {
        filenames.push(browser)
      }
      return filenames
    }
    const exeSuffix = standaloneBin.endsWith('.exe') ? '.exe' : ''
    const candidates = [
      standaloneBin,
      `bin/topo-terminal-host${exeSuffix}`,
      `bin/topo-sidecar${exeSuffix}`
    ]
    const present = await Promise.all(candidates.map(pathExists))
    return candidates.filter((_, index) => present[index])
  }
  const target = z
    .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
    .parse((await readFile(join(directory, TOPOD_SERVER_TARGET_FILENAME), 'utf8')).trim())
  const platform = target.startsWith('win32-')
    ? 'win32'
    : target.startsWith('darwin-')
      ? 'darwin'
      : 'linux'
  const browser = topodAgentBrowserNativeName(
    platform,
    target.split('-')[1] ?? '',
    target.endsWith('-musl') ? 'musl' : 'glibc'
  )
  const filenames = topodArtifactFilenames(
    target,
    topodMobileWebAssetFilenames(await readFile(join(directory, TOPOD_MOBILE_WEB_MANIFEST), 'utf8'))
  )
  if (await pathExists(browser)) {
    filenames.push(browser)
  }
  return topodIdentityFilenames(filenames)
}
