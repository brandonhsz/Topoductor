import { useSyncExternalStore } from 'react'
import { useShallow } from '@/store/shallow'

// Chats this window opened by itself in an empty workspace, until a person first uses one.
const untouched = new Set<string>()
const used = new Set<string>()
const reported = new Set<string>()
const listeners = new Set<() => void>()
let channel: BroadcastChannel | null = null

function openChannel(): BroadcastChannel | null {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('topo-opened-chat-used')
    channel.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
      if (typeof data === 'string') {
        markTopoOpenedChatUsed(data)
      }
    })
  }
  return channel
}

export function recordTopoOpenedChat(sessionId: string): void {
  openChannel()
  untouched.add(sessionId)
}

export function isUntouchedTopoOpenedChat(sessionId: string): boolean {
  return untouched.has(sessionId)
}

/** For a use that no draft or host status carries to the window that opened the chat. */
export function reportTopoOpenedChatUsed(sessionId: string | null): void {
  if (sessionId && !reported.has(sessionId)) {
    reported.add(sessionId)
    markTopoOpenedChatUsed(sessionId)
    openChannel()?.postMessage(sessionId)
  }
}

/** A draft, attachment, message or picked option makes a chat the person's own for good, even if it is
 *  taken back. Also takes a chat that an earlier run or another window opened. */
export function markTopoOpenedChatUsed(sessionId: string): void {
  untouched.delete(sessionId)
  if (!used.has(sessionId)) {
    used.add(sessionId)
    listeners.forEach((listener) => listener())
  }
}

function subscribe(listener: () => void): () => void {
  openChannel()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Which of `chats` were used; a use of any other chat does not re-render the reader. */
export function useUsedTopoOpenedChats(chats: ReadonlyMap<string, unknown>): ReadonlySet<string> {
  const select = useShallow(
    (all: ReadonlySet<string>) => new Set([...chats.keys()].filter((chat) => all.has(chat)))
  )
  return useSyncExternalStore(subscribe, () => select(used))
}
