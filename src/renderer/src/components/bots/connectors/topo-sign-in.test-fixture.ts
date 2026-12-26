// This window's Topo account, signed in or out, for tests and screenshots of what waits on sign-in.
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { TopoProfileAuthStatus } from '../../../../../shared/topo-profiles/topo-profiles'
import type { NativeChatBotKickoffView } from '../../native-chat/native-chat-bot-kickoff-view'

export const TOPO_CONNECTED: TopoProfileAuthStatus = {
  activeProfileId: 'p1',
  configured: true,
  state: 'connected',
  persistence: 'encrypted'
}
export const TOPO_SIGNED_OUT: TopoProfileAuthStatus = { ...TOPO_CONNECTED, state: 'local' }

/** Sign in as the browser would finish it: `before` runs, then the window is signed in. */
export function topoSignIn(before?: () => unknown): AppState['connectCurrentTopoProfile'] {
  return async () => {
    await before?.()
    useAppStore.setState({ topoProfileAuthStatus: TOPO_CONNECTED })
    return { status: 'connected', auth: TOPO_CONNECTED, activeProfileId: 'p1', profiles: [] }
  }
}

/** A bot chat that takes every send. */
export function chatTakingSends(
  send: (text: string) => Promise<boolean>
): NativeChatBotKickoffView {
  return {
    live: false,
    send,
    sendBlockedReason: () => undefined,
    bot: null,
    sessionId: 'chat-1',
    firstScreen: null,
    firstKickoffId: null
  }
}
