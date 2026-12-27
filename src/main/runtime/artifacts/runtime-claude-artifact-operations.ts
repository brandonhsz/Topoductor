import type { z } from 'zod'
import type { ClaudeArtifactCatalog } from '../../artifacts/claude/claude-artifact-catalog'
import type {
  ClaudeArtifactChangesPage,
  ClaudeArtifactListPage,
  ClaudeArtifactOperation,
  ClaudeArtifactRecord,
  ClaudeArtifactView
} from '../../../shared/artifacts/claude-artifacts'
import type {
  ClaudeArtifactsChangesParams,
  ClaudeArtifactsDeleteParams,
  ClaudeArtifactsListParams,
  ClaudeArtifactsRegisterPastedParams,
  ClaudeArtifactsViewParams
} from '../../../shared/rpc-contract/claude-artifacts-params'

export type RuntimeClaudeArtifactSurface = {
  setClaudeArtifactCatalog(catalog: ClaudeArtifactCatalog): void
  listClaudeArtifacts(
    params: z.infer<typeof ClaudeArtifactsListParams>
  ): Promise<ClaudeArtifactListPage>
  getClaudeArtifact(id: string): Promise<ClaudeArtifactOperation<ClaudeArtifactRecord>>
  viewClaudeArtifact(
    params: z.infer<typeof ClaudeArtifactsViewParams>
  ): Promise<ClaudeArtifactOperation<ClaudeArtifactView>>
  claudeArtifactChanges(
    params: z.infer<typeof ClaudeArtifactsChangesParams>
  ): ClaudeArtifactChangesPage
  registerPastedClaudeArtifact(
    params: z.infer<typeof ClaudeArtifactsRegisterPastedParams>
  ): Promise<ClaudeArtifactRecord>
  deleteClaudeArtifact(
    params: z.infer<typeof ClaudeArtifactsDeleteParams>
  ): Promise<ClaudeArtifactOperation<void>>
}

/** Puts the Claude artifact commands on the service; only a host given a catalog serves them. */
export function installRuntimeClaudeArtifactSurface(target: object): void {
  let catalog: ClaudeArtifactCatalog | null = null
  const requireCatalog = (): ClaudeArtifactCatalog => {
    if (!catalog) {
      throw new Error('Claude artifacts are not available on this host.')
    }
    return catalog
  }
  Object.assign(target, {
    setClaudeArtifactCatalog: (next) => {
      catalog = next
    },
    listClaudeArtifacts: (params) => requireCatalog().list(params),
    getClaudeArtifact: (id) => requireCatalog().get(id),
    viewClaudeArtifact: (params) => requireCatalog().view(params),
    claudeArtifactChanges: (params) => requireCatalog().changes(params),
    registerPastedClaudeArtifact: (params) => requireCatalog().registerPasted(params),
    deleteClaudeArtifact: (params) => requireCatalog().delete(params)
  } satisfies RuntimeClaudeArtifactSurface)
}
