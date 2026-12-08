import { Check, Unlink } from 'lucide-react-native'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import type { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'

/** A discovered child nested by an agent: confirm the guessed parent, or detach it as unrelated. */
export function workspaceLineageMenuActions(args: {
  row: Worktree
  disabled: boolean
  write: (row: Worktree, decision: 'confirm' | 'detach') => Promise<void>
  close: () => void
  t: ReturnType<typeof useMobileTranslation>
}): ActionSheetAction[] {
  const { row, disabled, write, close, t } = args
  return [
    ...(row.lineageInferred
      ? [
          {
            id: 'confirmParent',
            group: 'change',
            label: t('hostScreen.hostScreenOverlays.confirmParent', 'Confirm parent'),
            icon: Check,
            disabled,
            onPress: () => {
              void write(row, 'confirm')
              close()
            }
          }
        ]
      : []),
    ...(row.lineageAdopted
      ? [
          {
            id: 'notRelated',
            group: 'change',
            label: t('hostScreen.hostScreenOverlays.notRelated', 'Not related'),
            icon: Unlink,
            disabled,
            onPress: () => {
              void write(row, 'detach')
              close()
            }
          }
        ]
      : [])
  ]
}
