// The bot settings' Notifications group and the compact switch its rows share.
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { useBotAccess } from '@/lib/bots/use-bot-member-limit'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import type { Bot } from '../../../../../shared/bot-types'
import { botNotificationOn } from '../../../../../shared/bots/bot-worker-notice'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useBotNotificationToggles } from '../../settings/bots/use-bot-notification-toggles'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

export function BotSettingsSwitch(props: React.ComponentProps<typeof Switch>): React.JSX.Element {
  // Extend the pointer target into the row padding around the compact track.
  return <Switch {...props} size="compact" className="after:absolute after:-inset-2" />
}

export function NotificationsGroup({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const notificationsMuted = useAppStoreKey(
    'notificationsMutedByWorktree',
    (notificationsMutedByWorktree) => notificationsMutedByWorktree?.[workspaceId] === true
  )
  // What the owner is told about; a teammate mutes the bot for themselves.
  const listed = useBotNotificationToggles(bot)
  const toggles = useBotAccess(bot) === 'owner' ? listed : []
  const toggleWorktreeNotificationsMuted = appStoreActions.toggleWorktreeNotificationsMuted
  const muteLabel = t('settings.bots.muteNotifications', 'Mute notifications')
  return (
    <SettingsInsetGroup title={t('settings.bots.notifications', 'Notifications')}>
      <SettingsInsetRow
        title={muteLabel}
        detail={t(
          'settings.bots.muteNotificationsDescription',
          'Stop sending system notifications. Unread indicators still appear.'
        )}
        wrapDetail
        end={
          <BotSettingsSwitch
            checked={notificationsMuted}
            aria-label={muteLabel}
            onCheckedChange={() => toggleWorktreeNotificationsMuted(workspaceId)}
          />
        }
      />
      {toggles.map((toggle) => (
        <SettingsInsetRow
          key={toggle.key}
          title={toggle.label}
          end={
            <BotSettingsSwitch
              checked={botNotificationOn(bot.notifications, toggle.key)}
              aria-label={toggle.label}
              onCheckedChange={() =>
                void update({
                  notifications: {
                    ...bot.notifications,
                    [toggle.key]: !botNotificationOn(bot.notifications, toggle.key)
                  }
                })
              }
            />
          }
        />
      ))}
    </SettingsInsetGroup>
  )
}
