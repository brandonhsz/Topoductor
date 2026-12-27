// Bottom tab bar glyphs only: outline when idle, solid when active. Row avatars keep their own icons.
import Svg, { Circle, Path } from 'react-native-svg'
import { BOT_EYES_PATH, BOT_FACE_PATH } from '../../../../src/shared/bots/avatars/bot-face-glyph'
import type { HomeTabId } from './home-tabs'

export type HomeTabIconProps = { size: number; color: string; active: boolean }

const OUTLINE = {
  fill: 'none',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round'
} as const

function FeedIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {active ? (
        <Path
          fill={color}
          d="M5.625 3.75a2.625 2.625 0 1 0 0 5.25h12.75a2.625 2.625 0 0 0 0-5.25H5.625ZM3.75 11.25a.75.75 0 0 0 0 1.5h16.5a.75.75 0 0 0 0-1.5H3.75ZM3 15.75a.75.75 0 0 1 .75-.75h16.5a.75.75 0 0 1 0 1.5H3.75a.75.75 0 0 1-.75-.75ZM3.75 18.75a.75.75 0 0 0 0 1.5h16.5a.75.75 0 0 0 0-1.5H3.75Z"
        />
      ) : (
        <Path
          {...OUTLINE}
          stroke={color}
          d="M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 0 1 0 3.75H5.625a1.875 1.875 0 0 1 0-3.75Z"
        />
      )}
    </Svg>
  )
}

function BotsIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256">
      {active ? (
        // One evenodd path, so the eyes cut out without a mask id per instance.
        <Path fill={color} fillRule="evenodd" d={BOT_FACE_PATH + BOT_EYES_PATH} />
      ) : (
        <>
          <Path d={BOT_FACE_PATH} fill="none" stroke={color} strokeWidth={16} />
          <Path d={BOT_EYES_PATH} fill={color} />
        </>
      )}
    </Svg>
  )
}

/** The Bots tab's glyph, for rows that start or name a bot. */
export function HomeBotIcon({ size, color }: { size: number; color: string }) {
  return <BotsIcon size={size} color={color} active={false} />
}

function AgentsIcon({ size, color, active }: HomeTabIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {active ? (
        <Path
          fill={color}
          fillRule="evenodd"
          clipRule="evenodd"
          d="M2.25 6a3 3 0 0 1 3-3h13.5a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H5.25a3 3 0 0 1-3-3V6Zm3.97.97a.75.75 0 0 1 1.06 0l2.25 2.25a.75.75 0 0 1 0 1.06l-2.25 2.25a.75.75 0 0 1-1.06-1.06l1.72-1.72-1.72-1.72a.75.75 0 0 1 0-1.06Zm4.28 4.28a.75.75 0 0 0 0 1.5h3a.75.75 0 0 0 0-1.5h-3Z"
        />
      ) : (
        <Path
          {...OUTLINE}
          stroke={color}
          d="m6.75 7.5 3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0 0 21 18V6a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 6v12a2.25 2.25 0 0 0 2.25 2.25Z"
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
