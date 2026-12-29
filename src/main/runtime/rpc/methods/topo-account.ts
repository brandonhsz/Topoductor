import { defineMethod, defineStreamingMethod, type RpcContext } from '../core'
import { rpcCallerOperationKey } from '../callers/rpc-caller-identity'
import type { TopoServerSignIn } from '../../../topo-profiles/topo-server-sign-in'
import { resolveTopoServerSignIn } from '../../../topo-profiles/topo-server-sign-in-slot'
import {
  TopoAccountSelectOrgParams,
  TopoAccountSignInCompleteParams,
  TopoAccountSignInFlowParams,
  TopoAccountSignInStartParams,
  TopoAccountSignInWaitParams,
  TopoAccountUnsubscribeParams
} from '#shared/rpc-contract/topo-account-params'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'

// Per-process counter: same-millisecond subscriptions must not evict each other's cleanup.
let subscriptionSeq = 0

async function server(): Promise<TopoServerSignIn> {
  const installed = await resolveTopoServerSignIn()
  if (!installed) {
    throw new Error('Signing in to Topo is not available on this host. Update Topo on it.')
  }
  return installed
}

function flowOwner({ caller }: Pick<RpcContext, 'caller'>): string {
  if (!caller) {
    throw new Error('This client cannot sign this host in.')
  }
  return rpcCallerOperationKey(caller)
}

// `workspace`: anyone who can run commands here could run the sign-in in a terminal anyway.
export const TOPO_ACCOUNT_METHODS = [
  defineMethod({
    name: 'topoAccount.status',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: null,
    handler: async (): Promise<RpcResultByMethod['topoAccount.status']> => (await server()).status()
  }),
  defineMethod({
    name: 'topoAccount.signIn.start',
    permission: 'workspace',
    share: 'not-shared',
    // A phone signs in the host it names; that needs the same power as running commands there.
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: TopoAccountSignInStartParams,
    handler: async (
      { switchAccount, approveInBrowser },
      ctx
    ): Promise<RpcResultByMethod['topoAccount.signIn.start']> =>
      (await server()).startSignIn(flowOwner(ctx), switchAccount ? 'switch-account' : 'sign-in', {
        approveInBrowser
      })
  }),
  defineMethod({
    name: 'topoAccount.signIn.wait',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: TopoAccountSignInWaitParams,
    handler: async (
      { flowId, afterRevision },
      ctx
    ): Promise<RpcResultByMethod['topoAccount.signIn.wait']> =>
      (await server()).waitSignIn(flowOwner(ctx), flowId, afterRevision, ctx.signal)
  }),
  defineMethod({
    name: 'topoAccount.signIn.complete',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: TopoAccountSignInCompleteParams,
    handler: async ({ flowId, code, state, redirectUri }, ctx) =>
      (await server()).completeSignIn(flowOwner(ctx), flowId, { code, state, redirectUri })
  }),
  defineMethod({
    name: 'topoAccount.signIn.cancel',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: TopoAccountSignInFlowParams,
    handler: async ({ flowId }, ctx): Promise<RpcResultByMethod['topoAccount.signIn.cancel']> =>
      (await server()).cancelSignIn(flowOwner(ctx), flowId)
  }),
  defineMethod({
    name: 'topoAccount.selectOrg',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: TopoAccountSelectOrgParams,
    handler: async ({ orgId }): Promise<RpcResultByMethod['topoAccount.selectOrg']> =>
      (await server()).selectOrg(orgId)
  }),
  defineMethod({
    name: 'topoAccount.signOut',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: null,
    handler: async (): Promise<RpcResultByMethod['topoAccount.signOut']> =>
      (await server()).signOut()
  }),
  defineStreamingMethod({
    name: 'topoAccount.subscribe',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: null,
    handler: async (_params, { runtime, connectionId }, emit) => {
      const account = await server()
      await new Promise<void>((resolve) => {
        const unsubscribe = account.onChanged((status) => emit({ type: 'status', status }))
        const subscriptionId = `topo-account-${connectionId ?? 'inproc'}-${++subscriptionSeq}`
        runtime.parts.events.subscriptions.register(
          subscriptionId,
          () => {
            unsubscribe()
            emit({ type: 'end' })
            resolve()
          },
          connectionId
        )
        emit({ type: 'ready', subscriptionId, status: account.status() })
      })
    }
  }),
  defineMethod({
    name: 'topoAccount.unsubscribe',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: TopoAccountUnsubscribeParams,
    handler: async ({ subscriptionId }, { runtime }) => {
      runtime.parts.events.subscriptions.cleanup(subscriptionId)
      return { unsubscribed: true }
    }
  })
]
