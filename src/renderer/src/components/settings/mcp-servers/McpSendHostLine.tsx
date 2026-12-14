// One host's line in a server's ⋯: its name, and where the server stands there.
import React from 'react'
import { cn } from '@/lib/class-names'
import type { Translate } from '@/i18n/use-translate'
import type { McpHostPresence } from './mcp-server-send-to-hosts'

function presenceLine(presence: McpHostPresence, t: Translate): string {
  switch (presence.kind) {
    case 'checking':
      return t('settings.mcpServers.send.checking', 'Checking…')
    case 'missing':
      return t('settings.mcpServers.send.missing', 'Not there yet')
    case 'different':
      return t('settings.mcpServers.send.different', 'Different settings')
    case 'same':
      return t('settings.mcpServers.send.same', 'Same as here')
    case 'outdated':
      return t('settings.mcpServers.send.outdated', 'Needs a newer Topo')
    case 'unreachable':
      return t('settings.mcpServers.send.unreachable', 'Can’t reach it')
  }
}

const PRESENCE_DOT: Record<McpHostPresence['kind'], string> = {
  checking: 'bg-muted-foreground/40',
  missing: 'bg-muted-foreground/60',
  different: 'bg-status-warning',
  same: 'bg-status-success',
  outdated: 'bg-muted-foreground/40',
  unreachable: 'bg-muted-foreground/40'
}

export function McpSendHostLine({
  name,
  presence,
  t
}: {
  name: string
  presence: McpHostPresence
  t: Translate
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span
        aria-hidden
        className={cn('size-1.5 shrink-0 rounded-full', PRESENCE_DOT[presence.kind])}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {presenceLine(presence, t)}
        </span>
      </span>
    </span>
  )
}
