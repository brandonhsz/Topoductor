import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import {
  AGENT_CLI_UPDATE_AGENTS,
  AGENT_CLI_UPDATE_MOBILE_RUNTIME_CAPABILITY,
  type AgentCliUpdateAgent
} from '../../../../../src/shared/agent-launch/installation/agent-cli-update'
import {
  agentCliUpdateBusy,
  agentCliUpdateHostRows,
  agentCliUpdateOfferedRow,
  agentCliUpdateStartable,
  type AgentCliUpdateHostRow
} from '../../../../../src/shared/agent-launch/installation/agent-cli-update-runs'
import { REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY } from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import { canUpdateTopoFromPhone } from '../../../host-descriptors/host-topo-update-support'
import { hasReachedAppVersion } from '../../../../../src/shared/app-lifecycle/identity/app-version'
import { useRpcClientContext } from '../../../transport/connection/client-context'
import { useHostProtocolGates } from '../../../components/host-connection/host-protocol-gates-context'
import { LIST_LEADING_INSET, ListRow } from '../../../components/list/ListGroup'
import { TopoLogo } from '../../../components/icons/TopoLogo'
import { MobileBotTextButton } from '../../../bots/core/MobileBotTextButton'
import { hostManualUpdateSteps } from '../../../host-descriptors/host-manual-update-steps'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { useMobileCopyFeedback } from '../../../platform/clipboard/use-mobile-copy-feedback'
import { SettingsNote, SettingsSection } from '../../../settings/settings-screen-frame'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import { HostAgentCliUpdateRow } from './HostAgentCliUpdateRow'
import {
  HostAgentCliUpdateFailureSheet,
  hostAgentCliUpdateFailure
} from './HostAgentCliUpdateFailureSheet'
import { HostTopoUpdateSheet } from './HostTopoUpdateSheet'
import { useHostServerUpdates } from './HostServerUpdateRows'
import { offeredTopoVersion } from './host-topo-update-snapshot'
import { hostTopoUpdateRowValue } from './host-topo-update-row-value'
import {
  checkHostTopoUpdate,
  discardHostTopoUpdate,
  downloadHostTopoUpdate,
  prepareHostTopoUpdateSheet,
  readHostTopoUpdate,
  recheckHostTopoUpdate,
  restartHostTopoUpdate,
  settleHostTopoUpdate
} from './host-topo-update'
import { useHostTopoUpdate } from './use-host-topo-update'
import { useServerAutomaticUpdates } from './use-server-automatic-updates'
import {
  checkHostAgentCliUpdates,
  forgetDoneHostAgentCliUpdates,
  runHostAgentCliUpdate,
  subscribeHostAgentCliUpdateEvents,
  useHostAgentCliUpdates
} from './host-agent-cli-updates'
import { triggerError, triggerSelection } from '../../../platform/haptics/haptics'

type ListedCli = { row: AgentCliUpdateHostRow; updatedTo: string | undefined }

/**
 * The computer's Topo version and, when the computer lets a phone update them, its agent CLIs that
 * have a newer release. With nothing to update it is the plain "Topo version" row.
 */
export function HostUpdatesSection(props: {
  hostId: string
  hostName: string
  client: RpcClient | null
  online: boolean
  showToast: (message: string) => void
  /** Arrived from a "needs a newer Topo" notice: open the update, or say how to update. */
  openUpdate?: boolean
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const { copyText, copiedText, copyAnnouncement } = useMobileCopyFeedback()
  // The host route already read status; reusing its gates keeps the last version across a drop.
  const { desktopAppVersion, hostCapabilities, hostPlatform, hostUpdateSupport } =
    useHostProtocolGates()
  const cliUpdates = hostCapabilities.includes(AGENT_CLI_UPDATE_MOBILE_RUNTIME_CAPABILITY)
  const { hostId, client, online } = props
  const state = useHostAgentCliUpdates(hostId)
  const [failureAgent, setFailureAgent] = useState<AgentCliUpdateAgent | null>(null)
  const connections = useRpcClientContext()
  const topoUpdates = hostCapabilities.includes(REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY)
  const topo = useHostTopoUpdate(hostId)
  const [sheetOpen, setSheetOpen] = useState(false)
  const installed = topo.snapshot?.appVersion ?? desktopAppVersion
  const offered = offeredTopoVersion(topo.snapshot)
  const servers = useHostServerUpdates({
    hostId,
    client,
    online,
    hostCapabilities,
    computerVersion: installed,
    computerOffer: offered !== installed ? offered : null,
    computerName: props.hostName,
    showToast: props.showToast
  })

  useEffect(() => {
    forgetDoneHostAgentCliUpdates(hostId)
  }, [hostId])
  // A check during an update answers from before it, so its end is read even under a pushed screen.
  useEffect(() => {
    if (!cliUpdates || !online || !client) {
      return
    }
    return subscribeHostAgentCliUpdateEvents(hostId, client)
  }, [cliUpdates, online, client, hostId])
  // Only while Edit computer is in front: a screen pushed over it must not re-check on a reconnect.
  useFocusEffect(
    useCallback(() => {
      if (cliUpdates && online && client) {
        void checkHostAgentCliUpdates(hostId, client)
      }
      if (topoUpdates && online && client) {
        void readHostTopoUpdate(client, hostId).then((answered) =>
          answered ? checkHostTopoUpdate(connections, hostId) : undefined
        )
      }
    }, [cliUpdates, topoUpdates, online, client, hostId, connections])
  )
  const updatedTo = topo.entry?.phase === 'updated' ? topo.entry.currentVersion : null
  const { showToast } = props
  const foundCurrent = topo.entry?.phase === 'current'
  // Found already current (another client updated it): nothing to announce, so nothing to keep once
  // the sheet is closed, whenever that check came back.
  useEffect(() => {
    if (foundCurrent && !sheetOpen) {
      settleHostTopoUpdate(hostId)
    }
  }, [foundCurrent, sheetOpen, hostId])
  useEffect(() => {
    if (updatedTo && !sheetOpen) {
      showToast(t('host.updates.updatedTo', 'Updated to {{version}}', { version: updatedTo }))
      settleHostTopoUpdate(hostId)
    }
  }, [updatedTo, sheetOpen, hostId, showToast, t])

  // Runs outlive this screen (up to minutes); a failure buzzes only while Edit computer is shown.
  const shownRef = useRef(true)
  useEffect(() => {
    shownRef.current = true
    return () => {
      shownRef.current = false
    }
  }, [])
  const hostRows = cliUpdates ? agentCliUpdateHostRows(state) : []
  const rows = hostRows.map(agentCliUpdateOfferedRow)
  // An update that landed on this visit keeps its place in the list as "Updated to".
  const listed = cliUpdates
    ? AGENT_CLI_UPDATE_AGENTS.flatMap((agent): ListedCli[] => {
        const row = rows.find((entry) => entry.agent === agent)
        if (row) {
          return [{ row, updatedTo: undefined }]
        }
        const updatedTo = state.done[agent]
        return updatedTo === undefined
          ? []
          : [{ row: { agent, update: null, run: null }, updatedTo }]
      })
    : []
  const anyDone = listed.some((entry) => entry.updatedTo !== undefined)
  const doneNote = t(
    'host.updates.doneNote',
    'Updated rows leave the list next time you open this screen.'
  )
  const startable = rows.filter(agentCliUpdateStartable)
  const running = rows.some(agentCliUpdateBusy)
  const showUpdateAll = startable.length > 1 && !running
  // One tick per tap as the sends start, and one error buzz when any of them fails while this is shown.
  const runUpdates = (agents: readonly AgentCliUpdateAgent[]) => {
    if (!client) {
      return
    }
    triggerSelection()
    void Promise.all(agents.map((agent) => runHostAgentCliUpdate(hostId, client, agent))).then(
      (failed) => {
        if (shownRef.current && failed.some(Boolean)) {
          triggerError()
        }
      }
    )
  }
  const startRun = (agent: AgentCliUpdateAgent) => runUpdates([agent])
  const copy = (command: string) => {
    void copyText(command, () =>
      props.showToast(t('host.updates.commandNotCopied', 'Couldn’t copy the command'))
    )
  }
  const failure = hostAgentCliUpdateFailure(hostRows.find((row) => row.agent === failureAgent))

  // A sheet under way keeps its row, even once the computer stops offering the version; a failed one
  // only while the computer is still short of that version, so it never hides a newer offer.
  const entryTarget = topo.entry?.targetVersion ?? null
  const entryOutstanding =
    topo.entry !== null &&
    topo.entry.phase !== 'updated' &&
    topo.entry.phase !== 'current' &&
    (topo.entry.phase !== 'failed' ||
      (entryTarget !== null && !hasReachedAppVersion(installed ?? '', entryTarget)))
  const latest = entryOutstanding ? entryTarget : offered
  const support = topo.snapshot?.support ?? hostUpdateSupport
  const automatic = canUpdateTopoFromPhone(hostCapabilities, support)
  const topoDue = latest !== null && latest !== installed
  // A finished update is settled by the toast that says so, once the sheet is closed.
  const closeSheet = () => setSheetOpen(false)
  const sheet = (
    <HostTopoUpdateSheet
      visible={sheetOpen}
      hostName={props.hostName}
      update={topo}
      online={online}
      onClose={closeSheet}
      onDownload={() => void downloadHostTopoUpdate(connections, hostId, props.hostName)}
      onRecheck={() => void recheckHostTopoUpdate(connections, hostId, props.hostName)}
      onRestart={() => void restartHostTopoUpdate(connections, hostId)}
    />
  )
  const openSheet = () => {
    // A failure the computer has since moved past would hide the newer offer this row shows.
    if (topo.entry?.phase === 'failed' && !entryOutstanding) {
      discardHostTopoUpdate(hostId)
    }
    setSheetOpen(true)
    prepareHostTopoUpdateSheet(connections, hostId, props.hostName)
  }

  const nothingDue = listed.length === 0 && !topoDue && !servers.anyDue
  const selfUpdate = useServerAutomaticUpdates({
    client,
    online,
    hostCapabilities,
    support: topo.snapshot?.support,
    indent: !nothingDue,
    showToast
  })

  const openedFromNotice = useRef(false)
  useEffect(() => {
    if (props.openUpdate && automatic && topoDue && !openedFromNotice.current) {
      openedFromNotice.current = true
      openSheet()
    }
  })

  if (!installed && listed.length === 0 && !servers.anyDue) {
    return null
  }
  const updateSteps =
    hostManualUpdateSteps(support, hostCapabilities, t, hostPlatform) ??
    // Arrived to update with nothing the phone can install: a desktop too old to take it from a
    // phone, or one whose updater hasn't found the version yet, updates from its own window.
    (props.openUpdate && (!automatic || !topoDue)
      ? support && support.installMode !== 'interactive'
        ? t('host.edit.updateStepsServer', 'Update Topo on the server, then restart it.')
        : t('host.edit.updateStepsDesktop', 'On the computer, open Topo and check for updates.')
      : null)
  if (nothingDue) {
    const snapshotStatus = topo.snapshot?.status
    const upToDate =
      snapshotStatus?.state === 'not-available' &&
      !snapshotStatus.delayedUpdate &&
      support?.automatic === true
    const upToDateText = t('host.updates.upToDate', 'Up to date')
    return (
      <>
        <SettingsSection
          footer={updateSteps ?? selfUpdate.note ?? (upToDate ? upToDateText : undefined)}
        >
          <ListRow
            key="version"
            title={t('host.edit.topoVersion', 'Topo version')}
            // The switch's note takes the footer.
            subtitle={selfUpdate.note && upToDate ? upToDateText : undefined}
            value={installed ?? undefined}
          />
          {selfUpdate.row}
        </SettingsSection>
        {/* Stays mounted so a finished update closes itself and says so, once the row stops offering it. */}
        {sheet}
        {servers.sheet}
      </>
    )
  }
  return (
    <>
      {copyAnnouncement}
      <SettingsSection
        title={t('host.updates.title', 'Updates')}
        separatorInset={LIST_LEADING_INSET}
        trailing={
          rows.filter((row) => row.update?.runnable).length > 1 ? (
            // Hidden while updates run, but kept in place so the header doesn't jump.
            <View
              style={{ opacity: showUpdateAll ? 1 : 0 }}
              pointerEvents={showUpdateAll ? 'auto' : 'none'}
              accessibilityElementsHidden={!showUpdateAll}
              importantForAccessibility={showUpdateAll ? 'auto' : 'no-hide-descendants'}
            >
              <MobileBotTextButton
                accent
                label={t('host.updates.updateAll', 'Update all')}
                disabled={!online}
                onPress={() => runUpdates(startable.map((row) => row.agent))}
              />
            </View>
          ) : undefined
        }
        footer={
          // How to update Topo stays when a CLI update finishes beside it.
          updateSteps && anyDone ? (
            <>
              <SettingsNote>{updateSteps}</SettingsNote>
              <SettingsNote>{doneNote}</SettingsNote>
            </>
          ) : anyDone ? (
            doneNote
          ) : (
            (updateSteps ?? selfUpdate.note ?? undefined)
          )
        }
      >
        {installed ? (
          <ListRow
            key="topo"
            title={t('host.updates.topo', 'Topo')}
            leading={<TopoLogo size={13} />}
            subtitle={
              topoDue
                ? t('host.updates.versions', '{{installed}} → {{latest}}', {
                    installed,
                    latest
                  })
                : installed
            }
            {...(topoDue && automatic
              ? {
                  ...hostTopoUpdateRowValue(topo, t, colors),
                  onPress: openSheet
                }
              : {})}
          />
        ) : null}
        {selfUpdate.row}
        {servers.rows}
        {listed.map(({ row, updatedTo }) => (
          <HostAgentCliUpdateRow
            key={row.agent}
            row={row}
            updatedTo={updatedTo}
            online={online}
            onUpdate={() => startRun(row.agent)}
            onCopy={copy}
            copiedCommand={copiedText}
            onOpenFailure={() => setFailureAgent(row.agent)}
          />
        ))}
      </SettingsSection>
      {sheet}
      {servers.sheet}
      <HostAgentCliUpdateFailureSheet
        failure={failure}
        hostName={props.hostName}
        online={online}
        onClose={() => setFailureAgent(null)}
        onCopy={copy}
        copiedCommand={copiedText}
        onTryAgain={(agent) => {
          setFailureAgent(null)
          startRun(agent)
        }}
      />
    </>
  )
}
