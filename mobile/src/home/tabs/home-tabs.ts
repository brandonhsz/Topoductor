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
