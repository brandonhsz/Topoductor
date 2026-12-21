import { describe, expect, it } from 'vitest'
import { resolvePushGatewayOrigin } from './push-gateway-origin'

describe('resolvePushGatewayOrigin', () => {
  it('prefers the env override, then the baked gateway, then Topo Cloud', () => {
    const baked = 'https://topo-push.fly.dev'
    expect(
      resolvePushGatewayOrigin({ TOPO_PUSH_GATEWAY_URL: 'https://push.example.com' }, true, baked)
    ).toBe('https://push.example.com')
    expect(resolvePushGatewayOrigin({}, true, baked)).toBe(baked)
    expect(resolvePushGatewayOrigin({}, true, null)).toBe('https://cloud.topolabs.app')
  })
})
