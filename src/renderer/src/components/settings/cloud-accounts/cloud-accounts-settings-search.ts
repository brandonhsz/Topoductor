import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'

export const getCloudAccountsSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.cloudAccounts.searchTitle', 'Cloud accounts'),
    description: translate(
      'settings.cloudAccounts.searchDescription',
      'Vercel and Cloudflare accounts per project, with tokens in the keychain.'
    ),
    keywords: searchKeywords([
      ['settings.cloudAccounts.keywordVercel', 'vercel'],
      ['settings.cloudAccounts.keywordCloudflare', 'cloudflare'],
      ['settings.cloudAccounts.keywordWrangler', 'wrangler'],
      ['settings.cloudAccounts.keywordToken', 'token'],
      ['settings.cloudAccounts.keywordProfile', 'profile']
    ])
  }
])
