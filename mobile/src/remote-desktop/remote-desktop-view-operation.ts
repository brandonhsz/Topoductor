import * as z from 'zod'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'

export const remoteDesktopViewRun = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'remote-desktop.view',
    method: 'remoteDesktop.view',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('remote-desktop-view-changed', z.object({ changed: z.boolean() }))
  })
)
