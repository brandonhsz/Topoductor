import { View } from 'react-native'
import { MobileSegmentedControl } from '../components/controls/MobileSegmentedControl'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { layout, spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import type { HomeMode } from './madriguera-preferences'

/** Home's top switch between the coding tool and Madriguera. */
export function MadrigueraModeSwitch(props: {
  mode: HomeMode
  onChange: (mode: HomeMode) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.row}>
      <MobileSegmentedControl<HomeMode>
        fill
        tabs
        testIDPrefix="home-mode-"
        selected={props.mode}
        onSelect={props.onChange}
        segments={[
          { value: 'code', label: t('madriguera.mode.code', 'Code') },
          { value: 'madriguera', label: t('madriguera.mode.madriguera', 'Madriguera') }
        ]}
      />
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    backgroundColor: colors.groupedPage,
    paddingHorizontal: layout.screenInset,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs
  }
}))
