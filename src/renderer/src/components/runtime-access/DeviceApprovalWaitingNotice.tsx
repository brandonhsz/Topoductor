import { Loader2 } from 'lucide-react'
import { Button } from '../ui/button'
import { useTranslate } from '@/i18n/use-translate'

/** Shown while the other host holds this device for approval; pairing resumes once approved. */
export function DeviceApprovalWaitingNotice({
  approvalCode,
  onCancel
}: {
  approvalCode: string
  onCancel?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-2 rounded-md border border-border/60 bg-background/60 p-3"
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
        {t(
          'auto.components.runtimeAccess.DeviceApprovalWaitingNotice.title',
          'Waiting for approval'
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'auto.components.runtimeAccess.DeviceApprovalWaitingNotice.description',
          'The other host requires approval for new devices. Someone there must approve this device in Settings → Remote Topo Servers, or with topo pair approve. Check that it shows this code:'
        )}
      </p>
      <div className="font-mono text-lg font-semibold tracking-wider">{approvalCode}</div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.runtimeAccess.DeviceApprovalWaitingNotice.continues',
            'Pairing continues on its own once approved. The request expires after 10 minutes.'
          )}
        </p>
        {onCancel ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t('auto.components.runtimeAccess.DeviceApprovalWaitingNotice.stop', 'Stop waiting')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
