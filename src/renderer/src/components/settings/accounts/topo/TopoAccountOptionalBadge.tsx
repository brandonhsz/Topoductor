import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'

/** Topo works without an account, unless the person's organization requires sign-in. */
export function TopoAccountOptionalBadge(): React.JSX.Element | null {
  const t = useTranslate()
  const required = useAppStoreKey(
    'topoProfileAuthStatus',
    (status) => status?.managedGate?.managed === true
  )
  return required ? null : (
    <span className="text-sm font-normal text-muted-foreground">
      {t('settings.topoAccount.optional', '(optional)')}
    </span>
  )
}
