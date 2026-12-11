import { memo } from 'react'
import { View } from 'react-native'
import { ListGroup, ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { HomeWorkflowRun } from '../workflows/use-home-workflow-runs'
import { workspaceName } from '../workflows/workflow-run-presentation'
import { homeSectionStylesSheet } from './more/home-section-styles'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

const ASKS_SHOWN = 3

/** Activity's first section: workflow runs waiting at «Your turn»; Workflows answers them. */
export const MobileHomeWorkflowAsks = memo(function MobileHomeWorkflowAsks(props: {
  runs: readonly HomeWorkflowRun[]
  onOpen: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(homeSectionStylesSheet)
  const colors = useMobileColors()
  return (
    <>
      <MobileHomeSectionHeading
        title={t('home.workflows.yourTurn', 'Your turn')}
        count={props.runs.length}
        aside={t('home.workflows.open', 'Open Workflows')}
        onAsidePress={props.onOpen}
        first
      />
      <ListGroup>
        {props.runs.slice(0, ASKS_SHOWN).map((run) => (
          <ListRow
            key={`${run.hostId}:${run.id}`}
            title={run.flowName || t('home.workflows.untitled', 'Workflow')}
            subtitle={workspaceName(run.worktreeId)}
            leading={<View style={[styles.dot, { backgroundColor: colors.agentQuestion }]} />}
            navigates
            onPress={props.onOpen}
          />
        ))}
      </ListGroup>
    </>
  )
})
