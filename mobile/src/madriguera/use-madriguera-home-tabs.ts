import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { BackHandler } from 'react-native'
import type { HostBot } from '../bots/core/host-bots-read'
import type { BotHomePlace } from '../bots/chats/use-open-bot-home'
import type { HomeBots } from '../home/bots/home-bot-rows'
import type { HomeBarTabId, HomeTabId, MadrigueraTabId } from '../home/tabs/home-tabs'
import { MADRIGUERA_TABS } from '../home/tabs/home-tabs'
import { useMadrigueraAssistant, type MadrigueraRow } from './madriguera-assistant'
import { useHomeMode } from './madriguera-preferences'

function isMadrigueraTab(tab: HomeBarTabId): tab is MadrigueraTabId {
  return MADRIGUERA_TABS.some((entry) => entry === tab)
}

/** Home's Madriguera mode: its assistant, its shown tab, and what the shared tab bar does in it.
 *  Android Back returns to Hoy before it leaves the app. */
export function useMadrigueraHomeTabs(props: {
  bots: HomeBots
  /** Shows one of the coding tool's tabs. */
  selectTab: (tab: HomeTabId) => void
  /** Opens a bot row as Home does, saying so when its computer is away. */
  openBot: (row: MadrigueraRow) => Promise<void>
  openBotHome: (place: BotHomePlace, bot: HostBot, options: { item: number }) => void
}) {
  const mode = useHomeMode()
  const assistant = useMadrigueraAssistant(props.bots)
  const [tab, setTab] = useState<MadrigueraTabId>('today')
  useFocusEffect(
    useCallback(() => {
      if (mode !== 'madriguera' || tab === 'today') {
        return undefined
      }
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        setTab('today')
        return true
      })
      return () => subscription.remove()
    }, [mode, tab])
  )
  const { selectTab, openBot, openBotHome } = props
  const selectBarTab = (next: HomeBarTabId) => {
    if (!isMadrigueraTab(next)) {
      selectTab(next)
    } else if (next !== 'chat') {
      setTab(next)
    } else if (assistant.row) {
      void openBot(assistant.row)
    }
  }
  const openItem = (row: MadrigueraRow, item: number) =>
    row.offline ? void openBot(row) : openBotHome(row, row.bot, { item })
  return {
    on: mode === 'madriguera',
    tab,
    assistant,
    selectBarTab,
    openItem,
    openChat: (row: MadrigueraRow) => void openBot(row)
  }
}

export type MadrigueraHomeTabs = ReturnType<typeof useMadrigueraHomeTabs>
