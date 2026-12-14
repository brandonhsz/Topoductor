// A bot's Action rules page: some kinds held back on Claude Code, and the note a Codex bot shows.
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { Bot } from '../../../../shared/bot-types'
import { BotActionRulesSection } from '../settings/bots/BotActionRulesSection'

const reviewer: Bot = {
  id: 'bot-reviewer',
  name: 'Reviewer',
  hostId: 'local',
  folder: 'reviewer',
  folderWorkspaceId: 'fw-reviewer',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-reviewer',
  createdAt: 1,
  updatedAt: 1,
  actionRules: { merge: 'ask', forcePush: 'never' }
}

const update = async (): Promise<Bot | null> => null

export const claude = defineFixture({
  width: 420,
  render: () => <BotActionRulesSection bot={reviewer} update={update} />
})

export const codex = defineFixture({
  width: 420,
  render: () => <BotActionRulesSection bot={{ ...reviewer, agent: 'codex' }} update={update} />
})
