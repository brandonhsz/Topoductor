import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export function getDockAttentionSearchEntry() {
  return {
    title: translate(
      'auto.components.settings.notifications.search.dockAttention',
      'Dock and Taskbar Attention'
    ),
    description: translate(
      'auto.components.settings.notifications.search.dockAttentionDescription',
      'Bounce the Dock icon on macOS, or flash the taskbar on Windows and Linux, when an agent finishes or needs you.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.notifications.search.ca8faa40d7',
        'notifications'
      ),
      ...translateSearchKeyword('auto.components.settings.notifications.search.dock', 'dock'),
      ...translateSearchKeyword('auto.components.settings.notifications.search.bounce', 'bounce'),
      ...translateSearchKeyword('auto.components.settings.notifications.search.taskbar', 'taskbar'),
      ...translateSearchKeyword('auto.components.settings.notifications.search.flash', 'flash'),
      ...translateSearchKeyword(
        'auto.components.settings.notifications.search.a2ab73b325',
        'attention'
      )
    ]
  }
}
