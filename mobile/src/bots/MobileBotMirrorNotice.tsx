// Under a bot's bar while another of its computers has the turn: where it works now, and Bring here.
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { CloudOff, MonitorSmartphone } from 'lucide-react-native'
import { LoadingSpinner } from '../components/feedback/LoadingSpinner'
import { LIST_ROW_PADDING } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { mirrorHandOver, usePhoneBotMirror, type PhoneBotMirrorView } from './bot-mirror-phone'
import { errorMessage } from '../../../src/shared/errors/error-message'

function useNoticeText(view: PhoneBotMirrorView): string {
  const t = useMobileTranslation()
  const holder =
    view.hosts.find((host) => host.holder)?.label ??
    t('bots.mirror.anotherHost', 'another computer')
  switch (view.here) {
    case 'elsewhere':
      return t('bots.mirror.phoneElsewhere', 'Working on {{host}}. This computer keeps a copy.', {
        host: holder
      })
    case 'handing-over':
      return t('bots.mirror.handingOver', 'Handing the work to {{host}}…', { host: holder })
    case 'offline':
      return t('bots.mirror.phoneOffline', 'Stopped here: no connection to Topo Cloud.')
    case 'checking':
    case 'working':
      return t('bots.mirror.checking', 'Checking which computer has the turn…')
  }
}

export function MobileBotMirrorNotice({
  panel,
  botId,
  showToast
}: {
  panel: { client: RpcClient | null; shown: boolean }
  botId: string
  showToast: (message: string) => void
}) {
  const { view, reread } = usePhoneBotMirror(panel.client, botId, panel.shown)
  if (!view || view.here === 'working') {
    return null
  }
  return (
    <NoticeLine
      client={panel.client}
      botId={botId}
      showToast={showToast}
      view={view}
      reread={reread}
    />
  )
}

function NoticeLine({
  client,
  botId,
  showToast,
  view,
  reread
}: {
  client: RpcClient | null
  botId: string
  showToast: (message: string) => void
  view: PhoneBotMirrorView
  reread: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const text = useNoticeText(view)
  const [moving, setMoving] = useState(false)
  const self = view.hosts.find((host) => host.self)
  const canBring = view.here === 'elsewhere' && self !== undefined && !view.cloudOff && client
  const bring = (): void => {
    if (!client || !self) {
      return
    }
    setMoving(true)
    mirrorHandOver
      .request(client, { botId, to: self.machineId })
      .then(() => showToast(t('bots.mirror.asked', 'Asked for the turn. It moves here shortly.')))
      .catch((error: unknown) => showToast(errorMessage(error)))
      .finally(() => {
        setMoving(false)
        reread()
      })
  }
  const Icon = view.here === 'offline' ? CloudOff : MonitorSmartphone
  return (
    <View style={styles.line} accessibilityLiveRegion="polite">
      {view.here === 'elsewhere' || view.here === 'offline' ? (
        <Icon size={14} color={colors.textMuted} />
      ) : (
        <LoadingSpinner size={14} color={colors.textMuted} />
      )}
      <Text style={styles.text} numberOfLines={2}>
        {text}
      </Text>
      {canBring ? (
        <Pressable
          style={({ pressed }) => [styles.action, pressed && pressedStyle]}
          onPress={bring}
          disabled={moving}
          accessibilityRole="button"
        >
          <Text style={styles.actionText}>{t('bots.mirror.bringHere', 'Bring here')}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: LIST_ROW_PADDING,
    paddingRight: LIST_ROW_PADDING - spacing.xs,
    paddingVertical: spacing.sm
  },
  text: { flex: 1, minWidth: 0, fontSize: 13, color: colors.textSecondary },
  action: { minHeight: 32, justifyContent: 'center', paddingHorizontal: spacing.xs },
  actionText: { fontSize: 13, fontWeight: '500', color: colors.accent }
}))
