import { View } from 'react-native'
import {
  MobileSegmentedControl,
  type MobileSegment
} from '../components/controls/MobileSegmentedControl'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { resolveMobileNativeChat } from './native-chat/conversation/mobile-native-chat-eligibility'
import type { MobileSessionGroups } from './mobile-session-groups'

type SessionView = 'chat' | 'terminal' | 'changes'

/** Chat · Terminal · Changes under the session's bar: the open tab's chat or terminal view, and the
 *  workspace's Source control; only the views this tab and workspace have, and only when there are two. */
export function MobileSessionViewSwitch({ controller }: { controller: MobileSessionGroups }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const tab = controller.selection.activeSessionTab
  const { isFloatingWorkspaceRoute } = controller.route
  const { itemsOnPhone, routeBot } = controller.bot
  const { canDockPanel, activePanel } = controller.screenLayout
  const { handlePanelTap } = controller.panelRoutes
  const { toggleTabChatView, nativeChatController, nativeChatTranscriptIsLocalReadable } =
    controller.nativeChat
  if (!tab) {
    return null
  }
  const structured = tab.type === 'agent-session'
  const terminal = tab.type === 'terminal'
  const chattable =
    structured ||
    (terminal && resolveMobileNativeChat(tab, nativeChatTranscriptIsLocalReadable) !== null)
  // A bot's home isn't a repository: its Items take Source control's place.
  const changes = !isFloatingWorkspaceRoute && !(itemsOnPhone && routeBot)
  const segments: MobileSegment<SessionView>[] = [
    ...(chattable ? [{ value: 'chat' as const, label: t('session.viewSwitch.chat', 'Chat') }] : []),
    ...(terminal
      ? [{ value: 'terminal' as const, label: t('session.viewSwitch.terminal', 'Terminal') }]
      : []),
    ...(changes
      ? [{ value: 'changes' as const, label: t('session.viewSwitch.changes', 'Changes') }]
      : [])
  ]
  if (segments.length < 2) {
    return null
  }
  const chatShown = structured || nativeChatController.isTabChatView(tab.id)
  const selected: SessionView =
    canDockPanel && activePanel === 'sourceControl' ? 'changes' : chatShown ? 'chat' : 'terminal'
  const select = (view: SessionView) => {
    if (view === 'changes') {
      handlePanelTap('sourceControl')
      return
    }
    // A docked Changes closes again when its tab's own view is picked.
    if (canDockPanel && activePanel === 'sourceControl') {
      handlePanelTap('sourceControl')
    }
    if (terminal && (view === 'chat') !== chatShown) {
      toggleTabChatView(tab.id)
    }
  }
  return (
    <View style={styles.row}>
      <MobileSegmentedControl
        segments={segments}
        selected={selected}
        onSelect={select}
        testIDPrefix="session-view-"
        fill
        tabs
      />
    </View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  row: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm }
}))
