import { resolveArtifactCloudApiUrl } from '../../artifacts/artifact-cloud-config'

/** Where a skill or bot package may be downloaded from: Topo Cloud's download grants, plus the
 *  configured test origins in a dev build. */
export function skillPackageDownloadOrigins(allowConfiguredOrigins: boolean): string[] {
  const origins: string[] = []
  try {
    origins.push(resolveArtifactCloudApiUrl(undefined, process.env, !allowConfiguredOrigins))
  } catch {
    // An unusable TOPO_CLOUD_API_URL leaves only the configured test origins.
  }
  if (allowConfiguredOrigins && process.env.TOPO_SKILL_PACKAGE_DOWNLOAD_ORIGINS) {
    origins.push(
      ...process.env.TOPO_SKILL_PACKAGE_DOWNLOAD_ORIGINS.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    )
  }
  return [...new Set(origins)]
}
