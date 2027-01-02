import { useEffect, useState } from 'react'
import { AppState, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { applyOtaUpdate, checkForOtaUpdate, useOtaUpdateState } from './ota-update-runtime'

/** Checks for an OTA bundle on launch and on every return to the foreground, then offers a restart. */
export function OtaUpdateBanner() {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const insets = useSafeAreaInsets()
  const { phase, message } = useOtaUpdateState()
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    void checkForOtaUpdate()
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void checkForOtaUpdate()
      }
    })
    return () => subscription.remove()
  }, [])

  if (phase !== 'ready' || dismissed) {
    return null
  }

  return (
    <View style={[styles.banner, { bottom: insets.bottom + spacing.md }]}>
      <View style={styles.text}>
        <Text style={styles.title}>{t('appUpdate.otaBanner.title', 'Update ready')}</Text>
        {message ? (
          <Text style={styles.message} numberOfLines={2}>
            {message}
          </Text>
        ) : null}
      </View>
      <Pressable
        onPress={() => setDismissed(true)}
        hitSlop={8}
        style={({ pressed }) => [styles.later, pressed && pressedStyle]}
      >
        <Text style={styles.laterLabel}>{t('appUpdate.otaBanner.later', 'Later')}</Text>
      </Pressable>
      <Pressable
        onPress={applyOtaUpdate}
        style={({ pressed }) => [styles.restart, pressed && pressedStyle]}
      >
        <Text style={styles.restartLabel}>{t('appUpdate.otaBanner.restart', 'Restart')}</Text>
      </Pressable>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  banner: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgRaised,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8
  },
  text: { flex: 1 },
  title: { ...type.rowTitle, fontWeight: '600', color: colors.textPrimary },
  message: { ...type.meta, color: colors.textMuted, marginTop: spacing.xxs },
  later: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  laterLabel: { ...type.buttonCompact, color: colors.textMuted },
  restart: {
    borderRadius: radii.button,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.accent
  },
  restartLabel: { ...type.buttonCompact, color: colors.onAccent }
}))
