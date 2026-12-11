import { describe, expect, it } from 'vitest'
import { partRanges } from './upload-release-downloads.mjs'

describe('upload-release-downloads', () => {
  it('splits a file into equal parts with a shorter last part', () => {
    expect(partRanges(25, 10)).toEqual([
      { partNumber: 1, offset: 0, length: 10 },
      { partNumber: 2, offset: 10, length: 10 },
      { partNumber: 3, offset: 20, length: 5 }
    ])
  })

  it('uses one part for a file smaller than a part', () => {
    expect(partRanges(3, 10)).toEqual([{ partNumber: 1, offset: 0, length: 3 }])
  })
})
