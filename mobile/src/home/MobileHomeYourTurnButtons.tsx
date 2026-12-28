import { Pressable, Text, View } from 'react-native'
import { feedback, pressedStyle, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'

export type NeedsYouButton = {
  key: string
  label: string
  kind: 'primary' | 'secondary' | 'quiet'
  onPress: () => void
  accessibilityLabel?: string
}

/** A card's answers as buttons: the lead one filled with the accent, others on a quiet fill, quiet ones as text. */
export function NeedsYouButtons({
  buttons,
  disabled = false
}: {
  buttons: readonly NeedsYouButton[]
  disabled?: boolean
}) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.buttons}>
      {buttons.map((button) => (
        <Pressable
          key={button.key}
          accessibilityRole="button"
          accessibilityLabel={button.accessibilityLabel ?? button.label}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={button.onPress}
          style={({ pressed }) => [
            styles.button,
            button.kind === 'primary' && styles.buttonPrimary,
            button.kind === 'secondary' && styles.buttonSecondary,
            button.kind === 'quiet' && styles.buttonQuiet,
            pressed && pressedStyle,
            disabled && { opacity: feedback.disabledOpacity }
          ]}
        >
          <Text
            numberOfLines={2}
            style={[
              styles.buttonLabel,
              button.kind === 'primary' && styles.buttonLabelPrimary,
              button.kind === 'quiet' && styles.buttonLabelQuiet
            ]}
          >
            {button.label}
          </Text>
        </Pressable>
      ))}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.xs },
  button: {
    minHeight: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  // Answers grow from their own width, so short ones share a line with a quiet one and long ones wrap.
  buttonPrimary: { flexGrow: 1, flexBasis: 'auto', backgroundColor: colors.accent },
  buttonSecondary: { flexGrow: 1, flexBasis: 'auto', backgroundColor: colors.answerCardRow },
  buttonQuiet: { flexGrow: 0, paddingHorizontal: spacing.md },
  buttonLabel: { ...type.buttonCompact, textAlign: 'center', color: colors.textPrimary },
  buttonLabelPrimary: { color: colors.onAccent },
  buttonLabelQuiet: { color: colors.textSecondary }
}))
