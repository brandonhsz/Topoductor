import { Bot, Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { LinkedThreadWorker } from '../../../../../shared/linked-threads/linked-thread-worker'
import type { LinkedThreadListing, LinkedThreadRelay } from './linked-thread-requests'

/** Workers grouped by the connected server that relays them; null while the servers answer. */
export function LinkedThreadWorkerList({
  listings,
  onOpen
}: {
  listings: readonly LinkedThreadListing[] | null
  onOpen: (relay: LinkedThreadRelay, worker: LinkedThreadWorker) => void
}): React.JSX.Element {
  const t = useTranslate()
  if (listings === null) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </div>
    )
  }
  if (listings.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {t(
          'components.linkedThreads.noServers',
          'Connect to a server to see the agents it runs on other servers.'
        )}
      </div>
    )
  }
  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto py-2">
      {listings.map(({ relay, workers, error }) => (
        <section key={relay.environmentId} className="px-2 pb-3">
          <div className="px-2 pb-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
            {t('components.linkedThreads.via', 'Via {{relay}}', { relay: relay.name })}
          </div>
          {error ? (
            <div className="px-2 text-xs text-muted-foreground">{error}</div>
          ) : workers.length === 0 ? (
            <div className="px-2 text-xs text-muted-foreground">
              {t('components.linkedThreads.noWorkers', 'No workers running on other servers.')}
            </div>
          ) : (
            workers.map((worker) => (
              <button
                key={worker.dispatchId}
                type="button"
                onClick={() => onOpen(relay, worker)}
                className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <Bot className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-foreground">
                    {worker.title ?? worker.dispatchId}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t('components.linkedThreads.onServer', 'On {{origin}}', {
                      origin: worker.originName
                    })}
                  </span>
                </span>
              </button>
            ))
          )}
        </section>
      ))}
    </div>
  )
}
