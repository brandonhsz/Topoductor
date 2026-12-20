import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { CountBadge } from '../components/feedback/CountBadge'
import { homeListStylesSheet } from '../home/home-list-styles'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { AgentListWindowSection } from './agent-list-window'

/** A named group heading its own card: its mark, name and count, with its needs-you badge. */
export function MobileAgentGroupCardHeading(props: {
  entry: AgentListWindowSection
  first: boolean
  onToggle?: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const { entry } = props
  const title = entry.section.title ?? ''
  const mark = title.trim().slice(0, 1).toUpperCase() || '·'
  const closed = entry.data.length === 0 && entry.remaining === 0
  const Chevron = entry.open ? ChevronDown : ChevronRight
  const needYou =
    entry.needsYou === 1
      ? t('agents.sections.needYouCount_one', '{{count}} needs you', { count: 1 })
      : t('agents.sections.needYouCount_other', '{{count}} need you', { count: entry.needsYou })
  return (
    <View
      style={[
        styles.cell,
        styles.cellFirst,
        closed && styles.cellLast,
        !props.first && styles.groupGap
      ]}
    >
      <Pressable
        accessibilityRole={props.onToggle ? 'button' : 'header'}
        accessibilityState={props.onToggle ? { expanded: entry.open } : undefined}
        accessibilityLabel={[title, entry.total, entry.needsYou > 0 ? needYou : null]
          .filter((part) => part !== null)
          .join(', ')}
        disabled={!props.onToggle}
        onPress={props.onToggle}
        style={({ pressed }) => [styles.groupHeading, pressed && pressedStyle]}
      >
        <View style={styles.groupMark}>
          <Text style={styles.groupMarkText}>{mark}</Text>
        </View>
        <Text style={styles.groupTitle} numberOfLines={1}>
          {title}
        </Text>
        <CountBadge count={entry.needsYou} />
        <Text style={styles.groupCount}>{entry.total}</Text>
        {props.onToggle ? <Chevron size={15} color={colors.textMuted} strokeWidth={2} /> : null}
      </Pressable>
      {closed ? null : <View style={[homeListStyles.separator, homeListStyles.fullSeparator]} />}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // The top slice of the group's card; its rows paint the rest, as the list's cells do.
  cell: { marginHorizontal: spacing.lg, backgroundColor: colors.sheetGroup, overflow: 'hidden' },
  cellFirst: { borderTopLeftRadius: radii.surface, borderTopRightRadius: radii.surface },
  cellLast: { borderBottomLeftRadius: radii.surface, borderBottomRightRadius: radii.surface },
  groupGap: { marginTop: spacing.md },
  groupHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.lg
  },
  groupMark: {
    width: 22,
    height: 22,
    borderRadius: radii.mark + 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent
  },
  groupMarkText: { ...type.badge, fontSize: 12, color: colors.onAccent },
  groupTitle: {
    ...type.rowTitle,
    flex: 1,
    minWidth: 0,
    fontWeight: '600',
    color: colors.textPrimary
  },
  groupCount: { ...type.meta, color: colors.textMuted }
}))
