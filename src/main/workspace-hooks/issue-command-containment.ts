import type { Stats } from 'node:fs'
import { lstat, mkdir, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { hasErrorCode, isFileMissing } from '#shared/errors/errno-code'
import { realpathWithoutArchiveLock } from '../filesystem/asar-transparent-fs'
import {
  isDescendantOrEqualAsync,
  isSameIdentity
} from '../filesystem/local-file-io/filesystem-path-containment'
import { followLocalFileSymlinks } from '../filesystem/local-file-io/local-disk-write-precondition'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

const TOPO_DIR = '.topo'
const ISSUE_COMMAND_FILENAME = 'issue-command'

function escapeError(relPath: string): Error {
  return new Error(
    `${relPath} is a link that leads outside this repository. Replace the link with a regular file or folder, then try again.`
  )
}

function isInsideGitMetadata(candidate: string, canonicalRepo: string): boolean {
  const rel = relative(canonicalRepo, candidate)
  const firstSegment = rel.split(sep)[0] ?? ''
  return firstSegment.toLowerCase() === '.git'
}

async function isStrictlyInsideRepo(candidate: string, canonicalRepo: string): Promise<boolean> {
  if (relative(canonicalRepo, candidate) === '' || isInsideGitMetadata(candidate, canonicalRepo)) {
    return false
  }
  return isDescendantOrEqualAsync(candidate, canonicalRepo)
}

type RepoResolution =
  | { status: 'ok'; canonicalRepo: string; repoStat: Stats }
  | { status: 'missing' }
  | { status: 'error'; error: unknown }

async function resolveCanonicalRepo(repoPath: string): Promise<RepoResolution> {
  const fsRepoPath = windowsFsPath(repoPath)
  try {
    const canonicalRepo = resolve(await realpathWithoutArchiveLock(fsRepoPath))
    const repoStat = await stat(canonicalRepo)
    return { status: 'ok', canonicalRepo, repoStat }
  } catch (error) {
    return isFileMissing(error) ? { status: 'missing' } : { status: 'error', error }
  }
}

type PathResolution =
  | { status: 'ok'; path: string }
  | { status: 'missing' }
  | { status: 'outside' }
  | { status: 'invalid'; message: string }
  | { status: 'error'; error: unknown }

async function resolveContainedTopoDir(
  canonicalRepo: string,
  repoStat: Stats,
  create: boolean
): Promise<PathResolution> {
  const topoDirPath = join(canonicalRepo, TOPO_DIR)
  let entryStat: Stats
  try {
    entryStat = await lstat(topoDirPath)
  } catch (error) {
    if (!isFileMissing(error)) {
      return { status: 'error', error }
    }
    if (!create) {
      return { status: 'missing' }
    }
    try {
      await mkdir(topoDirPath)
    } catch (mkdirError) {
      if (!hasErrorCode(mkdirError, 'EEXIST')) {
        return { status: 'error', error: mkdirError }
      }
    }
    try {
      entryStat = await lstat(topoDirPath)
    } catch (statError) {
      return { status: 'error', error: statError }
    }
  }

  if (!entryStat.isSymbolicLink()) {
    return entryStat.isDirectory()
      ? { status: 'ok', path: topoDirPath }
      : { status: 'invalid', message: `${TOPO_DIR} is not a directory.` }
  }

  try {
    const canonicalTopo = resolve(await realpathWithoutArchiveLock(topoDirPath))
    const topoStat = await stat(canonicalTopo)
    if (
      !topoStat.isDirectory() ||
      isSameIdentity(topoStat, repoStat) ||
      !(await isStrictlyInsideRepo(canonicalTopo, canonicalRepo))
    ) {
      return { status: 'outside' }
    }
    return { status: 'ok', path: canonicalTopo }
  } catch (error) {
    return isFileMissing(error) || hasErrorCode(error, 'ELOOP')
      ? { status: 'outside' }
      : { status: 'error', error }
  }
}

async function resolveContainedFileTarget(
  canonicalParent: string,
  fileName: string,
  canonicalRepo: string,
  allowMissing: boolean
): Promise<PathResolution> {
  const candidate = join(canonicalParent, fileName)
  let entryStat: Stats
  try {
    entryStat = await lstat(candidate)
  } catch (error) {
    if (isFileMissing(error)) {
      return allowMissing ? { status: 'ok', path: candidate } : { status: 'missing' }
    }
    return { status: 'error', error }
  }

  const notRegularFile: PathResolution = {
    status: 'invalid',
    message: `${fileName} is not a regular file.`
  }
  if (!entryStat.isSymbolicLink()) {
    return entryStat.isFile() ? { status: 'ok', path: candidate } : notRegularFile
  }

  try {
    const realTarget = resolve(await realpathWithoutArchiveLock(candidate))
    const targetStat = await stat(realTarget)
    if (!(await isStrictlyInsideRepo(realTarget, canonicalRepo))) {
      return { status: 'outside' }
    }
    return targetStat.isFile() ? { status: 'ok', path: realTarget } : notRegularFile
  } catch (error) {
    if (hasErrorCode(error, 'ELOOP')) {
      return { status: 'outside' }
    }
    if (!isFileMissing(error)) {
      return { status: 'error', error }
    }
    if (!allowMissing) {
      return { status: 'missing' }
    }
    // Dangling symlink: resolve its final link parent so writes cannot create outside files.
    const followed = await followLocalFileSymlinks(candidate)
    if (!followed || /[/\\]$/.test(followed)) {
      return { status: 'outside' }
    }
    const leaf = basename(followed)
    if (!leaf || leaf === '.' || leaf === '..') {
      return { status: 'outside' }
    }
    try {
      const realParent = resolve(await realpathWithoutArchiveLock(dirname(followed)))
      if (!(await isDescendantOrEqualAsync(realParent, canonicalRepo))) {
        return { status: 'outside' }
      }
      const target = join(realParent, leaf)
      return (await isStrictlyInsideRepo(target, canonicalRepo))
        ? { status: 'ok', path: target }
        : { status: 'outside' }
    } catch (parentError) {
      return isFileMissing(parentError) || hasErrorCode(parentError, 'ELOOP')
        ? { status: 'outside' }
        : { status: 'error', error: parentError }
    }
  }
}

function unwrapOrThrow(result: PathResolution, relPath: string): string {
  if (result.status === 'ok') {
    return result.path
  }
  if (result.status === 'error') {
    throw result.error
  }
  if (result.status === 'invalid') {
    throw new Error(result.message)
  }
  throw escapeError(relPath)
}

/** Canonical `.topo/issue-command` path inside `repoPath` for reading, or null if absent/escaping. */
export async function resolveContainedIssueCommandReadPath(
  repoPath: string
): Promise<string | null> {
  const repo = await resolveCanonicalRepo(repoPath)
  if (repo.status !== 'ok') {
    return null
  }
  const topoDir = await resolveContainedTopoDir(repo.canonicalRepo, repo.repoStat, false)
  if (topoDir.status !== 'ok') {
    return null
  }
  const target = await resolveContainedFileTarget(
    topoDir.path,
    ISSUE_COMMAND_FILENAME,
    repo.canonicalRepo,
    false
  )
  return target.status === 'ok' ? target.path : null
}

/** Ensures `.topo` and `.topo/issue-command` resolve inside `repoPath` before saving. */
export async function resolveContainedIssueCommandWritePath(repoPath: string): Promise<string> {
  const repo = await resolveCanonicalRepo(repoPath)
  if (repo.status === 'error') {
    throw repo.error
  }
  if (repo.status !== 'ok') {
    throw new Error('Could not resolve the repository path')
  }
  const topoDir = unwrapOrThrow(
    await resolveContainedTopoDir(repo.canonicalRepo, repo.repoStat, true),
    TOPO_DIR
  )
  return unwrapOrThrow(
    await resolveContainedFileTarget(topoDir, ISSUE_COMMAND_FILENAME, repo.canonicalRepo, true),
    `${TOPO_DIR}/${ISSUE_COMMAND_FILENAME}`
  )
}

/** Verifies `.topo` is inside `repoPath` before clearing `.topo/issue-command` (unlinking a leaf link never touches its target). */
export async function resolveContainedIssueCommandClearPath(
  repoPath: string
): Promise<string | null> {
  const repo = await resolveCanonicalRepo(repoPath)
  if (repo.status === 'error') {
    throw repo.error
  }
  if (repo.status !== 'ok') {
    return null
  }
  const topoDir = await resolveContainedTopoDir(repo.canonicalRepo, repo.repoStat, false)
  if (topoDir.status === 'missing') {
    return null
  }
  return join(unwrapOrThrow(topoDir, TOPO_DIR), ISSUE_COMMAND_FILENAME)
}

/** Canonical `.gitignore` path inside `repoPath` for appending `.topo`, or null if escaping; throws any other reason. */
export async function resolveContainedGitignoreWritePath(repoPath: string): Promise<string | null> {
  const repo = await resolveCanonicalRepo(repoPath)
  if (repo.status === 'error') {
    throw repo.error
  }
  if (repo.status !== 'ok') {
    throw new Error('Could not resolve the repository path')
  }
  const target = await resolveContainedFileTarget(
    repo.canonicalRepo,
    '.gitignore',
    repo.canonicalRepo,
    true
  )
  return target.status === 'outside' ? null : unwrapOrThrow(target, '.gitignore')
}
