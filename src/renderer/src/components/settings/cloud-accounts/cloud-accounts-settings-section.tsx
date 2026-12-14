import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { SettingsSection } from '../section-layout/SettingsSection'
import type { SettingsRenderContext } from '../page/settings-render-context'
import { CloudAccountsSettingsPane } from './CloudAccountsSettingsPane'

export function renderCloudAccountsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { navigation, view } = context
  return (
    <SettingsSection
      id="cloud-accounts"
      title={t('settings.cloudAccounts.title', 'Cloud accounts')}
      badge="Beta"
      description={t(
        'settings.cloudAccounts.description',
        'Keep a Vercel and Cloudflare account per profile, and Topo loads the right one in each project’s terminals and agents. No logging in and out of the CLIs.'
      )}
      searchEntries={navigation.getSectionSearchEntries('cloud-accounts')}
    >
      {view.isSectionMounted('cloud-accounts') ? <CloudAccountsSettingsPane /> : null}
    </SettingsSection>
  )
}
