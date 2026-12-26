import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../../search/settings-search-keywords'

export const getTopoAccountSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('auto.components.settings.topoAccount.account', 'Topo account'),
    description: translate(
      'auto.components.settings.topoAccount.searchDescription',
      'Sign in or out of the account used by Artifacts and Topo Relay.'
    ),
    keywords: searchKeywords([
      ['auto.components.settings.topoAccount.keywordAccount', 'account'],
      ['auto.components.settings.topoAccount.keywordLogin', 'login'],
      ['auto.components.settings.topoAccount.keywordLogout', 'logout'],
      ['auto.components.settings.topoAccount.keywordSignIn', 'sign in'],
      ['auto.components.settings.topoAccount.keywordSignOut', 'sign out'],
      ['auto.components.settings.topoAccount.keywordRelay', 'relay'],
      ['auto.components.settings.topoAccount.keywordCloud', 'cloud']
    ])
  }
])
