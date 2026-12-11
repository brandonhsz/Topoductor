import { memo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../src/shared/repository/appearance/repo-badge-color'
import {
  DEFAULT_WORKTREE_CARD_PROPERTIES,
  getWorktreeCardDetails
} from '../../../src/shared/worktree/row-display/card-properties'
import { SectionHeader } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { formatTimeAgo } from '../worktree/agent-lineage/agent-row-display'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import { WorktreeListRow } from '../worktree/row-presentation/WorktreeListRow'
import type { Worktree, WorktreeRowView } from '../worktree/workspace-list/workspace-list-types'
import type { HomeProjectSection, HomeWorkspaceRow } from './home-project-groups'
import { homeListStylesSheet } from './home-list-styles'

// Enough to see a project's state at a glance; "Show more" opens the rest in place.
export const PROJECT_ROWS_SHOWN = 5
// The desktop's default card: branch, PR, host and inline agents.
const CARD_DETAILS = getWorktreeCardDetails(DEFAULT_WORKTREE_CARD_PROPERTIES, {
  compactWorktreeCards: false,
  newCardStyle: false
})
const NO_VIEW: WorktreeRowView = {}
// (44 - 18) / 2: the toggle's touch target reaches 44 pt.
const MORE_HIT_SLOP = { top: 13, bottom: 13, left: 12, right: 12 } as const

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
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const listStyles = useThemedStyles(homeListStylesSheet)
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
  return (
    <>
      <SectionHeader
        title={section.label}
        count={section.rows.length}
        accessibilityLabel={[section.label, section.rows.length, needsYou]
          .filter((part) => part !== undefined)
          .join(', ')}
        trailing={
          needsYou ? (
            <View style={listStyles.countBadge} accessibilityElementsHidden>
              <Text style={listStyles.countBadgeText}>{section.needsYouCount}</Text>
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
            <WorktreeListRow
              key={entry.key}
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
              statusLive
              activityLabel={
                entry.activityAt > 0 ? formatTimeAgo(entry.activityAt, props.now, t) : undefined
              }
            />
          ))}
          {hidden > 0 ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={MORE_HIT_SLOP}
              onPress={() => setShowAll((all) => !all)}
              style={({ pressed }) => [styles.more, pressed && pressedStyle]}
            >
              <Text style={styles.moreText}>
                {showAll
                  ? t('home.projects.showFewer', 'Show fewer')
                  : t('home.projects.showMore', 'Show {{count}} more', { count: hidden })}
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </>
  )
}, areStructurallyEqual)

const stylesSheet = themedStyleSheet((colors) => ({
  // Edge to edge, as the computer's own list draws these rows.
  rows: { marginHorizontal: -spacing.lg },
  more: { paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  moreText: { ...type.footnote, color: colors.accent }
}))
