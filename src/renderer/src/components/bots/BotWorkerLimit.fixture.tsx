// A bot's limit on workers at once, as the Computer page shows it.
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { Bot } from '../../../../shared/bot-types'
import { BotWorkerLimitGroup } from './settings-view/BotWorkerLimitGroup'

const builder: Bot = {
  id: 'bot-builder',
  name: 'Builder',
  hostId: 'local',
  folder: 'builder',
  folderWorkspaceId: 'fw-builder',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-builder',
  createdAt: 1,
  updatedAt: 1,
  maxWorkers: 3
}

export const limited = defineFixture({
  width: 420,
  render: () => <BotWorkerLimitGroup bot={builder} update={async () => null} />
})
