import type { AgentSessionTopoStopCause } from '../../../agent-session/lifecycle/stopping/agent-session-topo-stop'
import { joinSentences } from '../../../text/sentence-joining'

/** English pieces; desktop translates each with the same fallback, the phone keeps English. */
export const NATIVE_CHAT_TOPO_STOP_COPY = {
  update: 'The app on {{machine}} restarted for an update while this response was in progress.',
  quit: 'The app on {{machine}} was closed while this response was in progress.',
  crash: 'The app on {{machine}} restarted while this response was in progress.',
  reboot: '{{machine}} restarted while this response was in progress.',
  rebootUnnamed: 'The remote server restarted while this response was in progress.',
  // A remote graceful stop is a server stop or a shared desktop's quit; "stopped" is true of both.
  remote: 'The app on {{machine}} stopped while this response was in progress.',
  canContinue: 'You can continue in this conversation.',
  unnamedServer: 'the remote server'
} as const

export type NativeChatTopoStopCopyId = keyof typeof NATIVE_CHAT_TOPO_STOP_COPY
export type NativeChatTopoStopSay = (id: NativeChatTopoStopCopyId, machine?: string) => string

export const sayNativeChatTopoStopEnglish: NativeChatTopoStopSay = (id, machine) =>
  machine === undefined
    ? NATIVE_CHAT_TOPO_STOP_COPY[id]
    : NATIVE_CHAT_TOPO_STOP_COPY[id].replace('{{machine}}', () => machine)

/** Base wording on host continuation support so the sentence stays stable as the button changes. */
export function nativeChatTopoStopRowText(
  cause: AgentSessionTopoStopCause,
  machine: string,
  options: { continueAvailable: boolean; remoteHost: boolean },
  say: NativeChatTopoStopSay = sayNativeChatTopoStopEnglish
): string {
  // Shown only beside Continue; a move says elsewhere why the reply stopped.
  if (cause === 'move') {
    return say('canContinue')
  }
  // The unnamed server's words fit after "The app on", not at a sentence's start.
  const unnamedReboot = cause === 'reboot' && machine === say('unnamedServer')
  const stopped = unnamedReboot
    ? say('rebootUnnamed')
    : say(cause === 'quit' && options.remoteHost ? 'remote' : cause, machine)
  return options.continueAvailable ? stopped : joinSentences([stopped, say('canContinue')])
}
