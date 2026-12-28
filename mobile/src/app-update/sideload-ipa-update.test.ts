import { describe, expect, it, vi } from 'vitest'

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }))
vi.mock('expo-constants', () => ({ default: {} }))
vi.mock('expo-notifications', () => ({}))
vi.mock('react-native', () => ({ Alert: {}, AppState: {}, Platform: { OS: 'ios' } }))
vi.mock('../i18n/mobile-i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))

const { fetchLatestSideloadIpa, readSideloadIpaUrl, shouldNotifySideloadIpa, sideloadBuildNumber } =
  await import('./sideload-ipa-update')

const SHA = '8e7e48b91f8dd776ff1371b731f10a87327bfa27'
const IPA_URL =
  'https://topo-release-downloads.topoductor.workers.dev/downloads/v1.4.362/topo-ios-1.0.3-8e7e48b-unsigned.ipa'

function fakeGithub(runs: unknown[]) {
  return vi.fn(async (url: string) => {
    if (url.includes('/actions/workflows/')) {
      return { workflow_runs: runs }
    }
    if (url.endsWith('/mobile/app.json')) {
      return { expo: { version: '1.0.3' } }
    }
    return { version: '1.4.362' }
  })
}

describe('fetchLatestSideloadIpa', () => {
  it('derives the download link the workflow uploaded', async () => {
    const fetchJson = fakeGithub([{ run_number: 5, head_sha: SHA }])
    await expect(fetchLatestSideloadIpa(fetchJson)).resolves.toEqual({
      buildNumber: 105,
      url: IPA_URL
    })
    expect(fetchJson).toHaveBeenCalledWith(
      `https://raw.githubusercontent.com/brandonhsz/Topoductor/${SHA}/package.json`
    )
  })

  it('reports nothing before the first successful build', async () => {
    await expect(fetchLatestSideloadIpa(fakeGithub([]))).resolves.toBeNull()
  })

  it('rejects a malformed run', async () => {
    await expect(
      fetchLatestSideloadIpa(fakeGithub([{ run_number: 5, head_sha: '../x' }]))
    ).rejects.toThrow()
  })
})

describe('shouldNotifySideloadIpa', () => {
  const latest = { buildNumber: 6, url: IPA_URL }

  it('notifies once per newer build', () => {
    expect(shouldNotifySideloadIpa(5, latest, null)).toBe(true)
    expect(shouldNotifySideloadIpa(5, latest, 6)).toBe(false)
    expect(shouldNotifySideloadIpa(6, latest, null)).toBe(false)
    expect(shouldNotifySideloadIpa(5, null, null)).toBe(false)
  })
})

describe('sideloadBuildNumber', () => {
  it('reads only positive integer build numbers', () => {
    expect(sideloadBuildNumber('12')).toBe(12)
    expect(sideloadBuildNumber('1.2')).toBeNull()
    expect(sideloadBuildNumber(undefined)).toBeNull()
    expect(sideloadBuildNumber('0')).toBeNull()
  })
})

describe('readSideloadIpaUrl', () => {
  it('copies only links to the downloads Worker', () => {
    expect(readSideloadIpaUrl({ topoSideloadIpaUrl: IPA_URL })).toBe(IPA_URL)
    expect(readSideloadIpaUrl({ topoSideloadIpaUrl: 'https://evil.example/x.ipa' })).toBeNull()
    expect(readSideloadIpaUrl({ topo: {} })).toBeNull()
    expect(readSideloadIpaUrl(null)).toBeNull()
  })
})
