export const ARTIFACT_ID = /^[A-Za-z0-9-]{10,64}$/
export const VERSION_ID = /^[A-Za-z0-9._-]{1,128}$/
export const OWNER_ID = /^[A-Za-z0-9_-]{43}$/
export const MAX_VERSION_BYTES = 64 * 1024 * 1024
const MAX_PATH_LENGTH = 1024

// Relative, no empty, '.' or '..' segments, no backslashes or control characters.
export function isSafeFilePath(path: string): boolean {
  if (!path || path.length > MAX_PATH_LENGTH || path.startsWith('/') || path.includes('\\')) { return false }
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what an artifact path must reject.
  if (/[\u0000-\u001f\u007f]/.test(path)) { return false }
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

export function decodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

export function artifactPrefix(owner: string, artifactId: string): string {
  return `${owner}/${artifactId}/`
}

export function versionPrefix(owner: string, artifactId: string, versionId: string): string {
  return `${owner}/${artifactId}/${versionId}/`
}

export function isArtifactId(value: string): boolean {
  return ARTIFACT_ID.test(value)
}

export function isVersionId(value: string): boolean {
  return VERSION_ID.test(value)
}
