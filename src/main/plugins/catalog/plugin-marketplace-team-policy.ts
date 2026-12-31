import type { TopoCloudCapabilities } from '#shared/topo-profiles/topo-cloud-capabilities'
import {
  TOPO_CLOUD_TEAM_POLICY_FLAGS as flags,
  type RequiredPluginRule
} from '#shared/topo-profiles/topo-cloud-team-policy'
import {
  githubUrlFromSshOver443,
  isOfficialMarketplaceGitSource,
  isSameGitRepository,
  OFFICIAL_MARKETPLACE_GIT_SOURCE,
  type PluginMarketplaceGitSource
} from '#shared/plugins/catalog/plugin-marketplace'
import { repeatedCatalogSource } from '#shared/plugins/catalog/plugin-installed-catalog'
import { COMMUNITY_MARKETPLACE_GIT_SOURCE } from '#shared/plugins/catalog/plugin-install-link'
import {
  marketplaceSourceId,
  type PluginMarketplaceRegisteredSource,
  type PluginMarketplaceStore
} from './plugin-marketplace-store'

type CatalogSource = Pick<PluginMarketplaceGitSource, 'url' | 'ref'>

function sameCatalog(left: CatalogSource, right: CatalogSource): boolean {
  return left.url === right.url && left.ref === right.ref
}

function findInternalCatalog(
  source: CatalogSource,
  capabilities: TopoCloudCapabilities | undefined
) {
  return capabilities?.teamPolicy?.internalCatalogs?.find((catalog) => sameCatalog(catalog, source))
}

export function isOfficialPluginChannel(source: CatalogSource): boolean {
  return (
    source.ref === OFFICIAL_MARKETPLACE_GIT_SOURCE.ref && isOfficialMarketplaceGitSource(source.url)
  )
}

/** Orca's official and community catalogs; Topo never fetches them. */
export function isLegacyOrcaCatalog(source: Pick<PluginMarketplaceGitSource, 'url'>): boolean {
  return (
    isOfficialMarketplaceGitSource(source.url) ||
    isSameGitRepository(source.url, COMMUNITY_MARKETPLACE_GIT_SOURCE.url)
  )
}

export function getCatalogManagingTeams(
  source: CatalogSource,
  capabilities: TopoCloudCapabilities | undefined
): string[] | undefined {
  if (!findInternalCatalog(source, capabilities)) {
    return undefined
  }
  return (
    capabilities?.teamPolicy?.internalCatalogAttribution?.find(({ catalog }) =>
      sameCatalog(catalog, source)
    )?.teamNames ?? []
  )
}

export function isCommunityPluginChannel(source: CatalogSource): boolean {
  return (
    source.ref === COMMUNITY_MARKETPLACE_GIT_SOURCE.ref &&
    isSameGitRepository(githubUrlFromSshOver443(source.url), COMMUNITY_MARKETPLACE_GIT_SOURCE.url)
  )
}

export function allowsTeamCatalogSource(
  source: CatalogSource,
  capabilities: TopoCloudCapabilities | undefined
): boolean {
  if (capabilities?.flags[flags.plugins] === false || isLegacyOrcaCatalog(source)) {
    return false
  }
  if (findInternalCatalog(source, capabilities)) {
    return true
  }
  return capabilities?.flags[flags.allowMemberSources] !== false
}

export class PluginMarketplaceTeamPolicy {
  constructor(private readonly getCapabilities?: () => TopoCloudCapabilities | undefined) {}

  allows(source: PluginMarketplaceGitSource, capabilities = this.getCapabilities?.()): boolean {
    return allowsTeamCatalogSource(source, capabilities)
  }

  requiredPluginRules(): readonly RequiredPluginRule[] | undefined {
    return this.getCapabilities?.()?.teamPolicy?.requiredPluginRules
  }

  managedByTeams(source: CatalogSource): string[] | undefined {
    return getCatalogManagingTeams(source, this.getCapabilities?.())
  }

  isManaged(sourceId: string, capabilities = this.getCapabilities?.()): boolean {
    return (
      capabilities?.teamPolicy?.internalCatalogs?.some(
        (source) => marketplaceSourceId(source) === sourceId
      ) ?? false
    )
  }

  /** The saved catalog that adding `added` would repeat; one the team hides never counts. */
  async findRepeated(
    store: PluginMarketplaceStore,
    added: CatalogSource
  ): Promise<PluginMarketplaceRegisteredSource | undefined> {
    const saved = await store.listSources()
    return repeatedCatalogSource(
      added,
      saved.filter(({ source }) => this.allows(source))
    )
  }

  async list(store: PluginMarketplaceStore): Promise<PluginMarketplaceRegisteredSource[]> {
    const capabilities = this.getCapabilities?.()
    const sources = (await store.listSources()).filter(({ source }) => !isLegacyOrcaCatalog(source))
    if (!capabilities) {
      return sources
    }
    const visible = sources.filter(({ source }) => this.allows(source, capabilities))
    const visibleIds = new Set(visible.map(({ id }) => id))
    for (const source of capabilities.teamPolicy?.internalCatalogs ?? []) {
      const id = marketplaceSourceId(source)
      if (!visibleIds.has(id) && this.allows(source, capabilities)) {
        visibleIds.add(id)
        visible.push({ id, source, addedAt: capabilities.refreshedAt })
      }
    }
    return visible
  }
}
