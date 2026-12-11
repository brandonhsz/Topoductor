import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getCloudAccountsSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.cloudAccounts.searchTitle', 'Cloud accounts'),
    description: translate(
      'settings.cloudAccounts.searchDescription',
      'Vercel and Cloudflare accounts per project, with tokens in the keychain.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.cloudAccounts.keywordVercel', 'vercel'),
      ...translateSearchKeyword('settings.cloudAccounts.keywordCloudflare', 'cloudflare'),
      ...translateSearchKeyword('settings.cloudAccounts.keywordWrangler', 'wrangler'),
      ...translateSearchKeyword('settings.cloudAccounts.keywordToken', 'token'),
      ...translateSearchKeyword('settings.cloudAccounts.keywordProfile', 'profile')
    ]
  }
])
