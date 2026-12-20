import { useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronUp, Hand } from 'lucide-react-native'
import { spacing, type, pressedStyle } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { MobileNativeChatStopButton } from '../MobileNativeChatStopButton'
import { trayStripStylesSheet } from '../tasks/mobile-native-chat-tray-strip-styles'

export type MobileNativeChatCollapsedPrompt = {
  title: string
  expand: () => void
  /** The agent waits on this answer alone, so collapsing it gives no composer back. */
  holdsInput?: true
  /** Stops the turn while the card is folded; the composer's Stop is away with the composer. */
  stop?: () => Promise<boolean>
}

/** A collapsed prompt's one line, above the queue; nothing while no prompt is collapsed. */
export function MobileNativeChatPromptStrip({
  prompt
}: {
  prompt?: MobileNativeChatCollapsedPrompt | null
}): React.JSX.Element | null {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const tray = useThemedStyles(trayStripStylesSheet)
  const t = useMobileTranslation()
  const [stopHeld, setStopHeld] = useState(false)
  const stopInFlightRef = useRef(false)
  if (!prompt) {
    return null
  }
  const { stop } = prompt
  return (
    // The live-work strips' box, attached above the composer, so what waits on you reads as one of them.
    <View
      testID="native-chat-prompt-strip"
      style={[tray.list, tray.box, tray.header, styles.strip]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('chat.promptStrip.expand', 'Expand')}: ${prompt.title}`}
        accessibilityState={{ expanded: false, disabled: stopHeld }}
        aria-expanded={false}
        hitSlop={8}
        // A Stop on its way keeps the question folded, so its answers can't race it.
        disabled={stopHeld}
        style={({ pressed }) => [styles.expandRow, pressed && pressedStyle]}
        onPress={() => prompt.expand()}
      >
        <Hand size={15} color={colors.agentQuestion} strokeWidth={2} />
        <Text style={styles.title} numberOfLines={1}>
          {prompt.title}
        </Text>
        <View style={styles.action}>
          <ChevronUp size={16} color={colors.textMuted} />
        </View>
      </Pressable>
      {stop ? (
        <MobileNativeChatStopButton
          held={stopHeld}
          onStop={() => {
            if (stopInFlightRef.current || stopHeld) {
              return
            }
            stopInFlightRef.current = true
            setStopHeld(true)
            void (async () => {
              try {
                await stop()
              } catch {
                // Stop callers surface their own failure notice; guard against unexpected rejections.
              } finally {
                stopInFlightRef.current = false
                setStopHeld(false)
              }
            })()
          }}
        />
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  action: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  expandRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  strip: { paddingRight: spacing.sm, paddingVertical: spacing.xxs },
  title: { ...type.chatRow, flex: 1, color: colors.textPrimary, fontWeight: '600' }
}))
