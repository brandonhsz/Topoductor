import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { Button } from '../../ui/button'
import { Switch } from '../../ui/switch'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { openCurrentReleaseNotes } from '../../release-notes/use-release-notes-on-launch'
import { getReleaseNotesSettingCopy } from './release-notes-setting-copy'

export function ReleaseNotesSetting(): React.JSX.Element {
  const t = useTranslate()
  const showOnUpdate = useAppStore((s) => s.settings?.releaseNotesShowOnUpdate !== false)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const [opening, setOpening] = useState(false)
  const { title, description } = getReleaseNotesSettingCopy(t)

  const openNotes = (): void => {
    setOpening(true)
    void openCurrentReleaseNotes()
      .then((opened) => {
        if (!opened) {
          toast.error(
            t(
              'settings.releaseNotes.unavailable',
              "Couldn't load the release notes. Try again later."
            )
          )
        }
      })
      .catch(() => {
        toast.error(
          t(
            'settings.releaseNotes.unavailable',
            "Couldn't load the release notes. Try again later."
          )
        )
      })
      .finally(() => setOpening(false))
  }

  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={['release notes', 'changelog', 'what is new', 'novedades', 'update']}
    >
      <SettingsRow
        label={title}
        description={description}
        control={
          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" disabled={opening} onClick={openNotes}>
              {t('settings.releaseNotes.open', "See what's new")}
            </Button>
            <Switch
              checked={showOnUpdate}
              aria-label={title}
              onCheckedChange={(checked) => {
                void updateSettings({ releaseNotesShowOnUpdate: checked }).catch(console.error)
              }}
            />
          </div>
        }
      />
    </SearchableSetting>
  )
}
