import { defineFixture } from '../../../component-fixtures/component-fixture'
import type {
  CloudAccount,
  CloudAccountsOverview,
  CloudProjectView
} from '../../../../../shared/cloud-accounts/cloud-account-types'
import { CloudAccountsSettingsView } from './CloudAccountsSettingsView'
import { ProjectCloudAccountsView } from './ProjectCloudAccountsView'
import { CloudAccountStatusSegment } from '../../status-bar/CloudAccountStatusSegment'

const DAY = 86_400_000
const now = Date.now()

function account(
  partial: Partial<CloudAccount> & Pick<CloudAccount, 'id' | 'provider'>
): CloudAccount {
  return {
    profileId: 'personal',
    identity: 'brandonhsz',
    scopeId: 'scope',
    scopeName: 'scope',
    status: 'valid',
    expiresAt: null,
    checkedAt: now,
    addedAt: now,
    ...partial
  }
}

const PROVIDERS: CloudAccountsOverview['providers'] = [
  {
    id: 'vercel',
    label: 'Vercel',
    envNames: ['VERCEL_TOKEN'],
    tokenUrl: 'https://vercel.com/account/settings/tokens'
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare',
    envNames: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    tokenUrl: 'https://dash.cloudflare.com/profile/api-tokens'
  }
]

const OVERVIEW: CloudAccountsOverview = {
  vault: 'keychain',
  providers: PROVIDERS,
  unmatchedProjectCount: 6,
  profiles: [
    {
      id: 'personal',
      name: 'Personal',
      isDefault: true,
      createdAt: now,
      accounts: [
        account({ id: 'v1', provider: 'vercel', scopeId: 'user_1', scopeName: 'brandonhsz' }),
        account({
          id: 'c1',
          provider: 'cloudflare',
          scopeId: 'acct_personal',
          scopeName: 'Topoductor',
          identity: 'Topoductor'
        })
      ]
    },
    {
      id: 'avena',
      name: 'Avena Health',
      isDefault: false,
      createdAt: now,
      accounts: [
        account({
          id: 'v2',
          profileId: 'avena',
          provider: 'vercel',
          scopeId: 'team_avena',
          scopeName: 'Avena Health'
        }),
        account({
          id: 'c2',
          profileId: 'avena',
          provider: 'cloudflare',
          scopeId: '7c1e0d2a',
          scopeName: 'Avena Health',
          identity: 'Avena Health',
          status: 'expiring',
          expiresAt: now + 6 * DAY - 3_600_000
        })
      ]
    }
  ],
  rules: [
    {
      id: 'r1',
      kind: 'folder',
      pattern: '~/repos/avena/**',
      profileId: 'avena',
      createdAt: now,
      projectCount: 9
    },
    {
      id: 'r2',
      kind: 'git-remote',
      pattern: 'github.com/avena-io/*',
      profileId: 'avena',
      createdAt: now,
      projectCount: 11
    },
    {
      id: 'r3',
      kind: 'wrangler-account',
      pattern: '7c1e0d2a',
      profileId: 'avena',
      createdAt: now,
      projectCount: 2
    }
  ]
}

const noop = (): void => {}
const yes = async (): Promise<boolean> => true

export const settings = defineFixture({
  width: 720,
  render: () => (
    <CloudAccountsSettingsView
      overview={OVERVIEW}
      busy={false}
      testingAccountId={null}
      onAddAccount={noop}
      onTestAccount={noop}
      onRemoveAccount={noop}
      onAddProfile={yes}
      onMakeDefault={noop}
      onRemoveProfile={noop}
      onAddRule={yes}
      onRemoveRule={noop}
    />
  )
})

const avenaVercel = { ...OVERVIEW.profiles[1].accounts[0], profileName: 'Avena Health' }
const personalCloudflare = { ...OVERVIEW.profiles[0].accounts[1], profileName: 'Personal' }

const PROJECT_VIEW: CloudProjectView = {
  repoId: 'repo-panel',
  repoName: 'avena.io-panel',
  repoPath: '/Users/me/repos/avena/avena.io-panel',
  profile: { id: 'avena', name: 'Avena Health' },
  source: { kind: 'rule', ruleId: 'r1', ruleKind: 'folder', pattern: '~/repos/avena/**' },
  pinned: false,
  providers: [
    {
      provider: 'vercel',
      label: 'Vercel',
      account: avenaVercel,
      source: 'profile',
      mismatch: null
    },
    {
      provider: 'cloudflare',
      label: 'Cloudflare',
      account: personalCloudflare,
      source: 'override',
      mismatch: { file: 'wrangler.toml', expected: 'acct_personal', found: '7c1e0d2a' }
    }
  ],
  env: [
    { name: 'VERCEL_TOKEN', preview: '••••••••', secret: true, provider: 'vercel' },
    { name: 'CLOUDFLARE_API_TOKEN', preview: '••••••••', secret: true, provider: 'cloudflare' },
    {
      name: 'CLOUDFLARE_ACCOUNT_ID',
      preview: 'acct_personal',
      secret: false,
      provider: 'cloudflare'
    }
  ],
  profiles: [
    {
      id: 'personal',
      name: 'Personal',
      isDefault: true,
      accounts: [
        { provider: 'vercel', scopeName: 'brandonhsz' },
        { provider: 'cloudflare', scopeName: 'Topoductor' }
      ]
    },
    {
      id: 'avena',
      name: 'Avena Health',
      isDefault: false,
      accounts: [
        { provider: 'vercel', scopeName: 'Avena Health' },
        { provider: 'cloudflare', scopeName: 'Avena Health' }
      ]
    }
  ]
}

export const project = defineFixture({
  width: 720,
  render: () => (
    <ProjectCloudAccountsView
      view={PROJECT_VIEW}
      busy={false}
      onPickProvider={noop}
      onTogglePin={noop}
      onManage={noop}
    />
  )
})

export const statusBarMenu = defineFixture({
  width: 420,
  render: () => (
    <div className="flex h-[360px] items-end justify-end bg-shell-frame px-3 pb-1 text-xs">
      <CloudAccountStatusSegment initialView={PROJECT_VIEW} defaultOpen />
    </div>
  )
})
