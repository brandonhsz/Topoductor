import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import {
  librarianDigest,
  librarianDue,
  librarianProposals,
  librarianSessions
} from './brain-librarian'

function session(
  sessionId: string,
  updatedAt: string,
  text: string,
  cwd = '/repo'
): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the librarian reads only these fields.
  return {
    sessionId,
    agent: 'claude',
    cwd,
    updatedAt,
    modifiedAt: updatedAt,
    previewMessages: [
      { role: 'user', text, timestamp: null },
      { role: 'tool', text: 'tool noise', timestamp: null }
    ]
  } as AiVaultSession
}

describe('librarianDue', () => {
  it('runs once per night slot and catches up after sleeping through it', () => {
    const at = (iso: string) => new Date(iso).getTime()
    expect(librarianDue(null, at('2026-12-10T04:00:00'))).toBe(true)
    expect(librarianDue(at('2026-12-10T03:30:00'), at('2026-12-10T22:00:00'))).toBe(false)
    expect(librarianDue(at('2026-12-09T23:00:00'), at('2026-12-10T09:00:00'))).toBe(true)
  })
})

describe('librarianSessions and librarianDigest', () => {
  it('reads only new sessions, skips its own runs, and leaves secrets out', () => {
    const since = Date.parse('2026-12-10T00:00:00Z')
    const picked = librarianSessions(
      [
        session('old', '2026-12-09T10:00:00Z', 'old news'),
        session(
          'new',
          '2026-12-10T10:00:00Z',
          'Siempre squash al mergear.\nOPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz123456'
        ),
        session('self', '2026-12-10T11:00:00Z', 'librarian', '/tmp/topo-brain-librarian')
      ],
      since,
      (entry) => entry.cwd === '/tmp/topo-brain-librarian'
    )
    expect(picked.map((entry) => entry.sessionId)).toEqual(['new'])
    const digest = librarianDigest(picked)
    expect(digest).toContain('Siempre squash al mergear.')
    expect(digest).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456')
    expect(digest).not.toContain('tool noise')
  })
})

describe('librarianProposals', () => {
  it('takes the JSON facts, drops known titles and secret-looking ones', () => {
    const raw = `Here you go:\n${JSON.stringify([
      { title: 'Squash al mergear', body: 'Los PRs se mergean con squash.', sources: ['new'] },
      { title: 'Answer in Spanish', body: 'Known already.' },
      { title: 'Token', body: 'GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789' }
    ])}`
    expect(librarianProposals(raw, ['answer in spanish']).map((fact) => fact.title)).toEqual([
      'Squash al mergear'
    ])
  })

  it('files nothing for an answer that is not the JSON asked for', () => {
    expect(librarianProposals('No durable facts today.', [])).toEqual([])
    expect(librarianProposals('[{"title": 1}]', [])).toEqual([])
  })
})
