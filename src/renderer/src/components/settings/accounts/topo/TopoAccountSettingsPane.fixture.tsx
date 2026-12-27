import { getDefaultSettings } from '#shared/topo-profiles/constants'
import type { TopoProfileAuthStatus } from '#shared/topo-profiles/topo-profiles'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { stubBots } from '@/component-fixtures/fixture-bots'
import { installSharedBotHostCatalog } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { SettingsSection } from '../../section-layout/SettingsSection'
import { TopoAccountOptionalBadge } from './TopoAccountOptionalBadge'
import { TopoAccountSettingsPane } from './TopoAccountSettingsPane'

const SIGNED_OUT: TopoProfileAuthStatus = {
  activeProfileId: 'local-default',
  configured: true,
  state: 'local',
  persistence: 'none'
}

const SIGNED_IN: TopoProfileAuthStatus = {
  ...SIGNED_OUT,
  state: 'connected',
  persistence: 'encrypted',
  cloud: {
    cloudProfileId: 'cloud-1',
    userId: 'user-1',
    email: 'mara@northwind.dev',
    displayName: 'Mara Lin',
    linkedAt: 1
  }
}

const LINKS = [
  {
    source: 'slack',
    workspaceId: 'T1',
    workspaceName: 'Northwind',
    userId: 'U1',
    name: 'Mara Lin'
  },
  { source: 'github', workspaceId: 'github.com', workspaceName: '', userId: '1', name: 'mara-lin' },
  {
    source: 'linear',
    workspaceId: 'L1',
    workspaceName: 'Northwind',
    userId: 'P1',
    name: 'Mara Lin'
  }
].map((link) => ({ ...link, linkedAt: 1 }))

function pane(status: TopoProfileAuthStatus, width = 720): ReturnType<typeof defineFixture> {
  return defineFixture({
    width,
    store: {
      topoProfileAuthStatus: status,
      settings: { ...getDefaultSettings('/home/mara'), skillsPageAvailable: true }
    },
    setup: () => {
      Reflect.set(window.api, 'topoProfiles', { authStatus: async () => status })
      Reflect.set(window.api, 'sharedBotHosts', {
        list: async () => ({ sharing: true, hosts: [], requests: [] }),
        onChanged: () => () => {}
      })
      installSharedBotHostCatalog()
      stubBots([], undefined, {
        results: {
          'settings.get': { settings: { botsEnabled: true } },
          'bots.links.list': { ok: true, value: { links: LINKS } },
          'bots.discord.state': {
            ok: true,
            value: {
              allowed: false,
              canInstall: false,
              accounts: [],
              defaultBotId: null,
              guilds: []
            }
          }
        }
      })
    },
    render: () => (
      <div className="settings-view-shell">
        <SettingsSection
          id="topo-account"
          title="Topo Account"
          description="Share work instantly and reach your desktop from Topo Mobile wherever you are."
          badgeAccessory={<TopoAccountOptionalBadge />}
          forceVisible
        >
          <TopoAccountSettingsPane />
        </SettingsSection>
      </div>
    )
  })
}

export const signedIn = pane(SIGNED_IN)
export const signedInNarrow = pane(SIGNED_IN, 380)
export const signedOut = pane(SIGNED_OUT)
