import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { Alert, AppState, Platform } from 'react-native'
import * as z from 'zod'
import { translate } from '../i18n/mobile-i18n'
import { readNativeNotificationData } from '../notifications/payload-identity/native-notification-data'

// Sideloaded (Signulous) installs can't use the App Store, so the unsigned IPA workflow is their update channel.
const REPO = 'brandonhsz/Topoductor'
const IPA_WORKFLOW = 'mobile-ios-unsigned-ipa.yml'
const DOWNLOADS_ORIGIN = 'https://topo-release-downloads.topoductor.workers.dev'
const NOTIFIED_BUILD_KEY = 'topo:sideloadIpaNotifiedBuild'
const CHECK_INTERVAL_MS = 60 * 60 * 1000
const IPA_URL_DATA_KEY = 'topoSideloadIpaUrl'
// Same offset the IPA workflow adds to its run number; keeps builds above the old repository's runs.
const SIDELOAD_BUILD_NUMBER_OFFSET = 100

const RELEASE_VERSION = /^\d+\.\d+\.\d+$/
const LatestRunsSchema = z.object({
  workflow_runs: z.array(
    z.object({
      run_number: z.number().int().positive(),
      head_sha: z.string().regex(/^[0-9a-f]{40}$/)
    })
  )
})
const DesktopPackageSchema = z.object({ version: z.string().regex(RELEASE_VERSION) })
const AppJsonSchema = z.object({ expo: z.object({ version: z.string().regex(RELEASE_VERSION) }) })

export type SideloadIpaBuild = { buildNumber: number; url: string }
type FetchJson = (url: string) => Promise<unknown>

/** The IPA workflow stamps its offset run number as the iOS build number; other builds have none to compare. */
export function sideloadBuildNumber(buildNumber: unknown): number | null {
  const value = typeof buildNumber === 'string' ? Number(buildNumber) : Number.NaN
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

export function sideloadIpaUrl(desktopVersion: string, appVersion: string, sha: string): string {
  return `${DOWNLOADS_ORIGIN}/downloads/v${desktopVersion}/topo-ios-${appVersion}-${sha.slice(0, 7)}-unsigned.ipa`
}

/** Mirrors the workflow's upload path: the desktop release folder and the app version at that commit. */
export async function fetchLatestSideloadIpa(
  fetchJson: FetchJson
): Promise<SideloadIpaBuild | null> {
  const { workflow_runs: runs } = LatestRunsSchema.parse(
    await fetchJson(
      `https://api.github.com/repos/${REPO}/actions/workflows/${IPA_WORKFLOW}/runs?branch=main&status=success&per_page=1`
    )
  )
  const run = runs[0]
  if (!run) {
    return null
  }
  const source = `https://raw.githubusercontent.com/${REPO}/${run.head_sha}`
  const [desktop, app] = await Promise.all([
    fetchJson(`${source}/package.json`),
    fetchJson(`${source}/mobile/app.json`)
  ])
  return {
    buildNumber: run.run_number + SIDELOAD_BUILD_NUMBER_OFFSET,
    url: sideloadIpaUrl(
      DesktopPackageSchema.parse(desktop).version,
      AppJsonSchema.parse(app).expo.version,
      run.head_sha
    )
  }
}

export function shouldNotifySideloadIpa(
  installed: number,
  latest: SideloadIpaBuild | null,
  notifiedBuild: number | null
): latest is SideloadIpaBuild {
  return (
    latest !== null && latest.buildNumber > installed && latest.buildNumber > (notifiedBuild ?? 0)
  )
}

/** Only links to our downloads Worker are copied, whatever the notification data claims. */
export function readSideloadIpaUrl(data: unknown): string | null {
  if (!data || typeof data !== 'object' || !(IPA_URL_DATA_KEY in data)) {
    return null
  }
  const url = data[IPA_URL_DATA_KEY]
  return typeof url === 'string' && url.startsWith(`${DOWNLOADS_ORIGIN}/downloads/`) ? url : null
}

async function fetchJsonOrThrow(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  if (!response.ok) {
    throw new Error(`${url} -> ${response.status}`)
  }
  return response.json()
}

async function notifyIfNewer(installed: number): Promise<void> {
  const latest = await fetchLatestSideloadIpa(fetchJsonOrThrow)
  const notified = sideloadBuildNumber(await AsyncStorage.getItem(NOTIFIED_BUILD_KEY))
  if (!shouldNotifySideloadIpa(installed, latest, notified)) {
    return
  }
  await Notifications.scheduleNotificationAsync({
    content: {
      title: translate('appUpdate.sideloadIpa.title', 'New Topo IPA available'),
      body: translate(
        'appUpdate.sideloadIpa.body',
        'Build {{build}} is ready. Tap to copy the download link.',
        { build: latest.buildNumber }
      ),
      data: { [IPA_URL_DATA_KEY]: latest.url }
    },
    trigger: null
  })
  await AsyncStorage.setItem(NOTIFIED_BUILD_KEY, String(latest.buildNumber))
}

/** Checks on launch and on foreground, at most hourly, to stay inside GitHub's anonymous rate limit. */
export function startSideloadIpaUpdateNotices(): () => void {
  const installed = sideloadBuildNumber(Constants.expoConfig?.ios?.buildNumber)
  if (Platform.OS !== 'ios' || __DEV__ || installed === null) {
    return () => {}
  }
  let lastCheckAt = Number.NEGATIVE_INFINITY
  const check = () => {
    if (Date.now() - lastCheckAt < CHECK_INTERVAL_MS) {
      return
    }
    lastCheckAt = Date.now()
    void notifyIfNewer(installed).catch(() => {})
  }
  check()
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      check()
    }
  })
  return () => subscription.remove()
}

/** True when the tapped notification was an IPA notice; its link is then on the clipboard. */
export function handleSideloadIpaTap(
  request: Parameters<typeof readNativeNotificationData>[0]
): boolean {
  const url = readSideloadIpaUrl(readNativeNotificationData(request))
  if (!url) {
    return false
  }
  void import('expo-clipboard')
    .then((Clipboard) => Clipboard.setStringAsync(url))
    .then((copied) => {
      if (copied) {
        Alert.alert(
          translate('appUpdate.sideloadIpa.copiedTitle', 'IPA link copied'),
          translate(
            'appUpdate.sideloadIpa.copiedBody',
            'Paste it in Signulous to install the new build.'
          )
        )
      }
    })
    .catch(() => {})
  return true
}
