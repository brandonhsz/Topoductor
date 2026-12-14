import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  directPairingInstallationsView,
  forgetHostInstallation,
  recordHostInstallation,
  subscribeDirectPairingInstallations
} from './direct-pairing-installations'

afterEach(() => {
  forgetHostInstallation('mini')
})

describe('direct pairing installations view', () => {
  it('publishes a new view when a direct pairing names its server, and none when nothing changed', () => {
    const listener = vi.fn()
    const stop = subscribeDirectPairingInstallations(listener)
    const before = directPairingInstallationsView()
    recordHostInstallation('mini', 'install-mini')
    const after = directPairingInstallationsView()
    expect(after).not.toBe(before)
    expect(after.idsFor(null)).toEqual(new Set(['install-mini']))
    expect(listener).toHaveBeenCalledOnce()
    recordHostInstallation('mini', 'install-mini')
    expect(directPairingInstallationsView()).toBe(after)
    expect(listener).toHaveBeenCalledOnce()
    stop()
  })
})
