import { Pressable, ScrollView, Text } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, typography } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import type {
  RemoteDesktopPointerMode,
  RemoteDesktopResolution,
  RemoteDesktopSpecialKey
} from './remote-desktop-webview-protocol'

const SPECIAL_KEYS: readonly RemoteDesktopSpecialKey[] = [
  'escape',
  'tab',
  'left',
  'up',
  'down',
  'right',
  'ctrlAltDel'
]

function specialKeyLabels(
  t: ReturnType<typeof useMobileTranslation>
): Record<RemoteDesktopSpecialKey, { label: string; accessibilityLabel: string }> {
  const escape = t('remoteDesktop.keys.escape', 'Esc')
  const tab = t('remoteDesktop.keys.tab', 'Tab')
  return {
    escape: { label: escape, accessibilityLabel: escape },
    tab: { label: tab, accessibilityLabel: tab },
    left: { label: '←', accessibilityLabel: t('remoteDesktop.keys.left', 'Left arrow') },
    up: { label: '↑', accessibilityLabel: t('remoteDesktop.keys.up', 'Up arrow') },
    down: { label: '↓', accessibilityLabel: t('remoteDesktop.keys.down', 'Down arrow') },
    right: { label: '→', accessibilityLabel: t('remoteDesktop.keys.right', 'Right arrow') },
    ctrlAltDel: {
      label: t('remoteDesktop.keys.ctrlAltDel', 'Ctrl+Alt+Del'),
      accessibilityLabel: t('remoteDesktop.keys.ctrlAltDelLabel', 'Send Control Alt Delete')
    }
  }
}

export function RemoteDesktopKeyRow({
  bottomInset,
  pointerMode,
  onPointerModeChange,
  resolution,
  onResolutionChange,
  monitorCount,
  activeMonitor,
  onSelectMonitor,
  onKey
}: {
  bottomInset: number
  pointerMode: RemoteDesktopPointerMode
  onPointerModeChange: (mode: RemoteDesktopPointerMode) => void
  resolution: RemoteDesktopResolution
  onResolutionChange: (resolution: RemoteDesktopResolution) => void
  monitorCount: number
  activeMonitor: number | null
  onSelectMonitor: (monitor: number | null) => void
  onKey: (key: RemoteDesktopSpecialKey) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const keyLabels = specialKeyLabels(t)
  return (
    <ScrollView
      horizontal
      style={styles.keyRow}
      contentContainerStyle={[styles.keyRowContent, { paddingBottom: bottomInset }]}
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
    >
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: pointerMode === 'trackpad' }}
        accessibilityLabel={t('remoteDesktop.pointer.trackpadLabel', 'Trackpad mode')}
        style={({ pressed }) => [
          styles.keyCap,
          pointerMode === 'trackpad' && styles.keyCapActive,
          pressed && pressedStyle
        ]}
        onPress={() => onPointerModeChange(pointerMode === 'trackpad' ? 'touch' : 'trackpad')}
      >
        <Text style={styles.keyCapText}>
          {pointerMode === 'trackpad'
            ? t('remoteDesktop.pointer.trackpad', 'Trackpad')
            : t('remoteDesktop.pointer.touch', 'Touch')}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: resolution === 'auto' }}
        accessibilityLabel={t(
          'remoteDesktop.resolution.autoLabel',
          'Fit the picture to this screen and network'
        )}
        style={({ pressed }) => [
          styles.keyCap,
          resolution === 'auto' && styles.keyCapActive,
          pressed && pressedStyle
        ]}
        onPress={() => onResolutionChange(resolution === 'auto' ? 'original' : 'auto')}
      >
        <Text style={styles.keyCapText}>
          {resolution === 'auto'
            ? t('remoteDesktop.resolution.auto', 'Adaptive')
            : t('remoteDesktop.resolution.original', 'Original')}
        </Text>
      </Pressable>
      {monitorCount > 1
        ? [null, ...Array.from({ length: monitorCount }, (_, index) => index)].map((monitor) => (
            <Pressable
              key={monitor ?? 'all'}
              accessibilityRole="button"
              accessibilityState={{ selected: activeMonitor === monitor }}
              accessibilityLabel={
                monitor === null
                  ? t('remoteDesktop.monitors.allLabel', 'Show all screens')
                  : t('remoteDesktop.monitors.oneLabel', 'Show screen {{number}}', {
                      number: monitor + 1
                    })
              }
              style={({ pressed }) => [
                styles.keyCap,
                activeMonitor === monitor && styles.keyCapActive,
                pressed && pressedStyle
              ]}
              onPress={() => onSelectMonitor(monitor)}
            >
              <Text style={styles.keyCapText}>
                {monitor === null
                  ? t('remoteDesktop.monitors.all', 'All screens')
                  : t('remoteDesktop.monitors.one', 'Screen {{number}}', {
                      number: monitor + 1
                    })}
              </Text>
            </Pressable>
          ))
        : null}
      {SPECIAL_KEYS.map((key) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityLabel={keyLabels[key].accessibilityLabel}
          style={({ pressed }) => [styles.keyCap, pressed && pressedStyle]}
          onPress={() => onKey(key)}
        >
          <Text style={styles.keyCapText}>{keyLabels[key].label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  keyRow: {
    flexGrow: 0,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  keyRowContent: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm
  },
  keyCap: {
    minWidth: 44,
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgRaised
  },
  // An outline keeps the label's colour readable in both themes.
  keyCapActive: {
    borderWidth: 1,
    borderColor: colors.accent
  },
  keyCapText: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    fontWeight: '600'
  }
}))
