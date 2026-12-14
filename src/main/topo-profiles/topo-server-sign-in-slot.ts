import {
  TOPO_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY,
  TOPO_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY
} from '../../shared/topo-account-runtime-capabilities'
import type { TopoServerSignIn } from './topo-server-sign-in'

export type TopoServerSignInSource = TopoServerSignIn | (() => Promise<TopoServerSignIn>)

let installedSource: TopoServerSignInSource | null = null
let resolvedInstance: TopoServerSignIn | null = null
let loadingPromise: Promise<TopoServerSignIn | null> | null = null
let generation = 0

/** One account per host process; the runtime advertises the capability only once installed. */
export function installTopoServerSignIn(server: TopoServerSignInSource | null): void {
  generation += 1
  resolvedInstance?.dispose()
  resolvedInstance = typeof server === 'function' ? null : server
  installedSource = server
  loadingPromise = null
}

export function getTopoServerSignIn(): TopoServerSignIn | null {
  return resolvedInstance
}

export function resolveTopoServerSignIn(): Promise<TopoServerSignIn | null> {
  if (resolvedInstance) {
    return Promise.resolve(resolvedInstance)
  }
  const source = installedSource
  if (!source) {
    return Promise.resolve(null)
  }
  if (typeof source !== 'function') {
    resolvedInstance = source
    return Promise.resolve(source)
  }
  if (!loadingPromise) {
    const loadGeneration = generation
    const loading = source()
      .then((instance) => {
        if (generation !== loadGeneration) {
          instance.dispose()
          return resolvedInstance
        }
        resolvedInstance = instance
        return instance
      })
      .catch((error) => {
        if (loadingPromise === loading) {
          loadingPromise = null
        }
        throw error
      })
    loadingPromise = loading
  }
  return loadingPromise
}

export function hasTopoServerSignInInstalled(): boolean {
  return installedSource !== null
}

/** Only a host that installed its account sign-in can be signed in by a client. */
export function topoAccountRuntimeCapabilities(): string[] {
  return installedSource
    ? [
        TOPO_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY,
        TOPO_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY
      ]
    : []
}
