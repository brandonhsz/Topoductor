import type React from 'react'
import type { Bot } from '../../../../shared/bot-types'
import { BotPausedBanner } from './home-chat/BotPausedBanner'
import { BotMirrorBanner } from './mirror/BotMirrorBanner'
import { useBotMirror } from './mirror/bot-mirror-read'

/** A stopped bot's page: paused by its owner, or held while another computer has its turn. */
export function BotPageBanner({
  bot,
  ...rest
}: { bot: Bot } & React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  const view = useBotMirror(bot)?.view
  if (view && view.here !== 'working') {
    return <BotMirrorBanner bot={bot} view={view} {...rest} />
  }
  return <BotPausedBanner bot={bot} {...rest} />
}
