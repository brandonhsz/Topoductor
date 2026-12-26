// A server row's ⋯: the user's other hosts, to send the server to (Send where it's missing, Update
// where it differs) or take it off (Also on). Opening it compares the hosts afresh.
import React, { useCallback, useRef, useState } from 'react'
import { Ellipsis, Loader2, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { botToolErrorMessage } from '@/components/bots/tools/bot-tools-client'
import { receiveMcpServer, removeMcpServer } from '@/runtime/mcp-servers/mcp-servers-client'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { openMcpServersSettings } from '../navigation/open-mcp-servers-settings'
import { mcpServerTitle } from './mcp-server-words'
import { McpSendHostLine } from './McpSendHostLine'
import { readSendKeys, writeSendKeys } from './use-mcp-send-hosts'
import {
  mcpHostPresenceOf,
  newMcpDigestNonce,
  readMcpHostDigests,
  removeMcpServerFromHost,
  sendMcpServerToHost,
  type McpHostPresence,
  type McpSendHost,
  type McpSendOutcome
} from './mcp-server-send-to-hosts'

type BusyKeys = ReadonlySet<string>

/** Runs `work` with `key` marked busy; a failure shows as a toast. */
async function runMarkedBusy(
  key: string,
  setBusy: (change: (current: BusyKeys) => BusyKeys) => void,
  work: () => Promise<void>
): Promise<void> {
  setBusy((current) => new Set([...current, key]))
  try {
    await work()
  } catch (caught) {
    toast.error(botToolErrorMessage(caught))
  } finally {
    setBusy((current) => new Set([...current].filter((entry) => entry !== key)))
  }
}

type Comparison = {
  source: 'checking' | 'ready' | 'failed'
  byHost: Record<string, McpHostPresence>
}

export function McpServerSendMenu({
  source,
  server,
  hosts
}: {
  source: RuntimeClientTarget
  server: { id: string; name: string }
  hosts: readonly McpSendHost[]
}): React.JSX.Element {
  const t = useTranslate()
  const title = mcpServerTitle(server.name)
  const [comparison, setComparison] = useState<Comparison>({ source: 'checking', byHost: {} })
  const [busy, setBusy] = useState<BusyKeys>(new Set())
  const [confirming, setConfirming] = useState<string | null>(null)
  const [sendKeys, setSendKeys] = useState(readSendKeys)
  const generation = useRef(0)

  const compare = useCallback(async () => {
    const current = ++generation.current
    const checking = Object.fromEntries(
      hosts.map((host) => [host.key, { kind: 'checking' } as const])
    )
    setComparison({ source: 'checking', byHost: checking })
    const nonce = newMcpDigestNonce()
    const [own, ...others] = await Promise.all([
      readMcpHostDigests(source, nonce),
      ...hosts.map((host) => readMcpHostDigests(host.target, nonce))
    ])
    if (current !== generation.current) {
      return
    }
    const sourceDigest = Array.isArray(own)
      ? own.find((entry) => entry.id === server.id)?.digest
      : undefined
    if (!sourceDigest) {
      setComparison({ source: 'failed', byHost: {} })
      return
    }
    const byHost: Record<string, McpHostPresence> = {}
    hosts.forEach((host, i) => {
      const digests = others[i]!
      byHost[host.key] = Array.isArray(digests)
        ? mcpHostPresenceOf(server.name, sourceDigest, digests)
        : { kind: digests }
    })
    setComparison({ source: 'ready', byHost })
  }, [hosts, server.id, server.name, source])

  const withBusy = (key: string, work: () => Promise<void>): Promise<void> =>
    runMarkedBusy(key, setBusy, work)

  const announceSent = (host: McpSendHost, { received, sent, keysSent }: McpSendOutcome): void => {
    const name = { name: title, host: host.name }
    const heading = received.replaced
      ? t('settings.mcpServers.send.updated', '{{name}} updated on {{host}}', name)
      : t('settings.mcpServers.send.sent', '{{name}} sent to {{host}}', name)
    const openThere = {
      label: t('settings.mcpServers.send.openThere', 'Open there'),
      onClick: () => openMcpServersSettings(host.target, received.server.id)
    }
    if (received.keysDropped) {
      toast.warning(heading, {
        description: t(
          'settings.mcpServers.send.keysDropped',
          '{{host}} has no system keyring, so it can’t save keys. Add them there.',
          name
        ),
        action: openThere
      })
      return
    }
    if (sent.signIn) {
      toast(heading, {
        description: t('settings.mcpServers.send.signInThere', 'Sign in there to finish.'),
        action: openThere
      })
      return
    }
    const description = keysSent
      ? t('settings.mcpServers.send.keysIncluded', 'Saved headers and keys included')
      : sent.keysLeftBehind
        ? t(
            'settings.mcpServers.send.keysLeftBehind',
            'Its keys come from a source on this host, so they weren’t sent.'
          )
        : undefined
    toast.success(heading, {
      ...(description ? { description } : {}),
      ...(received.replaced
        ? {}
        : {
            action: {
              label: t('settings.mcpServers.send.undo', 'Undo'),
              onClick: () =>
                void removeMcpServer(host.target, received.server.id).catch((caught: unknown) =>
                  toast.error(botToolErrorMessage(caught))
                )
            }
          })
    })
  }

  const send = (host: McpSendHost): Promise<void> =>
    withBusy(host.key, async () => {
      announceSent(host, await sendMcpServerToHost(source, server.id, host.target, sendKeys))
      await compare()
    })

  const sendToAll = (targets: readonly McpSendHost[]): void => {
    for (const host of targets) {
      void send(host)
    }
  }

  const remove = (host: McpSendHost, id: string): Promise<void> =>
    withBusy(host.key, async () => {
      setConfirming(null)
      const kept = await removeMcpServerFromHost(host.target, id)
      toast(
        t('settings.mcpServers.send.removed', '{{name}} removed from {{host}}', {
          name: title,
          host: host.name
        }),
        kept
          ? {
              action: {
                label: t('settings.mcpServers.send.undo', 'Undo'),
                onClick: () =>
                  void receiveMcpServer(host.target, kept).catch((caught: unknown) =>
                    toast.error(botToolErrorMessage(caught))
                  )
              }
            }
          : {}
      )
      await compare()
    })

  const presenceOf = (host: McpSendHost): McpHostPresence =>
    comparison.byHost[host.key] ?? { kind: 'checking' }
  const sendable = hosts.filter((host) => {
    const kind = presenceOf(host).kind
    return kind !== 'same'
  })
  const alsoOn = hosts.filter((host) => {
    const kind = presenceOf(host).kind
    return kind === 'same' || kind === 'different'
  })
  const ready = (host: McpSendHost): boolean => {
    const kind = presenceOf(host).kind
    return (kind === 'missing' || kind === 'different') && !busy.has(host.key)
  }
  const toAll = sendable.filter(ready)

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        setConfirming(null)
        if (open) {
          void compare()
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('settings.mcpServers.send.actions', '{{name}} actions', { name: title })}
        >
          <Ellipsis className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {comparison.source === 'failed' ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {t(
              'settings.mcpServers.send.sourceFailed',
              'Couldn’t compare this server with your other hosts. This host may need a newer Topo.'
            )}
          </p>
        ) : (
          <>
            <DropdownMenuLabel>{t('settings.mcpServers.send.sendTo', 'Send to')}</DropdownMenuLabel>
            {sendable.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {t('settings.mcpServers.send.everywhere', 'Already on all your hosts')}
              </p>
            ) : null}
            {sendable.map((host) => {
              const presence = presenceOf(host)
              return (
                <DropdownMenuItem
                  key={host.key}
                  disabled={!ready(host)}
                  onSelect={(event) => {
                    event.preventDefault()
                    void send(host)
                  }}
                >
                  <McpSendHostLine name={host.name} presence={presence} t={t} />
                  {busy.has(host.key) ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : presence.kind === 'missing' || presence.kind === 'different' ? (
                    <span className="text-xs text-muted-foreground">
                      {presence.kind === 'missing'
                        ? t('settings.mcpServers.send.send', 'Send')
                        : t('settings.mcpServers.send.update', 'Update')}
                    </span>
                  ) : null}
                </DropdownMenuItem>
              )
            })}
            {alsoOn.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>
                  {t('settings.mcpServers.send.alsoOn', 'Also on')}
                </DropdownMenuLabel>
                {alsoOn.map((host) => {
                  const presence = presenceOf(host)
                  const id = 'id' in presence ? presence.id : null
                  if (id && confirming === host.key) {
                    return (
                      <React.Fragment key={host.key}>
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={(event) => {
                            event.preventDefault()
                            void remove(host, id)
                          }}
                        >
                          <Trash2 />
                          {t('settings.mcpServers.send.confirmRemove', 'Remove from {{host}}', {
                            host: host.name
                          })}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={(event) => {
                            event.preventDefault()
                            setConfirming(null)
                          }}
                        >
                          {t('settings.mcpServers.send.cancel', 'Cancel')}
                        </DropdownMenuItem>
                      </React.Fragment>
                    )
                  }
                  return (
                    <DropdownMenuItem
                      key={host.key}
                      disabled={!id || busy.has(host.key)}
                      aria-label={t(
                        'settings.mcpServers.send.removeFrom',
                        'Remove {{name}} from {{host}}',
                        {
                          name: title,
                          host: host.name
                        }
                      )}
                      onSelect={(event) => {
                        event.preventDefault()
                        setConfirming(host.key)
                      }}
                    >
                      <McpSendHostLine name={host.name} presence={presence} t={t} />
                      {busy.has(host.key) ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="text-muted-foreground" />
                      )}
                    </DropdownMenuItem>
                  )
                })}
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={toAll.length < 2}
              onSelect={(event) => {
                event.preventDefault()
                sendToAll(toAll)
              }}
            >
              <Send />
              <span className="flex-1">
                {t('settings.mcpServers.send.toAll', 'Send to all hosts')}
              </span>
              {toAll.length > 1 ? (
                <span className="text-xs text-muted-foreground">{toAll.length}</span>
              ) : null}
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem
              checked={sendKeys}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) => {
                setSendKeys(checked)
                writeSendKeys(checked)
              }}
            >
              {t('settings.mcpServers.send.includeKeys', 'Include saved headers and keys')}
            </DropdownMenuCheckboxItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
