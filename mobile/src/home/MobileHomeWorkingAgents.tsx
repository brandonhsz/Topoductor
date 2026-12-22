import { useState } from 'react'
import type { AgentListRow } from '../agents/agent-list-rows'
import { MobileAgentListRows, type AgentListRowHandlers } from '../agents/MobileAgentListRows'
import type { HostProfile } from '../host-catalog/host-profile'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'
import { MobileHomeShowMore } from './MobileHomeShowMore'

const ROWS_SHOWN = 6

/** Activity's Working: what each running agent is doing and where, workers folded under their coordinator. */
export function MobileHomeWorkingAgents(props: {
  rows: readonly AgentListRow[]
  /** Every working agent, folded workers included. */
  count: number
  hosts: readonly HostProfile[]
  handlers: AgentListRowHandlers
  first: boolean
}) {
  const t = useMobileTranslation()
  const [showAll, setShowAll] = useState(false)
  const hidden = props.rows.length - ROWS_SHOWN
  return (
    <>
      <MobileHomeSectionHeading
        flush
        title={t('agents.sections.working', 'Working')}
        count={props.count}
        first={props.first}
      />
      <MobileAgentListRows
        rows={showAll ? props.rows : props.rows.slice(0, ROWS_SHOWN)}
        footer="workspace"
        inlinePlace
        nameDesktop={props.hosts.length > 1}
        hosts={props.hosts}
        handlers={props.handlers}
      />
      {hidden > 0 ? (
        <MobileHomeShowMore
          hidden={hidden}
          open={showAll}
          onToggle={() => setShowAll((all) => !all)}
        />
      ) : null}
    </>
  )
}
