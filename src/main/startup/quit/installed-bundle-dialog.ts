import type { MessageBoxOptions } from 'electron'
import { translateMain } from '../../i18n/main-i18n'

export function installedBundleDialog(detail: string): MessageBoxOptions {
  return {
    type: 'info',
    buttons: [
      translateMain('installedBundleReplaced.restart', 'Restart Topo'),
      translateMain('installedBundleReplaced.later', 'Later')
    ],
    defaultId: 0,
    cancelId: 1,
    title: translateMain('installedBundleReplaced.title', 'Topo was updated on disk'),
    message: translateMain(
      'installedBundleReplaced.message',
      'Topo was updated on this computer while it was running.'
    ),
    detail
  }
}
