import { afterEach, describe, expect, it, vi } from 'vitest'

const nativeToSorted = Object.getOwnPropertyDescriptor(Array.prototype, 'toSorted')

afterEach(() => {
  if (nativeToSorted) {
    Object.defineProperty(Array.prototype, 'toSorted', nativeToSorted)
  }
  vi.resetModules()
})

describe('hermes missing built-ins', () => {
  it('installs Array.prototype.toSorted where the engine lacks it, as Hermes does', async () => {
    Reflect.deleteProperty(Array.prototype, 'toSorted')
    expect('toSorted' in []).toBe(false)

    await import('./hermes-missing-builtins')

    const source = [3, 1, 2]
    expect(source.toSorted((a, b) => a - b)).toEqual([1, 2, 3])
    expect(source).toEqual([3, 1, 2])
  })
})
