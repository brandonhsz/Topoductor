// Bucket layout: v<semver>/<file> per release plus index.json, rebuilt from the listing on publish.
export type ReleaseFile = { name: string; size: number }
export type Release = { version: string; uploadedAt: string; files: ReleaseFile[] }
export type Catalog = { releases: Release[] }

export const CATALOG_KEY = 'index.json'
const RELEASE_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
const DELETE_BATCH = 1000

export function isReleaseVersion(value: string): boolean {
  return RELEASE_VERSION.test(value)
}

export function isReleaseFileName(value: string): boolean {
  return FILE_NAME.test(value) && !value.includes('..')
}

function versionParts(version: string): number[] {
  return RELEASE_VERSION.exec(version)!.slice(1).map(Number)
}

export function newestFirst(a: string, b: string): number {
  const [x, y] = [versionParts(a), versionParts(b)]
  return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!
}

async function listReleaseVersions(bucket: R2Bucket): Promise<string[]> {
  const versions: string[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ delimiter: '/', cursor })
    for (const prefix of page.delimitedPrefixes) {
      const version = prefix.replace(/\/$/, '')
      if (isReleaseVersion(version)) { versions.push(version) }
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return versions.sort(newestFirst)
}

async function listObjects(bucket: R2Bucket, prefix: string): Promise<R2Object[]> {
  const objects: R2Object[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, cursor })
    objects.push(...page.objects)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return objects
}

async function deleteRelease(bucket: R2Bucket, version: string): Promise<void> {
  const keys = (await listObjects(bucket, `${version}/`)).map((object) => object.key)
  for (let start = 0; start < keys.length; start += DELETE_BATCH) {
    await bucket.delete(keys.slice(start, start + DELETE_BATCH))
  }
}

async function describeRelease(bucket: R2Bucket, version: string): Promise<Release> {
  const objects = await listObjects(bucket, `${version}/`)
  const uploaded = objects.map((object) => new Date(object.uploaded).getTime()).filter(Number.isFinite)
  return {
    version,
    uploadedAt: new Date(uploaded.length > 0 ? Math.max(...uploaded) : 0).toISOString(),
    files: objects
      .map((object) => ({ name: object.key.slice(version.length + 1), size: object.size }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }
}

// Keeps the newest `keep` releases, deletes the rest, and rewrites index.json.
export async function publishCatalog(bucket: R2Bucket, keep: number): Promise<{ catalog: Catalog; removed: string[] }> {
  const versions = await listReleaseVersions(bucket)
  const removed = versions.slice(keep)
  for (const version of removed) { await deleteRelease(bucket, version) }
  const releases = await Promise.all(versions.slice(0, keep).map((version) => describeRelease(bucket, version)))
  const catalog: Catalog = { releases }
  await bucket.put(CATALOG_KEY, JSON.stringify(catalog), {
    httpMetadata: { contentType: 'application/json', cacheControl: 'no-cache' }
  })
  return { catalog, removed }
}

export async function readCatalog(bucket: R2Bucket): Promise<Catalog> {
  const object = await bucket.get(CATALOG_KEY)
  if (!object) { return { releases: [] } }
  try {
    const parsed = (await object.json()) as Catalog
    return Array.isArray(parsed?.releases) ? parsed : { releases: [] }
  } catch {
    return { releases: [] }
  }
}

// Newest release that carries the file: a Windows installer can land after its macOS siblings.
export function newestReleaseWith(catalog: Catalog, name: string): Release | undefined {
  return catalog.releases.find((release) => release.files.some((file) => file.name === name))
}
