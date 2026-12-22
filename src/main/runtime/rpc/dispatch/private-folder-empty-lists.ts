// A private-folder session's reads of the owner's project lists answer empty.
import type { RpcMethod, RpcStreamingMethod } from '../core'
import { isStreamingMethod } from '../core'
import { PRIVATE_FOLDER_EMPTY_LISTS } from '../callers/private-folder-admission'

export function withPrivateFolderLists<M extends RpcMethod | RpcStreamingMethod>(method: M): M {
  const empty = PRIVATE_FOLDER_EMPTY_LISTS[method.name]
  if (!empty || isStreamingMethod(method)) {
    return method
  }
  const handler: RpcMethod['handler'] = async () => ({ ...empty })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only a unary method's handler is replaced, with one of the same signature.
  return { ...method, handler } as M
}
