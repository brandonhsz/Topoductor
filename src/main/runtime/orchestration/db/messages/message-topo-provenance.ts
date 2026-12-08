import { OrchestrationError } from '../../orchestration-error'
import { BOT_ITEM_MAIL_SENDER } from '../../../../../shared/bots/bot-item-mail-sender'

export const BOT_SIDE_CHAT_NOTICE_SENDER = 'topo:side-chat'

export type TopoAuthoredMail = 'item-mail' | 'bot-request' | 'side-chat-notice'

/** The sender and payload of mail some caller wrote: it may not pose as Topo's own item mail or
 *  carry a bot request's field, which make a receiver admit the payload's image paths. */
export function callerMailProvenance(msg: {
  from: string
  payload?: string
  topoAuthored?: TopoAuthoredMail
}): string | undefined {
  const { from, payload, topoAuthored } = msg
  if (topoAuthored === 'item-mail' || topoAuthored === 'side-chat-notice') {
    return payload
  }
  if (from === BOT_ITEM_MAIL_SENDER || from === BOT_SIDE_CHAT_NOTICE_SENDER) {
    throw new OrchestrationError('invalid_argument', `${from} is Topo's own sender.`)
  }
  if (topoAuthored === 'bot-request' || !payload) {
    return payload
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return payload
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('botRequest' in parsed)) {
    return payload
  }
  return JSON.stringify(
    Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== 'botRequest'))
  )
}
