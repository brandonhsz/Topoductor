import { useState } from 'react'
import { Animated as ScrollAnimated, View } from 'react-native'
import { botActionChoice } from '../../../src/shared/bots/bot-action-rules'
import { automationSetEnabled } from '../bots/automations/bot-automation-operations'
import { botUpdate } from '../bots/core/bot-sheet-operations'
import { ListRow } from '../components/list/ListRow'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { TransientToast, useTransientToast } from '../components/feedback/TransientToast'
import { useNow } from '../hooks/use-now'
import { intlLocaleFor } from '../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { homeSectionStylesSheet } from '../home/more/home-section-styles'
import { MobileHomeTabHeader, useMobileHomeTabTitle } from '../home/tabs/MobileHomeTabHeader'
import { SettingsSection } from '../settings/settings-screen-frame'
import { useThemedStyles } from '../theme/themed-styles'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { setMadrigueraBotKey } from './madriguera-preferences'
import type { MadrigueraRow } from './madriguera-assistant'
import { scheduleTitle } from './madriguera-timeline'
import { madrigueraWhen } from './madriguera-words'
import type { MadrigueraReads } from './use-madriguera-reads'

/** Ajustes: which computer it lives on, its rhythm, what it asks before doing, and the rest of its settings. */
export function MadrigueraSettingsPane(props: {
  row: MadrigueraRow
  all: readonly MadrigueraRow[]
  client: RpcClient | null
  reads: MadrigueraReads
  active: boolean
  bottomInset: number
  onSetUpElsewhere: () => void
  onOpenChat: () => void
}) {
  const t = useMobileTranslation()
  const sectionStyles = useThemedStyles(homeSectionStylesSheet)
  const tabTitle = useMobileHomeTabTitle()
  const toast = useTransientToast()
  const now = useNow(60_000, props.active)
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const { row, client, reads } = props
  // Writes shown before the host's next read confirms them.
  const [enabled, setEnabled] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [asksBeforeSending, setAsksBeforeSending] = useState<boolean | null>(null)
  const sendHeld = asksBeforeSending ?? botActionChoice(row.bot.actionRules, 'send') !== 'allow'
  const failed = (error: unknown) =>
    toast.showToast(
      error instanceof Error ? error.message : t('madriguera.settings.saveFailed', 'Couldn’t save')
    )

  const setSchedule = async (id: string, next: boolean) => {
    if (!client) {
      return
    }
    setEnabled((previous) => new Map(previous).set(id, next))
    try {
      automationSetEnabled.interpret(
        await automationSetEnabled.request(
          client,
          { id, updates: { enabled: next } },
          { failWhenDisconnected: true }
        )
      )
      reads.refresh()
    } catch (error) {
      setEnabled((previous) => new Map(previous).set(id, !next))
      failed(error)
    }
  }

  const setSendHeld = async (next: boolean) => {
    if (!client) {
      return
    }
    setAsksBeforeSending(next)
    try {
      botUpdate.interpret(
        await botUpdate.request(
          client,
          { botId: row.bot.id, updates: { actionRules: { send: next ? 'ask' : 'allow' } } },
          { failWhenDisconnected: true }
        )
      )
    } catch (error) {
      setAsksBeforeSending(!next)
      failed(error)
    }
  }

  const schedules = reads.activity?.automations ?? []
  return (
    <>
      <MobileHomeTabHeader title={t('madriguera.tabs.settings', 'Settings')} tabTitle={tabTitle} />
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={{ paddingBottom: props.bottomInset }}
      >
        <View style={sectionStyles.content}>
          <SettingsSection
            first
            title={t('madriguera.settings.where', 'Where it lives')}
            footer={t(
              'madriguera.settings.whereNote',
              'Madriguera runs on your computer, never in the cloud. While that computer is off or asleep, it can’t check anything.'
            )}
            radioGroup
          >
            {props.all.map((entry) => (
              <ListRow
                key={entry.key}
                title={entry.hostLabel}
                subtitle={
                  entry.offline ? t('madriguera.settings.away', 'Not answering') : undefined
                }
                checked={entry.key === row.key}
                accessibilityRole="radio"
                onPress={() => setMadrigueraBotKey(entry.key)}
              />
            ))}
            <ListRow
              key="elsewhere"
              title={t('madriguera.settings.elsewhere', 'Set up on another computer')}
              accent
              onPress={props.onSetUpElsewhere}
            />
          </SettingsSection>
          <SettingsSection
            title={t('madriguera.settings.rhythm', 'Rhythm')}
            footer={t(
              'madriguera.settings.rhythmNote',
              'Between checks it only writes when something needs you; the rest waits for the morning brief.'
            )}
          >
            {schedules.length === 0 ? (
              <ListRow
                key="none"
                title={
                  reads.activity === null
                    ? t('madriguera.settings.reading', 'Reading its schedules…')
                    : t('madriguera.settings.noSchedules', 'No schedules')
                }
              />
            ) : (
              schedules.map(({ key, automation }) => {
                const on = enabled.get(automation.id) ?? automation.enabled
                return (
                  <ListRow
                    key={key}
                    title={scheduleTitle(automation.name)}
                    subtitle={
                      on
                        ? t('madriguera.settings.next', 'Next {{when}}', {
                            when: madrigueraWhen(automation.nextRunAt, t, intlLocale, now)
                          })
                        : t('madriguera.settings.off', 'Off')
                    }
                    accessory={
                      <MobileSwitch
                        value={on}
                        disabled={!client}
                        accessibilityLabel={scheduleTitle(automation.name)}
                        onValueChange={(next) => void setSchedule(automation.id, next)}
                      />
                    }
                  />
                )
              })
            )}
          </SettingsSection>
          <SettingsSection
            title={t('madriguera.settings.askFirst', 'Ask me first')}
            footer={t(
              'madriguera.settings.askFirstNote',
              'It drafts on its own; sending email or changing your calendar waits for your ok.'
            )}
          >
            <ListRow
              key="send"
              title={t('madriguera.settings.send', 'Send email and change the calendar')}
              accessory={
                <MobileSwitch
                  value={sendHeld}
                  disabled={!client}
                  accessibilityLabel={t(
                    'madriguera.settings.send',
                    'Send email and change the calendar'
                  )}
                  onValueChange={(next) => void setSendHeld(next)}
                />
              }
            />
          </SettingsSection>
          <SettingsSection>
            <ListRow
              key="more"
              title={t('madriguera.settings.more', 'Connectors, memory and alerts')}
              subtitle={t('madriguera.settings.moreNote', 'In the settings of Madriguera’s chat')}
              navigates
              onPress={props.onOpenChat}
            />
          </SettingsSection>
        </View>
      </ScrollAnimated.ScrollView>
      <TransientToast
        message={toast.message}
        action={toast.action}
        bottomInset={props.bottomInset}
      />
    </>
  )
}
