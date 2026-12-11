import { useState } from 'react'
import { Copy, ExternalLink, Square } from 'lucide-react'
import { toast } from 'sonner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatMinutesDuration } from '@/i18n/ui-intl-formatters'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { WEB_SESSION_TTL_MINUTES } from '../../../../../../shared/rpc-contract/client-ui/web-session-params'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import { Button } from '../../../ui/button'
import { LoadingSpinner } from '../../../ui/LoadingSpinner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select'
import { SettingsRow } from '../../form-controls/SettingsFormControls'
import { useCloudWebSessions, type CloudWebSession } from './use-cloud-web-sessions'

const DEFAULT_TTL_MINUTES = 120

/** "1 hour 35 minutes"; a session never shows less than a minute while it lives. */
function formatTimeLeft(ms: number, intlLocale: string): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0 || rest === 0) {
    return formatMinutesDuration(minutes, intlLocale)
  }
  return `${formatMinutesDuration(hours * 60, intlLocale)} ${formatMinutesDuration(rest, intlLocale)}`
}

/** Starts a Topo Cloud web session on the host Settings picked and lists the live ones. */
export function CloudWebSessionLauncher({
  target
}: {
  target: RuntimeClientTarget
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const web = useCloudWebSessions(target)
  const [ttlMinutes, setTtlMinutes] = useState(DEFAULT_TTL_MINUTES)
  if (web.supported !== true) {
    return null
  }
  const live = web.sessions.filter((session) => session.expiresAt > web.now)

  const openSession = async (session: CloudWebSession, event: React.MouseEvent) => {
    // The link setting's modifiers are captured at click time, before minting awaits.
    const click = { shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey }
    const url = await web.freshLink(session.sessionId)
    if (url) {
      openAppHttpLink(url, { event: click, destination: 'system' })
    }
  }

  const copySession = async (session: CloudWebSession) => {
    // Older hosts have no share link, only one-browser links.
    const url = session.shareUrl ?? (await web.freshLink(session.sessionId))
    if (!url) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(url)
      toast.success(
        session.shareUrl
          ? t(
              'components.settings.cloudWebSessions.copiedShare',
              'Copied the link. Anyone who opens it enters this session until it ends.'
            )
          : t(
              'components.settings.cloudWebSessions.copied',
              'Copied the link. It works once, in one browser.'
            )
      )
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <>
      <SettingsRow
        label={t('components.settings.cloudWebSessions.startTitle', 'Start a web session')}
        description={
          web.starting
            ? t('components.settings.cloudWebSessions.starting', 'Starting tunnel…')
            : t(
                'components.settings.cloudWebSessions.startDescription',
                'Opens a temporary Cloudflare tunnel to this host for the time you pick.'
              )
        }
        control={
          <div className="flex items-center gap-2">
            <Select
              value={String(ttlMinutes)}
              disabled={web.starting}
              onValueChange={(value) => setTtlMinutes(Number(value))}
            >
              <SelectTrigger
                size="sm"
                className="w-32"
                aria-label={t('components.settings.cloudWebSessions.duration', 'Duration')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WEB_SESSION_TTL_MINUTES.map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {formatMinutesDuration(minutes, intlLocale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              disabled={web.starting}
              onClick={() => void web.start(ttlMinutes)}
            >
              {web.starting ? <LoadingSpinner className="size-3.5" /> : null}
              {t('components.settings.cloudWebSessions.start', 'Start')}
            </Button>
          </div>
        }
      />
      {live.map((session) => {
        const busy = web.busySessionId === session.sessionId
        return (
          <div
            key={session.sessionId}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
          >
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-status-success" />
              {t('components.settings.cloudWebSessions.timeLeft', 'Web session · {{time}} left', {
                time: formatTimeLeft(session.expiresAt - web.now, intlLocale)
              })}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={(event) => void openSession(session, event)}
              >
                <ExternalLink aria-hidden className="size-3.5" />
                {t('components.settings.cloudWebSessions.openInBrowser', 'Open in browser')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => void copySession(session)}
              >
                <Copy aria-hidden className="size-3.5" />
                {t('components.settings.cloudWebSessions.copyLink', 'Copy link')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => void web.stop(session.sessionId)}
              >
                <Square aria-hidden className="size-3.5" />
                {t('components.settings.cloudWebSessions.stop', 'Stop')}
              </Button>
            </div>
          </div>
        )
      })}
    </>
  )
}
