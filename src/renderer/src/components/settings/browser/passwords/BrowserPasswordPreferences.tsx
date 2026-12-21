import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { useTranslate } from '@/i18n/use-translate'
import type { BrowserPasswordReauthMethod } from '../../../../../../shared/browser/passwords/browser-passwords-types'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'

/** App-wide save and fill behaviour; the vault itself is per profile. */
export function BrowserPasswordPreferences({
  settings,
  updateSettings,
  reauthMethod
}: {
  settings: Pick<
    GlobalSettings,
    'browserPasswordsOfferToSave' | 'browserPasswordsFillRequiresReauth'
  >
  updateSettings: (updates: Partial<GlobalSettings>) => void
  reauthMethod: BrowserPasswordReauthMethod | null
}): React.JSX.Element {
  const t = useTranslate()
  const offerToSave = settings.browserPasswordsOfferToSave !== false
  const fillRequiresReauth = settings.browserPasswordsFillRequiresReauth === true
  const canConfirm =
    reauthMethod === 'touch-id' ||
    reauthMethod === 'windows-hello' ||
    reauthMethod === 'windows-password'
  const windows = isWindowsUserAgent()
  return (
    <div className="divide-y divide-border/50">
      <SettingsSwitchRow
        label={t('settings.browser.passwords.offerToSave', 'Offer to save passwords')}
        description={t(
          'settings.browser.passwords.offerToSaveDescription',
          'After you sign in to a site in Topo’s browser, offer to save the login.'
        )}
        checked={offerToSave}
        onChange={() => updateSettings({ browserPasswordsOfferToSave: !offerToSave })}
      />
      <SettingsSwitchRow
        label={
          reauthMethod === 'windows-password'
            ? t(
                'settings.browser.passwords.fillReauthWindowsPassword',
                'Ask for your Windows password before filling'
              )
            : windows
              ? t(
                  'settings.browser.passwords.fillReauthWindows',
                  'Ask for Windows Hello before filling'
                )
              : t('settings.browser.passwords.fillReauth', 'Ask for Touch ID before filling')
        }
        description={
          canConfirm || (windows && reauthMethod === null)
            ? t(
                'settings.browser.passwords.fillReauthDescription',
                'For a shared computer. Showing or copying a password already asks.'
              )
            : reauthMethod === 'windows-hello-unavailable'
              ? t(
                  'settings.browser.passwords.reauthUnavailableWindows',
                  'Windows Hello can’t be used right now, so Topo won’t show, copy or fill a password that needs it.'
                )
              : reauthMethod === 'touch-id-unavailable'
                ? t(
                    'settings.browser.passwords.reauthUnavailable',
                    'Touch ID can’t be used right now, so Topo won’t show, copy or fill a password that needs it.'
                  )
                : t(
                    'settings.browser.passwords.noReauth',
                    'This computer can’t confirm it’s you with Touch ID, so passwords show and fill without a check.'
                  )
        }
        checked={fillRequiresReauth && reauthMethod !== 'none'}
        disabled={!canConfirm}
        onChange={() => updateSettings({ browserPasswordsFillRequiresReauth: !fillRequiresReauth })}
      />
    </div>
  )
}
