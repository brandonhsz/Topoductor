import { describe, expect, it } from 'vitest'
import { formatLineageChildLabel } from './lineage-child-label'

const format = {
  children: (count: number) => `${count} ${count === 1 ? 'child' : 'children'}`,
  delegates: (count: number) => `${count} ${count === 1 ? 'delegate' : 'delegates'}`
}

describe('formatLineageChildLabel', () => {
  it.each([
    [1, undefined, '1 child'],
    [3, 0, '3 children'],
    [1, 1, '1 delegate'],
    [2, 2, '2 delegates'],
    [3, 2, '1 child · 2 delegates'],
    [4, 1, '3 children · 1 delegate'],
    // A stale delegated count never exceeds the children shown.
    [1, 5, '1 delegate'],
    [0, 0, '']
  ])('%i children with %s delegated reads "%s"', (total, delegated, label) => {
    expect(formatLineageChildLabel(total, delegated, format)).toBe(label)
  })
})
