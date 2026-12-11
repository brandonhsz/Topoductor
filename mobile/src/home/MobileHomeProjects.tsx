import { Fragment, useCallback, useEffect, useRef } from 'react'
import { Text, View } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useOpenMobileSession } from '../session/use-open-mobile-session'
import { useSerializedStoredState } from '../storage/use-serialized-stored-state'
import { spacing, type } from '../theme/mobile-theme'
import { useThemedStyles } from '../theme/themed-styles'
import { getWorktreeRowIdentity } from '../worktree/row-presentation/worktree-host-row-identity'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import type { HomeProjectGroups, HomeWorkspaceRow } from './home-project-groups'
import {
  loadHomeProjectFolds,
  NO_HOME_PROJECT_FOLDS,
  saveHomeProjectFolds,
  toggleHomeProjectFold
} from './home-project-folds'
import { homeListStylesSheet } from './home-list-styles'
import { MobileHomeProjectSection, PROJECT_ROWS_SHOWN } from './MobileHomeProjectSection'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

/** Activity's Projects, each with its workspaces; while a computer's first read is out, quiet room for its rows. */
export function MobileHomeProjects(props: {
  projects: HomeProjectGroups
  /** Rows a computer that hasn't read yet will likely bring; drawn as room while none are listed. */
  awaitingRows: number
  now: number
  /** No section sits above it. */
  first: boolean
}) {
  const t = useMobileTranslation()
  const openMobileSession = useOpenMobileSession()
  const folds = useSerializedStoredState(
    NO_HOME_PROJECT_FOLDS,
    loadHomeProjectFolds,
    saveHomeProjectFolds
  )
  const { refresh, setValue, persist } = folds
  useEffect(() => refresh(), [refresh])
  const folded = folds.value
  const toggle = useCallback(
    (key: string) => {
      const next = toggleHomeProjectFold(folded, key)
      setValue(next)
      persist(next)
    },
    [folded, setValue, persist]
  )
  const { sections, computerCount } = props.projects
  // Rows keep one open callback, so a read that leaves a row alone doesn't re-render it; a skipped
  // row still holds its older copy of the workspace, so entries go by identity, not by object.
  const entries = useRef(new Map<string, HomeWorkspaceRow>())
  useEffect(() => {
    const next = new Map<string, HomeWorkspaceRow>()
    for (const entry of sections.flatMap((section) => section.rows)) {
      const identity = getWorktreeRowIdentity(entry.row)
      if (!next.has(identity)) {
        next.set(identity, entry)
      }
    }
    entries.current = next
  }, [sections])
  // As the Workspaces tab opens an agent: on its computer, Back returning to Home.
  const open = useCallback(
    (item: Worktree, paneKey?: string) => {
      const entry = entries.current.get(getWorktreeRowIdentity(item))
      if (!entry) {
        return
      }
      openMobileSession({
        hostId: entry.hostId,
        worktreeId: item.worktreeId,
        name: item.displayName || item.repo,
        ...(entry.executionHost ? { executionHost: entry.executionHost.id } : {}),
        standalone: true,
        ...(paneKey ? { paneKey } : {})
      })
    },
    [openMobileSession]
  )
  if (sections.length === 0) {
    return props.awaitingRows > 0 ? (
      <ProjectsResting
        title={t('home.projects.heading', 'Projects')}
        rows={Math.min(PROJECT_ROWS_SHOWN, props.awaitingRows)}
        first={props.first}
      />
    ) : null
  }
  return (
    <>
      {sections.map((section, index) => (
        <MobileHomeProjectSection
          key={section.key}
          section={section}
          nameComputer={computerCount > 1}
          now={props.now}
          collapsed={folded.includes(section.key)}
          first={props.first && index === 0}
          onToggle={toggle}
          onOpen={open}
        />
      ))}
    </>
  )
}

const RESTING_KEYS = ['first', 'second', 'third', 'fourth', 'fifth'] as const

/** Room for a computer's first rows: a header and empty row lines, hidden from screen readers. */
function ProjectsResting(props: { title: string; rows: number; first: boolean }) {
  const styles = useThemedStyles(homeListStylesSheet)
  return (
    <>
      <MobileHomeSectionHeading title={props.title} first={props.first} />
      <View
        style={styles.group}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {RESTING_KEYS.slice(0, props.rows).map((key, index) => (
          <Fragment key={key}>
            {index > 0 ? <View style={styles.separator} /> : null}
            <View style={restingRowStyle}>
              <Text style={type.rowTitle}> </Text>
              <Text style={type.meta}> </Text>
            </View>
          </Fragment>
        ))}
      </View>
    </>
  )
}

// A workspace row's text box: its padding and the gap between its name and branch lines.
const restingRowStyle = { paddingVertical: spacing.md, gap: spacing.xxs }
