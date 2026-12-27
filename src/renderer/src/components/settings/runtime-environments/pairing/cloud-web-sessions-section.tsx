import { ExternalLink } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import {
  buildTopoCloudApiUrl,
  DEFAULT_TOPO_CLOUD_ORIGIN
} from '../../../../../../shared/network/topo-cloud-build-urls'
import { getLocalExecutionHostLabel } from '../../../../../../shared/execution-host/execution-host'
import { Button } from '../../../ui/button'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '../../../../runtime/hosts/selection/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting
} from '../../host-scope/use-host-setting'
import { usePickedSettingsHostName } from '../../host-scope/setting-scope-label'
import { CloudWebSessionScopeControls } from './cloud-web-session-scope-controls'
import { CloudWebSessionLauncher } from './cloud-web-session-launcher'

type CloudWebSessionsSectionProps = {
  hostScope: SettingsHostScope
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

function topoCloudSessionsUrl(): string {
  return `${buildTopoCloudApiUrl() ?? DEFAULT_TOPO_CLOUD_ORIGIN}/sessions`
}

/** The host Settings shows runs the sessions, so the switch reads and writes that host. */
export function CloudWebSessionsSection({
  hostScope,
  settings,
  updateSettings
}: CloudWebSessionsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const hostLabel = usePickedSettingsHostName() ?? getLocalExecutionHostLabel()
  const updateFailedMessage = getHostSettingUpdateFailedMessage(hostLabel, t)
  const enabled = useHostSetting({
    owner: hostScope.target,
    available: hostScope.available,
    localSettings: settings,
    updateLocalSettings: updateSettings,
    updateFailedMessage,
    settingKey: 'cloudWebSessionsEnabled'
  })
  const state = enabled.readOnly ? 'read-only' : enabled.setting.state
  const title = t('components.settings.cloudWebSessions.title', 'Web sessions from Topo Cloud')
  const description =
    state === 'error' || !hostScope.available
      ? t('components.settings.hostScope.loadFailed', 'Could not load settings for this host.')
      : state === 'unsupported' || state === 'read-only'
        ? getHostSettingUnsupportedNote(hostLabel, t)
        : t(
            'components.settings.cloudWebSessions.description',
            'Lets you turn on a temporary browser session for {{host}} from Topo Cloud. Each session opens a public Cloudflare tunnel until you stop it or it expires; everything stays end-to-end encrypted.',
            { host: hostLabel }
          )
  return (
    <div data-settings-section="cloud-web-sessions" className="scroll-mt-8 space-y-2">
      <h3 className="border-x border-transparent px-4 text-xs font-medium text-muted-foreground">
        {t('components.settings.cloudWebSessions.heading', 'Topo Cloud')}
      </h3>
      <div className="rounded-lg border border-border bg-card px-4 py-2">
        <SettingsSwitchRow
          label={title}
          description={description}
          checked={'value' in enabled.setting && enabled.setting.value}
          ariaLabel={title}
          disabled={state !== 'ready' || !hostScope.available}
          onChange={() => {
            if ('value' in enabled.setting) {
              void enabled.update(!enabled.setting.value)
            }
          }}
        />
        {'value' in enabled.setting && enabled.setting.value && hostScope.available ? (
          <>
            <CloudWebSessionLauncher
              key={
                hostScope.target.kind === 'environment' ? hostScope.target.environmentId : 'local'
              }
              target={hostScope.target}
            />
            <CloudWebSessionScopeControls
              hostScope={hostScope}
              settings={settings}
              updateSettings={updateSettings}
              updateFailedMessage={updateFailedMessage}
            />
          </>
        ) : null}
        <div className="flex justify-end pb-1">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={(event) =>
              openAppHttpLink(topoCloudSessionsUrl(), { event, destination: 'system' })
            }
          >
            <ExternalLink aria-hidden className="size-3.5" />
            {t('components.settings.cloudWebSessions.open', 'Open sessions in Topo Cloud')}
          </Button>
        </div>
      </div>
    </div>
  )
}
