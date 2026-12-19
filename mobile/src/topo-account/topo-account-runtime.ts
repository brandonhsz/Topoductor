// The app's one Topo sign-in and the account device linking that runs under it while the app is open.
import { useEffect, useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { openAccountPhoneOffer } from '../../../src/shared/account-devices/account-device-offer'
import {
  createAccountDevicesCloud,
  TOPO_CLOUD_ACCOUNT_DEVICES_FLAG
} from '../../../src/shared/account-devices/account-devices-cloud-contract'
import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { appReleaseVersion } from '../app-update/app-release-version'
import { loadHosts } from '../host-catalog/host-store'
import { resolveMobileDeviceLabel } from '../host-credentials/mobile-device-label'
import {
  deletePairingKeychainItem,
  readPairingKeychainItem,
  writePairingKeychainItem
} from '../host-credentials/pairing-keychain'
import { parsePairingCode } from '../pairing/pairing'
import { startPreProfilePairing } from '../pairing/pre-profile-pairing-coordinator'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { MOBILE_PAIRED_E2EE_PRIMITIVES } from '../transport/encryption/mobile-paired-e2ee-primitives'
import {
  TOPO_ACCOUNT_API_BASE_URL,
  TopoAccountHttpError,
  type TopoAccountHttp,
  type TopoAccountSession
} from './topo-account-cloud-calls'
import { createTopoAccountDeviceIdentitySource } from './topo-account-device-identity'
import { TopoAccountDeviceSync, type TopoAccountDevicesState } from './topo-account-device-sync'
import { createTopoAccountLinkStore } from './topo-account-link-store'
import {
  TopoAccountSessionStore,
  type TopoAccountSecretStorage
} from './topo-account-session-store'
import {
  signInToTopoAccount,
  type TopoAccountSignInCode,
  type TopoAccountSignInOutcome
} from './topo-account-sign-in'

// pair-confirm's own bound for one pairing.
const PAIRING_TIMEOUT_MS = 25_000

const http: TopoAccountHttp = {
  apiBaseUrl: TOPO_ACCOUNT_API_BASE_URL,
  // Browser-style fetch needs the global receiver.
  fetch: (input, init) => fetch(input, init)
}

const keychain: TopoAccountSecretStorage = {
  read: (key) => readPairingKeychainItem(key),
  write: writePairingKeychainItem,
  remove: deletePairingKeychainItem
}

const identity = createTopoAccountDeviceIdentitySource({
  storage: keychain,
  randomBytes: randomSecureBytes
})

const sessions = new TopoAccountSessionStore({
  http,
  storage: keychain,
  machineId: async () => (await identity()).machineId
})

const links = createTopoAccountLinkStore(AsyncStorage)

let refreshHostClient: ((hostId: string) => void) | null = null

async function pairAccountHost(offer: PairingOffer): Promise<{ hostId: string }> {
  const attempt = startPreProfilePairing({ offer, timeoutMs: PAIRING_TIMEOUT_MS })
  try {
    const paired = await attempt.result
    // Same as pair-confirm: drop a cached client so it loads the endpoint just saved.
    refreshHostClient?.(paired.hostId)
    return paired
  } finally {
    attempt.dispose()
  }
}

const sync = new TopoAccountDeviceSync<PairingOffer>({
  cloud: createAccountDevicesCloud({
    apiBaseUrl: http.apiBaseUrl,
    fetch: http.fetch,
    withAccessToken: (operation) => sessions.withAccessToken(operation),
    httpError: (statusCode, errorCode) => new TopoAccountHttpError(statusCode, errorCode)
  }),
  enabled: async () => (await sessions.load())?.flags[TOPO_CLOUD_ACCOUNT_DEVICES_FLAG] === true,
  self: () => ({
    label: resolveMobileDeviceLabel(),
    platform: Platform.OS,
    topoVersion: appReleaseVersion
  }),
  identity,
  links,
  pairedHosts: async () =>
    (await loadHosts()).map((host) => ({ id: host.id, publicKeyB64: host.publicKeyB64 })),
  openOffer: (args) => openAccountPhoneOffer(MOBILE_PAIRED_E2EE_PRIMITIVES, args),
  readPairingCode: parsePairingCode,
  pair: pairAccountHost,
  publish: () => emit()
})

export type TopoAccountSnapshot = {
  /** Undefined until the keychain has been read. */
  session: TopoAccountSession | null | undefined
  devices: TopoAccountDevicesState
}

const listeners = new Set<() => void>()
let snapshot: TopoAccountSnapshot = { session: undefined, devices: { status: 'off' } }

function emit(): void {
  snapshot = { session: sessions.current(), devices: sync.current() }
  for (const listener of listeners) {
    listener()
  }
}

sessions.subscribe(() => {
  emit()
  sync.refresh()
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTopoAccount(): TopoAccountSnapshot {
  useEffect(() => {
    void sessions.load().catch(() => undefined)
  }, [])
  return useSyncExternalStore(subscribe, () => snapshot)
}

/** Links the account's hosts while the app is in the foreground; returns the stop. */
export function startTopoAccountDeviceLinking(options: {
  refreshHostClient: (hostId: string) => void
}): () => void {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return () => {}
  }
  refreshHostClient = options.refreshHostClient
  const follow = (state: string | null | undefined): void => {
    if (state === 'active') {
      sync.start()
      sync.refresh()
    } else {
      sync.stop()
    }
  }
  follow(AppState.currentState)
  const subscription = AppState.addEventListener('change', follow)
  return () => {
    subscription.remove()
    sync.stop()
    refreshHostClient = null
  }
}

export function topoAccountSignInPlatform(): 'ios' | 'android' | null {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null
}

export async function signInToTopoAccountOnThisPhone(args: {
  signal: AbortSignal
  onCode: (code: TopoAccountSignInCode) => void
}): Promise<TopoAccountSignInOutcome> {
  const platform = topoAccountSignInPlatform()
  if (!platform) {
    throw new Error('Topo sign-in needs the iOS or Android app.')
  }
  const { machineId } = await identity()
  const outcome = await signInToTopoAccount(
    { ...http, randomBytes: randomSecureBytes, sleep: sleepUnlessAborted, now: Date.now },
    {
      machineId,
      machineLabel: resolveMobileDeviceLabel(),
      machinePlatform: platform,
      signal: args.signal,
      onCode: args.onCode
    }
  )
  if (outcome.status === 'signed-in') {
    await sessions.save(outcome.session)
  }
  return outcome
}

export async function signOutOfTopoAccount(): Promise<void> {
  // A later account starts over: this one's removed hosts say nothing about it.
  links.clear()
  await sessions.signOut()
}

export function relinkTopoAccountHost(hostMachineId: string): void {
  sync.relink(hostMachineId)
}

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}
