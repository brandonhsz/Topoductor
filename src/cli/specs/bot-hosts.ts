import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

const HOSTS_NOTES = [
  'One computer has the bot’s turn at a time; the others keep a live copy and take over if it is gone longer than the takeover wait.',
  'Computers are named as Settings › Devices lists them, or by machine id.'
]

export const BOT_HOSTS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'hosts'],
    summary: 'Show the computers a bot lives on and which one has its turn',
    usage: 'topo bot hosts --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    notes: HOSTS_NOTES
  },
  {
    path: ['bot', 'hosts', 'set'],
    summary: 'Make a bot live on these other computers too, from the one that has its turn',
    usage:
      'topo bot hosts set --bot <name> --on <computer>[,<computer>...] [--takeover <minutes>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'on', 'takeover'],
    valueFlags: ['on'],
    notes: [
      ...HOSTS_NOTES,
      '--on lists the other computers in takeover order; this one always stays.',
      '--takeover is minutes, 1 to 1440; 5 by default.'
    ]
  },
  {
    path: ['bot', 'hosts', 'off'],
    summary: 'Keep a bot on this computer only; the others drop their copy',
    usage: 'topo bot hosts off --bot <name> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot']
  },
  {
    path: ['bot', 'move'],
    summary: 'Move a bot’s turn to another of its computers',
    usage: 'topo bot move --bot <name> --to <computer> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'to'],
    notes: ['It stops on the computer that has the turn and picks up on --to from the same step.']
  }
]
