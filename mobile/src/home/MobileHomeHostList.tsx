import { Plus } from 'lucide-react-native'
import { Fragment, memo, useCallback } from 'react'
import { View } from 'react-native'
import { ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { useRpcClientContext } from '../transport/connection/client-context'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import {
  classifyHomeHostConnection,
  type HomeHostConnections
} from './home-host-connection-projection'
import { homeListStylesSheet } from './home-list-styles'
import { MobileBotTextButton } from '../bots/core/MobileBotTextButton'
import { useHostDisplay } from '../host-descriptors/use-host-display'
import { MobileHomeDesktopRow } from './MobileHomeDesktopRow'
import type { HomeRelayedServer } from './home-relayed-servers'
import { MobileHomeRelayedServerRow } from './MobileHomeRelayedServerRow'
import { useHomeUpdateSheets } from './updates/HomeUpdateSheets'
import {
  useHomeComputerUpdate,
  useReadHomeComputerUpdates,
  useUnstartedHomeUpdates
} from './updates/use-home-computer-updates'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'
import { useThemedStyles } from '../theme/themed-styles'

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
  onPairDesktop: () => void
  /** The Feed is on screen, so its computers are asked for updates. */
  shown: boolean
}

/** Home's Computers section: one row per paired computer, then servers they relay, then "Pair a computer". */
export function MobileHomeHostList(props: MobileHomeHostListProps) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  useReadHomeComputerUpdates(props.hostStates, props.shown)
  const updates = useHomeUpdateSheets((id) => props.hostStates[id] === 'connected')
  const { openOne } = updates
  const openUpdate = useCallback(
    (host: HostCatalogEntry, name: string) => openOne({ id: host.id, name }),
    [openOne]
  )
  const unstarted = useUnstartedHomeUpdates(
    props.hosts.map((host) => host.id).filter((id) => props.hostStates[id] === 'connected')
  )
  return (
    <>
      <MobileHomeSectionHeading
        flush
        title={t('home.listHeader.computersHeading', 'Computers')}
        first={props.first}
        action={
          unstarted.length > 1 ? (
            <MobileBotTextButton
              accent
              label={t('host.updates.updateAll', 'Update all')}
              onPress={() =>
                updates.openAll(
                  props.hosts
                    .filter((host) => unstarted.includes(host.id))
                    .map((host) => ({ id: host.id, name: host.name }))
                )
              }
            />
          ) : undefined
        }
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
              onOpenUpdate={openUpdate}
              updateSheetOpen={updates.isOpenFor(host.id)}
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
      {updates.sheets}
    </>
  )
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
> & {
  item: HostCatalogEntry
  needsYou: number
  onOpenUpdate: (host: HostCatalogEntry, name: string) => void
  updateSheetOpen: boolean
}

const MobileHomeHostRow = memo(function MobileHomeHostRow(props: MobileHomeHostRowProps) {
  const { item, onOpen, onOpenActions, onOpenUpdate } = props
  const t = useMobileTranslation()
  const { isUserDisconnected } = useRpcClientContext()
  const { state, verdict } = classifyHomeHostConnection(item, props, t, isUserDisconnected)
  const connection = props.hostConnections[item.id]
  const open = useCallback(() => onOpen(item), [item, onOpen])
  const openActions = useCallback(() => onOpenActions(item), [item, onOpenActions])
  const name = useHostDisplay(item).title
  const openUpdate = useCallback(() => onOpenUpdate(item, name), [item, name, onOpenUpdate])
  const update = useHomeComputerUpdate(
    item.id,
    props.hostStates[item.id] === 'connected',
    props.updateSheetOpen,
    openUpdate
  )

  return (
    <MobileHomeDesktopRow
      host={item}
      credentialStatus={item.credentialStatus}
      state={state}
      verdict={verdict}
      path={connection?.path ?? 'lan'}
      worktreeInfo={props.worktreeInfo[item.id]}
      needsYou={props.needsYou}
      update={update}
      onPress={open}
      onLongPress={openActions}
    />
  )
})
