// Across the top of a bot that lives on several computers while another one has its turn.
import React, { useState } from 'react'
import { ArrowDownToLine, CloudOff, Loader2, MonitorSmartphone } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  BOT_MIRROR_METHODS,
  type BotMirrorView
} from '../../../../../shared/bot-mirror/bot-mirror-contract'
import type { Bot } from '../../../../../shared/bot-types'
import { botErrorMessage } from '../core/bot-presentation'
import { callBotMirror, holderOf } from './bot-mirror-read'

/** The words for where the bot works now, from this computer's side. */
function useBannerText(view: BotMirrorView): string {
  const t = useTranslate()
  const holder = holderOf(view)?.label ?? t('bots.mirror.anotherHost', 'another computer')
  switch (view.here) {
    case 'elsewhere':
      return t(
        'bots.mirror.elsewhere',
        'Working on {{host}}. This computer keeps a copy and takes over if {{host}} goes away.',
        { host: holder }
      )
    case 'handing-over':
      return t('bots.mirror.handingOver', 'Handing the work to {{host}}…', { host: holder })
    case 'offline':
      return t(
        'bots.mirror.offline',
        'Stopped here: no connection to Topo Cloud, so another computer may have the turn.'
      )
    case 'checking':
    case 'working':
      return t('bots.mirror.checking', 'Checking which computer has the turn…')
  }
}

export function BotMirrorBanner({
  bot,
  view,
  ...rest
}: { bot: Bot; view: BotMirrorView } & React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  const t = useTranslate()
  const text = useBannerText(view)
  const [moving, setMoving] = useState(false)
  const self = view.hosts.find((host) => host.self)
  const canBring = view.here === 'elsewhere' && self !== undefined && !view.cloudOff
  const bringHere = (): void => {
    if (!self) {
      return
    }
    setMoving(true)
    callBotMirror(bot, BOT_MIRROR_METHODS.handOver, { botId: bot.id, to: self.machineId })
      .then(() =>
        toast.success(t('bots.mirror.asked', 'Asked for the turn. It moves here shortly.'))
      )
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => setMoving(false))
  }
  const Icon =
    view.here === 'offline' ? CloudOff : view.here === 'elsewhere' ? MonitorSmartphone : Loader2
  return (
    <div
      role="status"
      data-bot-mirror-banner=""
      {...rest}
      className="flex shrink-0 items-center gap-2.5 border-b border-border bg-muted/50 py-1.5 pr-2 pl-3 text-xs"
    >
      <Icon
        className={`size-4 shrink-0 text-muted-foreground ${Icon === Loader2 ? 'animate-spin' : ''}`}
        aria-hidden="true"
      />
      <p className="min-w-0 flex-1 font-medium text-foreground">{text}</p>
      {canBring ? (
        <Button type="button" variant="outline" size="xs" disabled={moving} onClick={bringHere}>
          <ArrowDownToLine aria-hidden="true" />
          {t('bots.mirror.bringHere', 'Bring here')}
        </Button>
      ) : null}
    </div>
  )
}
