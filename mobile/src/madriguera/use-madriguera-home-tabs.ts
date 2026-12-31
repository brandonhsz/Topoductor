import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { BackHandler } from 'react-native'
import type { HomeBarTabId, MadrigueraTabId } from '../home/tabs/home-tabs'
import { MADRIGUERA_TABS } from '../home/tabs/home-tabs'
import type { HomeMode } from './madriguera-preferences'

export function isMadrigueraTab(tab: HomeBarTabId): tab is MadrigueraTabId {
  return MADRIGUERA_TABS.some((entry) => entry === tab)
}

/** Madriguera's shown tab; Android Back returns to Hoy before it leaves the app. */
export function useMadrigueraHomeTabs(mode: HomeMode) {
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
  return { tab, setTab }
}
