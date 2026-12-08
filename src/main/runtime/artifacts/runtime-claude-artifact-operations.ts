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
import { LegacyWorkerTerminalSurface } from '../orchestration/terminal-authority/legacy-worker-terminal-surface'

export abstract class RuntimeClaudeArtifactOperations extends LegacyWorkerTerminalSurface {
  private claudeArtifactCatalog: ClaudeArtifactCatalog | null = null

  setClaudeArtifactCatalog(catalog: ClaudeArtifactCatalog): void {
    this.claudeArtifactCatalog = catalog
  }

  listClaudeArtifacts(
    params: z.infer<typeof ClaudeArtifactsListParams>
  ): Promise<ClaudeArtifactListPage> {
    return this.requireClaudeArtifactCatalog().list(params)
  }

  getClaudeArtifact(id: string): Promise<ClaudeArtifactOperation<ClaudeArtifactRecord>> {
    return this.requireClaudeArtifactCatalog().get(id)
  }

  viewClaudeArtifact(
    params: z.infer<typeof ClaudeArtifactsViewParams>
  ): Promise<ClaudeArtifactOperation<ClaudeArtifactView>> {
    return this.requireClaudeArtifactCatalog().view(params)
  }

  claudeArtifactChanges(
    params: z.infer<typeof ClaudeArtifactsChangesParams>
  ): ClaudeArtifactChangesPage {
    return this.requireClaudeArtifactCatalog().changes(params)
  }

  registerPastedClaudeArtifact(
    params: z.infer<typeof ClaudeArtifactsRegisterPastedParams>
  ): Promise<ClaudeArtifactRecord> {
    return this.requireClaudeArtifactCatalog().registerPasted(params)
  }

  deleteClaudeArtifact(
    params: z.infer<typeof ClaudeArtifactsDeleteParams>
  ): Promise<ClaudeArtifactOperation<void>> {
    return this.requireClaudeArtifactCatalog().delete(params)
  }

  private requireClaudeArtifactCatalog(): ClaudeArtifactCatalog {
    if (!this.claudeArtifactCatalog) {
      throw new Error('Claude artifacts are not available on this host.')
    }
    return this.claudeArtifactCatalog
  }
}
