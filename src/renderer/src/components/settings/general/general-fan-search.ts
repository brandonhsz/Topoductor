import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { searchKeywords } from '../search/settings-search-keywords'

function fanSearchKeywords(): string[] {
  return searchKeywords([
    ['settings.fanSmart.keywordFan', 'fan'],
    ['settings.fanSmart.keywordFans', 'fans'],
    ['settings.fanSmart.keywordSmart', 'smart'],
    ['settings.fanSmart.keywordTemperature', 'temperature']
  ])
}

export const getGeneralFanSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.fanSmart.questionsTitle', 'Ask how the Mac feels'),
    description: translate(
      'settings.fanSmart.questionsDescription',
      'In Smart fan mode, Topo now and then asks how the bottom and palm rest feel, and learns from your answers.'
    ),
    keywords: fanSearchKeywords()
  },
  {
    title: translate('settings.fanSmart.resetTitle', 'Smart fan learning'),
    description: translate(
      'settings.fanSmart.resetDescription',
      'Forget what Smart fan mode learned from your answers and go back to its starting curve.'
    ),
    keywords: [
      ...fanSearchKeywords(),
      ...searchKeywords([
        ['settings.fanSmart.keywordReset', 'reset'],
        ['settings.fanSmart.keywordLearning', 'learning']
      ])
    ]
  }
])
