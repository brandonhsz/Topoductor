import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, net: { fetch: vi.fn() } }))

import { releaseNotesFromReleases, type GitHubReleaseSummary } from './release-notes-feed'

function release(version: string, body: string, draft = false): GitHubReleaseSummary {
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/brandonhsz/Topoductor/releases/tag/v${version}`,
    body,
    published_at: '2026-12-09T18:25:51Z',
    draft
  }
}

const BLOCK = [
  '<!-- topo-release-notes:start -->',
  '## Novedades',
  'Resumen.',
  '### Nuevo',
  '- [Orca] Algo nuevo',
  '<!-- topo-release-notes:end -->'
].join('\n')

describe('releaseNotesFromReleases', () => {
  it('prefers the structured block and falls back to What’s Changed', () => {
    const notes = releaseNotesFromReleases(
      [
        release('1.4.309', BLOCK),
        release('1.4.308', "## What's Changed\n* Agrega algo by @a in https://x/pull/1\n"),
        release('1.4.307', 'sin notas'),
        release('1.4.306', BLOCK),
        release('1.4.310', BLOCK, true)
      ],
      { fromVersion: '1.4.306', toVersion: '1.4.310' }
    )
    expect(notes.map((note) => [note.version, note.source])).toEqual([
      ['1.4.309', 'block'],
      ['1.4.308', 'whats-changed']
    ])
    expect(notes[1].content.entries).toEqual([{ kind: 'new', text: 'Agrega algo', origin: 'topo' }])
  })
})
