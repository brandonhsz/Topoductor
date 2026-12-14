import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { VersionReleaseNotes } from '../../../../shared/release-notes/release-notes-types'
import { useReleaseNotesDialogStore } from './release-notes-dialog-store'
import { ReleaseNotesDialog } from './ReleaseNotesDialog'

const NOTES: VersionReleaseNotes[] = [
  {
    version: '1.4.309',
    publishedAt: '2026-12-09T18:00:00Z',
    url: 'https://github.com/brandonhsz/Topoductor/releases/tag/v1.4.309',
    source: 'block',
    content: {
      summary:
        'Las cuentas cambian solas al llegar al límite de uso, el navegador ajusta las páginas al panel y el arranque es más rápido.',
      highlights: [
        {
          icon: 'refresh-cw',
          title: 'Cambio automático de cuenta',
          description: 'Si Claude o Codex llegan al límite, la terminal sigue con otra cuenta.'
        },
        {
          icon: 'globe',
          title: 'Navegador a la medida',
          description: 'Las páginas se ajustan al ancho del panel.'
        },
        {
          icon: 'message-square',
          title: 'Cambia de agente en el chat',
          description: 'Elige otro agente sin salir de la conversación.'
        },
        {
          icon: 'zap',
          title: 'Arranque más ligero',
          description: 'Ajustes, diálogos y editores cargan solo cuando los abres.'
        }
      ],
      entries: [
        { kind: 'new', text: 'Hora de reinicio de cada cuenta en Uso', origin: 'orca' },
        { kind: 'new', text: 'Saltar una pregunta en tarjetas de bots', origin: 'orca' },
        {
          kind: 'improvement',
          text: 'Workers de fondo se apagan solos cuando están inactivos',
          origin: 'orca'
        },
        { kind: 'improvement', text: 'Mascota Gopher con hoodie de Avena', origin: 'topo' },
        {
          kind: 'fix',
          text: 'Shift+Enter con IME en macOS ya no agrega salto de línea',
          origin: 'orca'
        },
        { kind: 'fix', text: 'Ahead/behind correcto tras un Fetch de ramas nuevas', origin: 'orca' }
      ]
    }
  },
  {
    version: '1.4.308',
    publishedAt: '2026-12-09T15:00:00Z',
    url: 'https://github.com/brandonhsz/Topoductor/releases/tag/v1.4.308',
    source: 'whats-changed',
    content: {
      summary: '',
      highlights: [],
      entries: [
        { kind: 'new', text: 'Envía servidores MCP entre hosts desde el menú ⋯', origin: 'topo' }
      ]
    }
  },
  {
    version: '1.4.307',
    publishedAt: '2026-12-09T12:00:00Z',
    url: 'https://github.com/brandonhsz/Topoductor/releases/tag/v1.4.307',
    source: 'block',
    content: { summary: 'Arreglos menores.', highlights: [], entries: [] }
  }
]

function releaseNotesFixture(tab: 'highlights' | 'all') {
  return defineFixture({
    width: 720,
    setup: () => useReleaseNotesDialogStore.getState().open(NOTES),
    render: () => (
      <div className="h-[680px] bg-background">
        <ReleaseNotesDialog />
      </div>
    ),
    interact: async () => {
      await i18n.changeLanguage(await loadRendererUiLanguage('es'))
      if (tab === 'all') {
        const trigger = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].at(-1)
        trigger?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
  })
}

export const highlights = releaseNotesFixture('highlights')
export const all = releaseNotesFixture('all')
