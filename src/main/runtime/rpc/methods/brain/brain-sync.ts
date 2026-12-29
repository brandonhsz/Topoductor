// The owner's brain between hosts and the owner's own repairs. Sync is the desktop's to run: an agent
// holding the CLI must not read every page in bulk or write ops past the inbox.
import { defineMethod, InvalidArgumentError } from '../../core'
import {
  BrainPageActionParams,
  BrainSearchMissesParams,
  BrainSyncPullParams,
  BrainSyncPushParams
} from '../../../../../shared/rpc-contract/brain-params'
import type {
  BrainIngestResult,
  BrainPage,
  BrainSearchMiss,
  BrainSyncBatch
} from '../../../../../shared/brain/brain-types'
import { isAgentRpcCaller, type RpcCallerIdentity } from '../../callers/rpc-caller-identity'

function requireOwnerTopo(caller: RpcCallerIdentity | undefined): void {
  if (isAgentRpcCaller(caller)) {
    throw new InvalidArgumentError('Only Topo syncs the second brain; agents use brain.propose.')
  }
}

export const BRAIN_SYNC_METHODS = [
  defineMethod({
    name: 'brain.sync.pull',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainSyncPullParams,
    handler: (params, { runtime, caller }): Promise<BrainSyncBatch> => {
      requireOwnerTopo(caller)
      return runtime.parts.bots.brain().syncPull(params.vector, params.limit)
    }
  }),
  defineMethod({
    name: 'brain.sync.push',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainSyncPushParams,
    handler: (params, { runtime, caller }): Promise<BrainIngestResult> => {
      requireOwnerTopo(caller)
      return runtime.parts.bots.brain().syncPush(params.ops)
    }
  }),
  defineMethod({
    name: 'brain.restore',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BrainPageActionParams,
    handler: (params, { runtime }): Promise<BrainPage> =>
      runtime.parts.bots.brain().restore(params.pageId, 'person')
  }),
  defineMethod({
    name: 'brain.searchMisses',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BrainSearchMissesParams,
    handler: (params, { runtime }): Promise<BrainSearchMiss[]> =>
      runtime.parts.bots.brain().searchMisses(params.limit)
  })
]
