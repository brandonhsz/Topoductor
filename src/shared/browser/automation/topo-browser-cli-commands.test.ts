import { describe, expect, it } from 'vitest'
import { parseTopoBrowserCommand } from './topo-browser-cli-commands'

const pageIdOf = (command: string): string | null | undefined =>
  parseTopoBrowserCommand(command)?.pageId

describe('parseTopoBrowserCommand', () => {
  it('recognizes browser commands after leading global or page flags', () => {
    expect(pageIdOf('topo --json snapshot --page p1')).toBe('p1')
    expect(pageIdOf('topo --environment prod --json goto https://example.com --page=p2')).toBe('p2')
    expect(pageIdOf('topo --pairing-code ABC123 click @e1')).toBeNull()
    expect(pageIdOf('topo --page p3 snapshot')).toBe('p3')
    expect(
      parseTopoBrowserCommand('topo --environment snapshot worktree list --page p1')
    ).toBeNull()
    expect(parseTopoBrowserCommand('topo --page click worktree list')).toBeNull()
  })

  it('targets the last page flag, as the CLI does', () => {
    expect(pageIdOf('topo --page p1 snapshot --page p2')).toBe('p2')
    expect(pageIdOf('topo snapshot --page=p1 --page=p2')).toBe('p2')
  })

  it.each([
    ['topo --environment prod snapshot', true],
    ['topo snapshot --environment=prod', true],
    ['topo --pairing-code ABC123 click @e1', true],
    ['topo snapshot --pairing-code=ABC123', true],
    ['topo snapshot --environment local --environment prod', true],
    ['topo snapshot', false],
    ['topo --environment local snapshot', false],
    ['topo snapshot --environment=local', false]
  ])('reports whether %s runs on another host', (command, selectsOtherHost) => {
    expect(parseTopoBrowserCommand(command)?.selectsOtherHost).toBe(selectsOtherHost)
  })
})
