import { memo, useState } from 'react'
import { Text, View } from 'react-native'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../src/shared/repository/appearance/repo-badge-color'
import {
  DEFAULT_WORKTREE_CARD_PROPERTIES,
  getWorktreeCardDetails
} from '../../../src/shared/worktree/row-display/card-properties'
import { CountBadge } from '../components/feedback/CountBadge'
import { SectionHeader } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { feedback, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { formatTimeAgo } from '../worktree/agent-lineage/agent-row-display'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import { WorktreeListRow } from '../worktree/row-presentation/WorktreeListRow'
import type { Worktree, WorktreeRowView } from '../worktree/workspace-list/workspace-list-types'
import type { HomeProjectSection, HomeWorkspaceRow } from './home-project-groups'
import { MobileHomeShowMore } from './MobileHomeShowMore'

// Enough to see a project's state at a glance; "Show more" opens the rest in place.
const PROJECT_ROWS_SHOWN = 5
// The desktop's default card: branch, PR, host and inline agents.
const CARD_DETAILS = getWorktreeCardDetails(DEFAULT_WORKTREE_CARD_PROPERTIES, {
  compactWorktreeCards: false,
  newCardStyle: false
})
const NO_VIEW: WorktreeRowView = {}

function rowView(entry: HomeWorkspaceRow, nameComputer: boolean): WorktreeRowView {
  return nameComputer
    ? {
        hostContextLabel: entry.computer,
        ...(entry.executionHost ? { hostContextHostId: entry.executionHost.id } : {})
      }
    : NO_VIEW
}

/** One Activity project, as the desktop's sidebar draws it: its workspaces under a foldable header. */
export const MobileHomeProjectSection = memo(function MobileHomeProjectSection(props: {
  section: HomeProjectSection
  /** More than one computer lists workspaces, so each row names its own. */
  nameComputer: boolean
  now: number
  collapsed: boolean
  /** No section sits above it. */
  first: boolean
  onToggle: (key: string) => void
  onOpen: (item: Worktree, paneKey?: string) => void
  /** Hold a row to delete its workspace. */
  onDelete?: (entry: HomeWorkspaceRow) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const [showAll, setShowAll] = useState(false)
  const { section } = props
  const hidden = section.rows.length - PROJECT_ROWS_SHOWN
  const shown = showAll || hidden <= 0 ? section.rows : section.rows.slice(0, PROJECT_ROWS_SHOWN)
  const count = section.needsYouCount
  const needsYou =
    count === 0
      ? undefined
      : count === 1
        ? t('components.hostCard.needsYou_one', '{{count}} needs you', { count })
        : t('components.hostCard.needsYou_other', '{{count}} need you', { count })
  const working =
    section.workingCount > 0
      ? t('home.projects.working', '{{count}} working', { count: section.workingCount })
      : undefined
  return (
    <>
      <SectionHeader
        title={section.label}
        count={section.rows.length}
        accessibilityLabel={[section.label, section.rows.length, needsYou, working]
          .filter((part) => part !== undefined)
          .join(', ')}
        trailing={
          needsYou || working ? (
            <View style={styles.trailing} accessibilityElementsHidden>
              {working ? <Text style={styles.working}>{working}</Text> : null}
              <CountBadge count={section.needsYouCount} />
            </View>
          ) : undefined
        }
        expanded={!props.collapsed}
        onToggle={() => props.onToggle(section.key)}
        first={props.first}
      />
      {props.collapsed ? null : (
        <View style={styles.rows}>
          {shown.map((entry) => (
            <View
              key={entry.key}
              style={entry.deleting ? styles.deleting : undefined}
              pointerEvents={entry.deleting ? 'none' : 'auto'}
              accessibilityState={{
                busy: entry.deleting === true,
                disabled: entry.deleting === true
              }}
            >
              <WorktreeListRow
                item={entry.row}
                view={rowView(entry, props.nameComputer)}
                isReadOnly={false}
                status={entry.status}
                repoColor={DEFAULT_REPO_BADGE_COLOR}
                hideRepo
                cardDetails={CARD_DETAILS}
                agentActivityDisplayMode="compact"
                onPress={props.onOpen}
                onAgentPress={props.onOpen}
                {...(props.onDelete ? { onLongPress: () => props.onDelete?.(entry) } : {})}
                statusLive
                activityLabel={
                  entry.deleting
                    ? t('home.workspaceDelete.deletingRow', 'Deleting…')
                    : entry.activityAt > 0
                      ? formatTimeAgo(entry.activityAt, props.now, t)
                      : undefined
                }
              />
            </View>
          ))}
          {hidden > 0 ? (
            <MobileHomeShowMore
              hidden={hidden}
              open={showAll}
              onToggle={() => setShowAll((all) => !all)}
            />
          ) : null}
        </View>
      )}
    </>
  )
}, areStructurallyEqual)

const stylesSheet = themedStyleSheet((colors) => ({
  // Edge to edge, as the computer's own list draws these rows.
  rows: { marginHorizontal: -spacing.lg },
  deleting: { opacity: feedback.disabledOpacity },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  working: { ...type.footnote, color: colors.textMuted, fontVariant: ['tabular-nums'] }
}))
