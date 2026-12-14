// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ClaudeArtifactVersion } from '../../../../shared/artifacts/claude-artifacts'
import { translate } from '@/i18n/i18n'
import {
  ClaudeArtifactVersionPicker,
  claudeArtifactVersionOptions
} from './ClaudeArtifactVersionPicker'

function version(versionId: string, versionNumber: number | null): ClaudeArtifactVersion {
  return {
    versionId,
    versionNumber,
    publishedAt: '2026-12-07T10:00:00Z',
    snapshot: { status: 'not-applicable' }
  }
}

const VERSIONS = [version('c', 3), version('b', null), version('a', 1)]

describe('claudeArtifactVersionOptions', () => {
  it('offers following the newest first, then each version newest first', () => {
    expect(
      claudeArtifactVersionOptions(VERSIONS, translate).map(({ value, label }) => [value, label])
    ).toEqual([
      ['latest', 'Latest (v3)'],
      ['c', 'v3'],
      ['b', 'v2'],
      ['a', 'v1']
    ])
  })
})

describe('ClaudeArtifactVersionPicker', () => {
  afterEach(cleanup)

  it('shows the followed choice', () => {
    render(<ClaudeArtifactVersionPicker versions={VERSIONS} versionId={null} onSelect={() => {}} />)
    expect(screen.getByRole('combobox').textContent).toContain('Latest (v3)')
  })

  it('shows a pinned older version', () => {
    render(<ClaudeArtifactVersionPicker versions={VERSIONS} versionId="a" onSelect={() => {}} />)
    expect(screen.getByRole('combobox').textContent).toContain('v1')
  })

  it('draws nothing for a single version', () => {
    const { container } = render(
      <ClaudeArtifactVersionPicker
        versions={[version('a', 1)]}
        versionId={null}
        onSelect={() => {}}
      />
    )
    expect(container.textContent).toBe('')
  })
})
