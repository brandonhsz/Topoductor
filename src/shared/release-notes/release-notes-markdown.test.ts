import { describe, expect, it } from 'vitest'
import {
  parseReleaseNotesBlock,
  parseWhatsChangedTitles,
  serializeReleaseNotesBlock
} from './release-notes-markdown'
import type { ReleaseNotesContent } from './release-notes-types'

const CONTENT: ReleaseNotesContent = {
  summary: 'Las cuentas cambian solas al llegar al límite.',
  highlights: [
    {
      icon: 'refresh-cw',
      title: 'Cambio automático de cuenta',
      description: 'Si Claude llega al límite, la terminal sigue con otra cuenta.'
    },
    { icon: 'zap', title: 'Arranque más ligero', description: '' }
  ],
  entries: [
    { kind: 'new', text: 'Hora de reinicio de cada cuenta en Uso', origin: 'orca' },
    { kind: 'improvement', text: 'Mascota Gopher con hoodie de Avena', origin: 'topo' },
    {
      kind: 'fix',
      text: 'Shift+Enter con IME en macOS ya no agrega salto de línea',
      origin: 'orca'
    }
  ]
}

describe('release notes block', () => {
  it('round-trips through the release body', () => {
    const body = `## Download\n\nsomething\n\n${serializeReleaseNotesBlock(CONTENT)}\n\n## What's Changed\n* x by @a in https://x/pull/1\n`
    expect(parseReleaseNotesBlock(body)).toEqual(CONTENT)
  })

  it('parses a hand-edited block with English headings and loose formatting', () => {
    const body = [
      '<!-- topo-release-notes:start -->',
      '## Novedades',
      '> Una versión **rápida**.',
      '### Highlights',
      '* **Navegador** : Las páginas se ajustan al panel.',
      '### Fixes',
      '- Corrige [el ahead/behind](https://example.com) tras un `Fetch`',
      '### Otra cosa',
      '- ignorado',
      '<!-- topo-release-notes:end -->'
    ].join('\n')
    expect(parseReleaseNotesBlock(body)).toEqual({
      summary: 'Una versión rápida.',
      highlights: [
        { icon: 'sparkles', title: 'Navegador', description: 'Las páginas se ajustan al panel.' }
      ],
      entries: [{ kind: 'fix', text: 'Corrige el ahead/behind tras un Fetch', origin: 'topo' }]
    })
  })

  it('returns null without the block or with an empty block', () => {
    expect(parseReleaseNotesBlock('## What changed\n- a')).toBeNull()
    expect(
      parseReleaseNotesBlock(
        '<!-- topo-release-notes:start -->\n## Novedades\n<!-- topo-release-notes:end -->'
      )
    ).toBeNull()
  })
})

describe('parseWhatsChangedTitles', () => {
  it('reads PR titles from GitHub generated notes', () => {
    const body = [
      '## Download',
      '- **Apple Silicon:** `topo.dmg`',
      "## What's Changed",
      '* Envía servidores MCP entre hosts by @brandonhsz in https://github.com/brandonhsz/Topoductor/pull/95',
      '* Re-sync con upstream Orca hasta 12f2b78 by @brandonhsz in https://github.com/brandonhsz/Topoductor/pull/94',
      '',
      '',
      '**Full Changelog**: https://github.com/brandonhsz/Topoductor/compare/v1.4.307...v1.4.308'
    ].join('\n')
    expect(parseWhatsChangedTitles(body)).toEqual([
      'Envía servidores MCP entre hosts',
      'Re-sync con upstream Orca hasta 12f2b78'
    ])
  })

  it('returns nothing without the section', () => {
    expect(parseWhatsChangedTitles('## Download\n- a')).toEqual([])
  })
})
