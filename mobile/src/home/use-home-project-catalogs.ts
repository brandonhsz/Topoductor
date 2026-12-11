import { useQueries, type QueryObserverResult } from '@tanstack/react-query'
import { HOST_LIST_TARGET, NO_HOST_LIST_INPUT } from '../host-screen/catalog/host-list-queries'
import { hostProjectSectionsQuery } from '../host-screen/catalog/use-host-project-sections'
import { hostObserverOptions } from '../query/host-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import {
  computerProjectCatalog,
  type ComputerProjectCatalog
} from '../worktree/project-sections/computer-project-place'

type ProjectSectionsRead = QueryObserverResult<
  Awaited<ReturnType<typeof hostProjectSectionsQuery.fetch>>
>

/**
 * Each paired computer's project catalog, the one its Workspaces list groups by (and shares the cache
 * of); a computer that hasn't answered, or is too old to, has none and its rows group by repo.
 */
export function useHomeProjectCatalogs(
  homeHosts: readonly { hostId: string; client: RpcClient | null }[],
  subscribed: boolean
): Readonly<Record<string, ComputerProjectCatalog | undefined>> {
  return useQueries({
    queries: homeHosts.map((host) =>
      hostObserverOptions(
        hostProjectSectionsQuery,
        host.client,
        host.hostId,
        HOST_LIST_TARGET,
        NO_HOST_LIST_INPUT
      )
    ),
    combine: (results: ProjectSectionsRead[]) =>
      Object.fromEntries(
        homeHosts.map(({ hostId }, at) => {
          const sections = results[at]?.data?.sections
          return [hostId, sections ? computerProjectCatalog(sections) : undefined]
        })
      ),
    subscribed
  })
}
