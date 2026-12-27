import React from 'react'
import { Folder } from 'lucide-react'
import { AgentQuestionIcon } from '@/components/agent/status/AgentQuestionIcon'
import { BotAvatar } from '@/components/bots/avatars/BotAvatar'
import { openBotFromSidebar } from '@/components/bots/sidebar/rows/BotRow'
import { RepoMark } from '@/components/repo/RepoMark'
import { useTranslate } from '@/i18n/use-translate'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { SidebarSectionHeader } from '../SidebarSectionHeader'
import {
  useProjectNameForNeed,
  useSidebarNeedsYou,
  type SidebarNeed
} from './use-sidebar-needs-you'

function NeedMark({ need }: { need: SidebarNeed }): React.JSX.Element {
  if (need.kind === 'bot') {
    return <BotAvatar bot={need.bot} className="size-5" />
  }
  return need.repo ? (
    <RepoMark repo={need.repo} size="md" />
  ) : (
    <Folder className="size-4 text-muted-foreground" aria-hidden />
  )
}

function NeedRow({ need, onOpen }: { need: SidebarNeed; onOpen: () => void }): React.JSX.Element {
  const projectName = useProjectNameForNeed(need)
  const open = (): void => {
    if (need.kind === 'bot') {
      openBotFromSidebar(need.bot, onOpen)
      return
    }
    activateAndRevealWorkspace(need.id, { executionHostId: need.hostId })
    onOpen()
  }
  return (
    <li>
      <button
        type="button"
        onClick={open}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left transition-colors hover:bg-worktree-sidebar-accent hover:text-worktree-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
      >
        <span className="flex size-5 shrink-0 items-center justify-center">
          <NeedMark need={need} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] leading-4">{need.name}</span>
        {projectName ? (
          <span className="min-w-0 max-w-[40%] shrink truncate text-[11px] text-muted-foreground">
            {projectName}
          </span>
        ) : null}
        <AgentQuestionIcon className="size-3.5 shrink-0" />
      </button>
    </li>
  )
}

/** What waits on the user's answer, above every other section; nothing waiting leaves no trace. */
export default function SidebarNeedsYouSection({
  botsShown,
  onOpen
}: {
  botsShown: boolean
  onOpen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const needs = useSidebarNeedsYou(botsShown)
  if (needs.length === 0) {
    return null
  }
  const title = t('sidebar.needsYou.title', 'Needs you · {{count}}', { count: needs.length })
  return (
    <section
      aria-label={title}
      data-sidebar-needs-you=""
      className="flex shrink-0 flex-col border-b border-worktree-sidebar-section-divider pb-2"
    >
      <SidebarSectionHeader title={title} sectionId="needs-you" actions={null} />
      <ul className="max-h-40 overflow-y-auto px-1 scrollbar-sleek">
        {needs.map((need) => (
          <NeedRow key={`${need.kind}:${need.key}`} need={need} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  )
}
