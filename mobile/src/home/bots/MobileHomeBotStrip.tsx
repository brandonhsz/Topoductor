import { memo } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { Plus } from 'lucide-react-native'
import { mobileBotAvatarSource } from '../../bots/host-bot-row-facts'
import { MobileBotAvatar } from '../../bots/avatars/MobileBotAvatar'
import { MobileBotFaceStack } from '../../bots/avatars/MobileBotFaceStack'
import { MobileBotNeedsYouCount } from '../../bots/MobileBotRowBadges'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { feedback, pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow } from './home-bot-row-views'

const FACE = 52
const RING = 2
const RING_GAP = 2
const SLOT = FACE + 2 * (RING + RING_GAP)

type Ring = 'needs-you' | 'working' | 'quiet'

function botRing(row: HomeBotRow): Ring {
  if (row.needsYou > 0 || row.dot === 'permission' || (row.kind === 'bot' && row.asking)) {
    return 'needs-you'
  }
  return row.dot === 'working' ? 'working' : 'quiet'
}

/** Workspaces' Topos: every bot as a face in a row, its ring amber while it works and orange when it
 *  needs you, its name under it; New closes the row when a computer can take one. */
export const MobileHomeBotStrip = memo(function MobileHomeBotStrip(props: {
  rows: readonly HomeBotRow[]
  onOpen: (row: HomeBotRow, paneKey?: string) => void
  onNew?: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  if (props.rows.length === 0 && !props.onNew) {
    return null
  }
  return (
    <ScrollView
      horizontal
      style={styles.scroll}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.strip}
      accessibilityLabel={t('home.tabs.topos', 'Topos')}
    >
      {props.rows.map((row) => {
        const ring = botRing(row)
        const ringColor =
          ring === 'needs-you'
            ? colors.agentQuestion
            : ring === 'working'
              ? colors.agentWorking
              : colors.borderSubtle
        const state =
          ring === 'needs-you'
            ? t('agents.sections.needsYou', 'Needs you')
            : ring === 'working'
              ? t('agents.sections.working', 'Working')
              : null
        return (
          <Pressable
            key={row.key}
            accessibilityRole="button"
            accessibilityLabel={[row.title, state].filter(Boolean).join(', ')}
            onPress={() => props.onOpen(row)}
            style={({ pressed }) => [
              styles.item,
              (row.offline || (row.kind === 'bot' && row.bot.paused)) && styles.dimmed,
              pressed && pressedStyle
            ]}
          >
            <View style={[styles.ring, { borderColor: ringColor }]}>
              {row.kind === 'group' ? (
                <MobileBotFaceStack faces={row.faces} slot={FACE} ringColor={colors.groupedPage} />
              ) : (
                <MobileBotAvatar
                  avatar={
                    row.kind === 'bot'
                      ? mobileBotAvatarSource(row.bot, row.computerKey)
                      : row.avatar
                  }
                  size={FACE}
                  circular
                />
              )}
              {row.needsYou > 0 ? (
                <View style={styles.badge}>
                  <MobileBotNeedsYouCount count={row.needsYou} />
                </View>
              ) : null}
            </View>
            <Text style={styles.name} numberOfLines={1}>
              {row.title}
            </Text>
          </Pressable>
        )
      })}
      {props.onNew ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('home.bots.new', 'New bot or group')}
          onPress={props.onNew}
          style={({ pressed }) => [styles.item, pressed && pressedStyle]}
        >
          <View style={[styles.ring, styles.newRing]}>
            <Plus size={22} color={colors.textSecondary} strokeWidth={1.75} />
          </View>
          <Text style={[styles.name, styles.newName]} numberOfLines={1}>
            {t('home.bots.newShort', 'New')}
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  // A row as tall as its faces, never the list's spare height.
  scroll: { flexGrow: 0 },
  strip: {
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg
  },
  item: { width: SLOT + spacing.lg, alignItems: 'center', gap: spacing.xsm },
  dimmed: { opacity: feedback.disabledOpacity },
  ring: {
    width: SLOT,
    height: SLOT,
    borderRadius: radii.pill,
    borderWidth: RING,
    alignItems: 'center',
    justifyContent: 'center'
  },
  newRing: {
    borderColor: colors.borderSubtle,
    borderStyle: 'dashed',
    backgroundColor: colors.sheetGroup
  },
  badge: { position: 'absolute', top: -2, right: -4 },
  name: { ...type.meta, fontWeight: '500', color: colors.textPrimary, textAlign: 'center' },
  newName: { color: colors.textSecondary }
}))
