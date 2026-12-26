import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'

export const getBrainSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.brain.searchTitle', 'Second brain'),
    description: translate(
      'settings.brain.searchDescription',
      'Approve what agents propose to remember, and review or forget saved pages.'
    ),
    keywords: searchKeywords([
      ['settings.brain.keywordMemory', 'memory'],
      ['settings.brain.keywordBrain', 'brain'],
      ['settings.brain.keywordRemember', 'remember'],
      ['settings.brain.keywordInbox', 'inbox']
    ])
  }
])
