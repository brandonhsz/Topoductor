import { useMemo, useState } from 'react'
import { homeNewBotComputers, type HomeBots } from '../home/bots/home-bot-rows'
import { HomeNewBotSheet } from '../home/bots/HomeNewBotSheet'
import { HomeTabPane } from '../home/tabs/HomeTabPane'
import { HomeTabBackContext } from '../home/tabs/MobileHomeTabHeader'
import type { MadrigueraTabId } from '../home/tabs/home-tabs'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { MadrigueraJournalPane } from './MadrigueraJournalPane'
import { MadrigueraSettingsPane } from './MadrigueraSettingsPane'
import { MadrigueraSetupPane } from './MadrigueraSetupPane'
import { MadrigueraTodayPane } from './MadrigueraTodayPane'
import { madrigueraClient, type MadrigueraRow } from './madriguera-assistant'
import { setMadrigueraBotKey } from './madriguera-preferences'
import { finishMadrigueraSetup, madrigueraSeed } from './madriguera-setup'
import { useMadrigueraReads } from './use-madriguera-reads'

/** Home in Madriguera mode: its panes over one assistant, or the setup when there is none. */
export function MadrigueraHome(props: {
  tab: MadrigueraTabId
  row: MadrigueraRow | null
  all: readonly MadrigueraRow[]
  bots: HomeBots
  /** Whether each paired computer answers, by its id. */
  connected: (pairedHostId: string) => boolean
  clientOf: (pairedHostId: string) => RpcClient | null
  active: boolean
  bottomInset: number
  onOpenChat: (row: MadrigueraRow) => void
  onOpenItem: (row: MadrigueraRow, item: number) => void
  onPairDesktop: () => void
}) {
  const t = useMobileTranslation()
  const { row } = props
  const [setupOn, setSetupOn] = useState<string | null>(null)
  const [settingUpElsewhere, setSettingUpElsewhere] = useState(false)
  // Another tab leaves the setup for another computer.
  const [setupTab, setSetupTab] = useState(props.tab)
  if (setupTab !== props.tab) {
    setSetupTab(props.tab)
    setSettingUpElsewhere(false)
  }
  const live = row !== null && !row.offline && props.connected(row.pairedHostId)
  const client = row && live ? madrigueraClient(row, props.clientOf) : null
  const reads = useMadrigueraReads(client, row?.bot.id ?? null, props.active && live)
  const computers = useMemo(() => homeNewBotComputers(props.bots, t), [props.bots, t])
  const seed = useMemo(() => madrigueraSeed(t), [t])
  const elsewhere = computers.filter(
    (computer) => !props.all.some((entry) => entry.computerKey === computer.id)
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
        setMadrigueraBotKey('')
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
            bottomInset={props.bottomInset}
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
      <HomeTabPane
        visible={props.tab !== 'journal' && props.tab !== 'settings'}
        spinnerActive={props.active}
      >
        <MadrigueraTodayPane
          row={row}
          reads={reads}
          live={live}
          active={props.active}
          bottomInset={props.bottomInset}
          onOpenChat={() => props.onOpenChat(row)}
          onOpenItem={(item) => props.onOpenItem(row, item)}
        />
      </HomeTabPane>
      <HomeTabPane visible={props.tab === 'journal'} spinnerActive={props.active}>
        <MadrigueraJournalPane
          reads={reads}
          active={props.active && props.tab === 'journal'}
          bottomInset={props.bottomInset}
          onOpenItem={(item) => props.onOpenItem(row, item)}
        />
      </HomeTabPane>
      <HomeTabPane visible={props.tab === 'settings'} spinnerActive={props.active}>
        <MadrigueraSettingsPane
          row={row}
          all={props.all}
          client={client}
          reads={reads}
          active={props.active && props.tab === 'settings'}
          bottomInset={props.bottomInset}
          onSetUpElsewhere={() => setSettingUpElsewhere(true)}
          onOpenChat={() => props.onOpenChat(row)}
        />
      </HomeTabPane>
      {setup}
    </>
  )
}
