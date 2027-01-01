// Madriguera's tab glyphs, drawn like Home's: outline when idle, solid when active.
import Svg, { Circle, Path } from 'react-native-svg'
import type { HomeTabIconProps } from '../home/tabs/home-tab-icons'
import type { MadrigueraTabId } from '../home/tabs/home-tabs'

const OUTLINE = {
  fill: 'none',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round'
} as const

const SUN_RAYS =
  'M12 2.25v1.5m0 16.5v1.5m9.75-9.75h-1.5m-16.5 0h-1.5m16.4-6.9-1.06 1.06M6.16 17.84 5.1 18.9m13.8 0-1.06-1.06M6.16 6.16 5.1 5.1'

// The day ahead: a sun.
function TodayIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...OUTLINE} stroke={color} d={SUN_RAYS} />
      <Circle
        cx={12}
        cy={12}
        r={4}
        fill={active ? color : 'none'}
        stroke={color}
        strokeWidth={1.5}
      />
    </Svg>
  )
}

// One ongoing conversation: a speech bubble.
function ChatIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        {...OUTLINE}
        fill={active ? color : 'none'}
        stroke={color}
        d="M2.25 12.76c0 1.6 1.12 2.99 2.7 3.23 1.09.16 2.19.28 3.3.37v3.89l3.67-3.67c.25-.25.58-.39.93-.4a48.4 48.4 0 0 0 5.2-.43c1.58-.23 2.7-1.62 2.7-3.22V6.74c0-1.6-1.12-2.99-2.7-3.22A48.4 48.4 0 0 0 12 3c-2.39 0-4.73.17-7.02.5-1.58.23-2.7 1.62-2.7 3.23v6.03Z"
      />
    </Svg>
  )
}

// What it did and plans: a checked list.
function JournalIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        {...OUTLINE}
        stroke={color}
        strokeWidth={active ? 2 : 1.5}
        d="M3.75 6.75 5.25 8.25 7.5 5.25M3.75 12.75l1.5 1.5 2.25-3M3.75 18.75l1.5 1.5 2.25-3M10.5 6.75h9.75M10.5 12.75h9.75M10.5 18.75h9.75"
      />
    </Svg>
  )
}

// Its rhythm and connections: two sliders.
function SettingsIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path {...OUTLINE} stroke={color} d="M3.75 7.5H6m4.5 0h9.75M3.75 16.5h9.75m4.5 0h2.25" />
      <Circle
        cx={8.25}
        cy={7.5}
        r={2.25}
        fill={active ? color : 'none'}
        stroke={color}
        strokeWidth={1.5}
      />
      <Circle
        cx={15.75}
        cy={16.5}
        r={2.25}
        fill={active ? color : 'none'}
        stroke={color}
        strokeWidth={1.5}
      />
    </Svg>
  )
}

export const MADRIGUERA_TAB_ICONS: Record<
  MadrigueraTabId,
  (props: HomeTabIconProps) => React.JSX.Element
> = {
  today: TodayIcon,
  chat: ChatIcon,
  journal: JournalIcon,
  settings: SettingsIcon
}
