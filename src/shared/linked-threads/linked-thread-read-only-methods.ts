/** A socket that declares this at authentication is pinned read-only by the host for its whole life. */
export const LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY = 'linked-thread.read-only.v1' as const

/** Streams a read-only viewer may relay to the host that owns the thread. */
export const LINKED_THREAD_RELAYED_STREAM_METHODS: ReadonlySet<string> = new Set([
  'agentSession.subscribe',
  'agentSession.subscribeStatus',
  'nativeChat.subscribe',
  'session.tabs.subscribe',
  'session.tabs.subscribeAll',
  'linkedThread.subscribe'
])

/** One-shot reads a read-only viewer may relay to the host that owns the thread. */
export const LINKED_THREAD_RELAYED_READ_METHODS: ReadonlySet<string> = new Set([
  'agentSession.history',
  'agentSession.item',
  'agentSession.currentRequests',
  'agentSession.conversationOutline',
  'nativeChat.readSession',
  'linkedThread.list',
  'linkedThread.terminalChat',
  'linkedThread.read'
])

/** Everything a read-only caller may invoke; the host refuses any other method. */
export const LINKED_THREAD_READ_ONLY_METHODS: ReadonlySet<string> = new Set([
  ...LINKED_THREAD_RELAYED_STREAM_METHODS,
  ...LINKED_THREAD_RELAYED_READ_METHODS,
  'status.get',
  'agentSession.unsubscribe',
  'nativeChat.unsubscribe'
])
