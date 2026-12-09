import { describe, expect, it } from 'vitest'
import {
  buildReleaseNotesContent,
  chooseHighlightIcon,
  classifyChange,
  firstSentenceOfPullBody,
  isUpstreamResyncTitle,
  parseUpstreamRange
} from './release-notes-classify'

describe('classifyChange', () => {
  it('maps conventional upstream commits and drops invisible ones', () => {
    expect(
      classifyChange({
        title: 'feat(wsl): warn projects the bridge removal would strand (#60349)',
        origin: 'orca'
      })
    ).toEqual({
      kind: 'new',
      text: 'Warn projects the bridge removal would strand',
      origin: 'orca'
    })
    expect(
      classifyChange({ title: 'perf(git): start streamed Git on the worker', origin: 'orca' })?.kind
    ).toBe('improvement')
    expect(classifyChange({ title: 'fix(shell): show overlays', origin: 'orca' })?.kind).toBe('fix')
    expect(
      classifyChange({ title: 'fix(i18n): translate Resources popover', origin: 'orca' })
    ).toBeNull()
    expect(classifyChange({ title: 'chore(cleanup): remove dead code', origin: 'orca' })).toBeNull()
    expect(
      classifyChange({ title: 'Revert "fix(app-rail): drop divider"', origin: 'orca' })
    ).toBeNull()
    expect(classifyChange({ title: 'Release 1.4.308', origin: 'topo' })).toBeNull()
  })

  it('classifies Spanish PR titles by their leading verb', () => {
    expect(
      classifyChange({ title: 'Arregla el release: topos de móvil como data URI', origin: 'topo' })
        ?.kind
    ).toBe('fix')
    expect(classifyChange({ title: 'Agrega novedades al actualizar', origin: 'topo' })?.kind).toBe(
      'new'
    )
    expect(classifyChange({ title: 'Vista en cuadrícula para Bots', origin: 'topo' })?.kind).toBe(
      'improvement'
    )
  })

  it('lets labels decide or skip', () => {
    expect(
      classifyChange({ title: 'Vista en cuadrícula', origin: 'topo', labels: ['bug'] })?.kind
    ).toBe('fix')
    expect(
      classifyChange({
        title: 'Vista en cuadrícula',
        origin: 'topo',
        labels: ['skip-release-notes']
      })
    ).toBeNull()
  })
})

describe('re-sync PRs', () => {
  it('detects re-sync titles and their upstream range', () => {
    expect(isUpstreamResyncTitle('Re-sync con upstream Orca hasta 12f2b7852e7')).toBe(true)
    expect(isUpstreamResyncTitle('Antigravity: ponerse al día con upstream')).toBe(false)
    expect(
      parseUpstreamRange('- Rango traído: `stablyai/orca` `195aeb05d87..12f2b7852e7`, 290 commits')
    ).toEqual({
      base: '195aeb05d87',
      head: '12f2b7852e7'
    })
    expect(parseUpstreamRange('sin rango')).toBeNull()
  })
})

describe('buildReleaseNotesContent', () => {
  it('puts Topo features first in the highlights and summarizes them', () => {
    const content = buildReleaseNotesContent([
      { title: 'feat(chat): switch agents inside the chat', origin: 'orca' },
      {
        title: 'Vista en cuadrícula para Bots',
        origin: 'topo',
        description: 'Los bots se ven en cuadrícula.'
      },
      { title: 'fix(git): correct ahead/behind', origin: 'orca' },
      { title: 'Vista en cuadrícula para Bots', origin: 'topo' }
    ])
    expect(content.entries).toHaveLength(3)
    expect(content.highlights.map((h) => h.title)).toEqual([
      'Vista en cuadrícula para Bots',
      'Switch agents inside the chat'
    ])
    expect(content.highlights[0]).toMatchObject({
      icon: 'bot',
      description: 'Los bots se ven en cuadrícula.'
    })
    expect(content.summary).toBe(
      'Incluye vista en cuadrícula para Bots y switch agents inside the chat, y 1 cambio más.'
    )
  })

  it('picks icons by keyword with a generic fallback', () => {
    expect(chooseHighlightIcon('Navegador a la medida')).toBe('globe')
    expect(chooseHighlightIcon('Algo distinto')).toBe('sparkles')
  })
})

describe('firstSentenceOfPullBody', () => {
  it('reads the first sentence of the ELI5 section', () => {
    expect(
      firstSentenceOfPullBody(
        '## ELI5\n\nTopo queda al día con `upstream`. Sin perder nada.\n\n## What Changed\n- x'
      )
    ).toBe('Topo queda al día con upstream.')
  })
})
