// Settings › Computer: the account's computers the bot lives on, who has its turn, and how long
// the others wait before one takes over.
import { useContext, useEffect, useState } from 'react'
import { Monitor, Server, Timer } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import {
  BOT_MIRROR_DEFAULT_TAKEOVER_MS,
  BOT_MIRROR_METHODS,
  type BotMirrorStatus
} from '../../../../../shared/bot-mirror/bot-mirror-contract'
import type { Bot } from '../../../../../shared/bot-types'
import { useAccountDevices } from '../../settings/runtime-environments/pairing/account-devices-section'
import { botErrorMessage } from '../core/bot-presentation'
import {
  SettingsControlsOffContext,
  SettingsInsetGroup,
  SettingsInsetRow
} from '../settings-view/BotSettingsRows'
import { callBotMirror, holderOf, useBotMirror } from './bot-mirror-read'
import { useHostRowDetail, type HostRow } from './bot-mirror-host-rows'

const TAKEOVER_MINUTES = [1, 5, 15, 60] as const

/** The bot's own host's account id; null from a host that predates multihost bots. */
function useBotHostMachineId({ hostId }: Bot): string | null | undefined {
  const [machineId, setMachineId] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    callBotRpc<BotMirrorStatus>({ hostId }, BOT_MIRROR_METHODS.status)
      .then((status) => live && setMachineId(status.machineId))
      .catch(() => live && setMachineId(null))
    return () => {
      live = false
    }
  }, [hostId])
  return machineId
}

export function BotMirrorHostsGroup({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const devices = useAccountDevices()
  const ownMachineId = useBotHostMachineId(bot)
  const view = useBotMirror(bot)?.view ?? null
  const [takeoverMs, setTakeoverMs] = useState(BOT_MIRROR_DEFAULT_TAKEOVER_MS)
  const [busy, setBusy] = useState(false)
  if (!ownMachineId || devices?.status !== 'on') {
    return null
  }
  const listed = new Map(view?.hosts.map((host) => [host.machineId, host]))
  const rows: HostRow[] = devices.devices
    .filter((device) => device.kind !== 'mobile' && device.host && device.revokedAt === null)
    .map((device) => ({
      machineId: device.machineId,
      label: device.label,
      kind: device.kind,
      platform: device.platform,
      own: device.machineId === ownMachineId,
      mirror: listed.get(device.machineId) ?? null
    }))
  if (rows.length < 2) {
    return null
  }
  const editable = !controlsOff && !busy && (view === null || view.here === 'working')
  const currentTakeover = view?.takeoverAfterMs ?? takeoverMs
  const others = view
    ? view.hosts.filter((host) => host.machineId !== ownMachineId).map((host) => host.machineId)
    : []
  const run = (method: Parameters<typeof callBotMirror>[1], params: unknown): void => {
    setBusy(true)
    callBotMirror(bot, method, params)
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => setBusy(false))
  }
  const toggle = (machineId: string, on: boolean): void => {
    const next = on ? [...others, machineId] : others.filter((id) => id !== machineId)
    if (next.length === 0) {
      run(BOT_MIRROR_METHODS.unshare, { botId: bot.id })
      return
    }
    const method = view ? BOT_MIRROR_METHODS.setHosts : BOT_MIRROR_METHODS.share
    run(method, { botId: bot.id, hosts: next, takeoverAfterMs: currentTakeover })
  }
  const changeTakeover = (ms: number): void => {
    if (view) {
      run(BOT_MIRROR_METHODS.setHosts, { botId: bot.id, hosts: others, takeoverAfterMs: ms })
    } else {
      setTakeoverMs(ms)
    }
  }
  const holder = view ? holderOf(view) : null
  const foot = view?.cloudOff
    ? t(
        'bots.mirror.cloudOff',
        'Sign in to Topo Cloud for automatic takeover. Until then each computer only keeps a copy.'
      )
    : view && view.here !== 'working'
      ? t(
          'bots.mirror.changeFromHolder',
          'Change the computers from {{host}}, which has the turn.',
          {
            host: holder?.label ?? t('bots.mirror.anotherHost', 'another computer')
          }
        )
      : t(
          'bots.mirror.hostsFoot',
          'One computer works at a time. The others keep a live copy and take over if it is gone longer than the wait below. Secrets and accounts stay on each computer.'
        )
  const minutes = Math.round(currentTakeover / 60_000)
  const choices = TAKEOVER_MINUTES.some((n) => n === minutes)
    ? TAKEOVER_MINUTES
    : [...TAKEOVER_MINUTES, minutes]
  const waitLabel = t('bots.mirror.takeoverAfter', 'Take over after')
  return (
    <SettingsInsetGroup title={t('bots.mirror.hostsTitle', 'Computers')} foot={foot}>
      {rows.map((row) => (
        <HostRowView
          key={row.machineId}
          row={row}
          editable={editable}
          canMove={!busy && !controlsOff && view !== null && !view.cloudOff}
          onToggle={(on) => toggle(row.machineId, on)}
          onMove={() => run(BOT_MIRROR_METHODS.handOver, { botId: bot.id, to: row.machineId })}
        />
      ))}
      <SettingsInsetRow
        icon={<Timer />}
        title={waitLabel}
        end={
          <Select
            value={String(minutes)}
            disabled={!editable}
            onValueChange={(value) => changeTakeover(Number(value) * 60_000)}
          >
            <SelectTrigger size="sm" className="w-32 max-w-full" aria-label={waitLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {t('bots.mirror.minutes', '{{count}} min', { count: n })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </SettingsInsetGroup>
  )
}

function HostRowView({
  row,
  editable,
  canMove,
  onToggle,
  onMove
}: {
  row: HostRow
  editable: boolean
  canMove: boolean
  onToggle: (on: boolean) => void
  onMove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const detail = useHostRowDetail(row)
  const Icon = row.kind === 'server' ? Server : Monitor
  const movable = canMove && row.mirror !== null && !row.mirror.holder && row.mirror.ready
  return (
    <SettingsInsetRow
      icon={<Icon />}
      title={row.label}
      detail={detail}
      end={
        <span className="flex items-center gap-2">
          {movable ? (
            <Button type="button" variant="outline" size="xs" onClick={onMove}>
              {t('bots.mirror.moveHere', 'Move here')}
            </Button>
          ) : null}
          <Switch
            checked={row.own || row.mirror !== null}
            disabled={row.own || !editable}
            aria-label={t('bots.mirror.liveOn', 'Lives on {{host}}', { host: row.label })}
            onCheckedChange={onToggle}
          />
        </span>
      }
    />
  )
}
