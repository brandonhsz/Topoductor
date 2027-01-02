import { useMemo, useState } from 'react'
import { homeNewBotComputers, type HomeBots } from '../home/bots/home-bot-rows'
import { HomeNewBotSheet } from '../home/bots/HomeNewBotSheet'
import { HomeTabPane } from '../home/tabs/HomeTabPane'
import { HomeTabBackContext } from '../home/tabs/MobileHomeTabHeader'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { MadrigueraJournalPane } from './MadrigueraJournalPane'
import { MadrigueraSettingsPane } from './MadrigueraSettingsPane'
import { MadrigueraSetupPane } from './MadrigueraSetupPane'
import { MadrigueraTodayPane } from './MadrigueraTodayPane'
import { useMadrigueraClient } from './madriguera-assistant'
import type { MadrigueraHomeTabs } from './use-madriguera-home-tabs'
import { spacing } from '../theme/mobile-theme'
import { setMadrigueraBotKey } from './madriguera-preferences'
import { finishMadrigueraSetup, madrigueraSeed } from './madriguera-setup'
import { useMadrigueraReads } from './use-madriguera-reads'

/** Home in Madriguera mode: its panes over one assistant, or the setup when there is none. */
export function MadrigueraHome(props: {
  home: MadrigueraHomeTabs
  bots: HomeBots
  /** Each paired computer's connection, by its id. */
  hostStates: Readonly<Record<string, string | undefined>>
  clientOf: (pairedHostId: string) => RpcClient | null
  active: boolean
  onPairDesktop: () => void
}) {
  const t = useMobileTranslation()
  const { home } = props
  const { row, all } = home.assistant
  const { tab } = home
  const bottomInset = spacing.xl
  const [setupOn, setSetupOn] = useState<string | null>(null)
  const [settingUpElsewhere, setSettingUpElsewhere] = useState(false)
  // Another tab leaves the setup for another computer.
  const [setupTab, setSetupTab] = useState(tab)
  if (setupTab !== tab) {
    setSetupTab(tab)
    setSettingUpElsewhere(false)
  }
  const live = row !== null && !row.offline && props.hostStates[row.pairedHostId] === 'connected'
  const client = useMadrigueraClient(live ? row : null, props.clientOf)
  const reads = useMadrigueraReads(client, row?.bot.id ?? null, props.active && live)
  const computers = useMemo(() => homeNewBotComputers(props.bots, t), [props.bots, t])
  const seed = useMemo(() => madrigueraSeed(t), [t])
  const elsewhere = computers.filter(
    (computer) => !all.some((entry) => entry.computerKey === computer.id)
  )

  const setup = (
    <HomeNewBotSheet
      visible={setupOn !== null}
      bots={props.bots}
      clientOf={props.clientOf}
      computerId={setupOn ?? undefined}
      {...(seed ? { seed } : {})}
      afterCreate={async (bot, created) => {
        // The new one is the one Home shows, whatever was picked before.
        setMadrigueraBotKey(bot.id)
        setSettingUpElsewhere(false)
        await finishMadrigueraSetup(bot, created)
      }}
      onClose={() => setSetupOn(null)}
    />
  )

  if (row === null || settingUpElsewhere) {
    return (
      <HomeTabPane visible spinnerActive={props.active}>
        <HomeTabBackContext value={row === null ? null : () => setSettingUpElsewhere(false)}>
          <MadrigueraSetupPane
            computers={row === null ? computers : elsewhere}
            bottomInset={bottomInset}
            onPick={setSetupOn}
            onPairDesktop={props.onPairDesktop}
          />
        </HomeTabBackContext>
        {setup}
      </HomeTabPane>
    )
  }
  return (
    <>
      <HomeTabPane visible={tab !== 'journal' && tab !== 'settings'} spinnerActive={props.active}>
        <MadrigueraTodayPane
          row={row}
          reads={reads}
          live={live}
          active={props.active}
          bottomInset={bottomInset}
          onOpenChat={() => home.openChat(row)}
          onOpenItem={(item) => home.openItem(row, item)}
        />
      </HomeTabPane>
      <HomeTabPane visible={tab === 'journal'} spinnerActive={props.active}>
        <MadrigueraJournalPane
          reads={reads}
          active={props.active && tab === 'journal'}
          bottomInset={bottomInset}
          onOpenItem={(item) => home.openItem(row, item)}
        />
      </HomeTabPane>
      <HomeTabPane visible={tab === 'settings'} spinnerActive={props.active}>
        <MadrigueraSettingsPane
          row={row}
          all={all}
          client={client}
          reads={reads}
          active={props.active && tab === 'settings'}
          bottomInset={bottomInset}
          onSetUpElsewhere={() => setSettingUpElsewhere(true)}
          onOpenChat={() => home.openChat(row)}
        />
      </HomeTabPane>
      {setup}
    </>
  )
}
