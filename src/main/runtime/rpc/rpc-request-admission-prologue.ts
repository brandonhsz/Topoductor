import type {
  RpcEnvelopeMeta,
  RpcMethod,
  RpcRegistry,
  RpcRequest,
  RpcResponse,
  RpcStreamingMethod
} from './core'
import { errorResponse } from './errors'
import type { TopoRuntimeService } from '../topo-runtime'
import { orchestrationMigrationFence } from './orchestration-contract-fence'
import { runtimeSourceFence } from './runtime-source-admission'
import type { RpcDispatchStreamingOptions } from './dispatcher-stream-options'
import { mapDispatcherError } from './dispatcher-error-response'
import { admitLimitedAccessParams } from './limited-access/limited-access-admission'
import { parseRpcRequestParams } from './dispatcher-request-parsing'
import {
  denyRpcMethodForCaller,
  OWNER_RPC_CALLER_SCOPE,
  type RpcCallerScope
} from './rpc-caller-scope'
import {
  needsOrchestrationCallerResolution,
  resolveOrchestrationSessionCaller,
  type ResolvedOrchestrationRequest
} from './orchestration-session-caller'

type RpcRequestAdmissionDeps = {
  runtime: TopoRuntimeService
  registry: RpcRegistry
  meta: RpcEnvelopeMeta
  pinnedCallerScope?: RpcCallerScope
}

// Both transports must admit/refuse and resolve callers in identical order before handlers.
export function admitRpcRequest<M extends RpcMethod | RpcStreamingMethod>(
  { runtime, registry, meta, pinnedCallerScope }: RpcRequestAdmissionDeps,
  rawRequest: RpcRequest,
  options: RpcDispatchStreamingOptions | undefined,
  isTransportSupported: (method: RpcMethod | RpcStreamingMethod) => method is M
) {
  const reject = (rejected: RpcResponse) => ({ rejected })
  const method = registry.get(rawRequest.method)
  const callerScope = pinnedCallerScope ?? options?.callerScope ?? OWNER_RPC_CALLER_SCOPE
  const denial = denyRpcMethodForCaller(callerScope, rawRequest.method, method?.permission)
  if (denial) {
    return reject(errorResponse(rawRequest.id, meta, 'forbidden', denial))
  }
  if (!method) {
    return reject(
      errorResponse(rawRequest.id, meta, 'method_not_found', `Unknown method: ${rawRequest.method}`)
    )
  }
  const sourceFence = runtimeSourceFence(rawRequest, meta)
  if (sourceFence) {
    return reject(sourceFence)
  }
  const migrationFence = orchestrationMigrationFence(rawRequest, meta)
  if (migrationFence) {
    return reject(migrationFence)
  }

  const admitResolved = ({ request, caller }: ResolvedOrchestrationRequest) => {
    const parsedParams = parseRpcRequestParams(request, method, meta)
    if (parsedParams.error) {
      return reject(parsedParams.error)
    }
    if (!isTransportSupported(method)) {
      return reject(
        errorResponse(
          request.id,
          meta,
          'method_not_supported',
          `Method ${request.method} requires a streaming transport`
        )
      )
    }
    const admitted = { method, request, caller, params: parsedParams.value }
    const limited = callerScope.kind === 'owner' ? undefined : callerScope.limited
    // Ownership is rechecked on every call, so a revoked or narrowed link stops at once.
    return limited
      ? admitLimitedAccessParams(runtime, limited, request.method, admitted.params).then(
          (verdict) =>
            'denial' in verdict
              ? reject(errorResponse(request.id, meta, 'forbidden', verdict.denial))
              : { ...admitted, params: verdict.params },
          (error) => reject(mapDispatcherError(request, meta, error))
        )
      : admitted
  }
  // Resolve once before parse and unary/streaming branching so both see the same caller.
  return needsOrchestrationCallerResolution(rawRequest)
    ? resolveOrchestrationSessionCaller(runtime, rawRequest, options).then(admitResolved, (error) =>
        reject(mapDispatcherError(rawRequest, meta, error))
      )
    : admitResolved({ request: rawRequest })
}
