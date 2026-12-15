import { useTranslate } from '@/i18n/use-translate'
import { useRequiredPluginFailures } from '@/store/plugins/updates/required-plugin-failures'
<<<<<<< HEAD
import { useAppStore } from '@/store/index'
import { getTopoCloudTeamCapabilities } from '../../../../../shared/topo-profiles/topo-cloud-team-policy'
=======
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getOrcaCloudTeamCapabilities } from '../../../../../shared/orca-profiles/orca-cloud-team-policy'
>>>>>>> upstream/main
import { PluginWarningBanner } from '../review/PluginWarningBanner'

export function RequiredPluginWarnings(): React.JSX.Element | null {
  const t = useTranslate()
  const pluginKeys = useRequiredPluginFailures((state) => state.pluginKeys)
<<<<<<< HEAD
  const required = useAppStore(
    (state) =>
      getTopoCloudTeamCapabilities(state.topoProfileAuthStatus)?.teamPolicy?.requiredPlugins
=======
  const required = useAppStoreKey(
    'orcaProfileAuthStatus',
    (orcaProfileAuthStatus) =>
      getOrcaCloudTeamCapabilities(orcaProfileAuthStatus)?.teamPolicy?.requiredPlugins
>>>>>>> upstream/main
  )
  const failures = pluginKeys.filter((key) => required?.includes(key))
  if (failures.length === 0) {
    return null
  }
  return (
    <div className="space-y-2">
      {failures.map((pluginKey) => (
        <PluginWarningBanner
          key={pluginKey}
          label={t('plugins.requiredFailures.label', 'Required by your team')}
          body={t('plugins.requiredFailures.body', 'Topo couldn’t install {{plugin}}.', {
            plugin: pluginKey
          })}
        />
      ))}
    </div>
  )
}
