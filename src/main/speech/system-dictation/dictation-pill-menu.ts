import { clipboard, Menu, type BaseWindow } from 'electron'
import type { SystemDictationMenuRequest } from '../../../shared/speech/dictation/system-dictation-types'
import { translateMain } from '../../i18n/main-i18n'
import { safelyRevealWindow } from '../../window/activation/focus-existing-window'
import { mainWindowWebContents, windowOfSender } from '../../window/app-window-registry'
import { sendToSenderWindow } from '../../window/app-window-routing'

export function popUpDictationPillMenu(
  pill: BaseWindow,
  { lastText, onlyWhileDictating }: { lastText: string; onlyWhileDictating: boolean }
): void {
  Menu.buildFromTemplate([
    {
      label: translateMain('native.dictation.copyLast', 'Copy Last Dictation'),
      enabled: lastText !== '',
      click: () => clipboard.writeText(lastText)
    },
    { type: 'separator' },
    {
      label: translateMain('native.dictation.onlyWhileDictating', 'Show Only While Dictating'),
      type: 'checkbox',
      checked: onlyWhileDictating,
      click: () => askTopo('toggle-pill-visibility')
    },
    {
      label: translateMain('native.dictation.settings', 'Dictation Settings…'),
      click: () => askTopo('open-settings')
    }
  ]).popup({ window: pill })
}

/** Settings belong to the Topo window; main only asks it. */
function askTopo(request: SystemDictationMenuRequest): void {
  const topo = mainWindowWebContents()
  const window = topo && windowOfSender(topo)?.window
  if (!topo || !window) {
    return
  }
  if (request === 'open-settings') {
    safelyRevealWindow(window)
  }
  sendToSenderWindow(topo, 'systemDictation:menuRequest', request)
}
