import { useEffect, useRef, useState } from 'react'
import { ListRow } from '../components/list/ListGroup'
import type { Translate } from '../i18n/mobile-i18n'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { openExternalLink } from '../platform/external-links/external-link'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import {
  SettingsEmptyRow,
  SettingsNote,
  SettingsScreen,
  SettingsSection
} from '../settings/settings-screen-frame'
import type { TopoAccountDeviceView, TopoAccountDevicesState } from './topo-account-device-sync'
import {
  relinkTopoAccountHost,
  signInToTopoAccountOnThisPhone,
  signOutOfTopoAccount,
  useTopoAccount
} from './topo-account-runtime'
import type { TopoAccountSignInCode } from './topo-account-sign-in'

type SignInPhase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'waiting'; code: TopoAccountSignInCode }
  | { kind: 'ended'; reason: 'denied' | 'expired' | 'failed' }

function kindLabel(t: Translate, kind: TopoAccountDeviceView['kind']): string {
  if (kind === 'mobile') {
    return t('settings.topoAccountScreen.kindPhone', 'Phone')
  }
  return kind === 'server'
    ? t('settings.topoAccountScreen.kindServer', 'Server')
    : t('settings.topoAccountScreen.kindComputer', 'Computer')
}

function linkLabel(t: Translate, device: TopoAccountDeviceView): string | undefined {
  switch (device.link) {
    case 'self':
      return t('settings.topoAccountScreen.thisPhone', 'This phone')
    case 'linked':
      return t('settings.topoAccountScreen.linked', 'Linked')
    case 'linking':
      return t('settings.topoAccountScreen.linking', 'Linking…')
    case 'dismissed':
      return t('settings.topoAccountScreen.removed', 'Removed')
    case 'none':
      return undefined
  }
}

function endedMessage(t: Translate, reason: 'denied' | 'expired' | 'failed'): string {
  if (reason === 'denied') {
    return t('settings.topoAccountScreen.signInDenied', 'Sign-in was declined.')
  }
  return reason === 'expired'
    ? t('settings.topoAccountScreen.signInExpired', 'The sign-in code expired. Try again.')
    : t('settings.topoAccountScreen.signInFailed', "Couldn't sign in to Topo. Try again.")
}

function DevicesSection({ devices }: { devices: TopoAccountDevicesState }) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const title = t('settings.topoAccountScreen.devices', 'Devices')
  if (devices.status === 'unavailable') {
    return (
      <SettingsSection title={title}>
        <SettingsEmptyRow>
          {t('settings.topoAccountScreen.devicesUnavailable', "Couldn't reach Topo Cloud.")}
        </SettingsEmptyRow>
      </SettingsSection>
    )
  }
  if (devices.status !== 'on') {
    return (
      <SettingsSection title={title}>
        <SettingsEmptyRow>
          {t('settings.topoAccountScreen.devicesLoading', 'Looking for your devices…')}
        </SettingsEmptyRow>
      </SettingsSection>
    )
  }
  return (
    <SettingsSection
      title={title}
      footer={t(
        'settings.topoAccountScreen.devicesNote',
        'Computers signed in to this account pair with this phone on their own while they are online.'
      )}
    >
      {devices.devices.map((device) => (
        <ListRow
          key={device.machineId}
          title={device.label}
          subtitle={kindLabel(t, device.kind)}
          subtitleNote={
            device.self
              ? undefined
              : device.online
                ? {
                    text: t('settings.topoAccountScreen.online', 'Online'),
                    color: colors.statusGreen
                  }
                : {
                    text: t('settings.topoAccountScreen.offline', 'Offline'),
                    color: colors.textMuted
                  }
          }
          value={linkLabel(t, device)}
          {...(device.link === 'dismissed'
            ? {
                onPress: () => relinkTopoAccountHost(device.machineId),
                accessibilityLabel: t(
                  'settings.topoAccountScreen.linkAgain',
                  'Link {{device}} again',
                  {
                    device: device.label
                  }
                )
              }
            : {})}
        />
      ))}
    </SettingsSection>
  )
}

export default function TopoAccountScreen({ onBack }: { onBack: () => void }) {
  const t = useMobileTranslation()
  const { session, devices } = useTopoAccount()
  const [phase, setPhase] = useState<SignInPhase>({ kind: 'idle' })
  const [signingOut, setSigningOut] = useState(false)
  const [openFailed, setOpenFailed] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => abortRef.current?.abort(), [])

  const openSignInPage = (url: string): void => {
    setOpenFailed(false)
    void openExternalLink(url).then((opened) => setOpenFailed(!opened))
  }

  const signIn = (): void => {
    abortRef.current?.abort()
    const abort = new AbortController()
    abortRef.current = abort
    setPhase({ kind: 'starting' })
    void signInToTopoAccountOnThisPhone({
      signal: abort.signal,
      onCode: (code) => {
        if (abortRef.current === abort) {
          setPhase({ kind: 'waiting', code })
          openSignInPage(code.verificationUrl)
        }
      }
    }).then(
      (outcome) => {
        if (abortRef.current === abort) {
          abortRef.current = null
          setPhase(
            outcome.status === 'signed-in'
              ? { kind: 'idle' }
              : { kind: 'ended', reason: outcome.status }
          )
        }
      },
      (error: unknown) => {
        if (abortRef.current === abort) {
          abortRef.current = null
          console.warn('[topo-account] sign-in failed', error)
          setPhase({ kind: 'ended', reason: 'failed' })
        }
      }
    )
  }

  const cancelSignIn = (): void => {
    abortRef.current?.abort()
    abortRef.current = null
    setPhase({ kind: 'idle' })
  }

  const signOut = (): void => {
    setSigningOut(true)
    void signOutOfTopoAccount()
      .catch((error: unknown) => console.warn('[topo-account] sign-out failed', error))
      .finally(() => setSigningOut(false))
  }

  const title = t('settings.topoAccountScreen.title', 'Topo account')

  if (session) {
    return (
      <SettingsScreen title={title} onBack={onBack}>
        <SettingsSection first title={t('settings.topoAccountScreen.signedInAs', 'Signed in as')}>
          <ListRow
            title={session.email}
            titleEllipsis="email"
            {...(session.displayName ? { subtitle: session.displayName } : {})}
          />
        </SettingsSection>
        <DevicesSection devices={devices} />
        <SettingsSection>
          <ListRow
            title={t('settings.topoAccountScreen.signOut', 'Sign out')}
            destructive
            busy={signingOut}
            onPress={signOut}
          />
        </SettingsSection>
      </SettingsScreen>
    )
  }

  const waiting = phase.kind === 'waiting' ? phase.code : null
  return (
    <SettingsScreen title={title} onBack={onBack}>
      <SettingsSection
        first
        footer={
          phase.kind === 'ended' ? (
            <SettingsNote error>{endedMessage(t, phase.reason)}</SettingsNote>
          ) : openFailed ? (
            <SettingsNote error>
              {t(
                'settings.topoAccountScreen.openFailed',
                "Couldn't open the sign-in page. Open it from another device."
              )}
            </SettingsNote>
          ) : waiting ? (
            t(
              'settings.topoAccountScreen.waitingNote',
              'Approve the sign-in on the page that opened, checking it shows this code. This screen updates on its own.'
            )
          ) : (
            t(
              'settings.topoAccountScreen.signedOutNote',
              'Sign in to pair this phone with every computer signed in to your Topo account, with no QR code.'
            )
          )
        }
      >
        {waiting ? (
          <>
            <ListRow
              title={waiting.userCode}
              subtitle={t('settings.topoAccountScreen.yourCode', 'Your sign-in code')}
              strong
            />
            <ListRow
              title={t('settings.topoAccountScreen.openSignInPage', 'Open sign-in page')}
              accent
              onPress={() => openSignInPage(waiting.verificationUrl)}
            />
            <ListRow title={t('common.cancel', 'Cancel')} onPress={cancelSignIn} />
          </>
        ) : (
          <ListRow
            title={t('settings.topoAccountScreen.signIn', 'Sign in to Topo')}
            accent
            busy={phase.kind === 'starting' || session === undefined}
            onPress={signIn}
          />
        )}
      </SettingsSection>
    </SettingsScreen>
  )
}
