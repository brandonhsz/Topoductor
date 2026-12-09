import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function getReleaseNotesSettingCopy(t: Translate = translate) {
  return {
    title: t('settings.releaseNotes.title', "What's new after updates"),
    description: t(
      'settings.releaseNotes.description',
      'Show what changed the first time Topo opens after an update.'
    )
  }
}
