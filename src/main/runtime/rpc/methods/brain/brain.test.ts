import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eraseRpcMethods, type RpcContext, type RpcMethod } from '../../core'
import { BrainStore } from '../../../../brain/brain-store'
import { inProcessBrain } from '../../../../brain/brain-ops'
import type { BrainProposal, BrainSearchHit } from '../../../../../shared/brain/brain-types'
import { BRAIN_METHODS } from './brain'

const brain: { store: BrainStore | null } = { store: null }

const REPO_SCOPE = 'repo:github.com/avena/panel'

const runtimeStub = {
  parts: {
    bots: { brain: () => inProcessBrain(() => brain.store!) },
    host: {
      openAgentSessionRecordStore: async () => ({
        getConversation: (id: string) =>
          id === 'chat-panel' ? { location: { workspaceId: 'repo-1::/work/panel' } } : null
      }),
      requireStore: () => ({
        getRepos: () => [
          {
            id: 'repo-1',
            gitRemoteIdentity: {
              canonicalKey: 'github.com/avena/panel',
              remoteName: 'origin',
              remoteUrl: 'git@github.com:avena/panel.git'
            }
          }
        ]
      })
    }
  }
}

const context: RpcContext = {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: brain.* only reads the brain, the session record store and repos.
  runtime: runtimeStub as unknown as RpcContext['runtime'],
  caller: { kind: 'local-cli' }
}

function call<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const found: RpcMethod | undefined = eraseRpcMethods(BRAIN_METHODS).find(
    (entry) => entry.name === name
  )
  if (!found || 'stream' in found) {
    throw new Error(`missing ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: eraseRpcMethods erases each handler's declared result.
  return Promise.resolve(found.handler(params, context)) as Promise<T>
}

async function remember(params: Record<string, unknown>): Promise<BrainProposal> {
  const proposal = await call<BrainProposal>('brain.propose', params)
  await call('brain.inbox.decide', { proposalId: proposal.id, decision: 'approve' })
  return proposal
}

beforeEach(() => {
  brain.store = BrainStore.open(':memory:', { hostId: 'host-a' })
})

afterEach(() => {
  brain.store?.dispose()
  brain.store = null
})

describe('brain RPC', () => {
  it('writes to the caller repo by default and to global on request', async () => {
    const here = await call<BrainProposal>('brain.propose', {
      sessionId: 'chat-panel',
      title: 'Deploy',
      body: 'al mergear'
    })
    const global = await call<BrainProposal>('brain.propose', {
      sessionId: 'chat-panel',
      scope: 'global',
      title: 'Idioma',
      body: 'español'
    })
    expect(here.scope).toBe(REPO_SCOPE)
    expect(global.scope).toBe('global')
  })

  it('refuses a repo-scoped proposal outside any workspace', async () => {
    await expect(call('brain.propose', { scope: 'here', title: 'x', body: 'y' })).rejects.toThrow(
      'brain_scope_unavailable'
    )
  })

  it('searches the repo memory only from that repo', async () => {
    await remember({ sessionId: 'chat-panel', title: 'Deploy', body: 'al mergear' })

    const inRepo = await call<BrainSearchHit[]>('brain.search', {
      sessionId: 'chat-panel',
      query: 'mergear'
    })
    const outside = await call<BrainSearchHit[]>('brain.search', { query: 'mergear' })
    expect(inRepo.map((hit) => hit.title)).toEqual(['Deploy'])
    expect(outside).toEqual([])
  })

  it('refuses to propose edits to a page the caller cannot see', async () => {
    await remember({ sessionId: 'chat-panel', title: 'Deploy', body: 'al mergear' })
    const [page] = brain.store!.list([REPO_SCOPE])

    await expect(
      call('brain.propose', { pageId: page!.id, title: 'Deploy', body: 'otro' })
    ).rejects.toThrow('brain_page_not_found')
    const edit = await call<BrainProposal>('brain.propose', {
      sessionId: 'chat-panel',
      pageId: page!.id,
      title: 'Deploy',
      body: 'otro'
    })
    expect(edit.scope).toBe(REPO_SCOPE)
  })
})
