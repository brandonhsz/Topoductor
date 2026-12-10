import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { resolveTopoCloudOrigin } from '../../shared/network/topo-cloud-build-urls'

function isPackaged(): boolean {
  try {
    return getAppEnvironment().isPackaged()
  } catch {
    return false
  }
}

export function resolveArtifactCloudApiUrl(
  override?: string,
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): string {
  const candidate = override?.trim() || env.TOPO_ARTIFACTS_API_URL?.trim()
  // Why Topo Cloud: it hosts shared files; a self-hosted cloud (TOPO_CLOUD_API_URL) hosts them too.
  const topoCloud = new URL(resolveTopoCloudOrigin(env, packaged))
  const url = new URL(candidate || topoCloud.origin)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  const firstParty = url.hostname === topoCloud.hostname
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !packaged)) {
    throw new Error('Artifact API URLs must use HTTPS; local development may use loopback HTTP.')
  }
  if (!firstParty && !loopback) {
    throw new Error('Artifact API URLs must use the Topo Cloud or a loopback host.')
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Artifact API URL must be an origin without credentials, paths, or parameters.')
  }
  return url.origin
}

export function allowsArtifactCloudAuthOverride(
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): boolean {
  return env.NODE_ENV !== 'production' && !packaged
}
