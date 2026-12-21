import { useTranslate } from '@/i18n/use-translate'
import type { BotMirrorHostView } from '../../../../../shared/bot-mirror/bot-mirror-contract'

export type HostRow = {
  machineId: string
  label: string
  kind: 'desktop' | 'server' | 'mobile'
  platform: string
  /** The computer the bot was made on, which always keeps it. */
  own: boolean
  mirror: BotMirrorHostView | null
}

/** The platform, and what the bot can do there that others can't. */
function usePlatformText(platform: string): string {
  const t = useTranslate()
  if (platform === 'darwin') {
    return t('bots.mirror.platformMac', 'macOS · builds for iOS')
  }
  if (platform === 'win32') {
    return 'Windows'
  }
  return platform === 'linux' ? 'Linux' : platform
}

export function useHostRowDetail(row: HostRow): string {
  const t = useTranslate()
  const platform = usePlatformText(row.platform)
  const host = row.mirror
  if (!host) {
    return platform
  }
  const status = host.holder
    ? t('bots.mirror.hasTurn', 'Has the turn')
    : host.ready
      ? t('bots.mirror.backupReady', 'Backup, ready to take over')
      : host.online === false
        ? t('bots.mirror.backupOff', 'Backup, turned off')
        : t('bots.mirror.backupCopying', 'Backup, copying…')
  return `${platform} · ${status}`
}
