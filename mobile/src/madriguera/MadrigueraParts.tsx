// What Madriguera's panes share beyond the list and settings rows: the computer line and a few styles.
import { Text, View } from 'react-native'
import { layout, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

/** "On Studio Mac · checked 12 min ago", with a dot for whether it answers. */
export function MadrigueraHostLine(props: { text: string; live: boolean }) {
  const styles = useThemedStyles(madrigueraStyles)
  const colors = useMobileColors()
  return (
    <View style={styles.hostLine}>
      <View
        style={[
          styles.dot,
          { backgroundColor: props.live ? colors.agentDone : colors.statusAmber }
        ]}
      />
      <Text style={styles.hostText} numberOfLines={1}>
        {props.text}
      </Text>
    </View>
  )
}

/** The computer is away: what Madriguera can't do until it's back. */
export function MadrigueraAwayBanner(props: { title: string; line: string }) {
  const styles = useThemedStyles(madrigueraStyles)
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Text style={styles.bannerTitle}>{props.title}</Text>
      <Text style={styles.bannerLine}>{props.line}</Text>
    </View>
  )
}

export const madrigueraStyles = themedStyleSheet((colors) => ({
  scroll: { paddingHorizontal: layout.screenInset, paddingTop: spacing.sm },
  hostLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xsm,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs
  },
  dot: { width: 8, height: 8, borderRadius: radii.pill },
  hostText: { ...type.meta, color: colors.textSecondary, flex: 1 },
  banner: {
    borderRadius: radii.surface,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.statusAmberTint,
    gap: spacing.xs
  },
  bannerTitle: { ...type.rowTitle, fontWeight: '600', color: colors.textPrimary },
  bannerLine: { ...type.rowSubtitle, color: colors.textSecondary },
  ask: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.floating,
    borderWidth: 1,
    borderColor: colors.composerBorder,
    backgroundColor: colors.composerSurface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    marginTop: spacing.lg
  },
  askText: { ...type.body, color: colors.textMuted, flex: 1 },
  lead: { ...type.body, color: colors.textSecondary, marginVertical: spacing.sm }
}))
