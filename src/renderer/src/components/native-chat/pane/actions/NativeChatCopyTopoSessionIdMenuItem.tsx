import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { beginAsyncClipboardCopy, copyClipboardText } from '@/lib/clipboard/copy-clipboard-text'
import { useTranslate } from '@/i18n/use-translate'

export type CopyTopoIdMenuItemCopy = {
  label: string
  tooltip: string
  copied: string
  failed: string
}

// Module level: React Compiler can't lower try/catch/finally inside a component.
async function copyTopoId(
  resolveTopoSessionId: () => Promise<string | null>,
  copy: CopyTopoIdMenuItemCopy,
  onSettled: (() => void) | undefined
): Promise<void> {
  const isCurrent = beginAsyncClipboardCopy()
  try {
    const topoSessionId = await resolveTopoSessionId()
    if (!isCurrent()) {
      return
    }
    if (topoSessionId) {
      await copyClipboardText({
        text: topoSessionId,
        successMessage: copy.copied,
        failureMessage: copy.failed
      })
    } else {
      toast.error(copy.failed)
    }
  } catch {
    if (isCurrent()) {
      toast.error(copy.failed)
    }
  } finally {
    onSettled?.()
  }
}

/** Copies a Topo id the host resolves at click, `topo_session_id:<id>`; null resolves as a failure. */
export function CopyTopoIdMenuItem({
  resolveTopoSessionId,
  copy,
  icon,
  onSettled
}: {
  resolveTopoSessionId: () => Promise<string | null>
  copy: CopyTopoIdMenuItemCopy
  icon?: React.ReactNode
  onSettled?: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuItem onSelect={() => void copyTopoId(resolveTopoSessionId, copy, onSettled)}>
          {icon}
          {copy.label}
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
        {copy.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copies the chat's Topo session ID from the host: `topo_session_id:<root>`, which `/clear` keeps. */
export function NativeChatCopyTopoSessionIdMenuItem({
  resolveTopoSessionId,
  icon
}: {
  resolveTopoSessionId: () => Promise<string | null>
  icon?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CopyTopoIdMenuItem
      resolveTopoSessionId={resolveTopoSessionId}
      icon={icon}
      copy={{
        label: t('components.native-chat.contextMenu.copyTopoSessionId', 'Copy Topo Session ID'),
        tooltip: t(
          'components.native-chat.contextMenu.topoSessionIdTooltip',
          "Topo's ID for this chat, separate from the agent CLI's own session ID. Agents use it to refer to each other through Topo."
        ),
        copied: t(
          'components.native-chat.contextMenu.topoSessionIdCopied',
          'Topo session ID copied'
        ),
        failed: t(
          'components.native-chat.contextMenu.topoSessionIdCopyFailed',
          'Unable to copy Topo session ID'
        )
      }}
    />
  )
}
