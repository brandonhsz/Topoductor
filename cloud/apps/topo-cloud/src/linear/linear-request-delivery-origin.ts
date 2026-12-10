// How a person's Linear request ended on its bot's host: when it never ran, they hear why in Linear.
import type { DeliveryOrigin } from '../connector/connector-delivery-origins'
import type { DeliverySettlement } from '../connector/connector-delivery-queue'
import { readHostBots } from '../connector/connector-hosts'
import { noteToAsker } from './linear-asker-notes'
import { linearConfig } from './linear-config'
import { readLinearConversation } from './linear-conversations'

function whyNot(settlement: DeliverySettlement, botName: string): string | null {
  switch (settlement.outcome) {
    case 'expired':
    case 'lapsed':
      return `${botName} didn’t get this in time: the computer it runs on was offline. Ask again once it’s back.`
    case 'unsupported':
      return `${botName} runs on a Topo too old to take Linear requests. Its owner needs to update Topo.`
    case 'refused':
      return `${botName} couldn’t take this (${settlement.reason}).`
    default:
      return null
  }
}

export const linearRequestDeliveryOrigin: DeliveryOrigin = {
  async settled(originId, settlement, now) {
    const config = linearConfig()
    const [userId, externalId] = originId.split('\n')
    const conversation =
      config && userId && externalId ? await readLinearConversation(userId, externalId) : null
    if (!config || !conversation) {
      return
    }
    const bots = await readHostBots(conversation.userId, conversation.machineId)
    const botName = bots.find((bot) => bot.id === conversation.botId)?.name ?? 'The bot'
    const note = whyNot(settlement, botName)
    if (!note) {
      return
    }
    await noteToAsker(
      config,
      {
        workspaceId: conversation.workspaceId,
        issue: { id: conversation.issueId, identifier: conversation.issueKey, title: '', url: '' },
        place: conversation.agentSessionId
          ? { kind: 'session', sessionId: conversation.agentSessionId }
          : { kind: 'issue' },
        key: `settled:${originId}:${now}`
      },
      conversation.userId,
      note,
      'error'
    )
  }
}
