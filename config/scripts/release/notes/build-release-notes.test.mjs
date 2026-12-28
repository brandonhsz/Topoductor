import { describe, expect, it } from 'vitest'
import { pullNumbersFromSubjects } from './build-release-notes.mjs'

describe('build-release-notes', () => {
  it('reads squash-merge PR numbers once each', () => {
    expect(
      pullNumbersFromSubjects([
        'Vista en cuadrícula (#96)',
        'Release 1.4.308',
        'Otra (#97)',
        'Dup (#96)'
      ])
    ).toEqual([96, 97])
  })
})
