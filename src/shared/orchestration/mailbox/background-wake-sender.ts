import { BOT_ITEM_MAIL_SENDER } from '../../bots/items/bot-item-mail-sender'

export const AUTOMATION_RUN_OWNER_NOTICE_SENDER = 'topo:automations'
export const BOT_SIDE_CHAT_NOTICE_SENDER = 'topo:side-chat'

/** Topo's own sender for a chat worker's background-task wake: not the coordinator, and no new work. */
export const BACKGROUND_WAKE_SENDER = 'topo:background-tasks'

/** A background job's exit wake: Topo's sender, or the `topo-bg-wake` helper's name for it. */
export function isBackgroundWakeSender(from: string | undefined): boolean {
  return from === BACKGROUND_WAKE_SENDER || from === 'topo-bg-wake'
}

/** The name a send is stored under: both names of a background-task wake become Topo's one sender. */
export function storedSenderName(from: string | undefined): string | undefined {
  return isBackgroundWakeSender(from) ? BACKGROUND_WAKE_SENDER : from
}

/** Whether mail gets a `[Reply: ...]` line: Topo's system senders and plugin handoffs have no reply route. */
export function offersReplyHint(from: string | undefined, type: string | undefined): boolean {
  return (
    from !== BOT_ITEM_MAIL_SENDER &&
    from !== AUTOMATION_RUN_OWNER_NOTICE_SENDER &&
    from !== BOT_SIDE_CHAT_NOTICE_SENDER &&
    !isBackgroundWakeSender(from) &&
    !(type === 'handoff' && from?.startsWith('plugin:'))
  )
}
