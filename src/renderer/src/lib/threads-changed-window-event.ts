import { hostWindowEvent } from './host-window-event'

/** What a host keeps of its threads changed: a phone or another computer chose something, or one closed. */
const threadsChanged = hostWindowEvent('topo:threads-changed')

export const emitThreadsChangedWindowEvent = threadsChanged.emit
export const onThreadsChanged = threadsChanged.on
