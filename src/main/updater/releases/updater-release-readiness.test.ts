import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mainHttpFetchMock, netRequestMock, appState } = vi.hoisted(() => ({
  mainHttpFetchMock: vi.fn(),
  netRequestMock: vi.fn(),
  appState: { isPackaged: true }
}))

vi.mock('electron', () => ({
  app: appState,
  net: { request: netRequestMock }
}))
vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  hasAppEnvironment: () => true,
  getAppEnvironment: () => ({ isPackaged: () => appState.isPackaged })
}))
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({
    request: netRequestMock,
    fetch: mainHttpFetchMock,
    proxySession: () => null
  })
}))

const ORIGINAL_PLATFORM = process.platform
const ORIGINAL_ARCH = process.arch
const ORIGINAL_RESOURCES_PATH = process.resourcesPath
const RELEASES = 'https://github.com/brandonhsz/Topoductor/releases'

const tempDirs: string[] = []

function makeTempResourcesDir(marker?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'topo-readiness-test-'))
  tempDirs.push(dir)
  if (marker !== undefined) {
    writeFileSync(join(dir, 'package-type'), marker, 'utf8')
  }
  return dir
}

function setPlatform(platform: NodeJS.Platform, arch = 'x64'): void {
  Object.defineProperty(process, 'platform', { value: platform })
  Object.defineProperty(process, 'arch', { value: arch })
}

function setResourcesPath(value: string): void {
  Object.defineProperty(process, 'resourcesPath', { value, configurable: true })
}

function makeManifest(files: string[]): string {
  return [
    'version: 1.4.320',
    'files:',
    ...files.flatMap((file) => [`  - url: ${file}`, '    sha512: deadbeef']),
    `path: ${files[0] ?? ''}`
  ].join('\n')
}

function mockHeadRequests(
  handler: (opts: { url: string; redirect: string }, request: EventEmitter) => void
) {
  const calls: { url: string; redirect: string }[] = []
  netRequestMock.mockImplementation((opts: { url: string; redirect: string }) => {
    calls.push({ url: opts.url, redirect: opts.redirect })
    const request = Object.assign(new EventEmitter(), {
      abort: vi.fn(),
      end: () => {
        queueMicrotask(() => handler(opts, request))
      }
    })
    return request
  })
  return calls
}

beforeEach(() => {
  vi.resetModules()
  mainHttpFetchMock.mockReset()
  netRequestMock.mockReset()
  appState.isPackaged = true
})

afterEach(() => {
  setPlatform(ORIGINAL_PLATFORM, ORIGINAL_ARCH)
  setResourcesPath(ORIGINAL_RESOURCES_PATH)
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('updater-release-readiness', () => {
  // The fork only publishes Windows installers to its own releases.
  it('uses redirect: manual for GitHub release assets on win32 and accepts the storage host and direct 200', async () => {
    const host = 'release-assets.githubusercontent.com'
    setPlatform('win32', 'x64')
    const asset = 'topo-setup.exe'
    mainHttpFetchMock.mockResolvedValue(new Response(makeManifest([asset]), { status: 200 }))

    const redirectCalls = mockHeadRequests((_opts, req) => {
      req.emit('redirect', 302, 'GET', `https://${host}/github-production-release-asset/asset`)
    })
    const { getPlatformManifestStatus } = await import('./updater-release-readiness')

    await expect(getPlatformManifestStatus('v1.4.320')).resolves.toEqual({
      readiness: 'ready',
      daemonProtocolVersion: null
    })
    expect(redirectCalls).toEqual([
      {
        url: `${RELEASES}/download/v1.4.320/${asset}`,
        redirect: 'manual'
      }
    ])

    // Direct 200 responses remain accepted.
    mainHttpFetchMock.mockResolvedValue(new Response(makeManifest([asset]), { status: 200 }))
    mockHeadRequests((_opts, req) => {
      req.emit('response', { statusCode: 200 })
    })
    await expect(getPlatformManifestStatus('v1.4.321')).resolves.toEqual({
      readiness: 'ready',
      daemonProtocolVersion: null
    })
  })

  it.each([
    'https://raw.githubusercontent.com/org/project/main/readme',
    `${RELEASES}/download/v1.4.322/topo-linux.AppImage`,
    `${RELEASES}/download/v1.4.321/other.AppImage`,
    'https://github.com/login?return_to=%2Fstablyai%2Ftopo',
    'https://sso.corp.example.com/auth',
    'http://objects.githubusercontent.com/insecure',
    'https://objects.githubusercontent.com:8443/asset',
    'https://user:pass@objects.githubusercontent.com/asset'
  ])(
    'rejects unrelated, looping, or non-storage redirect %s as unavailable',
    async (badRedirect) => {
      setPlatform('linux', 'x64')
      setResourcesPath(makeTempResourcesDir('AppImage'))
      mainHttpFetchMock.mockResolvedValue(
        new Response(makeManifest(['topo-linux.AppImage']), { status: 200 })
      )
      mockHeadRequests((_opts, req) => {
        req.emit('redirect', 302, 'GET', badRedirect)
      })

      const { getPlatformManifestStatus } = await import('./updater-release-readiness')
      await expect(getPlatformManifestStatus('v1.4.322')).resolves.toEqual({
        readiness: 'unavailable',
        daemonProtocolVersion: null
      })
    }
  )

  it('treats malformed YAML and 404 as not-ready and 407 proxy auth as unavailable', async () => {
    setPlatform('darwin', 'arm64')
    const { getPlatformManifestStatus } = await import('./updater-release-readiness')

    mainHttpFetchMock.mockResolvedValue(new Response('version: [unclosed', { status: 200 }))
    await expect(getPlatformManifestStatus('v1.4.326')).resolves.toEqual({
      readiness: 'not-ready',
      daemonProtocolVersion: null
    })

    mainHttpFetchMock.mockResolvedValue(new Response('', { status: 404 }))
    await expect(getPlatformManifestStatus('v1.4.327')).resolves.toEqual({
      readiness: 'not-ready',
      daemonProtocolVersion: null
    })

    mainHttpFetchMock.mockResolvedValue(
      new Response(makeManifest(['topo-mac.zip']), { status: 200 })
    )
    mockHeadRequests((_opts, req) => {
      req.emit('response', { statusCode: 407 })
    })
    await expect(getPlatformManifestStatus('v1.4.328')).resolves.toEqual({
      readiness: 'unavailable',
      daemonProtocolVersion: null
    })
  })

  it('aborts in-flight readiness probes when the signal cancels', async () => {
    setPlatform('darwin', 'arm64')
    const controller = new AbortController()
    mainHttpFetchMock.mockResolvedValue(
      new Response(makeManifest(['topo-mac.zip']), { status: 200 })
    )
    netRequestMock.mockImplementation(() => {
      const request = Object.assign(new EventEmitter(), {
        abort: vi.fn(),
        end: () => {
          queueMicrotask(() => controller.abort())
        }
      })
      return request
    })

    const { getPlatformManifestStatus } = await import('./updater-release-readiness')
    await expect(getPlatformManifestStatus('v1.4.323', controller.signal)).resolves.toEqual({
      readiness: 'unavailable',
      daemonProtocolVersion: null
    })
  })

  it('retains the first settled marker decision when sync and async reads overlap', async () => {
    setPlatform('linux', 'x64')
    const dir = makeTempResourcesDir('deb')
    setResourcesPath(dir)
    const mod = await import('../linux-package/linux-update-package-type')

    const asyncRead = mod.readLinuxPackageType()
    const syncRead = mod.getLinuxPackageType()
    // Overwrite the file on disk while the async read is settling; cached value must not flip.
    writeFileSync(join(dir, 'package-type'), 'rpm', 'utf8')
    expect(syncRead).toBe('deb')
    await expect(asyncRead).resolves.toBe('deb')
    expect(mod.getLinuxPackageType()).toBe('deb')
  })

  it('rejects markers exceeding 256 bytes as unusable in both sync-first and async-first order', async () => {
    setPlatform('linux', 'x64')
    setResourcesPath(makeTempResourcesDir(`deb${' '.repeat(253)}rpm`))

    const syncFirst = await import('../linux-package/linux-update-package-type')
    expect(syncFirst.getLinuxPackageType()).toBe('unusable')
    await expect(syncFirst.readLinuxPackageType()).resolves.toBe('unusable')

    vi.resetModules()
    const asyncFirst = await import('../linux-package/linux-update-package-type')
    await expect(asyncFirst.readLinuxPackageType()).resolves.toBe('unusable')
    expect(asyncFirst.getLinuxPackageType()).toBe('unusable')
  })
})
