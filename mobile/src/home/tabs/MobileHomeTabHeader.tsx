import { createContext, useContext, type ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react-native'
import { Animated, StyleSheet, Text, View } from 'react-native'
import { NAV_BAR_HEIGHT, useNavBarScrollDivider } from '../../components/nav-bar/NavBar'
import {
  NAV_BAR_BUTTON_SIZE,
  NAV_BAR_ICON_SIZE,
  NavBarButton,
  NavBarButtonOnSheetContext
} from '../../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { layout, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { MobileHomeTabComputerLine, type HomeTabComputer } from './MobileHomeTabComputer'

export type MobileHomeTabTitleState = ReturnType<typeof useMobileHomeTabTitle>

// Aligns a trailing NavBarButton's icon edge to the page margin, matching NavBar.
const TRAILING_EDGE_OFFSET = -(NAV_BAR_BUTTON_SIZE - NAV_BAR_ICON_SIZE) / 2

/** Scroll-only hairline state shared by a Home tab's header and its scrollable list. */
export function useMobileHomeTabTitle() {
  return useNavBarScrollDivider()
}

/** Set by More around a section it opened, so that section's bar leads with a back to More's list. */
export const HomeTabBackContext = createContext<(() => void) | null>(null)

/** Single-row Home tab header: left-aligned 22pt title vertically centered with trailing actions; a back only inside More. */
export function MobileHomeTabHeader(props: {
  /** None on the first screen, which has only the button. */
  title?: string
  tabTitle: MobileHomeTabTitleState
  /** At most two NavBarButtons. */
  trailing?: ReactNode
  /** The one button that starts something new, after the trailing ones. */
  create?: ReactNode
  computer?: HomeTabComputer | null
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const onBack = useContext(HomeTabBackContext)
  return (
    <NavBarButtonOnSheetContext value>
      <View style={styles.chrome}>
        <View style={styles.row}>
          {onBack ? (
            <NavBarButton
              icon={ChevronLeft}
              accessibilityLabel={t('common.back', 'Back')}
              onPress={onBack}
            />
          ) : null}
          {props.title === undefined ? null : (
            <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
              {props.title}
            </Text>
          )}
          {props.trailing || props.create ? (
            <View style={styles.trailing}>
              {props.trailing}
              {props.create}
            </View>
          ) : null}
        </View>
        {props.computer ? (
          <View style={styles.subtitleRow}>
            <MobileHomeTabComputerLine computer={props.computer} />
          </View>
        ) : null}
        <Animated.View
          pointerEvents="none"
          style={[styles.divider, { opacity: props.tabTitle.dividerOpacity }]}
        />
      </View>
    </NavBarButtonOnSheetContext>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  chrome: {
    backgroundColor: colors.groupedPage,
    paddingTop: spacing.xs,
    paddingHorizontal: layout.screenInset,
    paddingBottom: spacing.xsm
  },
  row: {
    // Taller only for a title at the largest text sizes.
    minHeight: NAV_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm
  },
  title: {
    ...type.homeTabTitle,
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 0,
    marginLeft: 'auto',
    marginRight: TRAILING_EDGE_OFFSET
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
    marginTop: -spacing.xs,
    paddingBottom: spacing.xxs
  },
  divider: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle
  }
}))
