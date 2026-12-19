// Bottom tab bar glyphs only: outline when idle, solid when active. Row avatars keep their own icons.
import Svg, { Circle, Ellipse, Path } from 'react-native-svg'
import type { HomeTabId } from './home-tabs'

export type HomeTabIconProps = { size: number; color: string; active: boolean }

const OUTLINE = {
  fill: 'none',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round'
} as const

const TRAY =
  'M2.25 13.838V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18v-4.162c0-.224-.034-.447-.1-.661L19.24 5.338a2.25 2.25 0 0 0-2.15-1.588H6.911a2.25 2.25 0 0 0-2.15 1.588L2.35 13.177a2.25 2.25 0 0 0-.1.661Z'
const TRAY_NOTCH =
  'M2.25 13.5h3.86a2.25 2.25 0 0 1 2.012 1.244l.256.512a2.25 2.25 0 0 0 2.013 1.244h3.218a2.25 2.25 0 0 0 2.013-1.244l.256-.512a2.25 2.25 0 0 1 2.013-1.244h3.859'

// Why solid only below the notch: a fully filled tray reads as a blob at 24 pt.
function FeedIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {active ? (
        <Path
          fill={color}
          d={`${TRAY_NOTCH}V18a2.25 2.25 0 0 1-2.25 2.25h-15A2.25 2.25 0 0 1 2.25 18Z`}
        />
      ) : (
        <Path {...OUTLINE} stroke={color} d={TRAY_NOTCH} />
      )}
      <Path {...OUTLINE} stroke={color} d={TRAY} />
    </Svg>
  )
}

// Why one evenodd path for the solid face: the eyes cut out without a mask id per instance.
const BOT_FACE = 'M40 128a88 88 0 1 0 176 0a88 88 0 1 0-176 0Z'
const BOT_EYES =
  'M83 122a11 15 0 1 0 22 0a11 15 0 1 0-22 0ZM151 122a11 15 0 1 0 22 0a11 15 0 1 0-22 0Z'

function BotsIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256">
      {active ? (
        <Path fill={color} fillRule="evenodd" d={BOT_FACE + BOT_EYES} />
      ) : (
        <>
          <Path d={BOT_FACE} fill="none" stroke={color} strokeWidth={16} />
          <Ellipse cx={94} cy={122} rx={11} ry={15} fill={color} />
          <Ellipse cx={162} cy={122} rx={11} ry={15} fill={color} />
        </>
      )}
    </Svg>
  )
}

function SessionsIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {active ? (
        <Path
          fill={color}
          d="M4.848 2.771A49.144 49.144 0 0 1 12 2.25c2.43 0 4.817.178 7.152.52 1.978.292 3.348 2.024 3.348 3.97v6.02c0 1.946-1.37 3.678-3.348 3.97a48.901 48.901 0 0 1-3.476.383.39.39 0 0 0-.297.17l-2.755 4.133a.75.75 0 0 1-1.248 0l-2.755-4.133a.39.39 0 0 0-.297-.17 48.9 48.9 0 0 1-3.476-.384c-1.978-.29-3.348-2.024-3.348-3.97V6.741c0-1.946 1.37-3.68 3.348-3.97Z"
        />
      ) : (
        <Path
          {...OUTLINE}
          stroke={color}
          d="M2.25 12.76c0 1.6 1.123 2.994 2.707 3.227 1.068.157 2.148.279 3.238.364.466.037.893.281 1.153.671L12 21l2.652-3.978c.26-.39.687-.634 1.153-.67 1.09-.086 2.17-.208 3.238-.365 1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z"
        />
      )}
    </Svg>
  )
}

// Workflows' graph: a start node feeding two steps, the desktop rail's flow glyph.
function WorkflowsIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        {...OUTLINE}
        stroke={color}
        d="M7.5 8.25v1.5a3 3 0 0 0 3 3h3a3 3 0 0 1 3 3v.75M7.5 8.25V15.75"
      />
      {[
        [7.5, 5.25],
        [7.5, 18.75],
        [16.5, 18.75]
      ].map(([cx, cy]) => (
        <Circle
          key={`${cx}-${cy}`}
          cx={cx}
          cy={cy}
          r={2.25}
          fill={active ? color : 'none'}
          stroke={color}
          strokeWidth={1.5}
        />
      ))}
    </Svg>
  )
}

function MoreIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {[5.25, 12, 18.75].map((cx) => (
        <Circle key={cx} cx={cx} cy={12} r={active ? 2 : 1.6} fill={color} />
      ))}
    </Svg>
  )
}

export const HOME_TAB_ICONS: Record<HomeTabId, (props: HomeTabIconProps) => React.JSX.Element> = {
  activity: FeedIcon,
  workspaces: AgentsIcon,
  bots: BotsIcon,
  workflows: WorkflowsIcon,
  more: MoreIcon
}
