import type { NativeChatTopoStopSay } from '../../../../../../src/shared/native-chat/transcript/continuation/native-chat-topo-stop-words'
import type { Translate } from '../../../../i18n/mobile-i18n'

export function nativeChatTopoStopSay(t: Translate): NativeChatTopoStopSay {
  return (id, machine) => {
    const copy = {
      update: () =>
        t(
          'chat.topoStop.update',
          'The app on {{machine}} restarted for an update while this response was in progress.',
          { machine }
        ),
      quit: () =>
        t(
          'chat.topoStop.quit',
          'The app on {{machine}} was closed while this response was in progress.',
          { machine }
        ),
      crash: () =>
        t(
          'chat.topoStop.crash',
          'The app on {{machine}} restarted while this response was in progress.',
          { machine }
        ),
      reboot: () =>
        t('chat.topoStop.reboot', '{{machine}} restarted while this response was in progress.', {
          machine
        }),
      rebootUnnamed: () =>
        t(
          'chat.topoStop.rebootUnnamed',
          'The remote server restarted while this response was in progress.'
        ),
      remote: () =>
        t(
          'chat.topoStop.remote',
          'The app on {{machine}} stopped while this response was in progress.',
          { machine }
        ),
      canContinue: () => t('chat.topoStop.canContinue', 'You can continue in this conversation.'),
      unnamedServer: () => t('chat.topoStop.unnamedServer', 'the remote server')
    }
    return copy[id]()
  }
}
