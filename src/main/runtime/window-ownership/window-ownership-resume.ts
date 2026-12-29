import type { RuntimeKey } from '../construction/runtime-key'
import type { TopoRuntimeService } from '../topo-runtime'

const resumes = new WeakMap<RuntimeKey, PromiseWithResolvers<void>>()

/** One signal per runtime and freeze, including installer staging before Electron starts quitting. */
export function pendingWindowOwnershipResume(
  runtime: TopoRuntimeService
): Promise<void> | undefined {
  if (!runtime.parts.window.windowOwnership?.isFrozenForQuit()) {
    return undefined
  }
  let resume = resumes.get(runtime)
  if (!resume) {
    resume = Promise.withResolvers<void>()
    resumes.set(runtime, resume)
  }
  return resume.promise
}

export function notifyWindowOwnershipResumed(runtime: RuntimeKey): void {
  resumes.get(runtime)?.resolve()
  resumes.delete(runtime)
}
