import { defineMethod } from '../../core'
import {
  BrainIndexParams,
  BrainInboxDecideParams,
  BrainInboxListParams,
  BrainListParams,
  BrainPageActionParams,
  BrainPagesParams,
  BrainProposeParams,
  BrainReadParams,
  BrainSearchParams
} from '../../../../../shared/rpc-contract/brain-params'
import {
  BRAIN_GLOBAL_SCOPE,
  BrainError,
  type BrainCallerScopes,
  type BrainIndex,
  type BrainPage,
  type BrainPageSummary,
  type BrainProposal,
  type BrainSearchHit
} from '../../../../../shared/brain/brain-types'
import { brainCallerScopes } from '../../../../brain/brain-caller-scope'
import type { TopoRuntimeService } from '../../../topo-runtime'
import { callerWorkspace } from '../harness/harness-caller-workspace'
import { BRAIN_SYNC_METHODS } from './brain-sync'

async function scopesOf(
  runtime: TopoRuntimeService,
  caller: { sessionId?: string; worktreeId?: string }
): Promise<BrainCallerScopes> {
  const workspaceId = await callerWorkspace(runtime, caller)
  return brainCallerScopes(workspaceId, (repoId) =>
    runtime.parts.host
      .requireStore()
      .getRepos()
      .find((repo) => repo.id === repoId)
  )
}

export const BRAIN_METHODS = [
  defineMethod({
    name: 'brain.search',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainSearchParams,
    handler: async (params, { runtime }): Promise<BrainSearchHit[]> => {
      const { scopes } = await scopesOf(runtime, params)
      return runtime.parts.bots.brain().search(params.query, scopes, params.limit)
    }
  }),
  defineMethod({
    name: 'brain.read',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainReadParams,
    handler: async (params, { runtime }): Promise<BrainPage> => {
      const { scopes } = await scopesOf(runtime, params)
      const page = await runtime.parts.bots.brain().read(params.page, scopes)
      if (!page) {
        throw new BrainError('brain_page_not_found', params.page)
      }
      return page
    }
  }),
  defineMethod({
    name: 'brain.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainListParams,
    handler: async (params, { runtime }): Promise<BrainPageSummary[]> =>
      runtime.parts.bots.brain().list((await scopesOf(runtime, params)).scopes)
  }),
  defineMethod({
    name: 'brain.index',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainIndexParams,
    handler: async (params, { runtime }): Promise<BrainIndex> =>
      runtime.parts.bots.brain().index((await scopesOf(runtime, params)).scopes)
  }),
  defineMethod({
    name: 'brain.propose',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainProposeParams,
    handler: async (params, { runtime }): Promise<BrainProposal> => {
      const { scopes, writeScope } = await scopesOf(runtime, params)
      const store = runtime.parts.bots.brain()
      const page = params.pageId ? await store.getPage(params.pageId) : null
      if (params.pageId && (!page || !scopes.includes(page.scope))) {
        throw new BrainError('brain_page_not_found', params.pageId)
      }
      const scope =
        params.scope === 'global'
          ? BRAIN_GLOBAL_SCOPE
          : params.scope === 'here'
            ? writeScope
            : (page?.scope ?? writeScope)
      if (params.scope === 'here' && writeScope === BRAIN_GLOBAL_SCOPE) {
        throw new BrainError('brain_scope_unavailable', 'not running inside a Topo workspace')
      }
      return store.propose({
        ...(page ? { pageId: page.id } : {}),
        scope,
        title: params.title,
        body: params.body,
        tags: params.tags,
        sources: params.sources,
        reason: params.reason,
        proposedBy: 'agent'
      })
    }
  }),
  defineMethod({
    name: 'brain.pages',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BrainPagesParams,
    handler: (_params, { runtime }): Promise<BrainPage[]> => runtime.parts.bots.brain().pages()
  }),
  defineMethod({
    name: 'brain.inbox.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BrainInboxListParams,
    handler: (_params, { runtime }): Promise<BrainProposal[]> => runtime.parts.bots.brain().inbox()
  }),
  defineMethod({
    name: 'brain.inbox.decide',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BrainInboxDecideParams,
    handler: (params, { runtime }): Promise<BrainPage | null> =>
      runtime.parts.bots.brain().decide(params.proposalId, params.decision)
  }),
  defineMethod({
    name: 'brain.verify',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BrainPageActionParams,
    handler: (params, { runtime }): Promise<BrainPage> =>
      runtime.parts.bots.brain().verify(params.pageId, 'person')
  }),
  defineMethod({
    name: 'brain.forget',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BrainPageActionParams,
    handler: async (params, { runtime }): Promise<{ forgotten: string }> => {
      await runtime.parts.bots.brain().forget(params.pageId, 'person')
      return { forgotten: params.pageId }
    }
  }),
  ...BRAIN_SYNC_METHODS
]
