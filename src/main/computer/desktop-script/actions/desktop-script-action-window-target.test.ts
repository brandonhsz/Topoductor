import { describe, expect, it } from 'vitest'
import type { BridgeSnapshot } from '../desktop-script-provider-types'
import { desktopActionWindowTarget } from './desktop-script-action'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the window fields are read.
const readAs = (windowId: number | null) => ({ windowId, windowIndex: null }) as BridgeSnapshot

describe('desktopActionWindowTarget', () => {
  it('sends an index to the window it was read as, since raising a window renumbers the rest', () => {
    expect(desktopActionWindowTarget(undefined, 1, readAs(4711))).toEqual({ windowId: 4711 })
  })

  it('keeps the index when nothing was read there or the provider has no window ids', () => {
    expect(desktopActionWindowTarget(undefined, 1, null)).toEqual({ windowIndex: 1 })
    expect(desktopActionWindowTarget(undefined, 1, readAs(null))).toEqual({ windowIndex: 1 })
  })
})
