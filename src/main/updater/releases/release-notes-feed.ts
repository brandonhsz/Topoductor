import { app, net } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAIN_RELEASE_REPO, normalizeTagToVersion } from '../../../shared/updater/release-channel'
import {
  parseReleaseNotesBlock,
  parseWhatsChangedTitles
} from '../../../shared/release-notes/release-notes-markdown'
import {
  buildReleaseNotesContent,
  isUpstreamResyncTitle
} from '../../../shared/release-notes/release-notes-classify'
import { selectReleaseNotesVersions } from '../../../shared/release-notes/release-notes-versions'
import type {
  ReleaseNotesContent,
  ReleaseNotesRequest,
  VersionReleaseNotes
} from '../../../shared/release-notes/release-notes-types'

export type GitHubReleaseSummary = {
  tag_name: string
  html_url: string
  body: string | null
  published_at: string | null
  draft: boolean
}

type ReleaseNotesCache = { fetchedAt: number; releases: GitHubReleaseSummary[] }

const RELEASES_URL = `https://api.github.com/repos/${MAIN_RELEASE_REPO}/releases?per_page=50`
const CACHE_FILE = 'release-notes-cache.json'
// Unauthenticated GitHub allows 60 calls an hour per IP; launches within this window reuse the copy.
const CACHE_TTL_MS = 30 * 60_000
const FETCH_TIMEOUT_MS = 8_000

let memoryCache: ReleaseNotesCache | null = null
let inFlight: Promise<GitHubReleaseSummary[] | null> | null = null

function cachePath(): string {
  return join(app.getPath('userData'), CACHE_FILE)
}

function isReleaseSummary(value: unknown): value is GitHubReleaseSummary {
  return (
    typeof value === 'object' &&
    value !== null &&
    'tag_name' in value &&
    typeof value.tag_name === 'string' &&
    'html_url' in value &&
    typeof value.html_url === 'string'
  )
}

function toSummaries(json: unknown): GitHubReleaseSummary[] | null {
  if (!Array.isArray(json)) {
    return null
  }
  return json.filter(isReleaseSummary).map((release) => ({
    tag_name: release.tag_name,
    html_url: release.html_url,
    body: typeof release.body === 'string' ? release.body : null,
    published_at: typeof release.published_at === 'string' ? release.published_at : null,
    draft: release.draft === true
  }))
}

async function readDiskCache(): Promise<ReleaseNotesCache | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(cachePath(), 'utf-8'))
    if (typeof parsed !== 'object' || parsed === null || !('releases' in parsed)) {
      return null
    }
    const releases = toSummaries(parsed.releases)
    return releases && 'fetchedAt' in parsed && typeof parsed.fetchedAt === 'number'
      ? { fetchedAt: parsed.fetchedAt, releases }
      : null
  } catch {
    return null
  }
}

async function writeDiskCache(cache: ReleaseNotesCache): Promise<void> {
  const target = cachePath()
  const tmp = `${target}.${process.pid}.tmp`
  try {
    await mkdir(app.getPath('userData'), { recursive: true })
    await writeFile(tmp, JSON.stringify(cache), 'utf-8')
    await rename(tmp, target)
  } catch {
    // The cache only saves a request; a failed write is retried on the next fetch.
  }
}

async function fetchReleases(): Promise<GitHubReleaseSummary[] | null> {
  try {
    // Electron net honors the app's proxy and certificate settings.
    const res = await net.fetch(RELEASES_URL, {
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    })
    if (!res.ok) {
      return null
    }
    return toSummaries(await res.json())
  } catch {
    return null
  }
}

async function loadReleases(): Promise<GitHubReleaseSummary[] | null> {
  memoryCache ??= await readDiskCache()
  if (memoryCache && Date.now() - memoryCache.fetchedAt < CACHE_TTL_MS) {
    return memoryCache.releases
  }
  const fresh = await fetchReleases()
  if (fresh) {
    memoryCache = { fetchedAt: Date.now(), releases: fresh }
    void writeDiskCache(memoryCache)
    return fresh
  }
  // Offline or rate limited: a stale copy still beats no notes.
  return memoryCache?.releases ?? null
}

function getReleases(): Promise<GitHubReleaseSummary[] | null> {
  if (!inFlight) {
    inFlight = loadReleases().finally(() => {
      inFlight = null
    })
  }
  return inFlight
}

function contentFromWhatsChanged(body: string): ReleaseNotesContent | null {
  const titles = parseWhatsChangedTitles(body)
  if (titles.length === 0) {
    return null
  }
  const content = buildReleaseNotesContent(
    titles.map((title) => ({ title, origin: isUpstreamResyncTitle(title) ? 'orca' : 'topo' }))
  )
  return content.entries.length > 0 ? content : null
}

export function releaseNotesFromReleases(
  releases: readonly GitHubReleaseSummary[],
  request: ReleaseNotesRequest
): VersionReleaseNotes[] {
  const byVersion = new Map<string, GitHubReleaseSummary>()
  for (const release of releases) {
    if (!release.draft) {
      byVersion.set(normalizeTagToVersion(release.tag_name), release)
    }
  }
  const versions = selectReleaseNotesVersions(
    [...byVersion.keys()],
    request.fromVersion === null ? null : normalizeTagToVersion(request.fromVersion),
    normalizeTagToVersion(request.toVersion)
  )
  const notes: VersionReleaseNotes[] = []
  for (const version of versions) {
    const release = byVersion.get(version)!
    const body = release.body ?? ''
    const block = parseReleaseNotesBlock(body)
    const content = block ?? contentFromWhatsChanged(body)
    if (content) {
      notes.push({
        version,
        publishedAt: release.published_at,
        url: release.html_url,
        content,
        source: block ? 'block' : 'whats-changed'
      })
    }
  }
  return notes
}

/** Notes for the requested range, newest first; empty when offline with no cache or nothing parses. */
export async function getReleaseNotes(
  request: ReleaseNotesRequest
): Promise<VersionReleaseNotes[]> {
  const releases = await getReleases()
  return releases ? releaseNotesFromReleases(releases, request) : []
}
