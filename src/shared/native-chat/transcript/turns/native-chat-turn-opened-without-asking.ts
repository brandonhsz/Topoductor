import type { NativeChatMessage } from '../../native-chat-types'

export function fromOtherAgent(message: NativeChatMessage): boolean {
  return message.role === 'user' && message.from !== undefined
}

/** A row that opened the turn for the agent rather than a person typing to it: a hidden card answer,
 *  Topo's own notice, another agent's message (item, worker or chat mail) or an automation's run. */
export function opensWithoutAsking(message: NativeChatMessage): boolean {
  return (
    message.topoNotice === 'card-answer' ||
    message.topoNotice === 'bot-created' ||
    message.automationRun !== undefined ||
    fromOtherAgent(message)
  )
}
