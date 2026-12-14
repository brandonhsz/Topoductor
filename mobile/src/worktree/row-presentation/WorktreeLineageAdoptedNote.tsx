import { EyeOff } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { Worktree } from '../workspace-list/workspace-list-types'

// A discovered worktree listed only under the parent whose agent worked in it.
export function WorktreeLineageAdoptedNote({
  item
}: {
  item: Pick<Worktree, 'repo' | 'lineageAdopted' | 'lineageInferred'>
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  if (!item.lineageAdopted) {
    return null
  }
  const label = t('components.worktreeListRow.hiddenInProject', 'Hidden in {{repo}}', {
    repo: item.repo
  })
  return (
    <View style={styles.row} accessibilityLabel={label}>
      <EyeOff size={10} color={colors.textMuted} />
      <Text style={styles.text} numberOfLines={1}>
        {label}
      </Text>
      {item.lineageInferred ? (
        <View style={styles.inferredChip}>
          <Text style={styles.text}>{t('components.worktreeListRow.inferred', 'inferred')}</Text>
        </View>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3
  },
  text: {
    fontSize: 10,
    color: colors.textMuted,
    flexShrink: 1
  },
  inferredChip: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderSubtle,
    borderRadius: radii.mark,
    paddingHorizontal: 4,
    paddingVertical: 1
  }
}))
