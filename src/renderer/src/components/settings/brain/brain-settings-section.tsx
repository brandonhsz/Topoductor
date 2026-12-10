import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { SettingsSection } from '../section-layout/SettingsSection'
import type { SettingsRenderContext } from '../page/settings-render-context'
import { BrainSettingsPane } from './BrainSettingsPane'

export function renderBrainSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="brain"
      title={t('settings.brain.title', 'Second Brain')}
      badge="Beta"
      description={t(
        'settings.brain.description',
        'One memory shared by every agent you launch. Agents propose what they learn; you approve it here.'
      )}
      searchEntries={navigation.getSectionSearchEntries('brain')}
    >
      {view.isSectionMounted('brain') ? (
        <BrainSettingsPane
          key={runtimeTargetEnvironmentId(model.settingsHostScope.target) ?? 'local'}
          hostScope={model.settingsHostScope}
        />
      ) : null}
    </SettingsSection>
  )
}
