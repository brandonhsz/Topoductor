import { describe, expect, it } from 'vitest'
import { parseArgs } from '../arguments/args'
import { COMMAND_SPECS } from '../specs'
import { formatBotHosts } from './bot-hosts'

describe('topo bot hosts', () => {
  it('says a bot on one computer lives there only', () => {
    expect(formatBotHosts('Pingo', null)).toBe('Pingo lives on this computer only.')
  })

  it('lists who has the turn and which backups can take over', () => {
    const text = formatBotHosts('Pingo', {
      botId: 'b',
      mirrorId: '00000000-0000-4000-8000-000000000000',
      takeoverAfterMs: 300_000,
      holderMachineId: 'win',
      here: 'working',
      revision: 3,
      copiedAt: null,
      cloudOff: false,
      hosts: [
        {
          machineId: 'win',
          label: 'Windows PC',
          self: true,
          holder: true,
          online: true,
          syncedRevision: 3,
          ready: true
        },
        {
          machineId: 'mac',
          label: 'Mac mini',
          self: false,
          holder: false,
          online: false,
          syncedRevision: 2,
          ready: false
        }
      ]
    })
    expect(text).toBe(
      'Pingo lives on:\n  Windows PC (this computer): has the turn\n  Mac mini: backup, not ready\nTakes over after 5 min.'
    )
  })

  it('takes a list of computers and a takeover wait', () => {
    const parsed = parseArgs(
      ['bot', 'hosts', 'set', '--bot', 'Pingo', '--on', 'Mac mini,Linux box', '--takeover', '15'],
      COMMAND_SPECS.map((spec) => spec.path),
      COMMAND_SPECS
    )
    expect(parsed.commandPath).toEqual(['bot', 'hosts', 'set'])
    expect(parsed.flags.get('on')).toBe('Mac mini,Linux box')
    expect(parsed.flags.get('takeover')).toBe('15')
  })
})
