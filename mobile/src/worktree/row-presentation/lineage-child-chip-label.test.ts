import { describe, expect, it } from 'vitest'
import { translate } from '../../i18n/mobile-i18n'
import { lineageChildChipLabel } from './lineage-child-chip-label'

describe('lineageChildChipLabel', () => {
  it.each([
    [2, undefined, '2 children'],
    [1, 1, '1 delegate'],
    [2, 2, '2 delegates'],
    [3, 2, '1 child · 2 delegates']
  ])('%i children with %s delegated reads "%s"', (count, delegated, label) => {
    expect(lineageChildChipLabel(translate, count, delegated)).toBe(label)
  })
})
