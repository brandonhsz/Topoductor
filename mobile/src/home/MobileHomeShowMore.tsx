import { Pressable, Text } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'

// (44 - 18) / 2: the toggle's touch target reaches 44 pt.
const HIT_SLOP = { top: 13, bottom: 13, left: 12, right: 12 } as const

/** Opens the rest of a cut Activity section in place, and cuts it again. */
export function MobileHomeShowMore(props: { hidden: number; open: boolean; onToggle: () => void }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={HIT_SLOP}
      onPress={props.onToggle}
      style={({ pressed }) => [styles.more, pressed && pressedStyle]}
    >
      <Text style={styles.text}>
        {props.open
          ? t('home.projects.showFewer', 'Show fewer')
          : t('home.projects.showMore', 'Show {{count}} more', { count: props.hidden })}
      </Text>
    </Pressable>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  more: { paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  text: { ...type.footnote, color: colors.accent }
}))
