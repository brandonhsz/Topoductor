import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getBrainSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.brain.searchTitle', 'Second brain'),
    description: translate(
      'settings.brain.searchDescription',
      'Approve what agents propose to remember, and review or forget saved pages.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.brain.keywordMemory', 'memory'),
      ...translateSearchKeyword('settings.brain.keywordBrain', 'brain'),
      ...translateSearchKeyword('settings.brain.keywordRemember', 'remember'),
      ...translateSearchKeyword('settings.brain.keywordInbox', 'inbox')
    ]
  }
])
