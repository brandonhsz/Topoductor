import { useEffect, useState } from 'react'
import { Monitor, Server, Smartphone } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { AccountDevicesState } from '../../../../../../shared/account-devices/account-devices-state'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'

type AccountDeviceRow = Extract<AccountDevicesState, { status: 'on' }>['devices'][number]

export function useAccountDevices(): AccountDevicesState | null {
  const [state, setState] = useState<AccountDevicesState | null>(null)
  useEffect(() => {
    const api = window.api.accountDevices
    if (!api) {
      return
    }
    let live = true
    void api.state().then((current) => live && setState(current))
    const unsubscribe = api.onChanged(setState)
    return () => {
      live = false
      unsubscribe()
    }
  }, [])
  return state
}

const KIND_ICON = { desktop: Monitor, server: Server, mobile: Smartphone } as const

/** The devices signed in to this Topo account: each computer links to the others on its own. */
export function AccountDevicesSection(): React.JSX.Element | null {
  const t = useTranslate()
  const state = useAccountDevices()
  if (!window.api.accountDevices || !state) {
    return null
  }
  const others = state.status === 'on' ? state.devices.filter((device) => !device.self) : []
  return (
    <div data-settings-section="account-devices" className="scroll-mt-8 space-y-2">
      <h3 className="border-x border-transparent px-4 text-xs font-medium text-muted-foreground">
        {t('components.settings.accountDevices.heading', 'Your devices')}
      </h3>
      <div className="rounded-lg border border-border bg-card px-4 py-3">
        <p className="text-xs text-muted-foreground">
          {state.status === 'on'
            ? t(
                'components.settings.accountDevices.description',
                'Every computer, server and phone signed in to your Topo account links to the others over Relay, end-to-end encrypted, with no pairing step.'
              )
            : state.status === 'unavailable'
              ? t(
                  'components.settings.accountDevices.unavailable',
                  'Topo Cloud can’t be reached right now ({{error}}). Your devices link again once it answers.',
                  { error: state.error }
                )
              : t(
                  'components.settings.accountDevices.signedOut',
                  'Sign in to your Topo account to link every device you sign in on, with no pairing step.'
                )}
        </p>
        {state.status === 'on' ? (
          others.length === 0 ? (
            <p className="pt-2 text-xs text-muted-foreground">
              {t(
                'components.settings.accountDevices.none',
                'No other device is signed in yet. Sign in on another computer or phone and it shows up here.'
              )}
            </p>
          ) : (
            <ul className="divide-y divide-border pt-1">
              {others.map((device) => (
                <AccountDeviceListRow key={device.machineId} device={device} />
              ))}
            </ul>
          )
        ) : null}
      </div>
    </div>
  )
}

function AccountDeviceListRow({ device }: { device: AccountDeviceRow }): React.JSX.Element {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const Icon = KIND_ICON[device.kind]
  const api = window.api.accountDevices
  const linkLabel =
    device.revokedAt !== null
      ? t('components.settings.accountDevices.revoked', 'Unlinked')
      : device.link === 'linked'
        ? t('components.settings.accountDevices.linked', 'Linked')
        : device.link === 'dismissed'
          ? t('components.settings.accountDevices.dismissed', 'Removed from servers')
          : device.link === 'paired-by-hand'
            ? t('components.settings.accountDevices.pairedByHand', 'Paired with a link')
            : device.host
              ? t('components.settings.accountDevices.linking', 'Linking…')
              : null
  return (
    <li className="flex items-center gap-3 py-2">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm text-foreground">{device.label}</div>
        <div className="truncate text-xs text-muted-foreground">
          {device.online
            ? t('components.settings.accountDevices.online', 'Online')
            : t('components.settings.accountDevices.offline', 'Offline')}
          {' · '}
          {device.platform}
        </div>
      </div>
      {linkLabel ? <Badge variant="compactMuted">{linkLabel}</Badge> : null}
      {device.revokedAt === null && api ? (
        <div className="flex shrink-0 gap-1">
          {device.link === 'dismissed' ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => void api.relink({ machineId: device.machineId })}
            >
              {t('components.settings.accountDevices.relink', 'Link again')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={confirming ? 'destructive' : 'ghost'}
            size="xs"
            disabled={busy}
            onBlur={() => setConfirming(false)}
            onClick={() => {
              if (!confirming) {
                setConfirming(true)
                return
              }
              setBusy(true)
              void api.revoke({ machineId: device.machineId }).finally(() => {
                setBusy(false)
                setConfirming(false)
              })
            }}
          >
            {confirming
              ? t('components.settings.accountDevices.confirmUnlink', 'Unlink and sign out')
              : t('components.settings.accountDevices.unlink', 'Unlink')}
          </Button>
        </div>
      ) : null}
    </li>
  )
}
