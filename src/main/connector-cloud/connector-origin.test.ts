import { describe, expect, it } from 'vitest'
import { DEFAULT_CONNECTOR_ORIGIN, resolveConnectorOrigin } from './connector-origin'

describe('resolveConnectorOrigin', () => {
  it('keeps the default connector when nothing overrides it', () => {
    expect(resolveConnectorOrigin({}, true, null)).toBe(DEFAULT_CONNECTOR_ORIGIN)
  })

  it('uses a builder-baked https origin, which the env still overrides', () => {
    const baked = 'https://cloud.example.test'
    expect(resolveConnectorOrigin({}, true, baked)).toBe(baked)
    expect(
      resolveConnectorOrigin({ TOPO_CONNECTOR_URL: 'https://env.example.test' }, true, baked)
    ).toBe('https://env.example.test')
  })

  it('ignores a baked origin that is not https', () => {
    expect(resolveConnectorOrigin({}, false, 'http://127.0.0.1:3000')).toBe(
      DEFAULT_CONNECTOR_ORIGIN
    )
  })
})

describe('DEFAULT_CONNECTOR_ORIGIN', () => {
  it("is Topo's cloud, not Orca's connector and its orca-bots GitHub app", () => {
    expect(DEFAULT_CONNECTOR_ORIGIN).toBe('https://topo-cloud.vercel.app')
  })
})
