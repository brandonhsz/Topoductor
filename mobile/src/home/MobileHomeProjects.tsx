import { useCallback, useEffect, useRef } from 'react'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useOpenMobileSession } from '../session/use-open-mobile-session'
import { useSerializedStoredState } from '../storage/use-serialized-stored-state'
import { getWorktreeRowIdentity } from '../worktree/row-presentation/worktree-host-row-identity'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import type { HomeProjectGroups, HomeWorkspaceRow } from './home-project-groups'
import {
  loadHomeProjectFolds,
  NO_HOME_PROJECT_FOLDS,
  saveHomeProjectFolds,
  isHomeProjectOpen
} from './home-project-folds'
import { MobileHomeProjectSection } from './MobileHomeProjectSection'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

/** Activity's Projects, each folding its workspaces; while a computer's first read is out, only their heading. */
export function MobileHomeProjects(props: {
  projects: HomeProjectGroups
  /** A computer that hasn't read yet will likely bring workspaces. */
  awaiting: boolean
  now: number
  /** No section sits above it. */
  first: boolean
  onDelete?: (entry: HomeWorkspaceRow) => void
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
  const { sections, computerCount } = props.projects
  const chosen = folds.value
  const projectCount = sections.length
  const toggle = useCallback(
    (key: string) => {
      const next = { ...chosen, [key]: !isHomeProjectOpen(chosen, key, projectCount) }
      setValue(next)
      persist(next)
    },
    [chosen, projectCount, setValue, persist]
  )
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
  if (projectCount === 0 && !props.awaiting) {
    return null
  }
  // A lone project's own header names the section.
  const headed = projectCount !== 1
  return (
    <>
      {headed ? (
        <MobileHomeSectionHeading
          flush
          title={t('home.projects.heading', 'Projects')}
          first={props.first}
        />
      ) : null}
      {sections.map((section) => (
        <MobileHomeProjectSection
          key={section.key}
          section={section}
          nameComputer={computerCount > 1}
          now={props.now}
          collapsed={!isHomeProjectOpen(chosen, section.key, projectCount)}
          first={!headed && props.first}
          onToggle={toggle}
          onOpen={open}
          {...(props.onDelete ? { onDelete: props.onDelete } : {})}
        />
      ))}
    </>
  )
}
