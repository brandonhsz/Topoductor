import { Toaster } from '@/components/ui/sonner'
import { BOT_WORKER_TOASTER_ID } from './bot-worker-toasts'

// Below the title bar, clear of the bottom-right corner's own toasts and notification cards.
const OFFSET = { top: '3rem', right: '1rem' }

/** The top-right stack for bots' worker toasts. */
export function BotWorkerToaster(): React.JSX.Element {
  return (
    <Toaster
      id={BOT_WORKER_TOASTER_ID}
      position="top-right"
      offset={OFFSET}
      mobileOffset={OFFSET}
      visibleToasts={4}
      expand
      closeButton
      toastOptions={{ className: 'font-sans text-sm' }}
    />
  )
}
