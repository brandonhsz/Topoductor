import { describe, expect, it, vi } from 'vitest'
import { RelayTokenOnDemand } from './relay-token-on-demand'

function setup(overrides: { active?: string | null; now?: number } = {}) {
  let now = overrides.now ?? 1_000_000
  const mint = vi.fn(async () => ({
    relayToken: `minted-${mint.mock.calls.length}`,
    expiresAt: now + 600_000
  }))
  const source = new RelayTokenOnDemand({
    activeToken: () => overrides.active ?? null,
    mint,
    now: () => now
  })
  return { source, mint, advance: (ms: number) => (now += ms) }
}

describe('RelayTokenOnDemand', () => {
  it('prefers the live broker token without minting', async () => {
    const { source, mint } = setup({ active: 'broker-jwt' })
    await expect(source.token()).resolves.toBe('broker-jwt')
    expect(mint).not.toHaveBeenCalled()
  })

  it('mints once when no broker is live and reuses it until near expiry', async () => {
    const { source, mint, advance } = setup()
    await expect(source.token()).resolves.toBe('minted-1')
    await expect(source.token()).resolves.toBe('minted-1')
    expect(mint).toHaveBeenCalledTimes(1)
    advance(600_000 - 30_000)
    await expect(source.token()).resolves.toBe('minted-2')
  })

  it('shares one mint between concurrent callers', async () => {
    const { source, mint } = setup()
    const [a, b] = await Promise.all([source.token(), source.token()])
    expect(a).toBe(b)
    expect(mint).toHaveBeenCalledTimes(1)
  })

  it('answers null when minting fails or is not possible, and retries later', async () => {
    const mint = vi
      .fn<() => Promise<{ relayToken: string; expiresAt: number } | null>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ relayToken: 'ok', expiresAt: 9e15 })
    const source = new RelayTokenOnDemand({ activeToken: () => null, mint, now: () => 0 })
    await expect(source.token()).resolves.toBeNull()
    await expect(source.token()).resolves.toBeNull()
    await expect(source.token()).resolves.toBe('ok')
  })
})
