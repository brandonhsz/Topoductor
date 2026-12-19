// Hermes has no AbortSignal.timeout or AbortSignal.any, which src/shared cloud clients call.
// Each is installed only where missing, so engines that have a built-in keep it.

function timeoutReason(): Error {
  const error = new Error('The operation timed out.')
  error.name = 'TimeoutError'
  return error
}

export const abortSignalPolyfills = {
  timeout(ms: number): AbortSignal {
    const controller = new AbortController()
    setTimeout(() => controller.abort(timeoutReason()), ms)
    return controller.signal
  },
  any(signals: Iterable<AbortSignal>): AbortSignal {
    const controller = new AbortController()
    const sources = Array.from(signals)
    const aborted = sources.find((signal) => signal.aborted)
    if (aborted) {
      controller.abort(aborted.reason)
      return controller.signal
    }
    const onAbort = (event: Event): void => {
      for (const signal of sources) {
        signal.removeEventListener('abort', onAbort)
      }
      controller.abort((event.target as AbortSignal | null)?.reason)
    }
    for (const signal of sources) {
      signal.addEventListener('abort', onAbort)
    }
    return controller.signal
  }
}

export function installAbortSignalPolyfills(): void {
  if (typeof AbortSignal === 'undefined') {
    return
  }
  for (const [name, value] of Object.entries(abortSignalPolyfills)) {
    if (typeof (AbortSignal as unknown as Record<string, unknown>)[name] !== 'function') {
      Object.defineProperty(AbortSignal, name, { value, writable: true, configurable: true })
    }
  }
}
