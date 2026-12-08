import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import { sentenceSeparatorAfter } from '../../../../../../shared/sentence-joining'
import { Button } from '../../../ui/button'

export const AGY_INSTALL_DOCS_URL = 'https://antigravity.google/docs/getting-started?tab=cli'

/** agy on this host: Google's installer when it's missing. Renders nothing while agy is found. */
export function AntigravityAgyCliRow({
  installed,
  checking,
  onCheckAgain
}: {
  /** Whether the host's agent list has agy; null until it is read. */
  installed: boolean | null
  checking: boolean
  onCheckAgain: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const notInstalled = t('accounts.antigravity.agyNotInstalled', 'Not installed on this host.')
  if (installed !== false) {
    return null
  }
  return (
    <div data-settings-row="" className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{t('accounts.antigravity.agyCli', 'agy CLI')}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {notInstalled}
          {sentenceSeparatorAfter(notInstalled)}
          <a
            className="text-foreground underline underline-offset-2"
            href={AGY_INSTALL_DOCS_URL}
            target="_blank"
            onClick={openAppHttpLinkFromAnchor}
            rel="noopener noreferrer"
          >
            {t('accounts.antigravity.agyInstallLink', "Install it with Google's installer")}
          </a>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="outline" size="xs" disabled={checking} onClick={onCheckAgain}>
          {checking ? <Loader2 className="animate-spin" /> : null}
          {t('components.native-chat.install.cliRecheck', 'Check again')}
        </Button>
      </div>
    </div>
  )
}
