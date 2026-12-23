import { Plus } from 'lucide-react-native'
import { Fragment, memo, useCallback } from 'react'
import { View } from 'react-native'
import { ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { homeListStylesSheet } from './home-list-styles'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import {
  classifyHomeHostConnection,
  type HomeHostConnections
} from './home-host-connection-projection'
import { formatTimeAgo } from '../worktree/agent-lineage/agent-row-display'
import { MobileHomeDesktopRow } from './MobileHomeDesktopRow'
import type { HomeRelayedServer } from './home-relayed-servers'
import { MobileHomeRelayedServerRow } from './MobileHomeRelayedServerRow'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

// One you used today keeps its row, so a laptop that just went to sleep never drops out of sight.
const AWAY_AFTER_MS = 24 * 60 * 60_000

type MobileHomeHostListProps = {
  autoConnectHostIds: string[]
  first: boolean
  hostAttempts: Record<string, number>
  hostLastConnected: Record<string, number | null>
  hostConnections: HomeHostConnections
  hosts: HostCatalogEntry[]
  /** Servers reached through a paired desktop, each listed as its own computer. */
  relayedServers?: readonly HomeRelayedServer[]
  hostStates: Record<string, ConnectionState>
  /** Agents waiting on the user, per desktop. */
  needsYouByHost: Readonly<Record<string, number>>
  worktreeInfo: Record<string, HostWorktreeInfo>
  onOpen: (host: HostCatalogEntry) => void
  onOpenActions: (host: HostCatalogEntry) => void
  /** Asks first, then forgets the computer. */
  onRemove: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
}

/** Home's Computers section: one row per paired computer, then servers they relay, then "Pair a computer". */
export function MobileHomeHostList(props: MobileHomeHostListProps) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const [awayOpen, setAwayOpen] = useState(false)
  const droppedAt = useDroppedAt(props.hostStates)
  // The stored times are when a connection began; one that just ended was seen now.
  const lastSeen = (host: HostCatalogEntry) =>
    Math.max(host.lastConnected, props.hostLastConnected[host.id] ?? 0, droppedAt[host.id] ?? 0)
  const active: HostCatalogEntry[] = []
  const away: HostCatalogEntry[] = []
  for (const host of props.hosts) {
    if (props.now - lastSeen(host) > AWAY_AFTER_MS && props.hostStates[host.id] !== 'connected') {
      away.push(host)
    } else {
      active.push(host)
    }
  }
  // One row needs no fold, and a list with nothing else would hide every computer.
  const folds = away.length > 1 && active.length > 0
  const shown = folds ? active : props.hosts
  const row = (host: HostCatalogEntry, folded = false) => (
    <MobileHomeHostRow
      key={host.id}
      item={host}
      autoConnectHostIds={props.autoConnectHostIds}
      hostAttempts={props.hostAttempts}
      hostLastConnected={props.hostLastConnected}
      hostConnections={props.hostConnections}
      hostStates={props.hostStates}
      needsYou={props.needsYouByHost[host.id] ?? 0}
      worktreeInfo={props.worktreeInfo}
      seenAgo={folded ? formatTimeAgo(lastSeen(host), props.now, t) : undefined}
      onOpen={props.onOpen}
      onOpenActions={props.onOpenActions}
      onRemove={props.onRemove}
    />
  )
  return (
    <>
      <MobileHomeSectionHeading
        prominent
        title={t('home.listHeader.computersHeading', 'Computers')}
        first={props.first}
      />
      <View style={homeListStyles.group}>
        {props.hosts.map((host) => (
          <Fragment key={host.id}>
            <MobileHomeHostRow
              item={host}
              autoConnectHostIds={props.autoConnectHostIds}
              hostAttempts={props.hostAttempts}
              hostLastConnected={props.hostLastConnected}
              hostConnections={props.hostConnections}
              hostStates={props.hostStates}
              needsYou={props.needsYouByHost[host.id] ?? 0}
              worktreeInfo={props.worktreeInfo}
              onOpen={props.onOpen}
              onOpenActions={props.onOpenActions}
            />
            <View style={homeListStyles.separator} />
          </Fragment>
        ))}
        {props.relayedServers?.map((server) => (
          <Fragment key={server.key}>
            <MobileHomeRelayedServerRow server={server} />
            <View style={homeListStyles.separator} />
          </Fragment>
        ))}
        <ListRow
          title={t('home.computers.pairComputer', 'Pair a computer')}
          accent
          leading={<Plus size={18} color={colors.accent} />}
          onPress={props.onPairDesktop}
        />
      </View>
    </>
  )
}

/** When each computer's connection last ended while Home was open. */
function useDroppedAt(
  states: Readonly<Record<string, ConnectionState>>
): Readonly<Record<string, number>> {
  const [dropped, setDropped] = useState<Readonly<Record<string, number>>>({})
  const connected = Object.keys(states)
    .filter((id) => states[id] === 'connected')
    .sort()
    .join('\n')
  // Before paint, so a computer never folds away for a frame as it drops.
  useLayoutEffect(
    () => () => {
      const at = Date.now()
      const ids = connected.split('\n').filter(Boolean)
      setDropped((last) => ({ ...last, ...Object.fromEntries(ids.map((id) => [id, at])) }))
    },
    [connected]
  )
  return dropped
}

type MobileHomeHostRowProps = Pick<
  MobileHomeHostListProps,
  | 'autoConnectHostIds'
  | 'hostAttempts'
  | 'hostLastConnected'
  | 'hostConnections'
  | 'hostStates'
  | 'worktreeInfo'
  | 'onOpen'
  | 'onOpenActions'
  | 'onRemove'
> & { item: HostCatalogEntry; needsYou: number; seenAgo: string | undefined }

const MobileHomeHostRow = memo(function MobileHomeHostRow(props: MobileHomeHostRowProps) {
  const { item, onOpen, onOpenActions, onRemove } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { state, verdict } = classifyHomeHostConnection(item, props, t)
  const connection = props.hostConnections[item.id]
  const open = useCallback(() => onOpen(item), [item, onOpen])
  const openActions = useCallback(() => onOpenActions(item), [item, onOpenActions])

  const line = (press: () => void) => (
    <MobileHomeDesktopRow
      host={item}
      credentialStatus={item.credentialStatus}
      state={state}
      verdict={verdict}
      path={connection?.path ?? 'lan'}
      worktreeInfo={props.worktreeInfo[item.id]}
      needsYou={props.needsYou}
      seenAgo={props.seenAgo}
      onPress={press}
      onLongPress={openActions}
    />
  )
  if (props.seenAgo === undefined) {
    return line(open)
  }
  // Old pairings pile up here, so clearing one out is a swipe.
  return (
    <SwipeRowActions
      trailing={[
        {
          label: t('common.remove', 'Remove'),
          accessibilityLabel: t('home.screen.removeComputerTitle', 'Remove computer'),
          icon: Trash2,
          background: colors.statusRed,
          foreground: colors.onAccent,
          onPress: () => onRemove(item)
        }
      ]}
    >
      {(guardPress) => <View style={styles.swipeCell}>{line(guardPress(open))}</View>}
    </SwipeRowActions>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  pair: { alignItems: 'center', minHeight: 46 },
  // The row centres its one line, so the lane drops the title offset two-line rows need.
  pairLane: { marginTop: 0 },
  pressed: { backgroundColor: colors.translucentFill },
  awayText: { ...type.rowTitle, flex: 1, color: colors.textSecondary },
  awayCount: {
    ...type.rowSubtitle,
    paddingRight: spacing.lg,
    color: colors.textMuted,
    fontVariant: ['tabular-nums']
  },
  // Opaque, so Remove stays hidden until the row slides.
  swipeCell: { backgroundColor: colors.groupedPage },
  pairText: { ...type.rowTitle, color: colors.accentBlue }
}))
