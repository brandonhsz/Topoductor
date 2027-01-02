import { HomeBottomNotices } from './HomeBottomNotices'
import { useLaunchHomeTab } from './tabs/use-launch-home-tab'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, BackHandler, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useHasBeside } from '../navigation/open-beside'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { startsWithSignIn, usePhoneAccountState } from '../account/phone-account'
import { AccountStartScreen } from '../account/screens/AccountStartScreen'
import { useOpenMobileAccounts } from '../accounts/use-open-mobile-accounts'
import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { ConfirmModal } from '../components/sheets/ConfirmModal'
import { getHostListActionSheetActions } from '../host-list-action-sheet-actions'
import { triggerError, triggerMediumImpact } from '../platform/haptics/haptics'
import { useMobileDictationClearance } from '../dictation/mobile-dictation-host-context'
import { useAgentListRowActions } from '../agents/use-agent-list-row-actions'
import { useOpenMobileTasks } from '../tasks/use-open-mobile-tasks'
import { useOpenMobileAutomations } from '../automations/use-open-mobile-automations'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import {
  useDisconnectHostClient,
  useForceReconnect,
  useForgetHostClient
} from '../transport/connection/host-client-hooks'
import { hostEndpointLabel } from '../transport/hosts/host-endpoint-label'
import { resolveHomeHostConnectionState } from '../transport/hosts/home-host-auto-connect'
import { removeHostAndCloseClient } from '../host-catalog/host-removal-lifecycle'
import { loadHostCatalog } from '../host-catalog/host-store'
import type { HostCatalogEntry, HostProfile } from '../host-catalog/host-profile'
import { useOpenMobileHostEdit } from '../host-screen/identity/use-open-mobile-host-edit'
import { mobileConnectionPathLabel } from '../transport/connection/mobile-connection-path-label'
import { newWorkspaceOverlayHref } from '../new-workspace/new-workspace-overlay-route'
import { handOffPastedPairingCode } from '../pairing/pasted-pairing-code'
import { useMobileHomeData } from './use-mobile-home-data'
import { useHomeSparePage } from './use-home-spare-page'
import {
  HOME_TABS,
  MADRIGUERA_TABS,
  type HomeMoreSectionId,
  type HomeTabId
} from './tabs/home-tabs'
import { MadrigueraHome } from '../madriguera/MadrigueraHome'
import { MadrigueraModeSwitch } from '../madriguera/MadrigueraModeSwitch'
import { setHomeMode, useHomeMode } from '../madriguera/madriguera-preferences'
import { useMadrigueraHomeTabs } from '../madriguera/use-madriguera-home-tabs'
import { useCodeHomeData } from '../madriguera/use-code-home-data'
import { useHomeWorkspaceDeletes } from './workspace-delete/use-home-workspace-deletes'
import { MobileHomeAgentsTab } from './tabs/MobileHomeAgentsTab'
import { MobileHomeBotsTab } from './tabs/MobileHomeBotsTab'
import { HomeNewBotSheet } from './bots/HomeNewBotSheet'
import { homeNewBotComputers, type HomeBotRow } from './bots/home-bot-rows'
import { botGroupRouteHref } from '../bots/bot-group-room-host'
import { holdsStoredBotHomeChat } from '../bots/chats/stored-bot-home-chat'
import { useOpenBotHome } from '../bots/chats/use-open-bot-home'
import { MobileHomeFab } from './tabs/MobileHomeFab'
import { MobileHomeFeedTab } from './tabs/MobileHomeFeedTab'
import { MobileHomeTabBar } from './tabs/MobileHomeTabBar'
import { MobileHomeMorePane } from './tabs/MobileHomeMorePane'
import { AnnouncingHome } from '../whats-new/AnnouncingHome'
import { HomeTabBarUnderKeyboard, HomeTabPane } from './tabs/HomeTabPane'
import { MobileHomeWorkflowsTab } from './tabs/MobileHomeWorkflowsTab'
import { useHomeWorkflowRuns } from '../workflows/use-home-workflow-runs'

// Floating button height (56), gap above the tab bar, hitSlop (6), and breathing room for trailing controls.
const FAB_CLEARANCE = 56 + spacing.lg + 6 + spacing.md

export function MobileHomeScreen() {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const data = useMobileHomeData()
  const signInFirst = startsWithSignIn(usePhoneAccountState())
  // A list that could not be read is empty too, but not proof that nothing is paired.
  const atStart = signInFirst && data.hostCatalogAuthoritative && data.hostCatalog.length === 0
  const { sortedHosts, applyAgentActivity } = data
  useHomeSparePage(data.hostCatalogLoaded ? sortedHosts.map((host) => host.id) : [])
  const insets = useSafeAreaInsets()
  const openMobileHostEdit = useOpenMobileHostEdit()
  const openMobileTasks = useOpenMobileTasks()
  const openMobileAutomations = useOpenMobileAutomations()
  const openMobileAccounts = useOpenMobileAccounts()
  const disconnectHostClient = useDisconnectHostClient()
  const forgetHostClient = useForgetHostClient()
  const queryClient = useQueryClient()
  const forceReconnectHost = useForceReconnect()
  const [actionTarget, setActionTarget] = useState<HostProfile | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; name: string } | null>(null)
  const [tab, setTab] = useState<HomeTabId>('activity')
  // A tab mounts on first visit and then stays mounted, keeping its scroll and data.
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<HomeTabId>>(
    () => new Set(['activity'])
  )
  const [moreSection, setMoreSection] = useState<HomeMoreSectionId | null>(null)
  const closeMoreSection = useCallback(() => setMoreSection(null), [])
  const [automationsHostId, setAutomationsHostId] = useState<string | null>(null)
  const [newBotOpen, setNewBotOpen] = useState(false)
  const openBotHome = useOpenBotHome({ standalone: true })
  const [tabBarHeight, setTabBarHeight] = useState(0)
  const [agentsBarHeight, setAgentsBarHeight] = useState(0)
  const [botsBarHeight, setBotsBarHeight] = useState(0)
  const [focused, setFocused] = useState(true)
  const mode = useHomeMode()
  // The code tab Home shows; none while Madriguera is.
  const codeTab = mode === 'code' ? tab : null
  // The newest bot tap: an older one, or one Home was left during, opens nothing once its store read lands.
  const botTap = useRef(0)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => {
        botTap.current += 1
        setFocused(false)
      }
    }, [])
  )
  // What Home's bottom chrome covers: the tab bar, plus the Agents or Bots bar above it.
  const bottomCovered =
    tabBarHeight +
    (codeTab === 'workspaces' ? agentsBarHeight : codeTab === 'bots' ? botsBarHeight : 0)
  // The pill floats over whatever screen is on top, so only a focused Home asks it to clear Home's bars.
  useMobileDictationClearance(focused && !atStart ? bottomCovered : 0)
  const workspaceDeletes = useHomeWorkspaceDeletes(data)
  const agentActions = useAgentListRowActions(
    sortedHosts,
    applyAgentActivity,
    workspaceDeletes.agentRows
  )

  const selectTab = useCallback((next: HomeTabId) => {
    setTab(next)
    setVisitedTabs((visited) => (visited.has(next) ? visited : new Set([...visited, next])))
  }, [])
  useLaunchHomeTab(tab, selectTab)

  const hasBeside = useHasBeside()
  // Android Back leaves a More section for its list, then another tab for Activity, before it leaves the app.
  useFocusEffect(
    useCallback(() => {
      if (codeTab === 'activity' || codeTab === null || atStart || hasBeside) {
        return undefined
      }
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (tab === 'more' && moreSection !== null) {
          setMoreSection(null)
        } else {
          selectTab('activity')
        }
        return true
      })
      return () => subscription.remove()
    }, [atStart, codeTab, hasBeside, moreSection, selectTab, tab])
  )

  // Stable handlers keep the memoized Feed sections and desktop rows from redrawing on every Home update.
  const { router, setHostCatalog, bots, allClients } = data
  const seeAllAgents = useCallback(() => selectTab('workspaces'), [selectTab])
  const seeWorkflows = useCallback(() => selectTab('workflows'), [selectTab])
  const seeAllBots = useCallback(() => selectTab('bots'), [selectTab])

  const openHost = useCallback(
    (host: HostCatalogEntry) => {
      if (host.credentialStatus === 'missing') {
        router.push('/pair-scan')
      } else if (host.credentialStatus === 'temporarily-unavailable') {
        void loadHostCatalog()
          .then(setHostCatalog)
          .catch(() =>
            Alert.alert(
              t('home.screen.pairingCheckFailed', 'Could not check pairing'),
              t('home.screen.tryAgain', 'Please try again.')
            )
          )
      } else {
        router.push(`/h/${host.id}`)
      }
    },
    [router, setHostCatalog, t]
  )

  const openHostActions = useCallback((host: HostCatalogEntry) => {
    triggerMediumImpact()
    if (host.profile) {
      setActionTarget(host.profile)
    } else {
      setConfirmRemove(host)
    }
  }, [])

  const openTasks = useCallback((hostId: string) => openMobileTasks(hostId), [openMobileTasks])
  const openAutomations = useCallback(
    (hostId: string, automation?: string, run?: string) =>
      openMobileAutomations(hostId, automation ? { automation, run } : undefined),
    [openMobileAutomations]
  )

  async function handleRemove(): Promise<void> {
    if (!confirmRemove) {
      return
    }
    const host = confirmRemove
    try {
      await removeHostAndCloseClient(host.id, forgetHostClient, queryClient)
      setConfirmRemove(null)
      data.setHostCatalog(await loadHostCatalog())
    } catch {
      setConfirmRemove(host)
      triggerError()
      Alert.alert(
        t('home.screen.removeComputerFailed', 'Couldn’t remove computer'),
        t('home.screen.tryAgain', 'Please try again.')
      )
    }
  }

  const pairDesktop = useCallback(() => router.push('/pair-scan'), [router])
  const pastePairingCode = useCallback(
    (code: string) => {
      handOffPastedPairingCode(code)
      router.push('/pair-scan')
    },
    [router]
  )
  const openSettings = useCallback(() => router.push('/settings'), [router])
  const openBot = useCallback(
    async (row: HomeBotRow, paneKey?: string) => {
      const tap = ++botTap.current
      if (row.kind === 'shared') {
        // A shared agent opens while its owner's computer is away: its page says so.
        router.push(
          `/h/${encodeURIComponent(row.pairedHostId)}/shared/${encodeURIComponent(row.environmentId)}`
        )
        return
      }
      if (row.offline) {
        const stored = row.kind === 'bot' && (await holdsStoredBotHomeChat(row, row.bot))
        if (tap !== botTap.current) {
          return
        }
        if (!stored) {
          Alert.alert(
            t('bots.list.cantReach', 'Can’t reach {{host}}. Its bots show when it’s back.', {
              host: row.hostLabel
            })
          )
          return
        }
      }
      if (row.kind === 'bot') {
        openBotHome(row, row.bot, {
          ...(row.offline ? { offline: true } : { paneKey }),
          current: () => tap === botTap.current
        })
      } else {
        router.push(botGroupRouteHref(row.pairedHostId, row.group.id, row.executionHost))
      }
    },
    [openBotHome, router, t]
  )
  const madriguera = useMadrigueraHomeTabs({ bots, selectTab, openBot, openBotHome })
  const codeData = useCodeHomeData(data, madriguera.assistant.botIds)
  // + shows only when a connected computer takes a new bot; the tab's lines say why not.
  const canCreateBot = useMemo(
    () => homeNewBotComputers(bots, t).some((computer) => computer.refusal === undefined),
    [bots, t]
  )
  const openNewBot = useCallback(() => setNewBotOpen(true), [])
  const clientOf = useCallback(
    (pairedHostId: string) =>
      allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [allClients]
  )
  const actionTargetPath = actionTarget ? data.hostConnections[actionTarget.id]?.path : undefined
  const actionTargetConnected =
    actionTarget != null && data.hostStates[actionTarget.id] === 'connected'

  const automationsHostConnected =
    automationsHostId != null && data.hostStates[automationsHostId] === 'connected'
  const newWorkspace = () =>
    data.router.push(newWorkspaceOverlayHref(data.connectedHosts.map((host) => host.id)))
  const feedHasFab = data.connectedHosts.length > 0
  const automationsHasFab = automationsHostId != null && automationsHostConnected
  // + shows only where it can work: Feed with a computer connected, Automations on a connected one.
  const fab =
    codeTab === 'activity' && feedHasFab
      ? { label: t('home.bottomBar.newWorkspace', 'New workspace'), onPress: newWorkspace }
      : codeTab === 'more' && moreSection === 'automations' && automationsHasFab
        ? {
            label: t('home.automationsTab.newAutomation', 'New automation'),
            onPress: () => openMobileAutomations(automationsHostId, { create: true })
          }
        : null
  // Per-tab FAB clearance keeps scrolled controls clear without re-rendering other tabs on switch.
  const feedBottomInset = spacing.xl + (feedHasFab ? FAB_CLEARANCE : 0)
  const automationsBottomInset = spacing.xl + (automationsHasFab ? FAB_CLEARANCE : 0)
  const workflowRuns = useHomeWorkflowRuns(data.allClients, focused && tab === 'workflows')

  if (atStart) {
    return <AccountStartScreen />
  }

  return (
    // Agent rows swipe; no gesture root sits above Home.
    <AnnouncingHome data={data} focused={focused} onOpenTab={selectTab}>
      <SafeAreaView style={styles.container} edges={['top']}>
        <MadrigueraModeSwitch mode={mode} onChange={setHomeMode} />
        <View style={styles.fill}>
          {madriguera.on ? (
            <MadrigueraHome
              home={madriguera}
              bots={bots}
              hostStates={data.hostStates}
              clientOf={clientOf}
              active={focused}
              onPairDesktop={pairDesktop}
            />
          ) : null}
          {HOME_TABS.map((id) =>
            visitedTabs.has(id) ? (
              <HomeTabPane
                key={id}
                visible={id === codeTab}
                spinnerActive={focused && id === codeTab}
              >
                {id === 'activity' ? (
                  <MobileHomeFeedTab
                    data={codeData}
                    bottomInset={feedBottomInset}
                    agentHandlers={agentActions.handlers}
                    workflowRuns={workflowRuns.runs}
                    onOpenWorkflows={seeWorkflows}
                    onSeeAllAgents={seeAllAgents}
                    onOpenBot={openBot}
                    onSeeAllBots={seeAllBots}
                    onOpenHost={openHost}
                    onOpenHostActions={openHostActions}
                    onPairDesktop={pairDesktop}
                    onPastePairingCode={pastePairingCode}
                    onOpenTasks={openTasks}
                    onOpenSettings={openSettings}
                    onDeleteWorkspace={workspaceDeletes.projectRow}
                    active={id === tab}
                  />
                ) : id === 'bots' ? (
                  <MobileHomeBotsTab
                    data={codeData}
                    bottomInset={spacing.xl}
                    active={id === tab}
                    onBarHeightChange={setBotsBarHeight}
                    onPairDesktop={pairDesktop}
                    onReconnect={forceReconnectHost}
                    onOpenFeed={() => selectTab('activity')}
                    onNewBot={canCreateBot ? openNewBot : undefined}
                    onOpenBot={openBot}
                  />
                ) : id === 'workspaces' ? (
                  <MobileHomeAgentsTab
                    data={codeData}
                    handlers={agentActions.handlers}
                    active={id === tab}
                    onBarHeightChange={setAgentsBarHeight}
                    onNewWorkspace={data.connectedHosts.length > 0 ? newWorkspace : undefined}
                    onOpenBot={openBot}
                    onNewBot={canCreateBot ? openNewBot : undefined}
                  />
                ) : id === 'workflows' ? (
                  <MobileHomeWorkflowsTab
                    active={id === tab}
                    runs={workflowRuns}
                    hosts={data.sortedHosts}
                    connectedCount={data.connectedHosts.length}
                    bottomInset={spacing.xl}
                    clientOf={clientOf}
                  />
                ) : (
                  <MobileHomeMorePane
                    data={codeData}
                    section={moreSection}
                    active={id === tab}
                    automationsBottomInset={automationsBottomInset}
                    onOpenSection={setMoreSection}
                    onCloseSection={closeMoreSection}
                    onOpenAccounts={openMobileAccounts}
                    onOpenAutomations={openAutomations}
                    onAutomationsHostChange={setAutomationsHostId}
                    onOpenTasks={openTasks}
                    onOpenSettings={openSettings}
                    onOpenTab={selectTab}
                  />
                )}
              </HomeTabPane>
            ) : null
          )}
          <MobileHomeFab
            visible={fab != null}
            accessibilityLabel={fab?.label ?? ''}
            bottom={spacing.lg}
            onPress={() => fab?.onPress()}
          />
        </View>
        <View onLayout={(event) => setTabBarHeight(event.nativeEvent.layout.height)}>
          <HomeTabBarUnderKeyboard focused={focused}>
            <MobileHomeTabBar
              tabs={madriguera.on ? MADRIGUERA_TABS : HOME_TABS}
              active={madriguera.on ? madriguera.tab : tab}
              madrigueraBadge={madriguera.assistant.row?.needsYou ?? 0}
              bottomInset={insets.bottom}
              activityBadge={codeData.agentsNeedingYou.length + workflowRuns.waiting.length}
              botsBadge={codeData.bots.needsYou}
              workflowsBadge={workflowRuns.waiting.length}
              onSelect={madriguera.selectBarTab}
            />
          </HomeTabBarUnderKeyboard>
        </View>
        {agentActions.sheet}
        {workspaceDeletes.sheet}
        <HomeBottomNotices
          message={workspaceDeletes.message ?? agentActions.message}
          bottomInset={bottomCovered}
        />
        <HomeNewBotSheet
          visible={newBotOpen}
          bots={bots}
          clientOf={clientOf}
          onClose={() => setNewBotOpen(false)}
        />
        <ActionSheetModal
          visible={actionTarget != null}
          title={actionTarget?.name}
          message={
            actionTarget
              ? [
                  [
                    actionTargetConnected && actionTargetPath
                      ? mobileConnectionPathLabel(actionTargetPath, t)
                      : null,
                    hostEndpointLabel(actionTarget, t)
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  // The why behind a row's "same Wi-Fi only".
                  actionTarget.relay
                    ? null
                    : t(
                        'home.screen.sameNetworkOnly',
                        'Connects on the same Wi-Fi or Tailscale. To connect from anywhere, sign in to Topo on your computer and pair again.'
                      )
                ]
                  .filter(Boolean)
                  .join('\n')
              : undefined
          }
          actions={getHostListActionSheetActions({
            host: actionTarget,
            state: actionTarget
              ? resolveHomeHostConnectionState(
                  actionTarget.id,
                  data.hostStates[actionTarget.id],
                  data.autoConnectHostIds
                )
              : 'disconnected',
            hasEverConnected: actionTarget
              ? (data.hostLastConnected[actionTarget.id] ?? null) != null
              : false,
            onDismiss: () => setActionTarget(null),
            onReconnect: (hostId) => void forceReconnectHost?.(hostId),
            onDisconnect: disconnectHostClient,
            onDiagnostics: (hostId) =>
              data.router.push({ pathname: '/connection-log', params: { hostId } }),
            onEdit: openMobileHostEdit,
            onRemove: (host) => setConfirmRemove(host),
            t
          })}
          onClose={() => setActionTarget(null)}
        />
        <ConfirmModal
          visible={confirmRemove != null}
          title={t('home.screen.removeComputerTitle', 'Remove computer')}
          message={t(
            'home.screen.removeComputerMessage',
            'Remove “{{name}}”? You can pair it again later.',
            {
              name: confirmRemove?.name
            }
          )}
          confirmLabel={t('common.remove', 'Remove')}
          destructive
          onConfirm={() => void handleRemove()}
          onCancel={() => setConfirmRemove(null)}
        />
      </SafeAreaView>
    </AnnouncingHome>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // Settings' grouped grey, so Home's white groups read in light.
  container: { flex: 1, backgroundColor: colors.groupedPage },
  fill: { flex: 1 }
}))
