import { ChevronRight } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import type { Translate } from '../i18n/mobile-i18n'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { MobilePalette } from '../theme/mobile-theme'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { HomeRelayedServer, HomeRelayedServerStatus } from './home-relayed-servers'
import { homeListStylesSheet } from './home-list-styles'

function statusLabel(status: HomeRelayedServerStatus, t: Translate): string {
  switch (status) {
    case 'available':
      return t('home.relayedServer.online', 'Online')
    case 'connecting':
      return t('home.relayedServer.connecting', 'Connecting…')
    case 'update-needed':
      return t('home.relayedServer.updateNeeded', 'Update needed')
    case 'offline':
      return t('home.relayedServer.offline', 'Offline')
  }
}

function statusColor(status: HomeRelayedServerStatus, colors: MobilePalette): string {
  if (status === 'available') {
    return colors.statusGreen
  }
  return status === 'offline' ? colors.textMuted : colors.statusAmber
}

/** A server the phone reaches through a paired desktop: its own row, opening that desktop's screen. */
export const MobileHomeRelayedServerRow = memo(function MobileHomeRelayedServerRow(props: {
  server: HomeRelayedServer
}) {
  const { server } = props
  const styles = useThemedStyles(homeListStylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const router = useRouter()
  const status = statusLabel(server.status, t)
  const through = t('home.relayedServer.through', 'Through {{desktop}}', {
    desktop: server.desktopName
  })
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        t('components.hostCard.openHost', 'Open {{title}}', { title: server.label }),
        status,
        through
      ].join(', ')}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      // Its workspaces list under the desktop that relays it.
      onPress={() => router.push(`/h/${server.desktopHostId}`)}
    >
      <View style={styles.status}>
        <View style={[styles.statusDot, { backgroundColor: statusColor(server.status, colors) }]} />
      </View>
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={1}>
          {server.label}
        </Text>
        <Text style={styles.subtitle} numberOfLines={1}>
          {`${status} · ${through}`}
        </Text>
      </View>
      <View style={styles.trailing}>
        <ChevronRight size={15} color={colors.textMuted} strokeWidth={2.2} />
      </View>
    </Pressable>
  )
})
