import { expect, it, vi } from 'vitest'
import { eraseRpcMethods, type RpcContext } from '../../core'
import { credential, harness } from '../../../../antigravity/native-account-test-fixtures'
import { antigravityHostCatalogFingerprints } from '../../../../antigravity/antigravity-host-acp'
import { agentModelCatalogStore as store } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { parseAgyModelListing } from '../../../../antigravity/antigravity-model-listing'
import { antigravityChatSignIn } from '../../../../antigravity/antigravity-chat-account'
import {
  antigravityAgySignIn,
  lastAntigravityAgySignedOut,
  noteAgyLoginChanged
} from '../../../../antigravity/antigravity-chat-route'
import { forgetAgyLogin } from './agy-login-change'
import { AgentModelCatalogUnavailableError } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-unavailable'

const agy = vi.hoisted(() => new Map<string, unknown>())
const apiKeyOps = vi.hoisted(() => ({
  saved: false,
  save: vi.fn(async () => {
    apiKeyOps.saved = true
  }),
  clear: vi.fn(async () => {
    apiKeyOps.saved = false
  })
}))
vi.mock('../../../../antigravity/antigravity-chat-api-key', () => ({
  storeAntigravityChatApiKey: apiKeyOps.save,
  clearAntigravityChatApiKey: apiKeyOps.clear,
  readAntigravityChatApiKeyStatus: async () => ({ saved: apiKeyOps.saved, inEnvironment: false })
}))
vi.mock('../../../../antigravity/native-account-host', () => ({
  getAntigravityAccountService: async (target: { runtime: string }) => agy.get(target.runtime)
}))
const { ANTIGRAVITY_ACCOUNT_METHODS } = await import('./antigravity-accounts')

const context: RpcContext = {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: select reaches the runtime only to show the chat backend, which catches a failed read, and to hand it the switch.
  runtime: { onAntigravityAccountSwitched: async () => ({}) } as unknown as RpcContext['runtime'],
  caller: { kind: 'local-cli' }
}
const select = eraseRpcMethods(ANTIGRAVITY_ACCOUNT_METHODS).find(
  (method) => method.name === 'accounts.antigravitySelect'
)!
const models = parseAgyModelListing('gemini-4-neon-high\tGemini 4 Neon (high)')
const saveCatalog = (fingerprint: string) => {
  store.recordSuccess(fingerprint, 'antigravity', { models, origin: 'probe' }, 'discovery')
  store.recordSuccess(fingerprint, 'antigravity', { models, origin: 'live-session' }, 'live')
}
async function accounts() {
  const native = harness(credential('a'))
  await native.service.addCurrentAccount()
  native.setNative(credential('b'))
  const { accounts } = await native.service.addCurrentAccount()
  native.setNative(credential('a'))
  const id = (subject: string) => accounts.find((row) => row.subject === subject)!.id
  return { ...native, a: id('a'), b: id('b') }
}

// Topo's catalog has no per-login rows: a switch lists every Antigravity catalog again.
it('selecting another host account lists every Antigravity catalog again', async () => {
  const host = await accounts()
  agy.set('host', host.service)
  const [hostAgy] = antigravityHostCatalogFingerprints()
  saveCatalog(hostAgy!)
  saveCatalog('topo-home')
  if ('stream' in select) {
    throw new Error('select streams')
  }
  await select.handler({ target: { runtime: 'host' }, accountId: host.b }, context)
  expect([store.shouldRefresh(hostAgy!), store.shouldRefresh('topo-home')]).toEqual([true, true])
})

it("selecting a WSL distro's account reads its agy login only as the switch needs", async () => {
  const wsl = await accounts()
  agy.set('wsl', wsl.service)
  vi.mocked(wsl.backend.read).mockClear()
  if ('stream' in select) {
    throw new Error('select streams')
  }
  await select.handler(
    { target: { runtime: 'wsl', wslDistro: 'Ubuntu' }, accountId: wsl.b },
    context
  )
  expect(vi.mocked(wsl.backend.read).mock.calls.length).toBe(2)
})

it('selecting another host account clears stale notSignedIn catalog failures and bumps sign-in revision', async () => {
  const host = await accounts()
  agy.set('host', host.service)
  const [hostAgy] = antigravityHostCatalogFingerprints()
  await store.refresh(hostAgy!, 'antigravity', () =>
    Promise.reject(new AgentModelCatalogUnavailableError({ reason: 'notSignedIn' }))
  )
  expect(store.failure(hostAgy!)).not.toBeNull()
  antigravityChatSignIn.set({ auth: 'signedOut', flow: null })
  const before = antigravityChatSignIn.get()
  if ('stream' in select) {
    throw new Error('select streams')
  }
  await select.handler({ target: { runtime: 'host' }, accountId: host.b }, context)
  expect(store.failure(hostAgy!)).toBeNull()
  const after = antigravityChatSignIn.get()
  expect(after.revision).toBeGreaterThan(before.revision)
  expect(after.value.auth).not.toBe('signedOut')
})

it('completed in-app Google sign-in keeps immediate auth detection and rechecks signed in', async () => {
  const runtime = {
    requireStore: () => ({
      getSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } })
    })
  }
  try {
    antigravityChatSignIn.set({ auth: 'signedOut', flow: null })
    const before = antigravityChatSignIn.get()
    forgetAgyLogin(runtime, { signedIn: true })
    // The caller publishes the revision once, while route state already holds the signed-in proof.
    expect(antigravityChatSignIn.get().revision).toBe(before.revision)
    expect(lastAntigravityAgySignedOut()).toBe(false)
    expect(
      await antigravityAgySignIn({
        command: process.execPath,
        homePath: '/nonexistent-home',
        env: {},
        envToDelete: [],
        stateDirectory: '/nonexistent-state',
        settings: { antigravityChatAuth: { method: 'oauth-personal' } },
        startsProgram: true
      })
    ).toBe('signedIn')
  } finally {
    noteAgyLoginChanged()
    antigravityChatSignIn.set({ auth: 'unknown', flow: null })
  }
})

it('clearing the Gemini API key publishes an invalidation without clearing notSignedIn, while saving clears it', async () => {
  const saveKey = eraseRpcMethods(ANTIGRAVITY_ACCOUNT_METHODS).find(
    (method) => method.name === 'accounts.antigravityChatApiKeySave'
  )!
  const clearKey = eraseRpcMethods(ANTIGRAVITY_ACCOUNT_METHODS).find(
    (method) => method.name === 'accounts.antigravityChatApiKeyClear'
  )!
  if ('stream' in saveKey || 'stream' in clearKey) {
    throw new Error('api key methods stream')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: API key handlers read settings from the runtime store.
  const runtime = {
    requireStore: () => ({
      getSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } })
    })
  } as unknown as RpcContext['runtime']
  const [hostAgy] = antigravityHostCatalogFingerprints()
  try {
    antigravityChatSignIn.set({ auth: 'unknown', flow: null })
    await store.refresh(hostAgy!, 'antigravity', () =>
      Promise.reject(new AgentModelCatalogUnavailableError({ reason: 'notSignedIn' }))
    )
    const beforeClear = antigravityChatSignIn.get()
    await clearKey.handler(undefined, { ...context, runtime })
    const afterClear = antigravityChatSignIn.get()
    expect(afterClear.revision).toBeGreaterThan(beforeClear.revision)
    expect(afterClear.value.invalidation).toBe((beforeClear.value.invalidation ?? 0) + 1)
    expect(store.failure(hostAgy!)?.unavailable?.reason).toBe('notSignedIn')

    await saveKey.handler({ apiKey: 'test-key' }, { ...context, runtime })
    const afterSave = antigravityChatSignIn.get()
    expect(afterSave.revision).toBeGreaterThan(afterClear.revision)
    expect(afterSave.value.invalidation).toBe(afterClear.value.invalidation)
    expect(store.failure(hostAgy!)).toBeNull()
  } finally {
    store.clearAgentUnavailable('antigravity', 'notSignedIn')
    antigravityChatSignIn.set({ auth: 'unknown', flow: null })
  }
})
