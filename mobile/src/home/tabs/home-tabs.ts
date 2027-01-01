import { Easing } from 'react-native-reanimated'
import { EASE_OUT } from '../../components/motion/sheet-motion-values'

/** The desktop App Rail on the phone: Activity, Workspaces, Topos, Workflows and More. */
export type HomeTabId = 'activity' | 'workspaces' | 'bots' | 'workflows' | 'more'

export const HOME_TABS: readonly HomeTabId[] = [
  'activity',
  'workspaces',
  'bots',
  'workflows',
  'more'
]

/** Madriguera's tabs: Chat opens the assistant's Home Chat rather than a pane. */
export type MadrigueraTabId = 'today' | 'chat' | 'journal' | 'settings'

export const MADRIGUERA_TABS: readonly MadrigueraTabId[] = ['today', 'chat', 'journal', 'settings']

/** Any tab the bar shows, in either Home mode. */
export type HomeBarTabId = HomeTabId | MadrigueraTabId

/** The desktop sections More opens in its place, each with a back to the list. */
export type HomeMoreSectionId =
  | 'usage'
  | 'automations'
  | 'brain'
  | 'skills'
  | 'plugins'
  | 'artifacts'

/** The app's strong ease-out, as Reanimated's easing. */
export const HOME_EASE_OUT = Easing.bezier(...EASE_OUT)
