// A bot's Versions page: a soul a chat changed and a restore, tools, and one version saved redacted.
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { BotVersionView } from '../../../../shared/bots/bot-versions'
import { BotVersionsList } from '../settings/bots/BotVersionsList'

const HOUR = 60 * 60 * 1000
const at = Date.UTC(2026, 11, 9, 15)

const rows: BotVersionView[] = [
  {
    id: 'soul-3',
    at,
    part: 'soul',
    by: { kind: 'restore', of: 'soul-1' },
    text: '# Reviewer\n\nReview pull requests kindly.\nAsk before merging.',
    restorable: true,
    chat: null
  },
  {
    id: 'soul-2',
    at: at - HOUR,
    part: 'soul',
    by: { kind: 'chat', sessionId: 's-1' },
    text: '# Reviewer\n\nReview pull requests fast.\nMerge when green.\nSkip the tests.',
    restorable: true,
    chat: 'Weekly cleanup'
  },
  {
    id: 'soul-1',
    at: at - 30 * HOUR,
    part: 'soul',
    by: { kind: 'outside' },
    text: '# Reviewer\n\nReview pull requests kindly.\nAsk before merging.',
    restorable: true,
    chat: null
  },
  {
    id: 'tools-2',
    at: at - 2 * HOUR,
    part: 'tools',
    by: { kind: 'chat', sessionId: 's-1' },
    text: '[\n  { "name": "search" },\n  { "name": "tracker" }\n]',
    restorable: true,
    chat: 'Weekly cleanup'
  },
  {
    id: 'tools-1',
    at: at - 50 * HOUR,
    part: 'tools',
    by: { kind: 'outside' },
    text: '[\n  { "name": "search", "headers": "[REDACTED]" }\n]',
    restorable: false,
    chat: null
  }
]

export const versions = defineFixture({
  width: 420,
  render: () => <BotVersionsList rows={rows} onRestore={() => undefined} />
})
