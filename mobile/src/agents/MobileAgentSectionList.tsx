import { ChevronDown, WifiOff } from 'lucide-react-native'
import { useCallback, useMemo, type ReactElement } from 'react'
import {
  Animated,
  Platform,
  Pressable,
  Text,
  View,
  type SectionListData,
  type SectionListRenderItemInfo,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import { useSharedNowSnapshot } from '../hooks/use-now'
import { FoldFooter, FoldRow, useSectionFolds } from '../components/list/section-fold'
import { useReduceMotion } from '../platform/accessibility/use-reduced-motion'
import type { HostProfile } from '../host-catalog/host-profile'
import { useHostDisplay } from '../host-descriptors/use-host-display'
import { HOME_ROW_TEXT_INSET, homeListStylesSheet } from '../home/home-list-styles'
import { MobileHomeSectionHeading } from '../home/MobileHomeSectionHeading'
import type { MobileHomeTabTitleState } from '../home/tabs/MobileHomeTabHeader'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { radii, spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors, useMobileColorScheme } from '../theme/use-mobile-color-scheme'
import { formatTimeAgo } from '../worktree/agent-lineage/agent-row-display'
import type { AgentListGroupBy } from './agent-list-model'
import {
  AGENT_LIST_PAGE,
  GROUPS_PER_PAGE,
  type AgentListWindow,
  type AgentListWindowItem,
  type AgentListWindowSection
} from './agent-list-window'
import { MobileAgentGroupCardHeading } from './MobileAgentGroupCardHeading'
import { MobileAgentListRow, WORKER_INDENT, type AgentListRowHandlers } from './MobileAgentListRows'
import {
  AgentRowVisibilityContext,
  useAgentListViewability,
  useAgentSpinnerActive
} from './presentation/agent-spinner-visibility'

const sameNow = (now: number) => now
// A named group's header heads its own card; status sections keep their heading above it.
const CARD_HEADED_KINDS: ReadonlySet<string> = new Set(['workspace', 'project', 'agent', 'desktop'])
const headsCard = (entry: AgentListWindowSection, compact: boolean): boolean =>
  compact && CARD_HEADED_KINDS.has(entry.section.kind)
type ItemInfo = SectionListRenderItemInfo<AgentListWindowItem, AgentListWindowSection>

export type AgentSectionListActions = Readonly<{
  /** Flips a coordinator's workers. */
  onToggle: (key: string) => void
  /** Flips a section's or group's disclosure; opening shows a full page. */
  onToggleSection: (entry: AgentListWindowSection) => void
  /** One more page past `shown`, the rows the section shows now. */
  onShowMore: (sectionKey: string, shown: number) => void
  onShowMoreWorkers: (rowKey: string) => void
  onShowMoreGroups: () => void
}>

/** The Agents tab's virtualized list: only the window's rows are ever handed over. */
export function MobileAgentSectionList(props: {
  window: AgentListWindow
  groupBy: AgentListGroupBy
  hosts: readonly HostProfile[]
  /** Workspace and project headers name their computer. */
  nameDesktop: boolean
  handlers: AgentListRowHandlers
  actions: AgentSectionListActions
  /** Done's "Clear": every clearable row in Done and Idle, not only the shown ones. */
  onClearDone?: () => void
  tabTitle: MobileHomeTabTitleState
  empty: ReactElement | null
  refreshControl: ReactElement
  contentContainerStyle: StyleProp<ViewStyle>
  /** Drawn above the first section, scrolling with the list. */
  header?: ReactElement
  /** One-line rows, a second only when there is something to read; named groups head their cards. */
  compact?: boolean
}) {
  const t = useMobileTranslation()
  const colorScheme = useMobileColorScheme()
  const styles = useThemedStyles(stylesSheet)
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const viewability = useAgentListViewability(Platform.OS !== 'web')
  const { actions, handlers, window: listWindow } = props
  const hostById = useMemo(() => new Map(props.hosts.map((host) => [host.id, host])), [props.hosts])
  const reduced = useReduceMotion()
  const folds = useSectionFolds<AgentListWindowItem, AgentListWindowSection>({
    sections: listWindow.sections,
    foldKeyOf,
    isClosed,
    withData,
    reduced
  })
  const { begin: beginFold, phaseOf } = folds
  const results = listWindow.sections[0]
  const searching = results?.section.kind === 'search'
  const compact = props.compact === true

  const renderItem = useCallback(
    ({ item, index, section }: ItemInfo) => {
      const edges = [
        styles.cell,
        index === 0 && !headsCard(section, compact) && styles.cellFirst,
        index === section.data.length - 1 && section.remaining === 0 && styles.cellLast
      ]
      if (item.kind === 'workers-more') {
        return (
          <FoldRow phase={phase} reduced={reduced}>
            <View style={edges}>
              <MorePager
                remaining={item.remaining}
                inset={HOME_ROW_TEXT_INSET + WORKER_INDENT}
                onPress={() => actions.onShowMoreWorkers(item.coordinator)}
              />
            </View>
          </FoldRow>
        )
      }
      return (
        <View style={edges}>
          <MobileAgentListRow
            row={item.row}
            host={hostById.get(item.row.hostId) ?? null}
            footer={section.section.footer}
            nameDesktop={section.section.nameDesktop}
            workersOpen={item.workersOpen}
            onToggleWorkers={actions.onToggle}
            handlers={handlers}
            visibilityKey={item.key}
            compact={compact}
          />
        </View>
      )
    },
    [actions, compact, handlers, hostById, styles]
  )

  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<AgentListWindowItem, AgentListWindowSection> }) =>
      headsCard(section, compact) ? (
        <MobileAgentGroupCardHeading
          entry={section}
          first={section.key === listWindow.sections[0]?.key}
          onToggle={
            section.disclosureKey
              ? () => {
                  beginFold(section.key)
                  actions.onToggleSection(section)
                }
              : undefined
          }
        />
      ) : (
        <View style={styles.inset}>
          <AgentSectionHeading
            entry={section}
            host={section.section.hostId ? (hostById.get(section.section.hostId) ?? null) : null}
            nameDesktop={props.nameDesktop}
            first={section.key === listWindow.sections[0]?.key}
            onToggle={section.disclosureKey ? () => actions.onToggleSection(section) : undefined}
            onClear={section.section.kind === 'done' ? props.onClearDone : undefined}
          />
        </View>
      ),
    [actions, compact, hostById, listWindow.sections, props.nameDesktop, props.onClearDone, styles]
  )

  const renderSectionFooter = useCallback(
    ({ section }: { section: SectionListData<AgentListWindowItem, AgentListWindowSection> }) =>
      section.remaining > 0 ? (
        <View style={[styles.cell, styles.cellLast, section.data.length === 0 && styles.cellFirst]}>
          {section.data.length > 0 ? <View style={homeListStyles.separator} /> : null}
          <MorePager
            remaining={section.remaining}
            inset={HOME_ROW_TEXT_INSET}
            onPress={() => actions.onShowMore(section.key, section.total - section.remaining)}
          />
        </View>
      ) : null,
    [actions, homeListStyles, styles]
  )

  const groupsShown = Math.min(GROUPS_PER_PAGE, listWindow.groupsRemaining)
  const count = { count: groupsShown }
  const one = groupsShown === 1
  const groupsLabel = {
    status: undefined,
    workspace: one
      ? t('agents.list.showMoreWorkspaces_one', 'Show {{count}} more workspace', count)
      : t('agents.list.showMoreWorkspaces_other', 'Show {{count}} more workspaces', count),
    project: one
      ? t('agents.list.showMoreProjects_one', 'Show {{count}} more project', count)
      : t('agents.list.showMoreProjects_other', 'Show {{count}} more projects', count),
    agent: one
      ? t('agents.list.showMoreAgents_one', 'Show {{count}} more agent', count)
      : t('agents.list.showMoreAgents_other', 'Show {{count}} more agents', count),
    desktop: one
      ? t('agents.list.showMoreComputers_one', 'Show {{count}} more computer', count)
      : t('agents.list.showMoreComputers_other', 'Show {{count}} more computers', count)
  }[props.groupBy]
  const groupsMore =
    listWindow.groupsRemaining > 0 ? (
      <View style={[styles.cell, styles.cellFirst, styles.cellLast, styles.groupsMore]}>
        <MorePager
          shown={groupsShown}
          remaining={listWindow.groupsRemaining}
          inset={HOME_ROW_TEXT_INSET}
          label={groupsLabel}
          onPress={actions.onShowMoreGroups}
        />
      </View>
    ) : undefined

  return (
    <AgentRowVisibilityContext value={viewability.store}>
      <Animated.SectionList<AgentListWindowItem, AgentListWindowSection>
        {...props.tabTitle.scrollProps}
        {...viewability.listProps}
        sections={folds.sections}
        extraData={colorScheme}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        renderSectionFooter={renderSectionFooter}
        ItemSeparatorComponent={AgentSeparator}
        ListHeaderComponent={props.header}
        ListEmptyComponent={props.empty ?? undefined}
        ListFooterComponent={groupsMore}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={5}
        // Avoid Android blanking clipped subviews inside a display:none tab pane on re-show.
        removeClippedSubviews={false}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        // RN Web dismisses on-drag for any scroll, including one caused by narrowing search.
        keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
        // Search pages as the reader nears its end; sections and groups page by explicit rows only.
        onEndReachedThreshold={0.5}
        onEndReached={
          results && searching && results.remaining > 0
            ? () => actions.onShowMore(results.key, results.total - results.remaining)
            : undefined
        }
        refreshControl={props.refreshControl}
        contentContainerStyle={props.contentContainerStyle}
      />
    </AgentRowVisibilityContext>
  )
}

// A hairline on the card, under the next row's text; a worker's sits under its indented text.
function AgentSeparator(props: { trailingItem?: AgentListWindowItem }) {
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const depth = props.trailingItem?.kind === 'row' ? props.trailingItem.row.depth : 1
  const inset = { marginLeft: HOME_ROW_TEXT_INSET + depth * WORKER_INDENT }
  return (
    <View style={styles.cell}>
      <View style={[homeListStyles.separator, inset]} />
    </View>
  )
}

/** "Show 25 more" on the rows' text rail, with what is left trailing; 25 or fewer left reads "Show N more". */
function MorePager(props: {
  shown?: number
  remaining: number
  inset: number
  /** The groups' own words; rows read "Show N more". */
  label?: string
  onPress: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const colors = useMobileColors()
  const shown = props.shown ?? Math.min(AGENT_LIST_PAGE, props.remaining)
  const label = props.label ?? t('agents.list.showMore', 'Show {{shown}} more', { shown })
  const left =
    props.remaining > shown
      ? t('agents.list.remaining', '{{left}} remaining', { left: props.remaining })
      : null
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={left ? `${label}, ${left}` : label}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.pager,
        { paddingLeft: props.inset - HOME_ROW_TEXT_INSET + spacing.lg },
        pressed && homeListStyles.rowPressed
      ]}
    >
      <View style={styles.pagerLane}>
        {props.remaining > 0 ? <ChevronDown size={16} color={colors.textMuted} /> : null}
      </View>
      <Text style={styles.pagerLabel}>{label}</Text>
      {left ? <Text style={styles.pagerRemaining}>{left}</Text> : null}
    </Pressable>
  )
}

function AgentSectionHeading(props: {
  entry: AgentListWindowSection
  host: HostProfile | null
  nameDesktop: boolean
  first: boolean
  onToggle?: () => void
  onClear?: () => void
}) {
  const t = useMobileTranslation()
  const { entry } = props
  const { section } = entry
  // Only a last-seen computer's header names an age, so only it ticks with the clock.
  const active = useAgentSpinnerActive()
  const now = useSharedNowSnapshot(30_000, sameNow, active && section.lastSeen?.at !== undefined)
  const desktop = useHostDisplay(props.host).title
  const needYou =
    entry.needsYou === 1
      ? t('agents.sections.needYouCount_one', '{{count}} needs you', { count: 1 })
      : t('agents.sections.needYouCount_other', '{{count}} need you', { count: entry.needsYou })
  const titles: Partial<Record<AgentListWindowSection['section']['kind'], string>> = {
    'needs-you': t('agents.sections.needsYou', 'Needs you'),
    failed: t('agents.sections.failed', 'Failed'),
    working: t('agents.sections.working', 'Working'),
    done: t('agents.sections.done', 'Done'),
    idle: t('agents.sections.idle', 'Idle'),
    search: t('agents.sections.results', 'Results'),
    desktop
  }
  const seen = section.lastSeen
  const seenAgo =
    seen?.at === undefined || now - seen.at < 60_000 ? null : formatTimeAgo(seen.at, now, t)
  const aside = seen
    ? seen.offline
      ? seen.at === undefined
        ? t('agents.sections.offline', 'Offline')
        : seenAgo
          ? t('agents.sections.offlineSeenAgo', 'Offline · seen {{ago}} ago', { ago: seenAgo })
          : t('agents.sections.offlineSeenJustNow', 'Offline · seen just now')
      : seenAgo
        ? t('agents.sections.seenAgo', 'Seen {{ago}} ago', { ago: seenAgo })
        : t('agents.sections.seenJustNow', 'Seen just now')
    : props.nameDesktop && (section.kind === 'workspace' || section.kind === 'project')
      ? desktop
      : undefined
  return (
    <MobileHomeSectionHeading
      title={titles[section.kind] ?? section.title ?? ''}
      count={entry.total}
      aside={props.onClear ? t('agents.sections.clear', 'Clear') : aside}
      asideIcon={seen?.offline ? WifiOff : undefined}
      onAsidePress={props.onClear}
      badge={entry.needsYou > 0 ? { count: entry.needsYou, label: needYou } : undefined}
      expanded={props.onToggle ? entry.open : undefined}
      onToggle={props.onToggle}
      first={props.first}
    />
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  inset: { paddingHorizontal: spacing.lg },
  // Each cell paints its slice of the card; the first and last round its corners.
  cell: { marginHorizontal: spacing.lg, backgroundColor: colors.sheetGroup, overflow: 'hidden' },
  cellFirst: { borderTopLeftRadius: radii.surface, borderTopRightRadius: radii.surface },
  cellLast: { borderBottomLeftRadius: radii.surface, borderBottomRightRadius: radii.surface },
  groupsMore: { marginTop: spacing.lg },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 44,
    paddingRight: spacing.lg
  },
  pagerLabel: { fontSize: 15, fontWeight: '500', color: colors.accent },
  pagerRemaining: { fontSize: 13, color: colors.textMuted, fontVariant: ['tabular-nums'] }
}))
