import { Eye, Link2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'

/** Names both machines, so the reader knows whose agent this is and who is relaying it. */
export function LinkedThreadReadOnlyBadge({
  originName,
  relayName
}: {
  originName: string
  relayName: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Badge variant="outline" className="max-w-full text-muted-foreground" data-linked-thread-badge>
      <Eye />
      <span className="truncate">
        {t('components.linkedThreads.readOnlyBadge', 'Read-only · {{origin}} via {{relay}}', {
          origin: originName,
          relay: relayName
        })}
      </span>
    </Badge>
  )
}

/** Stands where the composer would be: replies, approvals and Stop stay with the paired machine. */
export function LinkedThreadReadOnlyComposer({
  originName,
  onConnect
}: {
  originName: string
  onConnect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 border-t border-border bg-background p-3">
      <Textarea
        disabled
        aria-readonly
        rows={2}
        className="resize-none"
        placeholder={t(
          'components.linkedThreads.composerDisabled',
          'Replying is off in a read-only view.'
        )}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-xs text-muted-foreground">
          {t('components.linkedThreads.connectHint', 'Pair with {{origin}} to reply or stop it.', {
            origin: originName
          })}
        </span>
        <Button size="sm" variant="outline" className="shrink-0" onClick={onConnect}>
          <Link2 />
          {t('components.linkedThreads.connect', 'Connect to interact')}
        </Button>
      </div>
    </div>
  )
}
