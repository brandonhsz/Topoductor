import { Easing } from 'react-native-reanimated'
import { EASE_OUT } from '../../components/motion/sheet-motion-values'
import type { HomeDestinationId } from './home-tab-order'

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

/** Feed always leads the bar; the rest take the order the owner picked. */
export type HomeBarItemId = 'feed' | HomeDestinationId

/** M0's strong ease-out, as Reanimated's easing. */
export const HOME_EASE_OUT = Easing.bezier(...EASE_OUT)
