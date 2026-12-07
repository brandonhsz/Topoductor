import { expect, it, vi } from 'vitest'
import { eraseRpcMethods, type RpcContext } from '../../core'
import { credential, harness } from '../../../../antigravity/native-account-test-fixtures'
import { antigravityHostCatalogFingerprints } from '../../../../antigravity/antigravity-host-acp'
import { agentModelCatalogStore as store } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { parseAgyModelListing } from '../../../../antigravity/antigravity-model-listing'

const agy = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../../../agent-session/launch/structured-agent-launch-support', async (original) => ({
  ...(await original<object>()),
  resolveHostStructuredAgentLaunchEnvironment: async () => ({ HOME: '/Users/shell-home' })
}))
vi.mock('../../../../antigravity/native-account-host', () => ({
  getAntigravityAccountService: async (target: { runtime: string }) => agy.get(target.runtime)
}))
const { ANTIGRAVITY_ACCOUNT_METHODS } = await import('./antigravity-accounts')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: select reaches the runtime only to show the chat backend, which catches a failed read.
const context: RpcContext = { runtime: {} as RpcContext['runtime'], caller: { kind: 'local-cli' } }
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

it('selecting another host account lists the host agy catalog again', async () => {
  const host = await accounts()
  agy.set('host', host.service)
  const [hostAgy] = antigravityHostCatalogFingerprints()
  saveCatalog(hostAgy!)
  if ('stream' in select) {
    throw new Error('select streams')
  }
  await select.handler({ target: { runtime: 'host' }, accountId: host.b }, context)
  expect(store.shouldRefresh(hostAgy!)).toBe(true)
})
